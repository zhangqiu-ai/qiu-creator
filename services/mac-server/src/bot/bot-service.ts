import { extractClaims, interpret, type QueryPlan } from '../memory/semantic.js';
import { fold } from '../memory/retrieval.js';
import {
  confirmReminder,
  executeReminder,
  isFollowUpModifyIntent,
  isTimeFollowUpQuestion,
  parseMinuteOnlyClock,
  parseSpokenClock,
} from './reminder-tools.js';
import { type Pending, language, translate, planMemory, confirmMemory, library } from './tools.js';
import type { ReminderService } from '../reminders/service.js';
import type { AssetService } from '../assets/asset-service.js';
import type { MemoryService, Turn } from '../memory/service.js';
import { searchKnowledge } from '../memory/knowledge.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  PlatformSchema,
  BotSendRequestSchema,
  BotTaskSchema,
  type BotMessagePart,
  type BotMessageRemoval,
  type BotSideEffect,
  ExtractPublishDataResultSchema,
  type BotPage,
  type BotResolve,
  type BotTask,
  type BotSendRequest,
  type BotStep,
  type Platform,
  type AiJobRecord,
} from '@qiu-creator/contracts';
import type { AiService } from '../ai/ai-service.js';
import type { ExtractAiService } from '../ai/extract-tasks.js';
import { ALL_SCOPES, type Principal, type TokenService } from '../auth/token-service.js';
import { runAs } from '../auth/actor-context.js';
import type { Db } from '../db/database.js';
import { notFound, ServiceError } from '../errors.js';
import type { ChangeFeed } from '../events/change-feed.js';
import type { ProjectService } from '../projects/project-service.js';
import type { VariantService } from '../variants/variant-service.js';
import type { WorkService } from '../works/work-service.js';
import { LoopxController } from './loopx.js';
import {
  deadline,
  DecisionSchema,
  describeCheck,
  instruction,
  offlineCommand,
  permitted,
  platforms,
} from './planner.js';

interface Dependencies {
  reminders: ReminderService;
  memory: MemoryService;
  assets: AssetService;
  db: Db;
  ai: AiService;
  extract: ExtractAiService;
  works: WorkService;
  tokens: TokenService;
  projects: ProjectService;
  variants: VariantService;
  feed: ChangeFeed;
  home: string;
  accounts: () => { name: string }[];
  restoring: () => boolean;
}
interface State {
  readPlan?: QueryPlan | null;
  task: BotTask;
  receipt?: {
    result_code: 'draft_created' | 'draft_rewritten' | 'publication_checked';
    entity_id: string;
    revision: string;
  };
  proposalKey?: string;
  pending?: Pending;
  resolution?: BotResolve;
  phase: 'confirm' | 'start' | 'claiming' | 'model' | 'extract' | 'check' | 'settle' | 'done';
  claimed: boolean;
  receiptDigest?: string;
  revision: string | null;
  remaining: Platform[];
  targets: Platform[];
  watch: boolean;
  deadline: string | null;
  /** Changes this turn made that outlive its reply (reported when the reply is deleted). */
  effects?: BotSideEffect[];
}
interface Row {
  seq: number;
  id: string;
  actor: string;
  request: string;
  state: string;
  job_id: string | null;
  text_recalled_at: string | null;
  reply_deleted_at: string | null;
}
interface Run extends State {
  actor: string;
  input: BotSendRequest;
  job: string | null;
}
function unpack(row: Row): Run {
  const state = JSON.parse(row.state) as State;
  state.task = BotTaskSchema.parse({ ...state.task, seq: row.seq });
  return {
    ...state,
    actor: row.actor,
    input: BotSendRequestSchema.parse(JSON.parse(row.request)),
    job: row.job_id,
  };
}
function taskDigest(task: BotTask) {
  return createHash('sha256').update(JSON.stringify(task)).digest('hex');
}
function add(r: Run, label: string, detail = '', status: BotStep['status'] = 'succeeded') {
  r.task.steps.push({ label, detail, status });
}
function message(error: unknown) {
  if (error instanceof ServiceError) {
    switch (error.code) {
      case 'ai_key_missing':
      case 'ai_consent_required':
        return '請先在 Mac 的 AI 設定完成模型連線與內容傳送同意。';
      case 'revision_conflict':
        return '原稿已更新，沒有覆蓋新內容。請重新選擇作品後再交辦。';
      case 'not_found':
      case 'work_in_trash':
        return '作品或裝置已經無法使用，請重新選擇或配對。';
      case 'forbidden':
        return '交辦的裝置已取消配對。';
      default:
        return '無法完成交辦（' + error.code + '）。';
    }
  }
  if (error instanceof BotError) return error.message;
  return '工作中斷，請先檢查作品與步驟記錄，再決定是否重試。';
}
class BotError extends Error {}
const WRITE_STEPS = new Set(['建立原稿', '改寫原稿']);
function effectsOf(r: Run): BotSideEffect[] {
  const found = new Set<BotSideEffect>(r.effects ?? []);
  if (r.task.reminder_scheduled === true) found.add('reminder');
  for (const step of r.task.steps)
    if (
      step.status === 'succeeded' &&
      (WRITE_STEPS.has(step.label) || /^準備.+資料$/u.test(step.label))
    )
      found.add('work');
  return (['reminder', 'memory', 'work'] as const).filter((e) => found.has(e));
}
function noteEffect(r: Run, effect: BotSideEffect) {
  if (!(r.effects ?? []).includes(effect)) r.effects = [...(r.effects ?? []), effect];
}

/** One durable journal for the author and paired devices. Each advance either
 * saves the next operation with its AI job in one transaction, or waits for
 * the existing job. No client session owns a worker or a timer. */
