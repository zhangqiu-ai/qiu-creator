import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  BotSendRequestSchema,
  BotTaskSchema,
  type AiJobRecord,
  type BotBriefSettings,
  type BotCard,
  type BotChange,
  type BotJoinRequest,
  type BotMessagePart,
  type BotMessageRemoval,
  type BotPage,
  type BotResolve,
  type BotRetryRequestSchema,
  type BotSchedule,
  type BotScheduleList,
  type BotSendRequest,
  type BotSideEffect,
  type BotStep,
  type BotStreamEvent,
  type BotTask,
  type BotUndoRequestSchema,
  type PatchBotBriefRequest,
  type PatchBotScheduleRequest,
} from '@qiu-creator/contracts';
import { parseWorkSource } from '@qiu-creator/domain';
import type { z } from 'zod';
import type { AiChatAnswer } from '../ai/ai-service.js';
import { outputLimit } from '../ai/provider.js';
import type { Ceiling } from '../ai/spending.js';
import { runAs } from '../auth/actor-context.js';
import { ALL_SCOPES, type Principal, type TokenService } from '../auth/token-service.js';
import { notFound, ServiceError } from '../errors.js';
import type { ChangeFeed } from '../events/change-feed.js';
import { reportedMemories } from '../memory/prompt.js';
import type { Turn } from '../memory/service.js';
import { isTypedWork } from '../works/typed-media.js';
import { bare } from './agent/authorize.js';
import { editCard, fitting, picked } from './agent/cards.js';
import { platformName, rowOf, rowsOf } from './agent/find.js';
import { chatTools, opening } from './agent/instructions.js';
import { ANSWER, LOOK_ANSWER, LOOK_THINKING, MAX_STEPS, turnLimit } from './agent/limit.js';
import { ABOUT } from './agent/snapshot.js';
import { parted, suggestions, visible } from './agent/reply.js';
import { aroundQuotes, explained, phrase, wording } from './agent/script.js';
import { THINKING, writes, type Thinking } from './agent/thinking.js';
import {
  FRESH,
  unpack,
  type CallRecord,
  type ChangeRecord,
  type ProposalRecord,
  type Row,
  type Run,
  type State,
} from './agent/state.js';
import { clockOf } from './agent/time.js';
import {
  problem,
  ToolError,
  type Done,
  type Proposal,
  type Say,
  type Services,
  type Tool,
  type ToolContext,
  type ToolOutcome,
  type Watch,
} from './agent/tool.js';
import { permission } from './agent/permission.js';
import { HOME_TOOLS, TOOLS } from './agent/tools.js';
import { reverse, reversible } from './agent/undo.js';
import { claimsChange, contradictsWrite, Failure, failureOf, failureText } from './agent/words.js';
import { ORDER_TOOLS } from './agent/write-tools.js';
import { LoopxController } from './loopx.js';
import {
  BriefScheduleService,
  estimateScheduleMaxCostUsd,
  formatScheduleWhen,
} from './brief-schedules.js';
import { deadline, describeCheck, offlineCommand } from './offline.js';
import { confirmReminder, isPast, tooLate } from './reminder-tools.js';
import { confirmMemory, language, translate, type Pending, type PendingCall } from './tools.js';

type RetryInput = z.output<typeof BotRetryRequestSchema>;
type UndoInput = z.output<typeof BotUndoRequestSchema>;

interface Dependencies extends Omit<Services, 'briefSchedules'> {
  tokens: TokenService;
  feed: ChangeFeed;
  home: string;
  restoring: () => boolean;
  /** How long the model thinks; THINKING when not given. */
  thinking?: Thinking;
  briefSchedules?: BriefScheduleService;
}

/** Calls the model can make in one attempt. */
const MAX_CALLS = 20;
/** Earlier turns a request starts with. */
const HISTORY = 6;
/** How long a confirmation card can be answered. */
const CONFIRM_MS = 20 * 60_000;
const WATCH_MS = 60_000;
/** Fallback: the end of a job wakes its turn at once. */
const POLL_MS = 1000;
/** Characters of one stored step; the limit of a job's input is 500,000. */
const STEP_CHARS = 400_000;

/** The turn was stopped or started again meanwhile: what is at hand is void. */
class Superseded extends Error {}

const sha = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
function taskDigest(task: BotTask) {
  return createHash('sha256').update(JSON.stringify(task)).digest('hex');
}
const CONFLICT = (why: string, details?: Record<string, unknown>) =>
  new ServiceError(409, 'revision_conflict', why, details);

/** Told from other calls by what it does, not by the words that ask for it. */
function keyOf(name: string, input: unknown): string {
  if (typeof input !== 'object' || input === null) return sha([name, input]);
  const entries = Object.entries(input)
    .filter(([k]) => k !== 'author_words' && k !== 'author_wants')
    .sort(([a], [b]) => a.localeCompare(b));
  return sha([name, entries]);
}

/** Nothing of the request stays but what was done. */
function forget(r: State): void {
  delete r.opening;
  r.log = [];
  r.calls = [];
  r.results = [];
  r.seen = {};
  r.memories = [];
  r.read = [];
}

/** Takes over what is stored now, for everyone who holds `r`. */
function adopt(r: Run, stored: Run): void {
  for (const key of Object.keys(r)) if (!(key in stored)) Reflect.deleteProperty(r, key);
  Object.assign(r, stored);
}

const WRITE_STEPS = new Set(['建立原稿', '改寫原稿']);
const EFFECT: Partial<Record<BotChange['what'], BotSideEffect>> = {
  reminder: 'reminder',
  memory: 'memory',
};
function effectsOf(r: State): BotSideEffect[] {
  const found = new Set<BotSideEffect>(r.effects ?? []);
  if (r.task.reminder_scheduled === true) found.add('reminder');
  // Turns from before QC-285 only have their steps.
  for (const step of r.task.steps)
    if (
      step.status === 'succeeded' &&
      (WRITE_STEPS.has(step.label) || /^準備.+資料$/u.test(step.label))
    )
      found.add('work');
  return (['reminder', 'memory', 'work'] as const).filter((e) => found.has(e));
}
function noteEffect(r: State, effect: BotSideEffect) {
  if (!(r.effects ?? []).includes(effect)) r.effects = [...(r.effects ?? []), effect];
}

interface Live {
  id: string;
  attempt: number;
  prefix: string;
  /** Everything written so far. */
  written: string;
  /** What of it is for the author (reply.ts). */
  text: string;
}

/**
 * The creator Bot: one durable journal for the author and paired devices.
 *
 * A turn is a loop (QC-285): the model answers, or calls tools; the Mac checks
 * and runs them, and asks again with what they gave. Every step is stored
 * before the next one starts, a change together with the record that it was
 * made, so a restart goes on where it was and does nothing twice. No client
 * session owns a worker or a timer.
 */
export class BotService {
  private readonly db: Dependencies['db'];
  private readonly loopx: LoopxController;
  readonly briefSchedules: BriefScheduleService;
  private timer?: NodeJS.Timeout;
  private proactiveTimer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private nudged = false;
  private stopped = true;
  private unsubscribe?: () => void;
  private readonly emitter = new EventEmitter();
  /** The words being written, by AI job. The end of the job stores them. */
  private readonly live = new Map<string, Live>();
  private readonly dirty = new Set<string>();

  constructor(private readonly deps: Dependencies) {
    this.db = deps.db;
    this.loopx = new LoopxController(deps.home);
    this.briefSchedules =
      deps.briefSchedules ??
      new BriefScheduleService({
        db: deps.db,
        works: deps.works,
        projects: deps.projects,
        variants: deps.variants,
        ai: deps.ai,
        feed: deps.feed,
      });
    this.emitter.setMaxListeners(0);
    deps.ai.chatWatcher = {
      started: (job) => {
        this.writing(job);
      },
      text: (job, delta) => {
        const live = this.live.get(job);
        if (!live) return;
        live.written += delta;
        const text = visible(live.written);
        const more = text.slice(live.text.length);
        if (more === '') return;
        const offset = live.prefix.length + live.text.length;
        live.text = text;
        this.emit({ type: 'delta', task_id: live.id, attempt: live.attempt, offset, text: more });
      },
      toolStarted: (job) => {
        // What is said before a tool is not the answer.
        this.unsay(job);
      },
    };
  }

  // ---- Following a reply -----------------------------------------------------------

  /** Live events for the SSE stream (`bot.stream`). */
  subscribe(listener: (event: BotStreamEvent) => void): () => void {
    this.emitter.on('stream', listener);
    return () => this.emitter.off('stream', listener);
  }
  private emit(event: BotStreamEvent) {
    this.emitter.emit('stream', event);
  }
  private writing(job: string) {
    if (this.live.has(job)) {
      this.unsay(job);
      return;
    }
    const row = this.db.prepare<[string], Row>('SELECT * FROM bot_tasks WHERE job_id=?').get(job);
    if (!row) return;
    const r = unpack(row);
    if (r.phase !== 'model') return;
    this.flush();
    this.live.set(job, {
      id: r.task.id,
      attempt: r.task.attempt ?? 1,
      prefix: r.prefix ?? '',
      written: '',
      text: '',
    });
  }
  private unsay(job: string) {
    const live = this.live.get(job);
    if (!live) return;
    live.written = '';
    if (live.text === '') return;
    live.text = '';
    this.emit({ type: 'replace', task_id: live.id, attempt: live.attempt, text: live.prefix });
  }
  /** Tells followers about the turn as it is once the current work is stored. */
  private changed(id: string) {
    if (this.dirty.size === 0)
      setImmediate(() => {
        this.flush();
      });
    this.dirty.add(id);
  }
  private flush() {
    const ids = [...this.dirty];
    this.dirty.clear();
    if (!this.db.open || this.emitter.listenerCount('stream') === 0) return;
    for (const id of ids) {
      const row = this.db.prepare<[string], Row>('SELECT * FROM bot_tasks WHERE id=?').get(id);
      if (!row) continue;
      const task = this.view(row);
      this.emit({ type: 'task', task_id: id, attempt: task.attempt ?? 1, task });
    }
  }

  // ---- Reading -----------------------------------------------------------------------