export class BotService {
  private readonly db: Db;
  private readonly loopx: LoopxController;
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private stopped = true;
  private unsubscribe?: () => void;
  constructor(private readonly deps: Dependencies) {
    this.db = deps.db;
    this.loopx = new LoopxController(deps.home);
  }
  private engine(): BotTask['engine'] {
    return this.loopx.available() ? 'loopx' : 'local';
  }
  private present(task: BotTask): BotTask {
    return BotTaskSchema.parse({ ...task, memory_used: this.deps.memory.used(task.id) });
  }
  /** The task as the history shows it: recalled or deleted parts are emptied. */
  private view(row: Row): BotTask {
    const task = this.present(unpack(row).task);
    if (row.text_recalled_at) {
      task.text = '';
      task.text_recalled_at = row.text_recalled_at;
    }
    if (row.reply_deleted_at) {
      task.reply = '';
      task.reply_deleted_at = row.reply_deleted_at;
      delete task.confirmation;
      delete task.results;
      delete task.memory_used;
    }
    return task;
  }
  list({
    before,
    limit,
    channel,
    session_id,
  }: {
    before?: number;
    limit: number;
    channel?: 'home';
    session_id?: string;
  }): BotPage {
    const rows = this.db
      .prepare<[number, string, string | null, string | null, number], Row>(
        "SELECT * FROM bot_tasks WHERE seq < ? AND NOT (text_recalled_at IS NOT NULL AND reply_deleted_at IS NOT NULL) AND coalesce(json_extract(request,'$.channel'),'bot')=? AND (? IS NULL OR json_extract(request,'$.session_id')=?) ORDER BY seq DESC LIMIT ?",
      )
      .all(
        before ?? Number.MAX_SAFE_INTEGER,
        channel ?? 'bot',
        session_id ?? null,
        session_id ?? null,
        limit + 1,
      );
    return {
      items: rows
        .slice(0, limit)
        .reverse()
        .map((row) => this.view(row)),
      has_more: rows.length > limit,
      engine: this.engine(),
    };
  }
  private row(id: string) {
    const row = this.db.prepare<[string], Row>('SELECT * FROM bot_tasks WHERE id=?').get(id);
    if (!row) throw notFound('bot task');
    return row;
  }
  async send(input: BotSendRequest, principal: Principal) {
    const body = BotSendRequestSchema.parse(input);
    const json = JSON.stringify(body);
    const replay = () => {
      const previous = this.db
        .prepare<[string, string], Row>('SELECT * FROM bot_tasks WHERE actor=? AND request_key=?')
        .get(principal.id, body.idempotency_key);
      if (previous) {
        if (previous.request !== json)
          throw new ServiceError(
            422,
            'idempotency_key_reused',
            'Changed delegation for the same key',
          );
        return { task: this.view(previous), replayed: true };
      }
      return null;
    };
    const existing = replay();
    if (existing) return existing;
    const id = randomUUID();
    const model = this.deps.memory.pipeline.model;
    let readPlan: QueryPlan | null | undefined;
    if (model && !body.channel && body.memory_mode !== 'off' && !body.work_id) {
      readPlan = await interpret(model, { ...body, channel: 'bot', ref: id }).catch(() => null);
      const concurrent = replay();
      if (concurrent) return concurrent;
    }
    let workId = body.work_id;
    let revision = body.base_revision;
    if (readPlan?.history && readPlan.previous_work && !readPlan.deny.length) {
      const last = this.list({ limit: 1, session_id: body.session_id }).items[0];
      if (last?.work_id && (last.status === 'succeeded' || last.status === 'waiting')) {
        const prior = this.row(last.id);
        const state = unpack(prior);
        if (
          !prior.text_recalled_at &&
          !prior.reply_deleted_at &&
          state.input.project_id === body.project_id &&
          state.input.session_id === body.session_id
        ) {
          // Check the journal pointer before stale traces are filtered. Never load old text.
          if (
            state.revision &&
            !this.db
              .prepare(
                'SELECT 1 FROM works WHERE id=? AND current_revision_id=? AND deleted_at IS NULL',
              )
              .get(last.work_id, state.revision)
          ) {
            throw new ServiceError(
              409,
              'revision_conflict',
              'The previously selected work changed',
            );
          }
          if (this.deps.memory.historyAllowed(last.id, { ...body, work_id: last.work_id })) {
            workId = last.work_id;
            revision = state.revision ?? undefined;
          }
        }
      }
    }
    const work = workId ? this.deps.works.get(workId) : null;
    if (work) {
      this.deps.works.requireActive(work.id);
      if (revision && revision !== work.current_revision_id)
        throw new ServiceError(409, 'revision_conflict', 'The selected work changed', {
          current_revision: work.current_revision_id,
        });
    }
    const now = new Date();
    const state: State = {
      readPlan,
      task: {
        id,
        seq: 0,
        text: body.text,
        reply: '',
        status: 'queued',
        work_id: work?.id ?? null,
        work_title: work?.title ?? null,
        steps: [],
        created_at: now.toISOString(),
        updated_at: now.toISOString(),
        next_run_at: null,
        engine: this.engine(),
      },
      phase: 'start',
      claimed: false,
      revision: work?.current_revision_id ?? null,
      remaining: [],
      targets: [],
      watch: false,
      deadline: deadline(body.text, now),
    };
    this.db.transaction(() => {
      const turn: Turn = {
        ...body,
        work_id: workId,
        ref: id,
        actor: principal.id,
        channel: body.channel ?? 'bot',
      };
      this.deps.memory.recordSource(turn, undefined, body.channel ? 'home' : 'bot_pending');
      const result = this.db
        .prepare(
          'INSERT INTO bot_tasks(id,actor,request_key,request,state,due_at) VALUES (?,?,?,?,?,?)',
        )
        .run(
          id,
          principal.id,
          body.idempotency_key,
          json,
          JSON.stringify(state),
          now.toISOString(),
        );
      state.task.seq = Number(result.lastInsertRowid);
    })();
    this.wake(0);
    return { task: this.present(state.task), replayed: false };
  }
  private defer(r: Run, ms: number) {
    this.db
      .prepare('UPDATE bot_tasks SET due_at=? WHERE id=?')
      .run(new Date(Date.now() + ms).toISOString(), r.task.id);
  }
  private save(r: Run, delay = 0) {
    const { task, phase, claimed, revision, remaining, targets, watch, deadline, job } = r;
    const state: State = {
      task,
      phase,
      claimed,
      revision,
      remaining,
      targets,
      watch,
      deadline,
      effects: r.effects,
      readPlan: r.readPlan,
      receipt: r.receipt,
      proposalKey: r.proposalKey,
      pending: r.pending,
      resolution: r.resolution,
    };
    const now = Date.now();
    state.task.updated_at = new Date(now).toISOString();
    // Freeze only the digest. Citations can be withdrawn between settlement attempts.
    if (phase === 'settle') state.receiptDigest = r.receiptDigest ?? taskDigest(this.present(task));
    const due = r.phase === 'done' ? null : new Date(now + delay).toISOString();
    this.db
      .prepare('UPDATE bot_tasks SET state=?,job_id=?,due_at=? WHERE id=?')
      .run(JSON.stringify(state), job, due, r.task.id);
  }
  private jobExists(id: string) {
    return this.db.prepare('SELECT 1 FROM ai_jobs WHERE id=?').get(id) !== undefined;
  }
  private stopJob(r: Run) {
    if (r.job && this.jobExists(r.job)) {
      const job = this.deps.ai.get(r.job);
      if (job.status === 'queued' || job.status === 'running') this.deps.ai.cancel(r.job);
      r.job = null;
    }
  }
  private end(r: Run, status: 'failed' | 'cancelled' | 'succeeded', reply: string) {
    delete r.task.confirmation;
    delete r.readPlan;
    delete r.pending;
    r.task.status = status;
    r.task.reply = reply;
    r.task.next_run_at = null;
    for (const step of r.task.steps)
      if (step.status === 'running' || step.status === 'waiting') step.status = status;
    r.phase = r.claimed || r.phase === 'claiming' ? 'settle' : 'done';
    r.job = null;
    this.db.transaction(() => {
      this.deps.memory.finishBotSource(r.task.id, false);
      this.save(r);
      const receipt = r.receipt;
      if (
        status === 'succeeded' &&
        receipt &&
        r.task.work_id === receipt.entity_id &&
        this.db
          .prepare(
            'SELECT 1 FROM works WHERE id=? AND deleted_at IS NULL AND current_revision_id=?',
          )
          .get(receipt.entity_id, receipt.revision)
      ) {
        this.deps.memory.recordSource(
          {
            ref: r.task.id + ':result',
            channel: 'result',
            actor: r.actor,
            work_id: r.task.work_id,
            memory_mode: r.input.memory_mode,
            text: JSON.stringify(receipt),
          },
          undefined,
          'tool_result',
        );
      }
    })();
  }
  private turn(r: Run): Turn {
    return {
      ...r.input,
      ref: r.task.id,
      actor: r.actor,
      work_id: r.task.work_id ?? undefined,
      channel: r.input.channel ?? 'bot',
    };
  }
  private async memoryRequest(r: Run, plan: QueryPlan) {
    const m = this.deps.memory;
    const turn = this.turn(r);
    const t = translate(r.input);
    if (plan.memory === 'clarify' || r.input.channel || !m.pipeline.model) {
      this.end(
        r,
        'succeeded',
        t(
          '請在共用 Bot 指定記憶內容與適用範圍。',
          '请在共享 Bot 指定记忆内容与适用范围。',
          'Specify a memory and scope in the shared Bot.',
        ),
      );
      return;
    }
    m.track(turn.ref, []);
    const claims =
      plan.memory === 'remember' || plan.memory === 'correct'
        ? await extractClaims(m.pipeline.model, turn)
        : [];
    if (this.suspended() || unpack(this.row(turn.ref)).task.status === 'cancelled') return;
    if (!m.canReuse(turn.ref)) throw new BotError('記憶有變動，請重試。');
    const claim = claims.length === 1 ? claims[0] : undefined;
    if (
      ((plan.memory === 'remember' || plan.memory === 'correct') && !claim) ||
      ((plan.memory === 'correct' || plan.memory === 'forget') && !plan.query.trim())
    ) {
      this.end(
        r,
        'succeeded',
        t(
          '請指定單一記憶及其適用範圍，這次未更動。',
          '请指定单一记忆及其适用范围，这次未更动。',
          'Choose one memory and scope. Nothing changed.',
        ),
      );
      return;
    }
    const decision = DecisionSchema.parse({
      action: 'memory_' + plan.memory,
      scope: claim?.scope,
      content: claim?.content,
      query: plan.memory === 'list' ? '' : plan.query.slice(0, 300),
      title: '',
      markdown: '',
      reply: '',
      prepare: false,
      watch: false,
      platforms: [],
    });
    const result = await planMemory(m, turn, r.input, decision, undefined, plan);
    if (this.suspended() || unpack(this.row(turn.ref)).task.status === 'cancelled') return;
    if (!m.canReuse(turn.ref)) throw new BotError('記憶有變動，請重試。');
    this.principal(r);
    m.finishHistory(turn.ref, decision.action);
    add(r, t('核對記憶', '核对记忆', 'Review memories'));
    const project = this.deps.projects.list().find((p) => p.id === turn.project_id && !p.archived);
    const scope = [project?.name, r.task.work_title].filter(Boolean).join(' · ');
    this.propose(r, scope ? scope + '\n' + result.reply : result.reply, result.pending);
  }
  private propose(r: Run, reply: string, pending?: Pending) {
    if (!pending) {
      this.end(r, 'succeeded', reply);
      return;
    }
    const t = translate(r.input);
    this.db.transaction(() => {
      // The marker survives resolution, so a slower model cannot revive an obsolete proposal.
      const target =
        pending.kind === 'reminder'
          ? fold(
              pending.data.input.action === 'reminder_create'
                ? pending.data.input.title
                : pending.data.input.query,
            )
          : pending.data.op === 'remember'
            ? fold(pending.data.content)
            : pending.data.id;
      r.proposalKey = createHash('sha256')
        .update(
          JSON.stringify([
            pending.kind,
            target,
            r.input.session_id,
            r.input.project_id,
            r.task.work_id,
          ]),
        )
        .digest('hex');
      const rows = this.db
        .prepare<[number, string], Row>(
          "SELECT * FROM bot_tasks WHERE (seq>? OR due_at IS NOT NULL) AND json_extract(state,'$.proposalKey')=?",
        )
        .all(r.task.seq, r.proposalKey);
      for (const row of rows) {
        const other = unpack(row);
        if (
          other.input.session_id !== r.input.session_id ||
          other.input.project_id !== r.input.project_id ||
          other.task.work_id !== r.task.work_id
        )
          continue;
        const replaced = t(
          '已由較新的提案取代。',
          '已由较新的提案取代。',
          'Superseded by a newer proposal.',
        );
        if (other.task.seq > r.task.seq) {
          this.end(r, 'cancelled', replaced);
          return;
        }
        if (other.phase === 'confirm') this.end(other, 'cancelled', replaced);
      }
      const delay = 20 * 60000;
      r.phase = 'confirm';
      r.pending = pending;
      r.job = null;
      r.task.status = 'waiting';
      r.task.reply = t('請核對以下變更。', '请核对以下变更。', 'Review the proposed change.');
      r.task.confirmation = {
        id: randomUUID(),
        kind: pending.kind,
        summary: reply,
        expires_at: new Date(Date.now() + delay).toISOString(),
      };
      add(r, t('等待確認', '等待确认', 'Awaiting confirmation'), '', 'waiting');
      this.save(r, delay);
    })();
  }
  resolve(id: string, input: BotResolve, actor: Principal) {
    if (actor.kind === 'agent')
      throw new ServiceError(403, 'forbidden', 'Owner or paired device required');
    const task = this.db.transaction(() => {
      const r = unpack(this.row(id));
      if (
        r.resolution?.confirmation_id === input.confirmation_id &&
        r.resolution.approve === input.approve
      )
        return this.present(r.task);
      const card = r.task.confirmation;
      if (
        r.phase !== 'confirm' ||
        !r.pending ||
        !card ||
        card.id !== input.confirmation_id ||
        Date.parse(card.expires_at) <= Date.now()
      )
        throw new ServiceError(409, 'revision_conflict', 'Confirmation expired or replaced');
      const original = this.principal(r);
      if (input.approve) {
        if (!this.deps.memory.canReuse(id))
          throw new ServiceError(409, 'revision_conflict', 'Context changed since proposal');
        if (r.task.work_id) this.work(r);
      }
      const t = translate(r.input);
      const reply = !input.approve
        ? t('已取消，沒有變更。', '已取消，没有变更。', 'Cancelled without changes.')
        : r.pending.kind === 'reminder'
          ? confirmReminder(this.deps.reminders, original, r.pending.data, language(r.input))
          : confirmMemory(this.deps.memory, this.turn(r), r.input, r.pending.data);
      r.resolution = input;
      if (input.approve) noteEffect(r, r.pending.kind);
      this.end(r, input.approve ? 'succeeded' : 'cancelled', reply);
      return this.present(r.task);
    })();
    this.wake(0);
    return task;
  }
  cancel(id: string) {
    const r = unpack(this.row(id));
    if (!this.inProgress(r)) return this.present(r.task);
    this.db.transaction(() => {
      this.stop(r);
    })();
    this.wake(0);
    return this.present(r.task);
  }
  private inProgress(r: Run) {
    return ['queued', 'running', 'waiting'].includes(r.task.status);
  }
  private stop(r: Run) {
    this.stopJob(r);
    this.end(
      r,
      'cancelled',
      translate({ interface_language: r.input.interface_language })(
        '已停止後續工作。已完成的修改保留在作品與版本歷史。',
        '已停止后续工作。已完成的修改保留在作品与版本历史中。',
        'Stopped. Completed edits are still available in the work and its version history.',
      ),
    );
  }
  /**
   * Recall the author's message (`text`) or delete the reply (mobile-bot-cleanup-api).
   * Soft delete: the part leaves the history and every later turn's context
   * (history, and memories drawn from it); the row stays. A turn still in
   * progress is stopped first, and recalling it removes its unfinished reply
   * too. A finished reply survives a recall. Side effects of a deleted reply
   * (reminders, memories, edited works) stay and are reported. Repeats change
   * nothing and say `already`.
   */
  removeMessage(id: string, part: BotMessagePart, actor: Principal): BotMessageRemoval {
    if (actor.kind === 'agent')
      throw new ServiceError(403, 'forbidden', 'Owner or paired device required');
    const kind = part === 'text' ? 'recalled' : 'deleted';
    const result = this.db.transaction((): BotMessageRemoval => {
      const before = this.row(id);
      const at = part === 'text' ? before.text_recalled_at : before.reply_deleted_at;
      if (at) {
        const now = this.row(id);
        return {
          task_id: id,
          part,
          kind,
          removed_at: at,
          already: true,
          cancelled: false,
          task: now.text_recalled_at && now.reply_deleted_at ? null : this.view(now),
          kept_side_effects: [],
        };
      }
      const r = unpack(before);
      const cancelled = this.inProgress(r);
      if (cancelled) this.stop(r);
      const removedAt = new Date().toISOString();
      // Recalling a turn still in progress takes its unfinished reply with it.
      const replyGone = part === 'reply' || (cancelled && before.reply_deleted_at === null);
      this.db
        .prepare(
          `UPDATE bot_tasks SET
             text_recalled_at = CASE WHEN ? THEN ? ELSE text_recalled_at END,
             reply_deleted_at = CASE WHEN ? THEN coalesce(reply_deleted_at, ?) ELSE reply_deleted_at END
           WHERE id = ?`,
        )
        .run(part === 'text' ? 1 : 0, removedAt, replyGone ? 1 : 0, removedAt, id);
      // Memories drawn from the removed words are withdrawn and never drawn again.
      if (part === 'text') this.deps.memory.retract(id);
      if (replyGone) this.deps.memory.retract(id + ':result');
      this.deps.feed.record('system', 'bot', 'bot.changed', {
        change: 'message_removed',
        task_id: id,
        part,
        kind,
      });
      const now = this.row(id);
      return {
        task_id: id,
        part,
        kind,
        removed_at: removedAt,
        already: false,
        cancelled,
        task: now.text_recalled_at && now.reply_deleted_at ? null : this.view(now),
        kept_side_effects: replyGone ? effectsOf(unpack(now)) : [],
      };
    })();
    this.wake(0);
    return result;
  }
  private principal(r: Run): Principal {
    if (r.actor === 'owner') return { id: 'owner', kind: 'owner', scopes: ALL_SCOPES };
    const d = this.deps.tokens.getDevice(r.actor);
    if (d.revoked_at) throw new ServiceError(403, 'forbidden', 'Device revoked');
    return { id: d.id, kind: 'device', platform: d.platform, name: d.name, scopes: ALL_SCOPES };
  }
  start(restored = false) {
    this.stopped = false;
    // Never resubmit an uncertain paid call after a crash. Run before AiService.start().
    const pending = this.db
      .prepare<[], Row>('SELECT * FROM bot_tasks WHERE due_at IS NOT NULL')
      .all();
    for (const row of pending) {
      const r = unpack(row);
      if (r.phase === 'settle') continue;
      const uncertain =
        r.job && (!this.jobExists(r.job) || this.deps.ai.get(r.job).status === 'running');
      let revoked = false;
      try {
        this.principal(r);
      } catch {
        revoked = true;
      }
      if (restored || uncertain || revoked) {
        this.stopJob(r);
        this.end(
          r,
          'failed',
          restored
            ? '備份已還原，請核對後重新交辦。'
            : revoked
              ? '裝置已取消配對。'
              : '服務中斷時模型可能已收到請求，沒有重複送出。請核對後再試。',
        );
      } else if (r.phase !== 'check' || r.watch) this.defer(r, 0);
    }
    this.unsubscribe = this.deps.feed.subscribe((event) => {
      if (this.stopped || this.deps.restoring()) return;
      if (event.entity === 'work') {
        const changed = this.db
          .prepare(
            "UPDATE bot_tasks SET due_at=? WHERE due_at IS NOT NULL AND json_extract(state,'$.task.status')='waiting' AND json_extract(state,'$.task.work_id')=?",
          )
          .run(new Date().toISOString(), event.entity_id);
        if (changed.changes) this.wake(100);
      }
    });
    this.wake(0);
  }
  async close() {
    this.stopped = true;
    this.unsubscribe?.();
    clearTimeout(this.timer);
    await this.loopx.close();
    await this.active;
  }
  private wake(delay: number) {
    if (this.stopped || this.active) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.active = this.tick()
        .catch(() => 1000)
        .then((ms) => {
          this.active = undefined;
          this.wake(ms);
        });
    }, delay);
    this.timer.unref();
  }
  private suspended() {
    return this.stopped || this.deps.restoring();
  }
  private async tick() {
    if (this.suspended()) return 1000;
    const row = this.db
      .prepare<[string], Row>(
        'SELECT * FROM bot_tasks WHERE due_at <= ? ORDER BY due_at,seq LIMIT 1',
      )
      .get(new Date().toISOString());
    if (!row) {
      // Honor sub-second continuations instead of sleeping through their due time.
      const next = this.db
        .prepare<[], { due_at: string }>(
          'SELECT due_at FROM bot_tasks WHERE due_at IS NOT NULL ORDER BY due_at LIMIT 1',
        )
        .get();
      return next ? Math.max(1, Math.min(1000, Date.parse(next.due_at) - Date.now())) : 1000;
    }
    const r = unpack(row);
    try {
      if (r.phase === 'settle') {
        const outcome = r.task.status;
        if (outcome === 'succeeded' || outcome === 'failed' || outcome === 'cancelled') {
          // Pre-migration pending receipts were computed without citations.
          const digest = r.receiptDigest ?? taskDigest(r.task);
          const receipt = await this.loopx.reconcile(r.task.id, outcome, digest);
          if (receipt !== 'settled') {
            add(
              r,
              'LoopX 收據',
              receipt === 'conflict'
                ? '已有不同的結案紀錄，請核對原稿。'
                : '沒有找到對應的認領紀錄。',
              'failed',
            );
            r.phase = 'done';
            this.save(r);
            return 0;
          }
          // Do not rewrite the completion timestamp on acknowledgement.
          this.db
            .prepare(
              "UPDATE bot_tasks SET due_at=NULL, state=json_set(state,'$.phase','done') WHERE id=?",
            )
            .run(r.task.id);
        }
        return 0;
      }
      const principal = this.principal(r);
      if (r.task.engine === 'loopx' && !r.claimed) {
        r.task.status = 'running';
        r.phase = 'claiming';
        this.save(r);
        await this.loopx.claim(row.id);
        // Cancellation may already have scheduled reconciliation while claim was in flight.
        if (this.suspended() || unpack(this.row(row.id)).phase !== 'claiming') return 0;
        r.claimed = true;
        r.phase = 'start';
        this.save(r);
      }
      if (this.suspended()) return 1000;
      this.principal(r);
      await runAs(principal, () => this.advance(r));
    } catch (e) {
      if (this.suspended()) return 1000;
      if (r.phase === 'settle') {
        this.defer(r, 60000);
      } else if (unpack(this.row(row.id)).task.status !== 'cancelled') {
        const current = unpack(this.row(row.id));
        this.stopJob(current);
        this.end(
          current,
          'failed',
          current.task.engine === 'loopx' && !r.claimed
            ? 'LoopX 未能認領工作，未啟動模型。請檢查本機執行環境。'
            : message(e),
        );
      }
    }
    return 0;
  }

  private provider(r: Run) {
    return (
      r.input.provider ??
      this.deps.ai.defaults().rewrite ??
      this.deps.ai.listProviders().find((p) => p.ready)?.provider ??
      'anthropic'
    );
  }
  private work(r: Run) {
    if (!r.task.work_id) throw new BotError('請先選擇要處理的作品，再把需求傳給我。');
    this.deps.works.requireActive(r.task.work_id);
    const work = this.deps.works.get(r.task.work_id);
    if (r.revision !== work.current_revision_id && r.phase !== 'check')
      throw new ServiceError(409, 'revision_conflict', 'Work changed during delegation');
    return work;
  }
  private count(r: Run) {
    const project = r.input.project_id
      ? this.deps.projects.list().find((p) => p.id === r.input.project_id && !p.archived)
      : undefined;
    if (r.input.project_id && !project) throw notFound('project');
    const states =
      this.deps.works.facets({ scope: 'active', project_id: project?.id }).by_type_status.article ??
      {};
    const total = Object.values(states).reduce((a, b) => a + b, 0);
    add(r, '查詢作品庫', project?.name ?? '全部項目');
    this.end(
      r,
      'succeeded',
      (project ? '「' + project.name + '」' : '作品庫') +
        '共有 ' +
        String(total) +
        ' 篇文章。\n草稿 ' +
        String(states.drafting ?? 0) +
        ' · 審閱中 ' +
        String(states.in_review ?? 0) +
        ' · 就緒 ' +
        String(states.ready ?? 0) +
        ' · 已發布 ' +
        String(states.published ?? 0),
    );
  }
  private async advance(r: Run) {
    const { ai } = this.deps;
    if (r.phase === 'confirm') {
      const remaining = Date.parse(r.task.confirmation?.expires_at ?? '') - Date.now();
      if (remaining > 0) this.defer(r, remaining);
      else
        this.end(
          r,
          'cancelled',
          translate(r.input)(
            '確認已逾時，沒有變更。',
            '确认已超时，没有变更。',
            'Confirmation expired without changes.',
          ),
        );
      return;
    }
    if (r.phase === 'check') {
      if (
        !r.watch &&
        r.deadline &&
        r.task.status === 'waiting' &&
        Date.parse(r.deadline) > Date.now()
      ) {
        this.defer(r, Date.parse(r.deadline) - Date.now());
        return;
      }
      await this.check(r);
      return;
    }
    r.task.status = 'running';
    if (r.job) {
      const job = ai.get(r.job);
      if (job.status === 'queued' || job.status === 'running') {
        this.defer(r, 400);
        return;
      }
      if (job.status !== 'succeeded' || !job.result)
        throw new BotError(job.error ?? '模型沒有完成工作，請檢查 AI 設定。');
      if (r.phase === 'model') await this.apply(r, job);
      else this.extracted(r, job);
      return;
    }
    if (r.phase === 'extract') {
      const work = this.work(r);
      const platform = r.remaining[0];
      if (!platform) {
        r.phase = 'check';
        this.save(r);
        return;
      }
      if (work.markdown.trim() === '') throw new BotError('原稿沒有正文，請先補上內容。');
      this.db.transaction(() => {
        const result = this.deps.extract.create(work.id, {
          platform,
          provider: this.provider(r),
          model: r.input.model,
          language: r.input.language,
          interface_language: r.input.interface_language,
        });
        if (result.in_progress) throw new BotError('這份平台資料正在從其他任務提取，請稍後核對。');
        r.job = result.job.id;
        add(r, '準備' + platforms[platform] + '資料', '', 'running');
        this.save(r, 250);
      })();
      return;
    }
    const local =
      r.input.channel || ai.listProviders().some((p) => p.ready)
        ? null
        : offlineCommand(r.task.text);
    const intent = local?.action;
    if (intent === 'hello') {
      this.end(
        r,
        'succeeded',
        '你好！可以交代我起草文章、改寫選定的作品、準備四平台資料，或持續追蹤發布檢查。',
      );
      return;
    }
    if (intent === 'count') {
      this.count(r);
      return;
    }
    if (r.readPlan === undefined && this.deps.memory.pipeline.model) {
      r.readPlan = await interpret(this.deps.memory.pipeline.model, this.turn(r)).catch(() => null);
    }
    if (
      r.readPlan &&
      ['remember', 'correct', 'forget', 'list', 'clarify'].includes(r.readPlan.memory)
    ) {
      await this.memoryRequest(r, r.readPlan);
      return;
    }
    if (r.readPlan?.deny.includes('works') && r.task.work_id)
      throw new BotError('此輪未授權讀取作品，請先確認範圍。');
    const work = r.task.work_id ? this.work(r) : null;
    if (local && (intent === 'check' || intent === 'watch')) {
      if (!work) {
        this.end(r, 'succeeded', '請先選擇要處理的作品，再把需求傳給我。');
        return;
      }
      r.watch = intent === 'watch';
      r.targets = [...local.platforms];
      r.phase = 'check';
      if (intent === 'check' && r.deadline) {
        const delay = Date.parse(r.deadline) - Date.now();
        if (delay <= 0) throw new BotError('檢查時間已過，請指定新的時間。');
        r.task.next_run_at = r.deadline;
        r.task.status = 'waiting';
        r.task.reply =
          '我會在 Mac 當地時間 ' +
          new Date(r.deadline).toLocaleString('zh-TW') +
          ' 檢查《' +
          work.title +
          '》的最新版本。';
        add(r, '發布檢查', '', 'waiting');
        this.save(r, delay);
        return;
      }
      this.save(r);
      return;
    }
    const turn: Turn = {
      ...r.input,
      work_id: r.task.work_id ?? undefined,
      ref: r.task.id,
      channel: r.input.channel ?? 'bot',
    };
    const {
      notes,
      used,
      plan: readPlan,
    } = await this.deps.memory.pipeline.context(turn, r.readPlan);
    r.readPlan = readPlan;
    const documents = await searchKnowledge(
      this.deps.works,
      this.deps.assets,
      readPlan?.documents ?? null,
      r.input.project_id,
      this.deps.memory.pipeline.model,
    );
    for (const { id, title, revision, kind } of documents) used.push({ id, title, revision, kind });
    const history =
      !readPlan?.history ||
      readPlan.deny.includes('works') ||
      readPlan.deny.includes('assets') ||
      readPlan.deny.includes('memory')
        ? []
        : this.list({
            before: r.task.seq,
            limit: 6,
            channel: r.input.channel,
            session_id: r.input.session_id,
          }).items.filter(
            (t) =>
              this.deps.memory.historyAllowed(t.id, turn) &&
              (t.status === 'succeeded' || t.status === 'waiting') &&
              (!t.work_id || t.work_id === r.task.work_id),
          );
    const input = instruction(
      r.input,
      work,
      readPlan?.history === false ? [] : history,
      notes,
      documents,
    );
    this.db.transaction(() => {
      const latest = unpack(this.row(r.task.id));
      if (latest.phase !== 'start' || latest.job !== null) return;
      const { job } = ai.submit(
        {
          action: 'conversation',
          provider: this.provider(r),
          model: r.input.model,
          work_id: work?.id,
          source_revision: work?.current_revision_id,
          input,
        },
        { maxAttempts: 1 },
      );
      this.deps.memory.track(r.task.id, used, job.id);
      r.phase = 'model';
      r.job = job.id;
      add(
        r,
        translate({ interface_language: r.input.interface_language })(
          '處理交辦',
          '处理交办',
          'Process request',
        ),
        job.model,
        'running',
      );
      this.save(r, 300);
    })();
  }
  private recentHistory(r: Run): BotTask[] {
    const turn = this.turn(r);
    return this.list({
      before: r.task.seq,
      limit: 6,
      channel: r.input.channel,
      session_id: r.input.session_id,
    }).items.filter(
      (item) =>
        this.deps.memory.historyAllowed(item.id, turn) &&
        (item.status === 'succeeded' || item.status === 'waiting') &&
        (!item.work_id || item.work_id === r.task.work_id),
    );
  }
  private async voiceReminderReply(
    r: Run,
    outcome: { reply: string; action: string },
  ): Promise<string> {
    const lang = language(r.input);
    const voiced = await this.deps.ai.completeEphemeralText(
      this.provider(r),
      r.input.model,
      {
        system:
          'You are a warm, thoughtful personal assistant. Reply briefly in 1-2 natural, human-like sentences confirming the reminder action that was just completed. Match the requested language. Never output JSON, markdown code fences, field names, timezones like Asia/Shanghai or UTC, or technical status labels.',
        prompt: JSON.stringify({
          user_message: r.task.text,
          action: outcome.action,
          completed_summary: outcome.reply,
          language: lang,
        }),
        max_output_tokens: 180,
      },
      5000,
    );
    if (!voiced) return outcome.reply;
    const clean = voiced.trim();
    if (
      !clean ||
      clean.length > 300 ||
      clean.startsWith('{') ||
      clean.startsWith('[') ||
      clean.startsWith('```') ||
      /\b(?:Asia\/|America\/|Europe\/|UTC|GMT|reminder_create|reminder_update|reminder_cancel|reminder_resume|authorized)\b/u.test(
        clean,
      )
    ) {
      return outcome.reply;
    }
    return clean;
  }
  private async apply(r: Run, job: AiJobRecord) {
    const result = DecisionSchema.safeParse(job.result?.json);
    if (!result.success) throw new BotError('模型回傳的工作內容不完整，未寫入作品。');
    const plan = result.data;
    if (!this.deps.memory.canSend(job.id)) throw new BotError('內容或記憶已變更，請重新交辦。');
    if (r.input.channel && plan.action !== 'answer')
      throw new BotError('首頁討論不會直接修改作品。');
    if (r.readPlan?.deny.includes('works') && plan.action.startsWith('works_'))
      throw new BotError('此輪未授權查詢作品。');
    if (
      plan.action.startsWith('memory_') &&
      (r.readPlan?.deny.includes('memory') ||
        r.readPlan?.memory === 'clarify' ||
        (this.deps.memory.pipeline.model && !r.readPlan))
    )
      throw new BotError('無法確認本次記憶操作的範圍，請重新指定。');
    if (plan.action === 'answer' || plan.action === 'rewrite' || plan.action === 'draft') {
      await this.deps.memory.pipeline.attribute(r.task.id, plan.markdown || plan.reply);
      if (this.suspended() || unpack(this.row(r.task.id)).task.status === 'cancelled') return;
      if (!this.deps.memory.canSend(job.id)) throw new BotError('內容或記憶已變更，請重新交辦。');
    }
    const history =
      !r.input.channel && r.readPlan?.history && !r.readPlan.deny.length
        ? this.recentHistory(r)
        : [];
    const lastTurn = history.at(-1);
    const recoveredTimeFollowUp =
      !r.input.channel &&
      plan.action === 'answer' &&
      lastTurn !== undefined &&
      isTimeFollowUpQuestion(lastTurn.reply) &&
      parseSpokenClock(r.task.text) !== null;
    const recoveredModifyFollowUp =
      !r.input.channel &&
      plan.action === 'answer' &&
      lastTurn !== undefined &&
      (lastTurn.reminder_scheduled === true || lastTurn.origin === 'proactive_reminder') &&
      isFollowUpModifyIntent(r.task.text) &&
      (parseSpokenClock(r.task.text) !== null || parseMinuteOnlyClock(r.task.text) !== null);
    const action = recoveredTimeFollowUp
      ? 'reminder_create'
      : recoveredModifyFollowUp
        ? 'reminder_update'
        : plan.action;
    this.deps.memory.finishHistory(r.task.id, action);
    const step = r.task.steps.at(-1);
    if (step) step.status = 'succeeded';
    const t = translate(r.input);
    switch (action) {
      case 'works_count':
      case 'works_search':
      case 'works_open': {
        const result = library(this.deps.works, this.deps.projects, r.input, plan);
        r.task.results = result.results;
        add(r, t('查詢作品庫', '查询作品库', 'Search library'));
        this.end(r, 'succeeded', result.reply);
        return;
      }
      case 'reminder_create':
      case 'reminder_update':
      case 'reminder_cancel':
      case 'reminder_resume':
      case 'reminder_list': {
        const actor = this.principal(r);
        const zone = r.input.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
        const outcome = this.db
          .transaction(() =>
            executeReminder(
              this.deps.reminders,
              actor,
              { ...plan, action },
              language(r.input),
              zone,
              { rawText: r.task.text, history },
            ),
          )
          .immediate();
        if (outcome.scheduled) {
          r.task.reminder_scheduled = true;
        }
        if (outcome.mutated) noteEffect(r, 'reminder');
        const finalReply = outcome.mutated
          ? await this.voiceReminderReply(r, outcome)
          : outcome.reply;
        if (this.suspended() || unpack(this.row(r.task.id)).task.status === 'cancelled') return;
        add(r, t('設定提醒', '设置提醒', 'Manage reminder'));
        this.end(r, 'succeeded', finalReply);
        return;
      }
      case 'memory_list':
      case 'memory_remember':
      case 'memory_correct':
      case 'memory_forget': {
        const project = this.deps.projects
          .list()
          .find((p) => p.id === r.input.project_id && !p.archived);
        if (plan.project && (!project || fold(project.name) !== fold(plan.project))) {
          this.end(
            r,
            'succeeded',
            t('請先選擇對應項目。', '请先选择对应项目。', 'Select the matching project first.'),
          );
          return;
        }
        const result = await planMemory(
          this.deps.memory,
          this.turn(r),
          r.input,
          plan,
          job.id,
          r.readPlan,
        );
        if (!this.deps.memory.canSend(job.id)) throw new BotError('記憶有變動，請重試。');
        if (result.pending) {
          const scope = [project?.name, r.task.work_title].filter(Boolean).join(' · ');
          if (scope) result.reply = scope + '\n' + result.reply;
        }
        add(r, t('核對記憶', '核对记忆', 'Review memories'));
        this.propose(r, result.reply, result.pending);
        return;
      }
    }
    if (!permitted(r.task.text, plan))
      throw new BotError(
        '回覆中的操作與這次交辦不符，沒有寫入。請明確說明要起草、改寫、準備平台資料或持續追蹤。',
      );
    this.deps.memory.finishBotSource(r.task.id, true);
    if (plan.action === 'answer') {
      if (!plan.reply.trim()) throw new BotError('沒有收到可用的回覆，請再試一次。');
      this.end(r, 'succeeded', plan.reply);
      return;
    }
    const create = plan.action === 'draft';
    const write = create || plan.action === 'rewrite';
    if (write && !plan.markdown.trim())
      throw new BotError('模型沒有產生可保存的正文，沒有改動原稿。');
    const work = create ? null : this.work(r);
    if (write && work && work.type !== 'article')
      throw new BotError('圖文及影片作品請使用作品助手修改描述，以保留媒體內容。');
    if (write && work) {
      const before = work.markdown.match(/!\[[^\]\n]*\]\([^)]+\)/gu) ?? [];
      if (before.some((image) => !plan.markdown.includes(image)))
        throw new BotError('改寫未保留原有圖片，沒有覆蓋原稿。');
    }
    r.watch = plan.action === 'watch' || plan.watch;
    r.targets = plan.platforms.length ? [...new Set(plan.platforms)] : [...PlatformSchema.options];
    const prepare = plan.action === 'prepare' || plan.prepare;
    if (action === 'check' && !prepare && !r.watch && r.deadline && work) {
      const delay = Date.parse(r.deadline) - Date.now();
      if (delay <= 0) throw new BotError('檢查時間已過，請指定新的時間。');
      r.job = null;
      r.phase = 'check';
      r.task.status = 'waiting';
      r.task.next_run_at = r.deadline;
      r.task.reply =
        '預定檢查《' +
        work.title +
        '》 · ' +
        new Date(r.deadline).toLocaleString(language(r.input));
      add(r, '發布檢查', '', 'waiting');
      this.save(r, delay);
      return;
    }
    const advance = () => {
      r.job = null;
      if (prepare) {
        r.remaining = [...r.targets];
        r.phase = 'extract';
      } else if (r.watch || !write) r.phase = 'check';
      else {
        this.end(r, 'succeeded', r.task.reply);
        return;
      }
      this.save(r);
    };
    if (!write) {
      advance();
      return;
    }
    const title = plan.title.trim();
    const accept = (id: string, base: string) => {
      this.deps.works.acceptAi(id, base, {
        markdown: plan.markdown,
        aiJobId: job.id,
        ...(title && (create || /標題|标题|題目|题目|title/iu.test(r.task.text)) ? { title } : {}),
        onAccepted: (revision) => {
          this.deps.ai.markAccepted(job.id, revision);
          const confirmed = this.deps.works.get(id);
          if (confirmed.current_revision_id !== revision || confirmed.markdown !== plan.markdown)
            throw new BotError('無法確認寫入的版本，請核對作品。');
          r.task.work_id = id;
          r.task.work_title = confirmed.title;
          r.revision = revision;
          r.receipt = {
            result_code: create ? 'draft_created' : 'draft_rewritten',
            entity_id: confirmed.id,
            revision,
          };
          r.task.reply =
            (create ? '已建立' : '已更新') + '《' + confirmed.title + '》。可在作品歷史復原。';
          add(r, create ? '建立原稿' : '改寫原稿', confirmed.title);
          advance();
        },
      });
    };
    if (create) {
      if (!title) throw new BotError('新稿缺少標題，未建立作品。');
      this.deps.works.create({ title, type: 'article' }, { onCreated: accept });
    } else if (work) accept(work.id, work.current_revision_id);
    else throw new BotError('請先選擇作品。');
  }
  private extracted(r: Run, job: AiJobRecord) {
    this.work(r);
    const result = ExtractPublishDataResultSchema.safeParse(job.result?.json);
    if (!result.success || result.data.platform !== r.remaining[0])
      throw new BotError('無法確認平台資料，請打開作品核對。');
    const fields = result.data.fields;
    const step = r.task.steps.at(-1);
    const failed = fields.filter(
      (f) => f.status === 'failed' || f.status === 'pending' || f.status === 'running',
    );
    if (step) {
      step.status = failed.length ? 'failed' : 'succeeded';
      const labels = { title: '標題', tags: '標籤', summary: '摘要', cover: '封面' };
      step.detail =
        '已填 ' +
        String(fields.filter((f) => f.status === 'written').length) +
        ' 項' +
        (failed.length ? '，未完成 ' + failed.map((f) => labels[f.field]).join('、') : '');
    }
    r.job = null;
    r.remaining.shift();
    this.save(r);
  }
  private async check(r: Run) {
    const work = this.work(r);
    const accounts = this.deps.accounts();
    const views = this.deps.variants;
    const versions = r.targets.map((p) => views.currentRevision(work.id, p));
    const results = await Promise.all(r.targets.map((p) => views.checklist(work.id, p, accounts)));
    if (
      this.stopped ||
      this.deps.restoring() ||
      unpack(this.row(r.task.id)).task.status === 'cancelled'
    )
      return;
    this.principal(r);
    if (
      this.work(r).current_revision_id !== work.current_revision_id ||
      r.targets.some((p, i) => views.currentRevision(work.id, p) !== versions[i])
    ) {
      this.save(r, 500);
      return;
    }
    r.task.work_title = work.title;
    r.revision = work.current_revision_id;
    r.receipt ??= { result_code: 'publication_checked', entity_id: work.id, revision: r.revision };
    const blocking = results.reduce((sum, x) => sum + x.counts.blocking, 0);
    const first = r.task.steps.find((s) => s.label === '建立原稿' || s.label === '改寫原稿');
    const summary = results.map(describeCheck).join('\n');
    const step = r.task.steps.find((s) => s.label === '發布檢查');
    if (step) step.status = 'succeeded';
    else add(r, '發布檢查');
    const partial = r.task.steps.some((s) => s.status === 'failed');
    const heading =
      (first ? first.label + '已完成。' : '') +
      '《' +
      work.title +
      '》' +
      (blocking ? '有 ' + String(blocking) + ' 項阻擋。' : '目前沒有阻擋項目。') +
      '未對外傳送。';
    const reply = heading + '\n' + summary;
    if (partial) {
      this.end(r, 'failed', '部分欄位未完成，已保留成功的修改。\n' + reply);
      return;
    }
    if (!r.watch || !blocking) {
      this.end(r, 'succeeded', reply);
      return;
    }
    const until = r.deadline ? Date.parse(r.deadline) : Infinity;
    if (until <= Date.now()) {
      this.end(r, 'failed', '已到指定時間，仍有待處理事項。\n' + reply);
      return;
    }
    const delay = Math.min(60000, until - Date.now());
    r.task.next_run_at = new Date(Date.now() + delay).toISOString();
    r.task.status = 'waiting';
    r.task.reply =
      reply +
      '\n我會在作品變更後重新檢查，並每分鐘核對一次。' +
      (r.deadline ? '追蹤至 ' + new Date(r.deadline).toLocaleString('zh-TW') + '。' : '');
    const current = r.task.steps.at(-1);
    if (current) current.status = 'waiting';
    this.save(r, delay);
  }
}