  private engine(): BotTask['engine'] {
    return this.loopx.available() ? 'loopx' : 'local';
  }
  private present(task: BotTask): BotTask {
    // A work it changed, or tried to, has its card: it is no source of the reply.
    const changed = new Set(
      task.cards?.flatMap((c) =>
        (c.kind === 'edit' || c.kind === 'done') && c.work !== null ? [c.work.id] : [],
      ),
    );
    const memory_used = this.deps.memory
      .used(task.id)
      .filter((use) => use.kind !== 'work' || !changed.has(use.id));
    return BotTaskSchema.parse({ ...task, memory_used });
  }
  /** The task as the history shows it: recalled or deleted parts are emptied. */
  private view(row: Row): BotTask {
    const r = unpack(row);
    const task = this.present(r.task);
    const live = row.job_id === null ? undefined : this.live.get(row.job_id);
    if (live && this.inProgress(r)) task.reply = live.prefix + live.text;
    const open = this.inProgress(r);
    const records = new Map(
      [
        ...r.changes.map((c) => ({ ...c, id: c.change.id })),
        ...r.proposals.flatMap((p) =>
          p.card.change === null ? [] : [{ undo: p.undo, again: undefined, id: p.card.change.id }],
        ),
      ].map((c) => [c.id, c]),
    );
    const now = (change: BotChange): BotChange => {
      const record = records.get(change.id);
      return {
        ...change,
        can_undo: this.canReverse(r, record?.undo, change.state),
        can_retry: !open && change.state === 'failed' && record?.again !== undefined,
      };
    };
    const { memory } = this.deps;
    task.cards = task.cards?.flatMap((card): BotCard[] => {
      switch (card.kind) {
        case 'edit':
          return [{ ...card, change: now(card.change) }];
        case 'done':
          return [{ ...card, steps: card.steps.map(now) }];
        case 'confirmation': {
          const about = r.proposals.find((p) => p.card.id === card.id);
          // A forgotten memory is not kept in what was said about it.
          const gone = about?.memory !== undefined && memory.revision(about.memory) === null;
          return [
            {
              ...card,
              subject: gone ? null : card.subject,
              change: card.change === null ? null : now(card.change),
            },
          ];
        }
        case 'memories': {
          const items = card.items.filter((i) => memory.revision(i.id) !== null);
          return items.length === 0 ? [] : [{ ...card, items }];
        }
        default:
          return [card];
      }
    });
    if (task.attempt !== undefined) {
      const ended = r.phase === 'done' || r.phase === 'settle';
      task.retry = {
        can_retry: ended && (task.status === 'failed' || task.cut_at != null),
        target_changed: ended && this.targetChanged(r) !== null,
      };
      task.memory_sent = memory.sentUses(task.id);
      const omitted = memory.omitted(task.id);
      if (omitted > 0) task.memory_omitted = omitted;
      const unmet = memory.unmet(task.id);
      if (unmet.length > 0) task.memory_unmet = unmet;
    }
    if (row.text_recalled_at) {
      task.text = '';
      delete task.joined;
      task.text_recalled_at = row.text_recalled_at;
    }
    if (row.reply_deleted_at) {
      task.reply = '';
      task.reply_deleted_at = row.reply_deleted_at;
      delete task.confirmation;
      delete task.results;
      delete task.memory_used;
      delete task.memory_sent;
      delete task.memory_omitted;
      delete task.memory_unmet;
      delete task.cards;
      delete task.next;
      delete task.range;
      delete task.details;
    }
    if (row.text_recalled_at || row.reply_deleted_at)
      task.retry = { can_retry: false, target_changed: false };
    return task;
  }
  private canReverse(r: Run, undo: ChangeRecord['undo'], state: BotChange['state']): boolean {
    if (undo === undefined || (state !== 'done' && state !== 'undone')) return false;
    try {
      return reversible(
        undo,
        state === 'undone',
        { ...this.deps, briefSchedules: this.briefSchedules },
        this.principal(r),
      );
    } catch {
      return false;
    }
  }
  /** The work's revision now, when it is not the one the turn knew. */
  private targetChanged(r: Run): string | null {
    if (r.task.work_id === null || r.revision === null) return null;
    const work = this.db
      .prepare<[string], { revision: string }>(
        'SELECT current_revision_id revision FROM works WHERE id=? AND deleted_at IS NULL',
      )
      .get(r.task.work_id);
    return work === undefined || work.revision === r.revision ? null : work.revision;
  }
  get(id: string): BotTask {
    return this.view(this.row(id));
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

  // ---- Daily Brief & Paid Scheduled Work (QC-288) ------------------------------------

  getBrief(): BotBriefSettings {
    return this.briefSchedules.getBrief();
  }

  patchBrief(input: PatchBotBriefRequest): BotBriefSettings {
    return this.briefSchedules.patchBrief(input);
  }

  listSchedules(): BotScheduleList {
    return { items: this.briefSchedules.listSchedules() };
  }

  patchSchedule(id: string, input: PatchBotScheduleRequest): BotSchedule {
    return this.briefSchedules.patchSchedule(id, input);
  }

  deleteSchedule(id: string): BotSchedule {
    return this.briefSchedules.deleteSchedule(id);
  }

  restoreSchedule(id: string): BotSchedule {
    return this.briefSchedules.restoreSchedule(id);
  }

  /** Trigger a paid scheduled work immediately (always read-only + approved budget ceiling). */
  runSchedule(
    id: string,
    actor: Principal = { id: 'owner', kind: 'owner', scopes: ALL_SCOPES },
  ): BotTask {
    requireAuthor(actor);
    const schedule = this.briefSchedules.getSchedule(id);
    return this.enqueueScheduledRun(schedule, actor);
  }

  private get services(): Services {
    return { ...this.deps, briefSchedules: this.briefSchedules };
  }

  /** Run zero-cost Daily Brief + due/missed schedule checks (no auto-catch-up on missed). */
  async tickProactive(
    nowMs = Date.now(),
    lang: 'zh-Hant' | 'zh-Hans' | 'en' = 'zh-Hant',
  ): Promise<void> {
    if (this.deps.restoring()) return;
    this.briefSchedules.tickSchedules(
      (schedule) => {
        this.enqueueScheduledRun(schedule, { id: 'owner', kind: 'owner', scopes: ALL_SCOPES });
      },
      (schedule) => {
        this.postMissedSchedule(schedule, lang);
      },
      nowMs,
    );
    const brief = await this.briefSchedules.evaluateDailyBrief(lang, true);
    if (brief !== null) {
      this.postDailyBrief(brief.reply, brief.card);
    }
  }

  private postDailyBrief(reply: string, card: BotCard): BotTask {
    const id = randomUUID();
    const now = new Date().toISOString();
    const input = BotSendRequestSchema.parse({
      text: 'daily_brief',
      idempotency_key: `brief-${id}`,
    });
    const state: State = {
      ...structuredClone(FRESH),
      phase: 'done',
      claimed: false,
      revision: null,
      task: {
        id,
        seq: 1,
        text: '',
        reply,
        status: 'succeeded',
        work_id: null,
        work_title: null,
        steps: [],
        cards: [card],
        created_at: now,
        updated_at: now,
        next_run_at: null,
        engine: 'local',
        origin: 'proactive_reminder',
      },
    };
    this.db
      .prepare(
        'INSERT INTO bot_tasks(id,actor,request_key,request,state,due_at) VALUES(?,?,?,?,?,NULL)',
      )
      .run(id, 'owner', `brief-${id}`, JSON.stringify(input), JSON.stringify(state));
    this.deps.feed.record('system', 'bot', 'bot.changed', { change: 'daily_brief', task_id: id });
    this.changed(id);
    return this.get(id);
  }

  private postMissedSchedule(schedule: BotSchedule, lang: 'zh-Hant' | 'zh-Hans' | 'en'): BotTask {
    const id = randomUUID();
    const now = new Date().toISOString();
    const when = formatScheduleWhen(schedule.days, schedule.time, lang).replace(
      /^(?:每週|每周|Every )/u,
      '',
    );
    const reply =
      lang === 'en'
        ? `Your Mac was off on ${when}, so this one was skipped`
        : lang === 'zh-Hans'
          ? `${when} Mac 没有开着，这次没做`
          : `${when} Mac 沒有開著，這次沒做`;
    const why =
      lang === 'en'
        ? 'Not run · Mac was off'
        : lang === 'zh-Hans'
          ? '没有执行 · Mac 没有开着'
          : '沒有執行 · Mac 沒有開著';
    const input = BotSendRequestSchema.parse({
      text: schedule.prompt,
      idempotency_key: `missed-${id}`,
      timezone: schedule.timezone,
      provider: schedule.provider,
      model: schedule.model,
    });
    const state: State = {
      ...structuredClone(FRESH),
      phase: 'done',
      claimed: false,
      revision: null,
      scheduleId: schedule.id,
      readOnly: true,
      budgetUsd: schedule.max_cost_usd,
      task: {
        id,
        seq: 1,
        text: '',
        reply,
        status: 'failed',
        work_id: null,
        work_title: null,
        steps: [],
        created_at: now,
        updated_at: now,
        next_run_at: null,
        engine: 'local',
        origin: 'proactive_reminder',
        schedule_id: schedule.id,
        error: { code: 'unavailable' },
        details: {
          provider: schedule.provider,
          model: schedule.model,
          rounds: 0,
          auto_retries: 0,
          duration_ms: 0,
          usage: null,
          cost_usd: 0,
          tools: [],
          error: why,
        },
      },
    };
    this.db
      .prepare(
        'INSERT INTO bot_tasks(id,actor,request_key,request,state,due_at) VALUES(?,?,?,?,?,NULL)',
      )
      .run(id, 'owner', `missed-${id}`, JSON.stringify(input), JSON.stringify(state));
    this.deps.feed.record('system', 'bot', 'bot.changed', {
      change: 'schedule_missed',
      task_id: id,
    });
    this.changed(id);
    return this.get(id);
  }

  private enqueueScheduledRun(schedule: BotSchedule, actor: Principal): BotTask {
    const id = randomUUID();
    const now = new Date().toISOString();
    const key = `sched-${schedule.id}-${id}`;
    const body = BotSendRequestSchema.parse({
      text: schedule.prompt,
      idempotency_key: key,
      timezone: schedule.timezone,
      provider: schedule.provider,
      model: schedule.model,
    });
    const state: State = {
      ...structuredClone(FRESH),
      phase: 'start',
      claimed: false,
      revision: null,
      readOnly: true,
      budgetUsd: schedule.max_cost_usd,
      scheduleId: schedule.id,
      task: {
        id,
        seq: 1,
        attempt: 1,
        started_at: now,
        text: schedule.name,
        reply: '',
        status: 'queued',
        work_id: null,
        work_title: null,
        steps: [],
        created_at: now,
        updated_at: now,
        next_run_at: null,
        engine: 'local',
        origin: 'proactive_reminder',
        schedule_id: schedule.id,
      },
    };
    this.db
      .prepare(
        'INSERT INTO bot_tasks(id,actor,request_key,request,state,due_at) VALUES(?,?,?,?,?,?)',
      )
      .run(id, actor.id, key, JSON.stringify(body), JSON.stringify(state), now);
    this.changed(id);
    this.wake(0);
    return this.get(id);
  }

  // ---- The author's actions ----------------------------------------------------------

  send(input: BotSendRequest, principal: Principal) {
    const body = BotSendRequestSchema.parse(input);
    const json = JSON.stringify(body);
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
    let workId = body.work_id;
    let revision = body.base_revision;
    if (
      !body.channel &&
      body.memory_mode !== 'off' &&
      !workId &&
      /(這篇|这篇|這一篇|这一篇|剛才那篇|刚才那篇|再短|再精簡|再精简|接著寫|接着写|上篇|那篇|這份|这份|this article|that draft|\bit\b)/iu.test(
        body.text,
      )
    ) {
      const last = this.list({ limit: 1 }).items[0];
      if (
        last?.work_id &&
        this.deps.memory.historyAllowed(last.id, { ...body, work_id: last.work_id }) &&
        (last.status === 'succeeded' || last.status === 'waiting')
      ) {
        workId = last.work_id;
        revision = unpack(this.row(last.id)).revision ?? undefined;
      }
    }
    const work = workId ? this.deps.works.get(workId) : null;
    if (work) {
      this.deps.works.requireActive(work.id);
      if (revision && revision !== work.current_revision_id)
        throw CONFLICT('The selected work changed', {
          current_revision: work.current_revision_id,
        });
    }
    const now = new Date().toISOString();
    const id = randomUUID();
    const state: State = {
      ...structuredClone(FRESH),
      task: {
        id,
        seq: 0,
        text: body.text,
        reply: '',
        status: 'queued',
        work_id: work?.id ?? null,
        work_title: work?.title ?? null,
        steps: [],
        created_at: now,
        updated_at: now,
        next_run_at: null,
        engine: this.engine(),
        attempt: 1,
        started_at: now,
      },
      phase: 'start',
      claimed: false,
      revision: work?.current_revision_id ?? null,
      ...(work ? { sentWork: work.id } : {}),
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
      const reply = body.channel ? this.deps.memory.command(turn) : null;
      if (reply) {
        state.phase = 'done';
        state.task.status = 'succeeded';
        state.task.reply = reply;
        state.task.engine = 'local';
      }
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
          reply ? null : now,
        );
      state.task.seq = Number(result.lastInsertRowid);
    })();
    this.changed(id);
    this.wake(0);
    return { task: this.get(id), replayed: false };
  }

  resolve(id: string, input: BotResolve, actor: Principal) {
    requireAuthor(actor);
    this.db.transaction(() => {
      const r = unpack(this.row(id));
      const p = r.proposals.find((x) => x.card.id === input.confirmation_id);
      if (p?.approved === input.approve) return;
      if (
        p === undefined ||
        p.card.state !== 'pending' ||
        p.pending === undefined ||
        Date.parse(p.card.expires_at) <= Date.now()
      )
        throw CONFLICT('Confirmation expired or replaced');
      const original = this.principal(r);
      p.approved = input.approve;
      if (!input.approve) this.closeCard(r, p, 'cancelled');
      else if (p.pending.kind === 'reminder' && isPast(p.pending.data)) {
        const why = tooLate(said(r));
        this.notDone(r, p, why, why, why);
      } else if (
        p.pending.kind === 'call' ||
        // Takes back what the model is being sent: done once it has answered.
        (r.phase !== 'wait' && p.pending.kind === 'memory' && p.pending.data.op !== 'remember')
      ) {
        this.requireReusable(r);
        p.card.state = 'confirmed';
        p.card.outcome = said(r)('好，這就做', '好，这就做', 'On it');
        r.queue.push(p.card.id);
      } else this.approve(r, p.card.id, p.pending, original, input.schedule_override);
      this.settleWait(r);
    })();
    this.wake(0);
    return this.get(id);
  }
  /** A card stands on its own: what another one of this turn changed is not in its way. */
  private requireReusable(r: Run) {
    const own = r.proposals.flatMap((p) =>
      p.card.state === 'confirmed' && p.memory !== undefined ? [p.memory] : [],
    );
    if (!this.deps.memory.canReuse(r.task.id, own))
      throw CONFLICT('Context changed since proposal');
  }
  /** The author said yes: do it, in their name and as it was proposed. */
  private approve(
    r: Run,
    card: string,
    pending: Exclude<Pending, { kind: 'call' }>,
    actor: Principal,
    scheduleOverride?: BotResolve['schedule_override'],
  ) {
    const { memory, reminders } = this.deps;
    const t = said(r);
    this.requireReusable(r);
    let outcome: string;
    let undo: ProposalRecord['undo'];
    let about: string | undefined;
    let approvedSchedule: BotSchedule | undefined;
    if (pending.kind === 'reminder') {
      const on = () => reminders.list(actor).rules.filter((x) => x.authorized);
      const before = new Set(on().map((x) => x.id));
      confirmReminder(reminders, actor, pending.data, spoken(r.input));
      const rule = on().find((x) => !before.has(x.id));
      outcome = t('提醒已設定', '提醒已设置', 'Reminder set');
      if (rule) {
        undo = { kind: 'reminder', goal_id: rule.goal_id, before: null, after: rule.id };
        if (rule.channels.includes('mobile')) r.task.reminder_scheduled = true;
      }
    } else if (pending.kind === 'schedule') {
      const d = pending.data;
      const days = scheduleOverride?.days ?? d.days;
      const time = scheduleOverride?.time ?? d.time;
      const provider = scheduleOverride?.provider ?? d.provider;
      const model = scheduleOverride?.model ?? d.model;
      const maxCost =
        scheduleOverride?.model !== undefined ? estimateScheduleMaxCostUsd(model) : d.max_cost_usd;
      if (d.op === 'update' && d.schedule_id !== undefined) {
        approvedSchedule = this.briefSchedules.patchSchedule(d.schedule_id, {
          days,
          time,
          provider,
          model,
        });
        outcome = t('已更改', '已更改', 'Updated');
      } else {
        approvedSchedule = this.briefSchedules.createSchedule({
          name: d.name,
          prompt: d.prompt,
          days,
          time,
          timezone: d.timezone,
          provider,
          model,
          data_scope: d.data_scope,
          max_cost_usd: maxCost,
        });
        outcome = t('已安排', '已安排', 'Scheduled');
      }
    } else {
      const { data } = pending;
      // Withdrawing a memory clears it from the stored turns too, this one
      // included: go on from what is left there, or it would be written back.
      this.store(r);
      about = confirmMemory(memory, this.turn(r), data);
      adopt(r, unpack(this.row(r.task.id)));
      if (data.op !== 'remember') withoutMemory(r, data.id);
      outcome = {
        remember: t('記住了', '记住了', 'Remembered'),
        correct: t('已更正', '已更正', 'Corrected'),
        forget: t('已忘記', '已忘记', 'Forgotten'),
      }[data.op];
      const revision = memory.revision(about);
      if (data.op === 'remember' && revision !== null)
        undo = { kind: 'memory', id: about, revision };
    }
    const p = r.proposals.find((x) => x.card.id === card) ?? fail('the card is gone');
    delete p.pending;
    if (about !== undefined) p.memory = about;
    if (pending.kind === 'memory' && pending.data.op !== 'remember')
      p.card.subject = pending.data.op === 'correct' ? pending.data.content : null;
    if (approvedSchedule !== undefined) {
      const lang = spoken(r.input);
      p.card.when = formatScheduleWhen(approvedSchedule.days, approvedSchedule.time, lang);
      p.card.next_run_at = approvedSchedule.next_run_at;
      p.card.cost_max_usd = approvedSchedule.max_cost_usd;
    }
    noteEffect(r, pending.kind === 'schedule' ? 'reminder' : pending.kind);
    p.card.state = 'confirmed';
    p.card.outcome = outcome;
    if (undo) {
      p.undo = undo;
      p.card.change = {
        id: randomUUID(),
        what: pending.kind === 'schedule' ? 'reminder' : pending.kind,
        label: outcome,
        note: null,
        platform: null,
        state: 'done',
        can_undo: true,
        can_retry: false,
        from_revision: null,
        to_revision: null,
      };
    }
    step(r, outcome);
  }
  /** The next card the author said yes to; true when it needs the tools. */
  private next(r: Run): boolean {
    for (;;) {
      const id = r.queue.shift();
      if (id === undefined) return false;
      const p = r.proposals.find((x) => x.card.id === id);
      const pending = p?.pending;
      if (p === undefined || pending === undefined) continue;
      if (pending.kind !== 'call') {
        try {
          this.approve(r, id, pending, this.principal(r));
        } catch (e) {
          if (!(e instanceof ServiceError)) throw e;
          this.notDone(
            r,
            p,
            '記憶剛剛有更新，沒有做',
            '记忆刚刚有更新，没有做',
            'The memory just changed; nothing was done',
          );
        }
        continue;
      }
      delete p.pending;
      const { calls, base } = pending.data;
      r.calls = calls.map(({ name, input, from, fixed }): CallRecord => {
        r.count += 1;
        const ref = `r${String(r.count)}`;
        return {
          ref,
          call: { id: ref, name, input },
          from,
          state: 'todo',
          approved: id,
          ...(base === undefined ? {} : { base }),
          ...(fixed === undefined ? {} : { fixed }),
        };
      });
      r.phase = 'tools';
      r.task.status = 'running';
      return true;
    }
  }
  /** What a confirmed card did before it broke off or was stopped. */
  private didOf(r: Run, p: ProposalRecord): string {
    const did = r.calls.flatMap((c) => (c.approved === p.card.id ? (c.did ?? []) : []));
    const list = did.join(said(r)('、', '、', ', '));
    return list === ''
      ? ''
      : said(r)(
          `做了：${list}，可以撤銷。`,
          `做了：${list}，可以撤销。`,
          `Done, and can be undone: ${list}. `,
        );
  }
  private notDone(r: Run, p: ProposalRecord, ...why: Parameters<Say>) {
    p.card.state = 'failed';
    p.card.outcome = this.didOf(r, p) + said(r)(...why);
    delete p.pending;
    r.broken = true;
  }
  private closeCard(r: Run, p: ProposalRecord, state: 'cancelled' | 'expired' | 'replaced') {
    const t = said(r);
    p.card.state = state;
    p.card.outcome = {
      cancelled: t(
        '好，這次不做，什麼都沒動。',
        '好，这次不做，什么都没动。',
        'All right, not this time. Nothing was changed.',
      ),
      expired: t(
        '這個確認過期了，什麼都沒做',
        '这个确认过期了，什么都没做',
        'This expired; nothing was done',
      ),
      replaced: t('已由較新的取代', '已由较新的取代', 'Replaced by a newer one'),
    }[state];
    delete p.pending;
    const did = state === 'cancelled' ? this.didOf(r, p) : '';
    if (did !== '')
      p.card.outcome = t(
        `停下來了。${did}其他沒有做。`,
        `停下来了。${did}其他没有做。`,
        `Stopped. ${did}The rest was not done.`,
      );
  }

  cancel(id: string) {
    this.db.transaction(() => {
      const r = unpack(this.row(id));
      if (this.inProgress(r)) this.stop(r);
    })();
    this.wake(0);
    return this.get(id);
  }
  private inProgress(r: Run) {
    return ['queued', 'running', 'waiting'].includes(r.task.status);
  }
  private stop(r: Run) {
    const t = said(r);
    const live = r.job === null ? undefined : this.live.get(r.job);
    const words = live ? live.prefix + live.text : '';
    this.stopJob(r);
    this.written(r);
    if (r.calls.some((c) => c.approved !== undefined)) {
      const { reply } = r.task;
      this.end(r, 'cancelled', paragraphs(reply, t('停下來了。', '停下来了。', 'Stopped.')));
      return;
    }
    if (r.phase === 'wait') {
      for (const p of r.proposals)
        if (p.card.state === 'pending') this.closeCard(r, p, 'cancelled');
      if (r.watch) {
        delete r.watch;
        r.task.reply = paragraphs(
          r.said ?? r.task.reply,
          t('已經停止追蹤。', '已经停止追踪。', 'Stopped. No longer watching.'),
        );
      }
      this.end(r, 'cancelled', r.task.reply);
      return;
    }
    for (const c of r.calls) if (c.state !== 'done') c.state = 'todo';
    const done = r.changes.filter((c) => c.change.state === 'done').map((c) => c.change.label);
    const reply =
      words.trim() !== ''
        ? words
        : done.length === 0
          ? t('停下來了，什麼都沒改。', '停下来了，什么都没改。', 'Stopped. Nothing was changed.')
          : t(
              `停下來了。${done.join('、')}，其他還沒做。`,
              `停下来了。${done.join('、')}，其他还没做。`,
              `Stopped. ${done.join(', ')}; the rest was not done.`,
            );
    r.task.cut_at = reply.length;
    // Which of the words are the model's: 繼續 goes on from them.
    r.prefix = words.trim() === '' ? '' : words;
    this.end(r, 'cancelled', reply);
  }

  /** A job that was stopped may have written some of it: that is recorded, and can be undone. */
  private written(r: Run) {
    for (const c of r.calls) {
      const tool = this.tools(r).find((x) => x.name === c.call.name);
      if (c.state !== 'waiting' || c.job === undefined || tool?.stopped === undefined) continue;
      try {
        this.record(r, c, tool.stopped(c.call.input, this.context(r), c.job));
      } catch (e) {
        // Nothing was written.
        if (!(e instanceof ToolError) && !(e instanceof ServiceError)) throw e;
      }
    }
  }

  /** Answer the same message again in place. What was done is kept and not done twice. */
  retry(id: string, input: RetryInput, actor: Principal) {
    requireAuthor(actor);
    this.db.transaction(() => {
      const row = this.row(id);
      const r = unpack(row);
      const attempt = r.task.attempt ?? 1;
      if (input.attempt === attempt - 1) return;
      const record =
        input.change_id === undefined
          ? undefined
          : r.changes.find((c) => c.change.id === input.change_id);
      const ended = r.phase === 'done' || r.phase === 'settle';
      const can =
        input.change_id === undefined
          ? r.task.status === 'failed' || r.task.cut_at != null
          : record?.change.state === 'failed' && record.again !== undefined;
      if (
        input.attempt !== attempt ||
        !ended ||
        !can ||
        row.text_recalled_at !== null ||
        row.reply_deleted_at !== null
      )
        throw CONFLICT('This turn cannot be tried again as it is');
      const changed = this.targetChanged(r);
      if (changed !== null) {
        // A step done again starts from the latest text, and its card said that it changed.
        if (!input.use_latest && input.change_id === undefined)
          throw CONFLICT('The work changed since', { current_revision: changed });
        forget(r);
        r.revision = changed;
      }
      if (input.provider !== undefined || input.model !== undefined)
        r.choice = {
          ...(input.provider === undefined ? {} : { provider: input.provider }),
          ...(input.model === undefined ? {} : { model: input.model }),
        };
      if (r.claimed && r.phase === 'done') {
        // That receipt is closed: this attempt is the Mac's own.
        r.claimed = false;
        r.task.engine = 'local';
      }
      const partial = r.prefix ?? '';
      const goOn = input.mode === 'continue' && partial !== '' && r.opening !== undefined;
      const { task } = r;
      task.attempt = attempt + 1;
      task.started_at = new Date().toISOString();
      task.status = 'running';
      task.error = null;
      task.cut_at = null;
      delete task.details;
      delete task.next;
      delete r.receiptDigest;
      delete r.last;
      delete r.nudged;
      delete r.reply;
      delete r.prefix;
      delete r.only;
      delete r.redo;
      delete r.broken;
      r.jobs = [];
      r.paid = [];
      r.tools = [];
      r.before = r.count - r.calls.length;
      r.fails = {};
      const say = phrase(wording(spoken(r.input)));
      const answered = r.log.at(-1)?.role === 'assistant';
      if (record === undefined && (r.calls.some((c) => c.approved !== undefined) || answered)) {
        // The yes was for that one time. Whatever is left is asked about again.
        forget(r);
        r.proposals = r.proposals.filter((p) => p.card.state !== 'failed');
      }
      if (record?.again?.name === 'article_edit') {
        // Written for the text as it was then: the model does it again from the latest.
        forget(r);
        r.redo = {
          change: record.change.id,
          note: say`（系統：其他都處理過了，作者只要你重做沒成功的這一步：${record.change.label}${
            record.work === null ? '' : `《${record.work.title}》（id ${record.work.id}）`
          }。先用 work_read 讀最新內容，再照作者原來的要求改；其他不要做。前面的回覆還在，作者看得到，只說這一步的結果，不要重複。）`,
        };
        r.prefix = task.reply === '' ? '' : `${task.reply}\n\n`;
        r.phase = 'model';
      } else if (record?.again) {
        r.count += 1;
        r.only = record.change.id;
        r.calls = [
          {
            ref: `r${String(r.count)}`,
            call: { id: 'again', ...record.again },
            from: this.lastJob(id),
            state: 'todo',
          },
        ];
        r.phase = 'tools';
      } else {
        task.steps = [];
        task.reply = goOn ? partial : '';
        if (goOn) {
          r.prefix = partial;
          r.log.push(
            { role: 'assistant', text: partial },
            {
              role: 'user',
              text: say`（剛才停在這裡。從停下的地方接著寫，不要重複已經寫過的，也不要重新開頭。）`,
            },
          );
        }
        r.phase = r.calls.length > 0 ? 'tools' : 'model';
      }
      this.compose(r);
      this.save(r);
    })();
    this.wake(0);
    return this.get(id);
  }
  private lastJob(id: string): string {
    return (
      this.db
        .prepare<[string], { job: string }>(
          'SELECT job_id job FROM memory_traces WHERE ref=? AND job_id IS NOT NULL ORDER BY id DESC LIMIT 1',
        )
        .get(id)?.job ?? ''
    );
  }

  /** One more wish for the reply being worked on. */
  join(id: string, input: BotJoinRequest, actor: Principal) {
    requireAuthor(actor);
    this.db.transaction(() => {
      const r = unpack(this.row(id));
      if (r.joins.some((j) => j.key === input.idempotency_key)) return;
      const live = r.job === null ? undefined : this.live.get(r.job);
      const working =
        r.phase !== 'wait' && (r.task.status === 'queued' || r.task.status === 'running');
      const own = r.only !== undefined || r.calls.some((c) => c.approved !== undefined);
      if (!working || own || (live?.text ?? '') !== '')
        throw CONFLICT('The reply is being written: send it as a message');
      r.joins.push({ key: input.idempotency_key, text: input.text, taken: false });
      r.task.joined = [
        ...(r.task.joined ?? []),
        { text: input.text, at: new Date().toISOString() },
      ];
      this.store(r);
    })();
    return this.get(id);
  }

  /** 撤銷 one change, or 重做 it. */
  async undo(id: string, input: UndoInput, actor: Principal) {
    requireAuthor(actor);
    const find = (r: Run) => {
      const change = r.changes.find((c) => c.change.id === input.change_id);
      if (change) return change;
      const p = r.proposals.find((x) => x.card.change?.id === input.change_id);
      return p?.card.change ? { change: p.card.change, undo: p.undo, proposal: p } : undefined;
    };
    const r = unpack(this.row(id));
    const found = find(r);
    if (!found) throw notFound('change');
    if (found.change.state === (input.redo ? 'done' : 'undone')) return this.get(id);
    if (!found.undo || found.change.state !== (input.redo ? 'undone' : 'done'))
      throw CONFLICT('This cannot be taken back');
    const who = this.principal(r);
    const next = await runAs(who, () =>
      reverse(
        found.undo ?? fail('undo'),
        input.redo,
        { ...this.deps, briefSchedules: this.briefSchedules },
        who,
      ),
    );
    this.db.transaction(() => {
      const now = unpack(this.row(id));
      const record = find(now);
      if (!record) return;
      record.change.state = input.redo ? 'done' : 'undone';
      if ('proposal' in record) record.proposal.undo = next;
      else record.undo = next;
      // Its title may have gone back with the text.
      if (next.kind === 'text')
        for (const c of now.changes)
          if (c.work?.id === next.work_id) c.work = rowOf(next.work_id, this.services);
      if (next.kind === 'text' && now.task.work_id === next.work_id) {
        now.revision = next.after;
        now.seen = Object.fromEntries(
          Object.entries(now.seen).filter(([id]) => id !== next.work_id),
        );
      }
      this.compose(now);
      this.store(now);
    })();
    return this.get(id);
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
      // Neither the words nor the reply is sent to a model again, by a retry either.
      forget(r);
      if (part === 'text') {
        r.joins = [];
        delete r.task.joined;
      }
      this.store(r);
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
      if (part === 'text') {
        this.deps.memory.retract(id);
        this.deps.memory.messageRemoved(id, 'text');
      }
      if (replyGone) {
        this.deps.memory.retract(id + ':result');
        this.deps.memory.messageRemoved(id, 'reply');
      }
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

  // ---- The journal -------------------------------------------------------------------

  /** Writes the turn as it is, without changing when it is due. */
  private store(r: Run) {
    r.task.updated_at = new Date().toISOString();
    // What has a column of its own is left out.
    const state = { ...r, actor: undefined, input: undefined, job: undefined };
    this.db
      .prepare('UPDATE bot_tasks SET state=?,job_id=? WHERE id=?')
      .run(JSON.stringify(state), r.job, r.task.id);
    this.changed(r.task.id);
  }
  private save(r: Run, delay = 0) {
    // Freeze only the digest. Citations can be withdrawn between settlement attempts.
    if (r.phase === 'settle') r.receiptDigest ??= taskDigest(this.present(r.task));
    this.store(r);
    const due = r.phase === 'done' ? null : new Date(Date.now() + delay).toISOString();
    this.db.prepare('UPDATE bot_tasks SET due_at=? WHERE id=?').run(due, r.task.id);
  }
  private defer(r: Run, ms: number) {
    this.db
      .prepare('UPDATE bot_tasks SET due_at=? WHERE id=?')
      .run(new Date(Date.now() + ms).toISOString(), r.task.id);
  }
  /**
   * Changes the turn as it is stored now, not as it was when the work began:
   * the author may have added to it, stopped it or started it again meanwhile.
   */
  private update(was: Run, change: (r: Run) => void): Run {
    return this.db.transaction(() => {
      const r = unpack(this.row(was.task.id));
      if (!this.same(r, was)) throw new Superseded();
      change(r);
      // `settleWait` has said when to look again.
      if (r.phase !== 'wait') this.save(r, r.job === null ? 0 : POLL_MS);
      return r;
    })();
  }
  private same(now: Run, was: Run): boolean {
    return this.inProgress(now) && now.phase === was.phase && now.task.attempt === was.task.attempt;
  }
  private jobExists(id: string) {
    return this.db.prepare('SELECT 1 FROM ai_jobs WHERE id=?').get(id) !== undefined;
  }
  private stopJob(r: Run) {
    if (r.job && this.jobExists(r.job)) {
      const job = this.deps.ai.get(r.job);
      if (job.status === 'queued' || job.status === 'running') this.deps.ai.cancel(r.job);
    }
    if (r.job) this.live.delete(r.job);
    r.job = null;
  }
  /** The end of a turn: nothing waits, nothing runs. */
  private end(r: Run, status: 'failed' | 'cancelled' | 'succeeded', reply: string) {
    const { task } = r;
    for (const p of r.proposals) {
      // `hand` takes the calls away once all of them have ended.
      const open = r.queue.includes(p.card.id) || r.calls.some((c) => c.approved === p.card.id);
      if (p.card.state === 'pending' || (open && status === 'cancelled'))
        this.closeCard(r, p, 'cancelled');
      else if (open) this.notDone(r, p, '沒有做成', '没有做成', 'This did not work');
    }
    r.queue = [];
    delete r.watch;
    delete r.said;
    task.status = status;
    task.reply = reply;
    task.next_run_at = null;
    for (const s of task.steps)
      if (s.status === 'running' || s.status === 'waiting') s.status = status;
    if (r.job) this.live.delete(r.job);
    r.job = null;
    this.compose(r);
    if (r.jobs.length > 0) task.details = this.details(r);
    if (r.scheduleId !== undefined) {
      this.briefSchedules.markScheduleOutcome(
        r.scheduleId,
        status === 'succeeded'
          ? 'succeeded'
          : r.task.error?.code === 'budget'
            ? 'budget'
            : 'failed',
      );
    }
    // What was sent is only needed to go on.
    if (status === 'succeeded') forget(r);
    r.phase = r.claimed || r.phase === 'claiming' ? 'settle' : 'done';
    this.db.transaction(() => {
      this.deps.memory.finishBotSource(
        task.id,
        status === 'succeeded' &&
          r.tools.length + r.jobs.length > 0 &&
          !r.tools.some((x) => ORDER_TOOLS.has(x.name)),
      );
      this.save(r);
      const made = r.changes.find((c) => c.change.state === 'done' && c.work !== null);
      if (
        status === 'succeeded' &&
        made?.work &&
        this.db.prepare('SELECT 1 FROM works WHERE id=? AND deleted_at IS NULL').get(made.work.id)
      ) {
        this.deps.memory.recordSource(
          {
            ref: task.id + ':result',
            channel: 'result',
            actor: r.actor,
            work_id: made.work.id,
            memory_mode: r.input.memory_mode,
            text: made.change.label,
          },
          undefined,
          'tool_result',
        );
      }
    })();
  }
  private fail(r: Run, failure: Failure) {
    const t = said(r);
    const done = r.changes.filter((c) => c.change.state === 'done').map((c) => c.change.label);
    r.task.error = { code: failure.code };
    // The rest of the reply stands; only the step failed again.
    const before = r.redo === undefined ? '' : (r.prefix ?? '').trim();
    const stands = r.only !== undefined || r.calls.some((c) => c.approved !== undefined);
    this.end(
      r,
      'failed',
      paragraphs(
        stands ? r.task.reply : before,
        failureText(failure, t),
        done.length === 0 || stands || before !== ''
          ? ''
          : t(
              `已經完成的都保留著：${done.join('、')}。`,
              `已经完成的都保留着：${done.join('、')}。`,
              `What was done is kept: ${done.join(', ')}.`,
            ),
      ),
    );
    if (r.task.details) r.task.details.error = failure.detail ?? r.task.details.error;
    else if (failure.detail !== null)
      r.task.details = { ...this.details(r), error: failure.detail };
    this.store(r);
  }
  private details(r: Run): NonNullable<BotTask['details']> {
    const of = (ids: string[]) =>
      ids.flatMap((id) => (this.jobExists(id) ? [this.deps.ai.get(id)] : []));
    const jobs = of(r.jobs);
    const last = jobs.at(-1);
    const priced = of(r.paid).filter((j) => j.usage !== null);
    return {
      provider: last?.provider ?? null,
      model: last?.model ?? null,
      rounds: r.jobs.length,
      auto_retries: jobs.reduce((n, j) => n + Math.max(0, j.attempts - 1), 0),
      duration_ms: Math.max(0, Date.now() - Date.parse(r.task.started_at ?? r.task.created_at)),
      usage: {
        input_tokens: priced.reduce((n, j) => n + (j.usage?.input_tokens ?? 0), 0),
        output_tokens: priced.reduce((n, j) => n + (j.usage?.output_tokens ?? 0), 0),
      },
      cost_usd: priced.some((j) => j.cost_usd === null)
        ? null
        : priced.reduce((n, j) => n + (j.cost_usd ?? 0), 0),
      tools: r.tools,
      error: last?.status === 'failed' ? (last.error_detail ?? last.error) : null,
    };
  }
  /** What this attempt can still spend. */
  private left(r: Run): Ceiling {
    const { ai } = this.deps;
    const provider = this.provider(r);
    const model =
      r.choice?.model ??
      (r.choice?.provider === undefined ? r.input.model : undefined) ??
      ai.providerStatus(provider).text_model;
    const base = turnLimit(ai.price(model, provider));
    const capped: Ceiling =
      r.budgetUsd === undefined ? base : { ...base, usd: Math.min(base.usd, r.budgetUsd) };
    return r.paid.reduce<Ceiling>((left, id) => {
      const job = this.jobExists(id) ? ai.get(id) : null;
      return {
        usd: Math.max(0, left.usd - (job?.cost_usd ?? 0)),
        tokens: Math.max(
          0,
          left.tokens - (job?.usage?.input_tokens ?? 0) - (job?.usage?.output_tokens ?? 0),
        ),
      };
    }, capped);
  }
  private principal(r: Run): Principal {
    if (r.actor === 'owner') return { id: 'owner', kind: 'owner', scopes: ALL_SCOPES };
    const d = this.deps.tokens.getDevice(r.actor);
    if (d.revoked_at) throw new ServiceError(403, 'forbidden', 'Device revoked');
    return { id: d.id, kind: 'device', platform: d.platform, name: d.name, scopes: ALL_SCOPES };
  }

  // ---- Running -----------------------------------------------------------------------

  start(restored = false) {
    this.stopped = false;
    // Run before AiService.start(), which queues interrupted jobs again: a step of
    // the loop only writes words, so asking once more changes nothing.
    const pending = this.db
      .prepare<[], Row>('SELECT * FROM bot_tasks WHERE due_at IS NOT NULL')
      .all();
    for (const row of pending) {
      const r = unpack(row);
      if (r.phase === 'settle') continue;
      let revoked = false;
      try {
        this.principal(r);
      } catch {
        revoked = true;
      }
      // From before QC-285, a plan whose answer the loop cannot read.
      const unknown = r.phase === 'model' && r.job !== null && !r.jobs.includes(r.job);
      if (restored || revoked || unknown) {
        this.stopJob(r);
        this.fail(
          r,
          new Failure('interrupted', (t) =>
            restored
              ? t(
                  '備份已還原，這次沒有做完。請核對作品後再試。',
                  '备份已还原，这次没有做完。请核对作品后再试。',
                  'A backup was restored, so this was not finished. Check the work, then try again.',
                )
              : revoked
                ? t('裝置已取消配對。', '设备已取消配对。', 'The device is no longer paired.')
                : failureText(new Failure('interrupted'), t),
          ),
        );
      } else {
        this.save(r);
      }
    }
    this.unsubscribe = this.deps.feed.subscribe((event) => {
      if (this.stopped || this.deps.restoring()) return;
      const now = new Date().toISOString();
      const woken =
        event.entity === 'work'
          ? this.db
              .prepare(
                "UPDATE bot_tasks SET due_at=? WHERE due_at IS NOT NULL AND json_extract(state,'$.phase')='wait' AND json_extract(state,'$.watch.work_id')=?",
              )
              .run(now, event.entity_id)
          : event.entity === 'job' && !/\.(?:queued|running)$/u.test(event.action)
            ? this.db
                .prepare('UPDATE bot_tasks SET due_at=? WHERE due_at IS NOT NULL AND job_id=?')
                .run(now, event.entity_id)
            : null;
      if (woken?.changes) this.wake(event.entity === 'work' ? 100 : 0);
    });
    this.wake(0);
    clearInterval(this.proactiveTimer);
    this.proactiveTimer = setInterval(() => {
      if (!this.stopped) void this.tickProactive();
    }, 60_000);
    this.proactiveTimer.unref();
  }
  async close() {
    this.stopped = true;
    this.unsubscribe?.();
    clearTimeout(this.timer);
    clearInterval(this.proactiveTimer);
    await this.loopx.close();
    await this.active;
  }
  private wake(delay: number) {
    if (this.stopped) return;
    if (this.active) {
      this.nudged = true;
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.nudged = false;
      this.active = this.tick()
        .catch(() => 1000)
        .then((ms) => {
          this.active = undefined;
          this.wake(this.nudged ? 0 : ms);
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
    if (!row) return 1000;
    const r = unpack(row);
    try {
      if (r.phase === 'settle') {
        await this.settle(r);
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
      if (e instanceof Superseded) return 0;
      if (this.suspended()) return 1000;
      if (r.phase === 'settle') {
        this.defer(r, 60000);
        return 0;
      }
      const current = unpack(this.row(row.id));
      if (!this.inProgress(current)) return 0;
      this.stopJob(current);
      this.fail(
        current,
        current.task.engine === 'loopx' && !r.claimed
          ? new Failure('interrupted', (t) =>
              t(
                'LoopX 未能認領工作，沒有開始。請檢查本機執行環境。',
                'LoopX 未能认领工作，没有开始。请检查本机运行环境。',
                'LoopX could not claim this, so it did not start. Check the local runtime.',
              ),
            )
          : asFailure(e),
      );
    }
    return 0;
  }
  private async settle(r: Run) {
    const outcome = r.task.status;
    if (outcome !== 'succeeded' && outcome !== 'failed' && outcome !== 'cancelled') return;
    // Pre-migration pending receipts were computed without citations.
    const digest = r.receiptDigest ?? taskDigest(r.task);
    const receipt = await this.loopx.reconcile(r.task.id, outcome, digest);
    const now = unpack(this.row(r.task.id));
    if (now.phase !== 'settle' || now.task.attempt !== r.task.attempt) return;
    if (receipt !== 'settled') {
      step(
        now,
        'LoopX 收據',
        receipt === 'conflict' ? '已有不同的結案紀錄，請核對原稿。' : '沒有找到對應的認領紀錄。',
        'failed',
      );
      now.phase = 'done';
      this.save(now);
      return;
    }
    // Do not rewrite the completion timestamp on acknowledgement.
    this.db
      .prepare(
        "UPDATE bot_tasks SET due_at=NULL, state=json_set(state,'$.phase','done') WHERE id=?",
      )
      .run(r.task.id);
  }

  private provider(r: Run) {
    return (
      r.choice?.provider ??
      r.input.provider ??
      this.deps.ai.defaults().rewrite ??
      this.deps.ai.listProviders().find((p) => p.ready)?.provider ??
      'anthropic'
    );
  }
  private turn(r: Run): Turn {
    return {
      ...r.input,
      ref: r.task.id,
      actor: r.actor,
      work_id: r.sentWork ?? r.input.work_id,
      channel: r.input.channel ?? 'bot',
    };
  }
  private history(r: Run): BotTask[] {
    const turn = this.turn(r);
    return this.list({
      before: r.task.seq,
      limit: HISTORY,
      channel: r.input.channel,
      session_id: r.input.session_id,
    }).items.filter(
      (item) =>
        this.deps.memory.historyAllowed(item.id, turn) &&
        item.status !== 'queued' &&
        item.status !== 'running',
    );
  }
  private context(r: Run): ToolContext {
    const history = this.history(r);
    const words = [r.task.text, ...r.joins.map((j) => j.text)].join('\n');
    // They picked one of the works they were asked about: what they want stands before it.
    const last = history.at(-1);
    const picked =
      bare(r.task.text) === bare(r.task.work_title ?? '') &&
      last?.cards?.some((c) => c.kind === 'choices' && c.items.some((w) => w.id === r.sentWork)) ===
        true &&
      !last.cards.some((c) => c.kind === 'edit' || c.kind === 'done');
    return {
      ...this.deps,
      briefSchedules: this.briefSchedules,
      input: r.input,
      turn: this.turn(r),
      actor: this.principal(r),
      lang: spoken(r.input),
      t: said(r),
      zone: r.input.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      now: Date.now(),
      words,
      asked: picked ? `${last.text}\n${words}` : words,
      history,
      workId: r.task.work_id,
      openWork: r.sentWork,
      left: this.left(r),
      seen: r.seen,
      ruleWarned: (r.ruleWarned ??= []),
      found: new Set(
        r.results.flatMap(([ref, cards]) =>
          ref.startsWith('s')
            ? []
            : cards.flatMap((c) => (c.kind === 'works' ? c.items.map((w) => w.id) : [])),
        ),
      ),
      provider: { provider: this.provider(r), model: r.choice?.model ?? r.input.model },
    };
  }
  private tools(r: Run): readonly Tool[] {
    return r.readOnly === true || r.input.channel ? HOME_TOOLS : TOOLS;
  }

  private async advance(r: Run) {
    switch (r.phase) {
      case 'start':
        this.begin(r);
        return;
      case 'model':
        this.answer(r);
        return;
      case 'tools':
        await this.work(r);
        return;
      case 'wait':
        await this.wait(r);
        return;
      default:
        return;
    }
  }

  private begin(r: Run) {
    if (!r.input.channel && !this.deps.ai.listProviders().some((p) => p.ready) && this.offline(r))
      return;
    this.update(r, (now) => {
      now.task.status = 'running';
      step(now, said(now)('處理交辦', '处理交办', 'Process request'), '', 'running');
      now.phase = 'model';
    });
  }

  /** The next question to the model, with everything that came before it. */
  private ask(r: Run) {
    const { ai, memory, thinking = THINKING } = this.deps;
    const turn = this.turn(r);
    const lang = spoken(r.input);
    const to = wording(lang);
    const say = phrase(to);
    if (r.opening === undefined) {
      const ctx = this.context(r);
      const { items, omitted } = memory.notes(turn);
      r.memories = items.map(({ id, revision }) => ({ id, revision }));
      r.omitted = omitted;
      r.log = [];
      r.calls = [];
      r.opening = opening(ctx, items, {
        home: r.input.channel !== undefined,
        done: r.changes
          .filter((c) => c.change.state === 'done')
          .map((c) => [c.change.label, c.change.note, c.work?.title].filter(Boolean).join(' ')),
      });
      r.results = r.opening.results.filter(([, cards]) => cards.length > 0);
      for (const j of r.joins) j.taken = true;
      if (r.redo) r.log.push({ role: 'user', text: r.redo.note });
    }
    const more = r.joins.filter((j) => !j.taken);
    for (const j of more) j.taken = true;
    if (more.length > 0)
      r.log.push({
        role: 'user',
        text: say`（作者補充，是同一個要求的一部分）${more.map((j) => j.text).join('\n')}`,
      });
    // Not kept in the log: it only holds for this attempt.
    const closing: State['log'] =
      r.jobs.length === MAX_STEPS - 1 || r.last
        ? [
            {
              role: 'user',
              text: to('（系統：不能再用工具了。用現有的結果直接回答；沒做完的照實說。）'),
            },
          ]
        : [];
    const provider = this.provider(r);
    const writing = writes([r.task.text, ...r.joins.map((j) => j.text)].join('\n'), {
      read: Object.keys(r.seen).length > 0,
      written: r.tools.some(
        (x) =>
          x.status === 'succeeded' && (x.name === 'article_create' || x.name === 'article_edit'),
      ),
    });
    const effort = writing ? thinking.write : thinking.look;
    const step = {
      system: r.opening.system,
      context: r.opening.context,
      messages: fitted([...r.opening.messages, ...r.log, ...closing]),
      tools: chatTools(this.tools(r), lang),
      ...(effort === null ? {} : { effort }),
    };
    const job = ai.submitChatStep(
      {
        provider,
        model: r.choice?.model ?? (r.choice?.provider === undefined ? r.input.model : undefined),
        ...(r.sentWork === undefined ? {} : { work_id: r.sentWork }),
      },
      step,
      // A relay's model is unknown, and many refuse more.
      writing
        ? outputLimit(provider, provider === 'new-api' ? 8192 : ANSWER)
        : outputLimit(provider, LOOK_ANSWER, LOOK_THINKING),
      this.left(r),
    );
    memory.attach(turn, job.id, r.memories, r.read, r.omitted ?? 0);
    r.job = job.id;
    r.jobs.push(job.id);
    r.paid.push(job.id);
    r.phase = 'model';
  }

  /** What the model said to the last question, or the first question. */
  private answer(r: Run) {
    const { ai, memory } = this.deps;
    if (r.job === null || !this.jobExists(r.job)) {
      this.update(r, (now) => {
        now.job = null;
        this.ask(now);
      });
      return;
    }
    const job = ai.get(r.job);
    // Withdrawing a memory stops the job and clears what it was sent.
    if (r.opening === undefined || !memory.canSend(job.id)) throw new Failure('changed');
    if (job.status === 'queued' || job.status === 'running') {
      this.defer(r, POLL_MS);
      return;
    }
    if (job.status === 'cancelled') throw new Failure('interrupted');
    if (job.status === 'failed' || !job.result) throw failureOf(job);
    const said = job.result.json as AiChatAnswer;
    this.update(r, (now) => {
      this.live.delete(job.id);
      this.heard(now, job, said);
    });
  }

  private heard(r: Run, job: AiJobRecord, { calls, raw, cut }: AiChatAnswer) {
    const { text, wish, whole } = parted(job.result?.text ?? '');
    const to = wording(spoken(r.input));
    r.job = null;
    r.log.push({ role: 'assistant', text, calls, raw });
    if (calls.length > 0) {
      if (r.last || r.jobs.length >= MAX_STEPS) {
        this.finish(r, this.unfinished(r));
        return;
      }
      r.calls = calls.map((call): CallRecord => {
        r.count += 1;
        return { ref: `r${String(r.count)}`, call, from: job.id, state: 'todo' };
      });
      r.phase = 'tools';
      return;
    }
    if (wish !== null) r.reply = wish;
    const again = (why: string): void => {
      if (why !== '') r.log.push({ role: 'user', text: to(why) });
      this.ask(r);
    };
    const full = r.jobs.length >= MAX_STEPS;
    if (r.joins.some((j) => !j.taken) && !full) {
      again('');
      return;
    }
    if (text === '') {
      if (r.nudged || full) {
        this.finish(r, this.unfinished(r));
        return;
      }
      r.nudged = true;
      again('（系統：還沒有回覆文字。現在寫出給作者看的回覆。）');
      return;
    }
    // A watch that goes on is something done too.
    const nothing = !r.changes.some((c) => c.change.state === 'done') && r.watch === undefined;
    const claims = nothing && claimsChange(text);
    if (claims && !r.nudged && !full) {
      r.nudged = true;
      again(
        '（系統核對：這一輪沒有完成任何更動。作者有要求就用工具做；在等確認就請作者確認；沒有要求就重寫回覆，不要說已經完成。）',
      );
      return;
    }
    const lastWritten = r.changes.findLast(
      (c) =>
        c.change.state === 'done' &&
        (c.change.what === 'create' || c.change.what === 'body') &&
        c.work !== null &&
        c.change.to_revision !== null,
    );
    if (
      lastWritten?.work != null &&
      lastWritten.change.to_revision !== null &&
      !r.nudged &&
      !full
    ) {
      const writtenMarkdown = this.deps.works.revisionMarkdown(
        lastWritten.work.id,
        lastWritten.change.to_revision,
      );
      if (contradictsWrite(text, writtenMarkdown)) {
        r.nudged = true;
        again(
          '（系統核對：你的回覆對結尾的描述和實際寫進作品的結尾不一致。請對照實際寫入的文字重寫回覆，或先用 article_edit 把作品結尾改好再回覆。）',
        );
        return;
      }
    }
    const t = said(r);
    const missing =
      cut && !whole
        ? t(
            '（回答太長，到這裡被截斷了。）',
            '（回答太长，到这里被截断了。）',
            '(The answer was too long and was cut off here.)',
          )
        : claims
          ? r.proposals.some((p) => p.card.state === 'pending')
            ? t(
                '核對：還沒有改動任何東西，要你在下面的卡片按確認才會做。',
                '核对：还没有改动任何东西，要你在下面的卡片按确认才会做。',
                'To be exact: nothing was changed yet. It is done once you confirm the card below.',
              )
            : t(
                '核對：這次實際上沒有改動任何東西。',
                '核对：这次实际上没有改动任何东西。',
                'To be exact: nothing was changed this time.',
              )
          : '';
    const prefix = r.prefix ?? '';
    // Done again: what the reply already says is not said twice.
    const before = prefix.split(/\n{2,}/u).map((p) => p.trim());
    const rest =
      r.redo === undefined
        ? text
        : text
            .split(/\n{2,}/u)
            .filter((p) => !before.includes(p.trim()))
            .join('\n\n');
    this.finish(r, paragraphs(`${prefix}${rest}`.trimEnd(), missing));
  }
  /** When the model runs out of steps or words: what there is, and no more. */
  private unfinished(r: Run): string {
    const t = said(r);
    const done = r.changes.filter((c) => c.change.state === 'done').map((c) => c.change.label);
    return done.length > 0
      ? t(
          `${done.join('、')}。其他還沒做完，先停在這裡；要繼續就跟我說。`,
          `${done.join('、')}。其他还没做完，先停在这里；要继续就跟我说。`,
          `${done.join(', ')}. The rest is not finished; tell me to go on if you want it.`,
        )
      : t(
          '查了幾次還是沒能得出答案，先停在這裡。說得具體一點，或分開問，會比較容易。',
          '查了几次还是没能得出答案，先停在这里。说得具体一点，或分开问，会比较容易。',
          'I looked several times without reaching an answer, so I stopped here. Asking for one thing at a time helps.',
        );
  }

  /** The reply is there. Cards that wait for a yes, or a check to come, keep the turn open. */
  private finish(r: Run, reply: string) {
    const { memory } = this.deps;
    const { task } = r;
    for (const s of task.steps) if (s.status === 'running') s.status = 'succeeded';
    memory.noteUsed(task.id, reportedMemories(r.memories, r.reply?.used_memory), [
      task.text,
      ...r.joins.map((j) => j.text),
      reply,
    ]);
    const redone = r.changes.find((c) => c.change.id === r.redo?.change);
    const again =
      redone?.change.state === 'failed' && !r.proposals.some((p) => p.card.state === 'pending');
    if (again) r.broken = true;
    task.reply = again ? paragraphs(reply, this.stillFailed(r, redone)) : reply;
    const results = new Map(r.results);
    const shown = picked(r.reply?.cards ?? [], results);
    if (r.redo === undefined || shown.length > 0) r.shown = shown;
    // Nothing picked, or nothing that is there; an empty list means no card.
    if (
      r.shown?.length === 0 &&
      r.reply?.cards?.length !== 0 &&
      !r.changes.length &&
      !r.proposals.length
    )
      r.shown = fitting(reply, results, r.sentWork, ABOUT);
    this.compose(r);
    const next = suggestions(r.reply?.next ?? [], task.cards ?? [], task.text);
    if (next.length > 0) task.next = next;
    task.details = this.details(r);
    if (r.watch) r.said = task.reply;
    r.phase = 'wait';
    this.settleWait(r);
  }
  private stillFailed(r: Run, { change }: ChangeRecord): string {
    const t = said(r);
    const why =
      change.note === null
        ? ''
        : t(`（${change.note}）`, `（${change.note}）`, ` (${change.note})`);
    return t(
      `重試後還是沒有做成：${change.label}${why}。`,
      `重试后还是没有做成：${change.label}${why}。`,
      `It still did not work after trying again: ${change.label}${why}.`,
    );
  }
  /** Goes on waiting, or ends when nothing is left to wait for. */
  private settleWait(r: Run) {
    const pending = r.proposals.filter((p) => p.card.state === 'pending');
    // Still working: the cards are answered before the reply is written.
    if (r.phase !== 'wait') {
      this.compose(r);
      this.store(r);
      return;
    }
    if (this.next(r)) {
      this.compose(r);
      this.save(r);
      return;
    }
    // Only now: what was just done can have put another in its place.
    const { task } = r;
    if (pending.length === 0 && r.watch === undefined) {
      const declined =
        r.proposals.some((p) => p.card.state === 'cancelled') &&
        !r.proposals.some((p) => p.card.state === 'confirmed' || p.card.state === 'expired') &&
        !r.changes.some((c) => c.change.state === 'done');
      const replaced =
        r.proposals.length > 0 && r.proposals.every((p) => p.card.state === 'replaced');
      if (r.broken) task.error = { code: 'unknown' };
      this.end(
        r,
        r.broken ? 'failed' : declined || replaced ? 'cancelled' : 'succeeded',
        task.reply,
      );
      return;
    }
    task.status = 'waiting';
    this.compose(r);
    const due = [
      ...pending.map((p) => Date.parse(p.card.expires_at)),
      ...(r.watch === undefined ? [] : [Date.parse(task.next_run_at ?? r.watch.at ?? '') || 0]),
    ];
    this.save(r, Math.max(0, Math.min(...due) - Date.now()));
  }

  // ---- Tools -------------------------------------------------------------------------

  /** Runs the calls of one answer: lookups together, changes one after the other. */
  private async work(was: Run) {
    let r = was;
    for (;;) {
      if (this.suspended()) return;
      // Withdrawn meanwhile: what the calls rest on is gone.
      const own = r.only !== undefined || r.calls.some((c) => c.approved !== undefined);
      if (r.opening === undefined && !own) throw new Failure('changed');
      const open = r.calls.filter((c) => c.state !== 'done');
      const [first] = open;
      if (first === undefined) {
        this.hand(r);
        return;
      }
      const tool = this.tools(r).find((t) => t.name === first.call.name);
      if (first.state === 'waiting' && first.job !== undefined) {
        const status = this.jobExists(first.job) ? this.deps.ai.get(first.job).status : 'failed';
        if (status === 'queued' || status === 'running') {
          this.defer(r, POLL_MS);
          return;
        }
      }
      const reads =
        tool?.level === 'read' || tool === undefined
          ? open.slice(
              0,
              open.findIndex((c) => {
                const t = this.tools(r).find((x) => x.name === c.call.name);
                return t !== undefined && t.level !== 'read';
              }) >>> 0,
            )
          : [first];
      const results = await Promise.all(
        reads.map(async (c) => ({ ref: c.ref, outcome: await this.run(r, c) })),
      );
      r = this.update(r, (now) => {
        if (r.ruleWarned !== undefined && r.ruleWarned.length > 0) {
          now.ruleWarned = [...new Set([...(now.ruleWarned ?? []), ...r.ruleWarned])];
        }
        for (const { ref, outcome } of results) {
          const record = now.calls.find((c) => c.ref === ref);
          if (record && record.state !== 'done' && outcome !== null)
            this.record(now, record, outcome);
        }
      });
      if (results.some((x) => x.outcome === null) && r.calls.some((c) => c.state === 'waiting')) {
        this.defer(r, POLL_MS);
        return;
      }
    }
  }

  /** One call. Null when it was recorded with its change, or waits for a job. */
  private async run(r: Run, c: CallRecord): Promise<ToolOutcome | ToolError | null> {
    const { call } = c;
    const tool = this.tools(r).find((t) => t.name === call.name);
    const key = keyOf(call.name, call.input);
    try {
      if (tool === undefined) throw new ToolError(`沒有「${call.name}」這個工具。`);
      if (Number(c.ref.slice(1)) - r.before > MAX_CALLS && c.approved === undefined)
        throw new ToolError('這次用的工具太多了，沒有執行。用現有的結果回答。');
      if ((r.fails[key] ?? 0) >= 2)
        throw new ToolError('同樣的呼叫已經失敗兩次，沒有再執行。換個做法，或告訴作者做不到。');
      if (call.invalid) throw new ToolError('參數不是完整的 JSON，沒有執行。重新呼叫一次。');
      const input = tool.schema.safeParse(call.input);
      if (!input.success) throw new ToolError(problem(tool, input.error));
      const ctx = this.context(r);
      const about = tool.target?.(input.data);
      if (c.base !== undefined && about && 'work' in about)
        ctx.seen = { ...ctx.seen, [about.work]: c.base };
      if (tool.level === 'read') {
        const outcome = await tool.run(input.data, ctx, unused);
        return 'job' in outcome ? null : outcome;
      }
      const made = r.made.find((m) => m.key === key);
      if (made)
        return {
          data: { ...(JSON.parse(made.content) as object), note: '已經做過，沒有再做一次。' },
        };
      if (c.state === 'waiting' && c.job !== undefined && tool.finish)
        return await tool.finish(input.data, ctx, c.job);
      if (
        r.only === undefined &&
        c.approved === undefined &&
        // One card for one work: what comes after it waits with it.
        (permission(tool, input.data, ctx) === 'ask' ||
          (tool.level !== 'confirm' &&
            about != null &&
            'work' in about &&
            this.openCard(r, about.work) !== undefined))
      )
        return this.proposed(tool, input.data, c, ctx);
      this.update(r, (now) => {
        const record = now.calls.find((x) => x.ref === c.ref);
        if (record) record.state = 'doing';
      });
      const recorded = { done: false };
      const outcome = await tool.run(input.data, ctx, {
        job: c.from,
        fixed: c.fixed,
        save: (done) => {
          recorded.done = true;
          this.update(r, (now) => {
            const record = now.calls.find((x) => x.ref === c.ref);
            if (record) this.record(now, record, done);
          });
        },
        wait: (job) => {
          this.update(r, (now) => {
            const record = now.calls.find((x) => x.ref === c.ref);
            if (!record) return;
            record.state = 'waiting';
            record.job = job;
            now.job = job;
            now.paid.push(job);
          });
        },
      });
      return recorded.done || 'job' in outcome ? null : outcome;
    } catch (e) {
      if (e instanceof Superseded || this.suspended()) throw e;
      return asToolError(e, said(r));
    }
  }

  /** This turn's card for changes to one work, while it waits. */
  private openCard(r: Run, work: string): PendingCall | undefined {
    for (const p of r.proposals)
      if (p.card.state === 'pending' && p.pending?.kind === 'call' && p.pending.data.work === work)
        return p.pending.data;
    return undefined;
  }
  /** What the author did not clearly ask for is shown to them, and waits: one card for one work. */
  private proposed(tool: Tool, input: unknown, c: CallRecord, ctx: ToolContext): ToolOutcome {
    const { t } = ctx;
    const r = unpack(this.row(ctx.turn.ref));
    const about = tool.target?.(input) ?? null;
    const before = about !== null && 'work' in about ? this.openCard(r, about.work) : undefined;
    const same = before?.calls.find((x) => x.name === tool.name);
    const calls = [
      ...(before?.calls.filter((x) => x !== same) ?? []),
      {
        name: tool.name,
        input: same && tool.merge ? tool.merge(same.input, input, ctx) : input,
        from: c.from,
      },
      // The text first: what else is filled in is made from it.
    ].sort((a, b) => Number(b.name === 'article_edit') - Number(a.name === 'article_edit'));
    const plans = calls.map((x) => {
      const its = this.tools(r).find((y) => y.name === x.name);
      return its?.preview?.(x.input, ctx) ?? fail(`${x.name} has no preview`);
    });
    const [plan] = plans;
    if (plan === undefined) return fail('nothing to propose');
    const one = plans.length === 1;
    const row = plan.work === null ? null : rowOf(plan.work, this.services);
    const base = plans.find((x) => x.base !== undefined)?.base;
    const costs = plans.flatMap((x) => (x.cost_max_usd === undefined ? [] : [x.cost_max_usd]));
    const subject = plans.map((x) => x.subject).join('\n');
    const cardWorks = plan.works ?? (row === null ? [] : [row]);
    const cardTotal = plan.works_total ?? cardWorks.length;
    const cardAction = one ? (plan.action ?? 'other') : 'other';
    return {
      data: {
        waiting_for_author: true,
        note:
          tool.level === 'confirm' || cardAction !== 'other'
            ? '已經顯示確認卡，要等作者按確認才會執行。簡短說明打算做什麼，請作者決定；不要說已經完成。'
            : `作者沒有明說要這樣做，所以還沒有做，已經顯示確認卡${
                before === undefined ? '' : '，和這一篇先前提出的改動在同一張'
              }。簡短說明打算改什麼，請作者決定；不要說已經完成。`,
      },
      detail: row?.title ?? plan.subject.slice(0, 60),
      propose: {
        about: `call:${about === null ? `${tool.name}:${subject}` : Object.values(about).join()}`,
        pending: {
          kind: 'call',
          data: {
            calls: calls.map((x, i) => ({ ...x, fixed: plans[i]?.fixed })),
            work: plan.work,
            base,
          },
        },
        card: {
          action: cardAction,
          question: one ? plan.question : t('要這樣做嗎？', '要这样做吗？', 'Do all of this?'),
          subject,
          works: cardWorks,
          works_total: cardTotal,
          when: null,
          next_run_at: null,
          effects: plans.flatMap((x) => x.effects),
          cost_max_usd:
            costs.length === 0
              ? null
              : costs.reduce<number | null>(
                  (sum, x) => (sum === null || x === null ? null : sum + x),
                  0,
                ),
          undoable: calls.every((x) => x.name !== 'publish_watch'),
          confirm_label: one ? plan.confirm_label : t('就這樣做', '就这样做', 'Do it'),
        },
      },
    };
  }

  /** Stores what came of a call: for the model, and for the author. */
  private record(r: Run, c: CallRecord, outcome: ToolOutcome | ToolError) {
    const tool = this.tools(r).find((t) => t.name === c.call.name);
    const t = said(r);
    const key = keyOf(c.call.name, c.call.input);
    const failed = outcome instanceof ToolError;
    c.state = 'done';
    c.failed = failed;
    if (failed) c.why = outcome.said ?? t('沒有做成', '没有做成', 'This did not work');
    else if (outcome.done?.length && outcome.done.every((d) => d.change.state === 'failed'))
      c.why = outcome.done.map((d) => d.change.label).join(t('、', '、', ', '));
    r.job = null;
    const to = wording(spoken(r.input));
    c.content = failed
      ? aroundQuotes(to)(outcome.message)
      : JSON.stringify({ ref: c.ref, ...explained(outcome.data as object, to) });
    const label = tool?.label(t) ?? c.call.name;
    r.tools.push({
      name: c.call.name,
      label,
      status: failed ? 'failed' : 'succeeded',
      detail: (failed ? outcome.message : (outcome.detail ?? '')).slice(0, 300),
    });
    // A look-up that has to be asked for differently is not news to the author.
    if (!failed) step(r, label, outcome.detail ?? '');
    if (failed) {
      const n = (r.fails[key] = (r.fails[key] ?? 0) + 1);
      if (n > 2) r.last = true;
      if (tool && tool.level !== 'read' && outcome.said !== undefined)
        this.changeFailed(r, c, label, outcome.said);
      return;
    }
    if (outcome.cards?.length) r.results.push([c.ref, outcome.cards]);
    for (const use of outcome.used ?? [])
      r.read = [...r.read.filter((u) => u.kind !== use.kind || u.id !== use.id), use];
    if (outcome.seen) r.seen[outcome.seen.id] = outcome.seen.revision;
    if (outcome.range) {
      r.task.range = outcome.range;
      r.task.undated_count = outcome.undated ?? 0;
    }
    if (outcome.work && (r.sentWork === undefined || (outcome.done?.length ?? 0) > 0)) {
      r.task.work_id = outcome.work.id;
      r.task.work_title = outcome.work.title;
      r.revision = outcome.work.revision;
    }
    for (const done of outcome.done ?? []) {
      this.change(r, c, done);
      if (done.change.state === 'done') c.did = [...(c.did ?? []), done.change.label];
    }
    if (outcome.propose) this.propose(r, c, outcome.propose);
    if (outcome.watch) {
      r.watch = outcome.watch;
      r.task.next_run_at = outcome.watch.at;
      const last = r.task.steps.at(-1);
      if (last) last.status = 'waiting';
    }
    if (
      tool &&
      tool.level !== 'read' &&
      (outcome.done?.length ?? 0) > 0 &&
      outcome.done?.every((d) => d.change.state === 'done')
    )
      r.made.push({ key, content: JSON.stringify(outcome.data) });
    this.compose(r);
  }

  private change(r: Run, c: CallRecord, done: Done) {
    const ok = done.change.state === 'done';
    const work = done.work_id === null ? null : rowOf(done.work_id, this.services);
    const { undo } = done;
    if (ok) {
      const effect = EFFECT[done.change.what] ?? 'work';
      noteEffect(r, effect);
      if (effect === 'reminder' && undo?.kind === 'reminder' && undo.after !== null)
        r.task.reminder_scheduled = true;
      // The same text changed again: one change, taken back as a whole.
      const before = r.changes.find(
        (x) =>
          x.change.state === 'done' &&
          undo?.kind === 'text' &&
          ((x.undo?.kind === 'text' && x.undo.after === undo.before) ||
            (x.undo?.kind === 'create' && x.undo.revision === undo.before)),
      );
      if (before?.undo && undo?.kind === 'text') {
        before.work = work;
        before.change.to_revision = undo.after;
        if (before.undo.kind === 'create') {
          before.undo.revision = undo.after;
          before.change.note = work === null ? null : `《${work.title}》`;
        } else if (before.undo.kind === 'text') {
          before.undo.after = undo.after;
          const { from_revision } = before.change;
          Object.assign(before.change, { ...done.change, from_revision });
        }
        return;
      }
    }
    const again = !ok ? { name: c.call.name, input: narrowed(c.call.input, done) } : undefined;
    const record: ChangeRecord = {
      change: { ...done.change, id: randomUUID(), can_undo: false, can_retry: false },
      work,
      ...(undo === undefined ? {} : { undo }),
      ...(again === undefined ? {} : { again }),
    };
    this.put(r, record, c.call.name);
  }
  private changeFailed(r: Run, c: CallRecord, label: string, why: string) {
    const input = c.call.input as { work_id?: string };
    const work = input.work_id === undefined ? null : rowOf(input.work_id, this.services);
    this.put(
      r,
      {
        change: {
          id: randomUUID(),
          what: WHAT[c.call.name] ?? 'other',
          label,
          note: why,
          platform: null,
          state: 'failed',
          can_undo: false,
          can_retry: false,
          from_revision: null,
          to_revision: null,
        },
        work,
        again: { name: c.call.name, input: c.call.input },
      },
      c.call.name,
    );
    this.compose(r);
  }
  /** In place of the failed try of the same thing, which keeps its place and id. */
  private put(r: Run, record: ChangeRecord, tool: string) {
    const at = r.changes.findIndex(
      (x) =>
        x.change.state === 'failed' &&
        (x.change.id === r.only ||
          (x.again?.name === tool &&
            (x.change.platform === null || x.change.platform === record.change.platform) &&
            x.work?.id === record.work?.id)),
    );
    const old = r.changes[at];
    if (old === undefined) {
      r.changes.push(record);
      return;
    }
    record.change.id = old.change.id;
    r.changes[at] = record;
  }

  private propose(r: Run, c: CallRecord, { pending, card, about }: Proposal) {
    const key = sha([about, r.input.session_id, r.input.project_id, r.sentWork]);
    const id = randomUUID();
    const now = Date.now();
    // One message stands for one memory: forgetting it must not take another with it.
    const single = (p: ProposalRecord): boolean =>
      pending.kind === 'memory' &&
      pending.data.op === 'remember' &&
      p.pending?.kind === 'memory' &&
      p.pending.data.op === 'remember';
    let replaced = false;
    for (const p of r.proposals)
      if (p.card.state === 'pending' && (p.key === key || single(p))) {
        this.closeCard(r, p, 'replaced');
        replaced = true;
      }
    if (replaced && pending.kind === 'memory')
      c.content = `${c.content ?? ''}\n這張確認卡取代了這一則先前那張。一則訊息只能記一條：有好幾件事就寫在同一條 content 裡，再呼叫一次。`;
    r.proposals = r.proposals.filter((p) => p.card.state !== 'replaced');
    const record: ProposalRecord = {
      key,
      pending,
      ...(pending.kind === 'memory' && pending.data.op !== 'remember'
        ? { memory: pending.data.id }
        : {}),
      card: {
        ...card,
        kind: 'confirmation',
        id,
        expires_at: new Date(now + CONFIRM_MS).toISOString(),
        state: 'pending',
        outcome: null,
        change: null,
      },
    };
    // A slower model cannot bring back what a later message already changed.
    for (const row of this.db
      .prepare<[string, string], Row>(
        `SELECT * FROM bot_tasks WHERE id<>? AND EXISTS(
           SELECT 1 FROM json_each(state,'$.proposals') WHERE json_extract(value,'$.key')=?)`,
      )
      .all(r.task.id, key)) {
      if (row.seq > r.task.seq) {
        this.closeCard(r, record, 'replaced');
        break;
      }
      const other = unpack(row);
      const old = other.proposals.filter((p) => p.key === key && p.card.state === 'pending');
      for (const p of old) this.closeCard(other, p, 'replaced');
      if (old.length > 0) this.settleWait(other);
    }
    r.proposals.push(record);
  }

  /** All calls have a result: back to the model, or the end of a single step done again. */
  private hand(r: Run) {
    this.update(r, (now) => {
      const t = said(now);
      const confirmed = now.calls.find((c) => c.approved !== undefined);
      if (confirmed) {
        const p = now.proposals.find((x) => x.card.id === confirmed.approved);
        const why = now.calls.flatMap((c) => c.why ?? []).join(t('；', '；', '; '));
        if (p && why !== '') {
          const broken = now.broken;
          this.notDone(now, p, why, why, why);
          // The answer stands: what was not done is a step of its own, tried again by itself.
          const alone = now.calls.every(
            (c) =>
              c.why === undefined ||
              now.changes.some(
                (x) =>
                  x.change.state === 'failed' &&
                  x.again?.name === c.call.name &&
                  x.work?.id === (c.call.input as { work_id?: string }).work_id,
              ),
          );
          if (alone && broken !== true) delete now.broken;
        } else if (p) p.card.outcome = t('照你說的做了', '照你说的做了', 'Done');
        now.calls = [];
        now.phase = 'wait';
        this.settleWait(now);
        return;
      }
      if (now.only !== undefined) {
        const record = now.changes.find((c) => c.change.id === now.only);
        delete now.only;
        now.calls = [];
        now.phase = 'wait';
        const label = record?.change.label ?? '';
        const ok = record?.change.state === 'done';
        if (!ok) now.broken = true;
        now.task.reply = paragraphs(
          now.task.reply,
          ok || record === undefined
            ? t(`重試後：${label}。`, `重试后：${label}。`, `After trying again: ${label}.`)
            : this.stillFailed(now, record),
        );
        this.settleWait(now);
        return;
      }
      now.log.push({
        role: 'tool',
        results: now.calls.map((c) => ({
          id: c.call.id,
          name: c.call.name,
          content: c.content ?? '',
          failed: c.failed ?? false,
        })),
      });
      now.calls = [];
      this.ask(now);
    });
  }

  /** The cards as they are now: what the model picked, what was done, what waits. */
  private compose(r: Run) {
    const { task } = r;
    const t = said(r);
    const todo: ChangeRecord[] =
      task.status === 'cancelled'
        ? r.calls.flatMap((c) => {
            const tool = this.tools(r).find((x) => x.name === c.call.name);
            if (c.state === 'done' || tool === undefined || tool.level === 'read') return [];
            const { work_id } = c.call.input as { work_id?: string };
            return [
              {
                work: work_id === undefined ? null : rowOf(work_id, this.services),
                change: {
                  id: randomUUID(),
                  what: WHAT[tool.name] ?? ('other' as const),
                  label: tool.label(t),
                  note: null,
                  platform: null,
                  state: 'todo' as const,
                  can_undo: false,
                  can_retry: false,
                  from_revision: null,
                  to_revision: null,
                },
              },
            ];
          })
        : [];
    const changes = [...r.changes, ...todo];
    const [only] = changes;
    const cards: BotCard[] = [...(r.shown ?? [])];
    if (changes.length === 1 && only?.change.what === 'body' && only.change.state !== 'failed') {
      const { from_revision: from, to_revision: to } = only.change;
      if (only.work !== null && from !== null && to !== null) {
        const plain = (md: string) =>
          isTypedWork(only.work?.type ?? '') ? parseWorkSource(md).body : md;
        cards.push(
          editCard(only.work, only.change, {
            before: plain(this.deps.works.revisionMarkdown(only.work.id, from)),
            after: plain(this.deps.works.revisionMarkdown(only.work.id, to)),
          }),
        );
      }
    }
    if (cards.length === (r.shown ?? []).length)
      for (const id of new Set(changes.map((c) => c.work?.id ?? null)))
        cards.push({
          kind: 'done',
          work: changes.findLast((c) => c.work?.id === (id ?? undefined))?.work ?? null,
          steps: changes.filter((c) => (c.work?.id ?? null) === id).map((c) => c.change),
        });
    cards.push(...r.proposals.map((p) => p.card));
    task.cards = cards;
    // For apps from before QC-285.
    delete task.confirmation;
    const first = r.proposals.find(
      (p) =>
        p.card.state === 'pending' && (p.card.action === 'reminder' || p.card.action === 'memory'),
    )?.card;
    if (first && (first.action === 'reminder' || first.action === 'memory'))
      task.confirmation = {
        id: first.id,
        kind: first.action,
        summary: [first.subject ?? first.question, first.when, ...first.effects]
          .filter(Boolean)
          .join('\n'),
        expires_at: first.expires_at,
      };
    const works = cards.find((c) => c.kind === 'works' || c.kind === 'choices');
    if (works) task.results = works.items.map(({ id, title, type }) => ({ id, title, type }));
    else delete task.results;
  }

  // ---- Waiting -----------------------------------------------------------------------

  private async wait(r: Run) {
    const now = Date.now();
    if (r.proposals.some((p) => due(p, now))) {
      this.db.transaction(() => {
        const fresh = unpack(this.row(r.task.id));
        if (!this.same(fresh, r)) return;
        for (const p of fresh.proposals) if (due(p, now)) this.closeCard(fresh, p, 'expired');
        this.settleWait(fresh);
      })();
      return;
    }
    const { watch } = r;
    if (watch === undefined || (watch.at !== null && Date.parse(watch.at) > now)) {
      this.settleWait(r);
      return;
    }
    await this.check(r, watch);
  }
  /** Looks at what the work still lacks and says so under the reply. */
  private async check(r: Run, watch: Watch) {
    const { works, variants } = this.deps;
    const t = said(r);
    const [there] = works.dated({ ids: [watch.work_id] });
    if (there === undefined) {
      this.end(
        r,
        'failed',
        paragraphs(
          r.said ?? '',
          t('作品已經不在，沒有檢查。', '作品已经不在，没有检查。', 'The work is gone.'),
        ),
      );
      return;
    }
    const revision = works.get(watch.work_id).current_revision_id;
    const versions = watch.platforms.map((p) => variants.currentRevision(watch.work_id, p));
    const accounts = this.deps.accounts();
    const lists = await Promise.all(
      watch.platforms.map((p) => variants.checklist(watch.work_id, p, accounts)),
    );
    if (this.suspended()) return;
    this.principal(r);
    this.db.transaction(() => {
      const now = unpack(this.row(r.task.id));
      if (!this.same(now, r)) return;
      if (
        works.get(watch.work_id).current_revision_id !== revision ||
        watch.platforms.some((p, i) => variants.currentRevision(watch.work_id, p) !== versions[i])
      ) {
        this.defer(now, 500);
        return;
      }
      now.task.work_title = there.title;
      now.revision = revision;
      const blocking = lists.reduce((sum, x) => sum + x.counts.blocking, 0);
      const found = [
        blocking > 0
          ? t(
              `《${there.title}》還有 ${String(blocking)} 項擋著，不能發：`,
              `《${there.title}》还有 ${String(blocking)} 项挡着，不能发：`,
              `“${there.title}” has ${String(blocking)} blocking issues:`,
            )
          : t(
              `《${there.title}》沒有擋著的項目，可以發了。`,
              `《${there.title}》没有挡着的项目，可以发了。`,
              `Nothing blocks “${there.title}”.`,
            ),
        ...lists.map((c) => describeCheck(c, platformName(c.platform, this.context(now)), t)),
      ].join('\n');
      const until = watch.until === null ? Infinity : Date.parse(watch.until);
      const over = until <= Date.now();
      const base = now.said ?? '';
      if (watch.at !== null || blocking === 0 || over) {
        for (const s of now.task.steps) if (s.status === 'waiting') s.status = 'succeeded';
        delete now.watch;
        now.task.next_run_at = null;
        now.task.reply = paragraphs(
          base,
          over && blocking > 0 ? t('時間到了。', '时间到了。', 'Time is up.') + found : found,
        );
        now.said = now.task.reply;
      } else {
        const next = Math.min(Date.now() + WATCH_MS, until);
        now.task.next_run_at = new Date(next).toISOString();
        now.task.reply = paragraphs(
          base,
          found,
          t(
            '作品一改動我就會再看一次。',
            '作品一改动我就会再看一次。',
            'I will look again whenever the work changes.',
          ) +
            (watch.until === null
              ? ''
              : t('追蹤到 ', '追踪到 ', ' Until ') +
                clockOf(until, this.context(now).zone) +
                t('。', '。', '.')),
        );
      }
      this.settleWait(now);
    })();
  }

  // ---- Without a model ---------------------------------------------------------------

  /** The few fixed sentences that need no model. */
  private offline(r: Run): boolean {
    const command = offlineCommand(r.task.text);
    if (command === undefined) return false;
    const t = said(r);
    if (command.action === 'hello') {
      this.end(
        r,
        'succeeded',
        t(
          '你好！在「設定 → AI 服務」連接模型後，就可以查作品、寫稿、改稿、補平台資料和設提醒。',
          '你好！在“设置 → AI 服务”连接模型后，就可以查作品、写稿、改稿、补平台资料和设提醒。',
          'Hello! Connect a model in Settings → AI services, and I can look up works, write, edit, fill in platform data and set reminders.',
        ),
      );
      return true;
    }
    if (command.action === 'count') {
      const works = this.deps.works.dated({
        type: 'article',
        ...(r.input.project_id === undefined ? {} : { project_id: r.input.project_id }),
      });
      step(r, t('查作品', '查作品', 'Look up works'));
      r.shown =
        works.length === 0
          ? []
          : [
              {
                kind: 'works',
                total: works.length,
                items: rowsOf(works, this.services),
                show: 'status',
              },
            ];
      const n = String(works.length);
      this.end(r, 'succeeded', t(`共有 ${n} 篇文章。`, `共有 ${n} 篇文章。`, `${n} articles.`));
      return true;
    }
    if (r.task.work_id === null) {
      this.end(
        r,
        'succeeded',
        t('請先選擇要檢查的作品。', '请先选择要检查的作品。', 'Pick the work to check first.'),
      );
      return true;
    }
    const at = deadline(r.task.text, new Date());
    const goesOn = command.action === 'watch';
    r.watch = {
      work_id: r.task.work_id,
      platforms: command.platforms,
      at: goesOn ? null : (at ?? new Date().toISOString()),
      until: goesOn ? at : null,
    };
    r.said = '';
    r.task.next_run_at = r.watch.at;
    step(r, t('發布檢查', '发布检查', 'Publishing check'), '', 'waiting');
    if (at !== null && !goesOn)
      r.task.reply = t(
        `我會在 ${clockOf(Date.parse(at), this.context(r).zone)} 檢查《${r.task.work_title ?? ''}》。`,
        `我会在 ${clockOf(Date.parse(at), this.context(r).zone)} 检查《${r.task.work_title ?? ''}》。`,
        `I will check “${r.task.work_title ?? ''}” at ${clockOf(Date.parse(at), this.context(r).zone)}.`,
      );
    r.phase = 'wait';
    this.settleWait(r);
    return true;
  }
}

/** What kind of change a tool would have made, when it did not. */
const WHAT: Readonly<Partial<Record<string, BotChange['what']>>> = {
  article_create: 'create',
  article_edit: 'body',
  work_restore_version: 'restore',
  works_update_meta: 'status',
  works_trash: 'trash',
  works_restore: 'restore',
  project_create: 'project',
  project_manage: 'project',
  works_assign_projects: 'project',
  project_groups_manage: 'project',
  work_assets_manage: 'asset',
  platform_fill: 'platform',
  platform_set: 'platform',
  last_change_undo: 'restore',
  job_retry: 'other',
  reminder_create: 'reminder',
  reminder_change: 'reminder',
  memory_save: 'memory',
  memory_change: 'memory',
};

/** Nothing the turn keeps says any more what a withdrawn memory said. */
function withoutMemory(r: Run, id: string): void {
  const clean = (cards: BotCard[]): BotCard[] =>
    cards.flatMap<BotCard>((c) => {
      if (c.kind !== 'memories') return [c];
      const items = c.items.filter((i) => i.id !== id);
      return items.length === 0
        ? []
        : [{ ...c, total: c.total - c.items.length + items.length, items }];
    });
  r.results = r.results.map(([ref, cards]) => [ref, clean(cards)]);
  if (r.shown) r.shown = clean(r.shown);
}

const due = (p: ProposalRecord, now: number): boolean =>
  p.card.state === 'pending' && Date.parse(p.card.expires_at) <= now;

/** Only the platform that failed, when a call did several. */
function narrowed(input: unknown, done: Done): unknown {
  return done.change.platform === null || typeof input !== 'object' || input === null
    ? input
    : { ...input, platforms: [done.change.platform] };
}

/** A look-up has nothing to record. */
const unused = {
  job: '',
  save: () => fail('a look-up cannot save'),
  wait: () => fail('a look-up cannot wait'),
};
function fail(why: string): never {
  throw new Error(why);
}

function requireAuthor(actor: Principal) {
  if (actor.kind === 'agent')
    throw new ServiceError(403, 'forbidden', 'Owner or paired device required');
}

/** The language of the app the author wrote in: for buttons, states and errors. */
const spoken = (input: BotSendRequest) =>
  language({ interface_language: input.interface_language ?? language(input) });
const said = (r: Run): Say => translate({ interface_language: spoken(r.input) });

function step(r: State, label: string, detail = '', status: BotStep['status'] = 'succeeded') {
  r.task.steps.push({ label, detail, status });
}

const paragraphs = (...parts: string[]): string => parts.filter((p) => p !== '').join('\n\n');

/** The oldest long results make room when the whole would not fit a job. */
function fitted(messages: State['log']): State['log'] {
  const size = (m: State['log'][number]): number => JSON.stringify(m).length;
  let total = messages.reduce((n, m) => n + size(m), 0);
  return messages.map((m) => {
    if (m.role !== 'tool' || total <= STEP_CHARS) return m;
    const shorter = {
      ...m,
      results: m.results.map((x) =>
        x.content.length > 2000 ? { ...x, content: '（較早的結果已省略；還需要就再查一次。）' } : x,
      ),
    };
    total -= size(m) - size(shorter);
    return shorter;
  });
}

function asToolError(e: unknown, t: Say): ToolError {
  if (e instanceof ToolError) return e;
  if (e instanceof ServiceError) {
    switch (e.code) {
      case 'revision_conflict':
        return new ToolError(
          '作者剛剛改過，沒有覆蓋。重新讀最新的內容再試。',
          t(
            '原稿剛剛有更新，沒有覆蓋',
            '原稿刚刚有更新，没有覆盖',
            'It was just changed, so nothing was overwritten',
          ),
        );
      case 'not_found':
      case 'work_in_trash':
        return new ToolError('找不到，可能已經刪除或移到回收站。重新查一次。');
      case 'ai_key_missing':
      case 'ai_consent_required':
        return new ToolError(
          '這件事需要的 AI 服務還沒設定好。請作者到 Mac 的「設定 → AI 服務」處理。',
          t('AI 服務還沒設定好', 'AI 服务还没设置好', 'The AI service is not set up'),
        );
      default:
        return new ToolError(
          `沒有做成（${e.code}）。告訴作者這一步失敗了。`,
          t('這一步沒有做成', '这一步没有做成', 'This step did not work'),
        );
    }
  }
  return new ToolError(
    '這個工具出錯了，沒有做成。告訴作者這一步失敗了。',
    t('這一步沒有做成', '这一步没有做成', 'This step did not work'),
  );
}

function asFailure(e: unknown): Failure {
  if (e instanceof Failure) return e;
  if (e instanceof ServiceError) {
    if (e.code === 'ai_key_missing' || e.code === 'ai_consent_required')
      return new Failure('setup_needed');
    if (e.code === 'revision_conflict') return new Failure('changed');
    if (e.code === 'forbidden')
      return new Failure('interrupted', (t) =>
        t('裝置已取消配對。', '设备已取消配对。', 'The device is no longer paired.'),
      );
    return new Failure('unknown', undefined, e.code);
  }
  return new Failure('unknown', undefined, e instanceof Error ? e.name : null);
}
