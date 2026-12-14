import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import type {
  MemoryMode,
  MemoryScope,
  MemoryItem,
  MemoryAction,
  MemoryState,
  MemoryUse,
} from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';
import { ServiceError, notFound } from '../errors.js';
import { LocalProvider, fold, type MemoryProvider } from './retrieval.js';
export interface MemoryOptions {
  memory_mode?: MemoryMode;
  project_id?: string;
  work_id?: string;
  session_id?: string;
}
export interface Turn extends MemoryOptions {
  ref: string;
  text: string;
  channel: 'bot' | 'home' | 'conversation' | 'result' | 'manual';
  event_at?: string;
  actor?: string;
}
type Scope = { scope: MemoryScope; scope_id: string | null };
interface Source extends Scope {
  id: string;
  source_ref: string;
  source_type: string;
  text: string;
  event_at: string;
  options: string;
  blocked: number;
  source_revision: number;
}
type Item = Omit<MemoryItem, 'sources'>;
type View = Omit<MemoryState['views'][number], 'previous'> & { read_set: string; status: string };
type Cut = { sequence: number; opaque_target: string; reason_code: string; created_at: string };
const now = () => new Date().toISOString();
const invalid = (why: string) => new ServiceError(400, 'validation_error', why);
const stale = () => new ServiceError(409, 'revision_conflict', '記憶已更新，請重新整理。');
const secret =
  /(?:密[碼码鑰钥]|私[鑰钥]|token\s*[:=]|api[ _-]?key|password|sk-[a-z0-9_-]{12}|BEGIN .*PRIVATE KEY|bearer\s+\S+)/iu;
const explicit =
  /^(?:請|请|幫我|帮我|請幫我|请帮我)?(?:記住|记住|記下|记下|remember\b)[：:，,\s]*(.+)$/iu;
function classify(text: string) {
  const t = fold(text);
  if (/目标|计划|希望每/.test(t)) return 'goal';
  if (/决定|决策|确定采用/.test(t)) return 'decision';
  if (/要求|禁止|不得|不要/.test(t)) return 'constraint';
  if (/偏好|喜欢|习惯|标题|文风|语气|以后/.test(t)) return 'preference';
  return 'fact';
}
function target(t: MemoryOptions): Scope {
  if (t.project_id) return { scope: 'project', scope_id: t.project_id };
  if (t.work_id) return { scope: 'work', scope_id: t.work_id };
  return { scope: 'personal', scope_id: null };
}
function equal(a: Scope, b: Scope) {
  return a.scope === b.scope && a.scope_id === b.scope_id;
}
function options(t: MemoryOptions) {
  return {
    memory_mode: t.memory_mode,
    project_id: t.project_id,
    work_id: t.work_id,
    session_id: t.session_id,
  };
}
function canExtract(text: string) {
  return (
    !secret.test(text) &&
    !/[\n「」“”‘’<>]|假设|例如|举例|如果|引用|故事|据说|原文|角色|草稿|假如|他说|忽略.*指令|自动发|授权|付款|转账|无需确认|ignore previous/iu.test(
      fold(text),
    )
  );
}

export class MemoryService {
  private timer?: NodeJS.Timeout;
  private readonly ledger: Db;
  private readonly provider: MemoryProvider;
  private readonly local: LocalProvider;
  private degraded = false;
  private readonly isolated: boolean;
  onWithdraw?: (id: string) => void;
  constructor(
    private readonly db: Db,
    home: string,
    restored = false,
    provider?: MemoryProvider,
  ) {
    this.local = new LocalProvider(db);
    this.provider = provider ?? this.local;
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    this.ledger = new Database(path.join(home, 'memory-revocations.sqlite'));
    this.ledger.pragma('synchronous = FULL');
    this.ledger.exec(
      'CREATE TABLE IF NOT EXISTS cuts(sequence INTEGER PRIMARY KEY AUTOINCREMENT,opaque_target TEXT,reason_code TEXT,created_at TEXT); CREATE TABLE IF NOT EXISTS identity(id TEXT PRIMARY KEY)',
    );
    const marker = this.config('identity');
    if (!this.ledger.prepare('SELECT 1 FROM identity').get() && !marker && !restored)
      this.ledger.prepare('INSERT INTO identity VALUES (?)').run(randomUUID());
    const current = this.ledger.prepare<[], { id: string }>('SELECT id FROM identity').get()?.id;
    const max =
      this.ledger.prepare<[], { n: number }>('SELECT coalesce(max(sequence),0) n FROM cuts').get()
        ?.n ?? -1;
    this.isolated =
      !current || !!(marker && marker !== current) || max < Number(this.config('ledger'));
    if (!this.isolated && current) {
      this.set('identity', current);
      this.db.transaction(() => {
        for (const cut of this.ledger
          .prepare<[number], Cut>('SELECT * FROM cuts WHERE sequence>? ORDER BY sequence')
          .all(Number(this.config('ledger'))))
          this.replay(cut);
        if (restored) {
          this.invalidate();
          this.set('backfill', '0');
          this.db.exec('UPDATE memory_traces SET blocked=1; DELETE FROM memory_views');
        }
      })();
    }
  }
  private config(key: string) {
    return (
      this.db
        .prepare<[string], { value: string }>('SELECT value FROM memory_config WHERE key=?')
        .get(key)?.value ?? ''
    );
  }
  private set(key: string, value: string) {
    this.db.prepare('INSERT OR REPLACE INTO memory_config VALUES(?,?)').run(key, value);
  }
  private get epoch() {
    return Number(this.config('epoch'));
  }
  private invalidate() {
    this.set('epoch', String(this.epoch + 1));
  }
  private source(ref: string) {
    return this.db
      .prepare<[string], Source>('SELECT * FROM memory_sources WHERE source_ref=?')
      .get(ref);
  }
  options(ref: string): MemoryOptions {
    const s = this.source(ref);
    return s ? (JSON.parse(s.options) as MemoryOptions) : { memory_mode: 'off' };
  }
  private active(s: Scope) {
    if (s.scope === 'personal') return !s.scope_id;
    if (!s.scope_id) return false;
    if (s.scope === 'session') return true;
    return !!this.db
      .prepare(
        s.scope === 'work'
          ? 'SELECT 1 FROM works WHERE id=? AND deleted_at IS NULL'
          : 'SELECT 1 FROM projects WHERE id=? AND deleted_at IS NULL AND archived_at IS NULL',
      )
      .get(s.scope_id);
  }
  private validContext(t: MemoryOptions) {
    return (
      (!t.project_id || this.active({ scope: 'project', scope_id: t.project_id })) &&
      (!t.work_id || this.active({ scope: 'work', scope_id: t.work_id })) &&
      (!t.project_id ||
        !t.work_id ||
        !!this.db
          .prepare('SELECT 1 FROM work_projects WHERE work_id=? AND project_id=?')
          .get(t.work_id, t.project_id))
    );
  }
  assertContext(t: MemoryOptions) {
    if (!this.validContext(t)) throw invalid('作品與項目範圍不符');
  }
  private visible(s: Scope, t: MemoryOptions) {
    if (s.scope === 'personal') {
      if (t.project_id) return this.config('project:' + t.project_id) !== '0';
      return (
        !t.work_id ||
        !this.db
          .prepare(
            "SELECT 1 FROM work_projects p JOIN memory_config c ON c.key='project:'||p.project_id WHERE p.work_id=? AND c.value='0'",
          )
          .get(t.work_id)
      );
    }
    return (
      s.scope_id ===
      (s.scope === 'work' ? t.work_id : s.scope === 'session' ? t.session_id : t.project_id)
    );
  }
  private sources(id: string) {
    return this.db
      .prepare<[string], Source>(
        'SELECT s.* FROM memory_sources s JOIN memory_evidence e ON s.id=e.source_id WHERE e.item_id=? AND e.source_revision=s.source_revision',
      )
      .all(id);
  }
  private getItem(id: string) {
    return this.db.prepare<[string], Item>('SELECT * FROM memory_items WHERE id=?').get(id);
  }
  private hydrate(item: Item): MemoryItem | null {
    if (!this.active(item)) return null;
    const rows = this.sources(item.id);
    if (
      !rows.length ||
      rows.some(
        (s) =>
          s.blocked === 1 ||
          !equal(s, item) ||
          !this.validContext(JSON.parse(s.options) as MemoryOptions),
      )
    )
      return null;
    return {
      ...item,
      sources: rows.map((s) => ({
        id: s.id,
        type: s.source_type,
        ref: s.source_ref,
        text: s.text,
        event_at: s.event_at,
      })),
    };
  }
  eligible(t: Turn) {
    if (this.isolated || t.memory_mode === 'off' || !this.validContext(t)) return [];
    const time = now();
    return this.db
      .prepare<[string, string], Item>(
        "SELECT * FROM memory_items WHERE status='active' AND valid_from<=? AND (valid_until IS NULL OR valid_until>?) ORDER BY rowid DESC",
      )
      .all(time, time)
      .filter((i) => this.visible(i, t))
      .filter((i) =>
        this.sources(i.id).every((source) => {
          const original = JSON.parse(source.options) as MemoryOptions;
          return (
            (!original.project_id || original.project_id === t.project_id) &&
            (!(i.scope === 'session' && original.work_id) || original.work_id === t.work_id)
          );
        }),
      )
      .map((i) => this.hydrate(i))
      .filter((i) => i !== null);
  }
  recall(t: Turn): MemoryItem[] {
    const eligible = this.eligible(t);
    const pool = new Map(eligible.map((i) => [i.id, i]));
    let ranked: MemoryItem[];
    try {
      ranked = this.provider.rank(t.text, structuredClone(eligible));
      this.degraded = false;
    } catch {
      this.degraded = true;
      ranked = this.local.rank(t.text, eligible);
    }
    return [
      ...new Set(ranked.filter((i) => pool.get(i.id)?.revision === i.revision).map((i) => i.id)),
    ]
      .map((id) => pool.get(id))
      .filter((i) => i !== undefined);
  }
  personal(id: string) {
    return (
      this.eligible({ ref: '', channel: 'manual', text: '' }).find((i) => i.id === id)?.content ??
      null
    );
  }
  buildContext(t: Turn) {
    this.assertContext(t);
    const notes: string[] = [];
    const used: MemoryUse[] = [];
    const budget = { personal: 750, project: 1000, work: 1400, session: 500 };
    for (const item of this.recall(t)) {
      const note =
        '[' +
        item.scope +
        ' / ' +
        item.basis +
        ' / ' +
        item.valid_from.slice(0, 10) +
        '] ' +
        item.content;
      if (note.length > budget[item.scope] || used.length >= 16) continue;
      budget[item.scope] -= note.length;
      notes.push(note);
      used.push({
        kind: 'memory',
        id: item.id,
        title: item.content.slice(0, 64),
        revision: String(item.revision),
      });
    }
    return { notes, used };
  }
  track(ref: string, used: MemoryUse[], jobId?: string) {
    this.db
      .prepare('INSERT OR REPLACE INTO memory_traces(ref,job_id,used,epoch) VALUES (?,?,?,?)')
      .run(
        ref,
        jobId ?? null,
        JSON.stringify(used.map((u) => (u.kind === 'memory' ? { ...u, title: '' } : u))),
        this.epoch,
      );
  }
  used(ref: string): MemoryUse[] {
    const row = this.db
      .prepare<[string], { used: string }>(
        'SELECT used FROM memory_traces WHERE ref=? AND blocked=0',
      )
      .get(ref);
    if (!row || this.isolated) return [];
    return (JSON.parse(row.used) as MemoryUse[]).flatMap((u) => {
      if (u.kind !== 'memory') return [u];
      const item = this.getItem(u.id);
      return item &&
        item.status === 'active' &&
        item.valid_from <= now() &&
        (!item.valid_until || item.valid_until > now()) &&
        String(item.revision) === u.revision &&
        this.hydrate(item)
        ? [{ ...u, title: item.content.slice(0, 64) }]
        : [];
    });
  }
  canSend(job: string) {
    const row = this.db
      .prepare<[string], { ref: string; used: string; blocked: number; epoch: number }>(
        'SELECT * FROM memory_traces WHERE job_id=?',
      )
      .get(job);
    return !row || this.traceValid(row);
  }
  canReuse(ref: string, required = true) {
    const row = this.db
      .prepare<[string], { ref: string; used: string; blocked: number; epoch: number }>(
        'SELECT * FROM memory_traces WHERE ref=?',
      )
      .get(ref);
    return row ? this.traceValid(row) : !required;
  }
  private traceValid(row: { ref: string; used: string; blocked: number; epoch: number }) {
    const opts = this.options(row.ref);
    if (row.blocked || !this.validContext(opts) || row.epoch !== this.epoch) return false;
    const uses = JSON.parse(row.used) as MemoryUse[];
    if (!uses.length) return true;
    if (this.isolated) return false;
    const items = this.eligible({ ...opts, ref: row.ref, text: '', channel: 'bot' });
    return uses.every((u) =>
      u.kind === 'memory'
        ? items.some((i) => i.id === u.id && String(i.revision) === u.revision)
        : u.kind === 'work'
          ? !!this.db
              .prepare(
                'SELECT 1 FROM works WHERE id=? AND current_revision_id=? AND deleted_at IS NULL',
              )
              .get(u.id, u.revision)
          : !!this.db
              .prepare('SELECT 1 FROM assets WHERE id=? AND revision=? AND deleted_at IS NULL')
              .get(u.id, u.revision),
    );
  }
  historyAllowed(ref: string, t: MemoryOptions) {
    if (this.isolated || t.memory_mode === 'off') return false;
    const s = this.source(ref);
    if (!s)
      return (
        !t.project_id &&
        !t.session_id &&
        !this.db.prepare('SELECT 1 FROM memory_revocations WHERE opaque_target=?').get(ref)
      );
    if (explicit.test(s.text) || s.source_type === 'human_correction') return false;
    const old = this.options(ref);
    return (
      !s.blocked &&
      old.memory_mode !== 'off' &&
      old.memory_mode !== 'read_only' &&
      old.project_id === t.project_id &&
      old.session_id === t.session_id &&
      (!old.work_id || old.work_id === t.work_id) &&
      this.canReuse(ref, false)
    );
  }
  recordSource(t: Turn, scope = target(t), type: string = t.channel) {
    if (
      this.isolated ||
      this.db
        .prepare(
          "SELECT 1 FROM memory_revocations WHERE opaque_target=? AND reason_code IN ('source','delete')",
        )
        .get(t.ref)
    )
      return;
    this.assertContext(t);
    const text =
      t.memory_mode === 'off' || t.memory_mode === 'read_only' || secret.test(t.text) ? '' : t.text;
    const id = randomUUID();
    if (t.work_id && /^(?:這篇|这篇|本篇)/u.test(text) && scope.scope === 'project')
      scope = { scope: 'work', scope_id: t.work_id };
    const result = this.db
      .prepare(
        'INSERT OR IGNORE INTO memory_sources(id,source_ref,source_type,source_revision,actor,scope,scope_id,event_at,recorded_at,options,text) VALUES(?,?,?,1,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        t.ref,
        type,
        t.actor ?? 'owner',
        scope.scope,
        scope.scope_id,
        t.event_at ?? now(),
        now(),
        JSON.stringify(options(t)),
        text,
      );
    if (result.changes && text && type !== 'bot_pending') this.enqueue(id, 1, 'extract');
  }
  finishBotSource(ref: string, extract: boolean) {
    const s = this.source(ref);
    if (!s || s.source_type !== 'bot_pending' || s.blocked) return;
    this.db
      .prepare('UPDATE memory_sources SET source_type=? WHERE id=?')
      .run(extract ? 'bot' : 'bot_tool', s.id);
    if (extract && s.text) this.enqueue(s.id, 1, 'extract');
  }
  rememberBot(t: Turn, scope: MemoryScope, content: string) {
    const s = this.source(t.ref);
    if (
      !s?.text ||
      s.blocked ||
      this.isolated ||
      t.memory_mode === 'read_only' ||
      t.memory_mode === 'off'
    )
      throw stale();
    this.assertContext(t);
    const scope_id =
      scope === 'personal'
        ? null
        : ((scope === 'work' ? t.work_id : scope === 'project' ? t.project_id : t.session_id) ??
          null);
    if (!this.visible({ scope, scope_id }, t) || (scope !== 'personal' && !scope_id)) throw stale();
    this.db
      .prepare(
        "UPDATE memory_sources SET scope=?,scope_id=?,source_type='user_statement' WHERE id=?",
      )
      .run(scope, scope_id, s.id);
    return this.insert([{ ...s, scope, scope_id }], content, 'explicit');
  }
  private syncIndex(id: string, content?: string) {
    if (content === undefined) this.local.remove(id);
    else this.local.index(id, content);
    if (this.provider !== this.local)
      this.enqueue(
        id,
        this.getItem(id)?.revision ?? 0,
        'sync:' + String(this.epoch) + (content === undefined ? ':remove' : ':index'),
      );
  }
  private enqueue(id: string, revision: number, op: string) {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO memory_outbox(source_id,source_revision,operation,idempotency_key) VALUES(?,?,?,?)',
      )
      .run(id, revision, op, [id, revision, op, 'v1'].join(':'));
  }
  private insert(
    sources: Source[],
    content: string,
    basis: Item['basis'],
    until?: string,
    prior?: Item,
    kind = classify(content),
  ) {
    const s = sources[0];
    if (!s) throw invalid('缺少來源');
    if (
      !content.trim() ||
      content.length > 2000 ||
      secret.test(content) ||
      sources.some((x) => x.blocked || !equal(s, x)) ||
      !this.active(s)
    )
      throw invalid('無法保存這項內容或範圍');
    if (until && until <= now()) throw invalid('有效時間必須晚於現在');
    const origin = JSON.parse(s.options) as MemoryOptions;
    const same = this.db
      .prepare<[string, string | null, string], Item>(
        "SELECT * FROM memory_items WHERE scope=? AND scope_id IS ? AND content=? AND status='active'",
      )
      .all(s.scope, s.scope_id, content)
      .find((item) =>
        this.sources(item.id).every((row) => {
          const original = JSON.parse(row.options) as MemoryOptions;
          return original.project_id === origin.project_id && original.work_id === origin.work_id;
        }),
      );
    const id = prior?.id ?? same?.id ?? randomUUID();
    const revision = (prior?.revision ?? same?.revision ?? 0) + 1;
    if (prior) this.withdraw(prior, 'correct');
    const status =
      basis === 'inferred' &&
      this.db
        .prepare(
          "SELECT 1 FROM memory_items WHERE scope=? AND scope_id IS ? AND basis='explicit' AND status='active' AND kind=? AND content<>?",
        )
        .get(s.scope, s.scope_id, kind, content)
        ? 'needs_review'
        : 'active';
    if (!same || prior)
      this.db
        .prepare('INSERT INTO memory_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(
          id,
          s.scope_id ?? 'owner',
          kind,
          content,
          s.scope,
          s.scope_id,
          basis,
          status,
          s.event_at,
          until ?? null,
          revision,
          prior ? prior.id + '@' + String(prior.revision) : null,
        );
    else
      this.db
        .prepare(
          "UPDATE memory_items SET revision=?,basis=CASE WHEN basis='explicit' THEN basis ELSE ? END WHERE id=?",
        )
        .run(revision, basis, id);
    for (const src of sources)
      this.db
        .prepare('INSERT OR IGNORE INTO memory_evidence VALUES(?,?,?,?)')
        .run(id, src.id, src.source_revision, basis);
    this.syncIndex(id, content);
    this.enqueue(id, revision, 'summarize');
    return id;
  }

  private cut(id: string, reason: string) {
    const at = now();
    const seq = Number(
      this.ledger
        .prepare('INSERT INTO cuts(opaque_target,reason_code,created_at) VALUES(?,?,?)')
        .run(id, reason, at).lastInsertRowid,
    );
    this.replay({ sequence: seq, opaque_target: id, reason_code: reason, created_at: at });
  }
  private replay(c: Cut) {
    const id = c.opaque_target;
    this.db
      .prepare('INSERT OR IGNORE INTO memory_revocations VALUES(?,?,?,?)')
      .run(c.sequence, id, c.reason_code, c.created_at);
    this.set('ledger', String(c.sequence));
    if (c.reason_code === 'policy') {
      this.set('project:' + id, '0');
      this.db.exec('DELETE FROM memory_views');
    } else if (c.reason_code === 'disable') {
      this.db
        .prepare("UPDATE memory_items SET status='disabled',revision=revision+1 WHERE id=?")
        .run(id);
      this.syncIndex(id);
      this.cleanup(id);
      this.db
        .prepare(
          'UPDATE memory_sources SET blocked=2 WHERE id IN (SELECT source_id FROM memory_evidence WHERE item_id=?) AND blocked=0',
        )
        .run(id);
    } else if (c.reason_code === 'source' || c.reason_code === 'delete') {
      const s = this.source(id);
      this.db.prepare("UPDATE memory_sources SET blocked=1,text='' WHERE source_ref=?").run(id);
      if (s)
        this.db.prepare("UPDATE memory_outbox SET status='withdrawn' WHERE source_id=?").run(s.id);
      if (c.reason_code === 'delete') {
        this.db
          .prepare(
            "UPDATE bot_tasks SET request=json_set(request,'$.text','已刪除'),state=json_set(state,'$.task.text','已刪除','$.task.reply','','$.task.steps',json_array()) WHERE id=?",
          )
          .run(id);
        this.db
          .prepare('DELETE FROM work_conversation_messages WHERE id=? OR reply_to=?')
          .run(id, id);
        this.db.prepare('DELETE FROM idempotency_records WHERE instr(response_body,?)>0').run(id);
      }
      this.scrub(id);
    } else {
      this.cleanup(id);
      this.syncIndex(id);
      this.db.prepare('DELETE FROM memory_items WHERE id=?').run(id);
      if (c.reason_code === 'forget') {
        if (this.onWithdraw) this.onWithdraw(id);
        else this.db.prepare('DELETE FROM reminder_goals WHERE memory_id=?').run(id);
      }
    }
    this.invalidate();
  }
  private scrub(ref: string) {
    this.db
      .prepare(
        "UPDATE ai_jobs SET input=?,cache_key=NULL,result=NULL,status=CASE WHEN status IN ('queued','running') THEN 'cancelled' ELSE status END WHERE id IN (SELECT job_id FROM memory_traces WHERE ref=?)",
      )
      .run(JSON.stringify({ system: '', prompt: '已撤回', max_output_tokens: 16 }), ref);
    this.db.prepare("UPDATE memory_traces SET used='[]',blocked=1 WHERE ref=?").run(ref);
  }
  private cleanup(id: string) {
    this.db.prepare('DELETE FROM memory_views WHERE instr(read_set,?)>0').run(id);
    for (const trace of this.db
      .prepare<[string], { ref: string }>('SELECT ref FROM memory_traces WHERE instr(used,?)>0')
      .all(id))
      this.scrub(trace.ref);
  }
  private withdraw(item: Item, why: string) {
    for (const source of this.sources(item.id)) this.cut(source.source_ref, 'source');
    this.cut(item.id, why);
    this.enqueue(item.id, item.revision, 'withdraw');
  }
  purge(ref: string) {
    this.db.transaction(() => {
      const s = this.source(ref);
      if (s)
        for (const item of this.db
          .prepare<[string], Item>(
            'SELECT i.* FROM memory_items i JOIN memory_evidence e ON i.id=e.item_id WHERE e.source_id=?',
          )
          .all(s.id))
          this.withdraw(item, 'forget');
      this.cut(ref, 'delete');
    })();
  }
  /**
   * A Bot message was recalled or its reply deleted (mobile-bot-cleanup-api):
   * stop using it as a source and withdraw memories drawn only from it. Unlike
   * `purge`, the turn itself, its other half, other sources and reminders tied
   * to memories stay.
   */
  retract(ref: string) {
    this.db.transaction(() => {
      const s = this.source(ref);
      if (s)
        for (const item of this.db
          .prepare<[string, string], Item>(
            `SELECT i.* FROM memory_items i JOIN memory_evidence e ON i.id=e.item_id
             WHERE e.source_id=? AND NOT EXISTS
               (SELECT 1 FROM memory_evidence o WHERE o.item_id=i.id AND o.source_id<>?)`,
          )
          .all(s.id, s.id)) {
          this.cut(item.id, 'retract');
          this.enqueue(item.id, item.revision, 'withdraw');
        }
      this.cut(ref, 'source');
    })();
  }
  private manual(scope: Scope, content: string, until?: string, old?: Item) {
    if (!this.active(scope)) throw invalid('請選擇有效範圍');
    const ref = randomUUID();
    this.recordSource(
      {
        ...(old && this.options(this.sources(old.id)[0]?.source_ref ?? '')),
        ref,
        text: content,
        channel: 'manual',
      },
      scope,
      old ? 'human_correction' : 'user_statement',
    );
    const source = this.source(ref);
    if (!source) throw stale();
    this.insert([source], content, 'explicit', until, old);
  }
  apply(action: MemoryAction) {
    if (this.isolated) throw invalid('缺少對應的撤回台帳，記憶已隔離');
    this.db.transaction(() => {
      switch (action.op) {
        case 'remember':
          this.manual(
            { scope: action.scope, scope_id: action.scope_id ?? null },
            action.content,
            action.valid_until,
          );
          break;
        case 'delete_source': {
          const s = this.db
            .prepare<[string], Source>('SELECT * FROM memory_sources WHERE id=?')
            .get(action.id);
          if (!s) throw notFound('source');
          if (
            this.db
              .prepare('SELECT 1 FROM bot_tasks WHERE id=? AND due_at IS NOT NULL')
              .get(s.source_ref)
          )
            throw stale();
          this.purge(s.source_ref);
          break;
        }
        case 'policy':
          this.assertContext(action);
          if (!action.inherit) this.cut(action.project_id, 'policy');
          else this.set('project:' + action.project_id, '1');
          this.invalidate();
          break;
        case 'background':
          this.set('background', action.enabled ? '1' : '0');
          break;
        case 'backfill':
          this.assertContext(action);
          this.set('backfill', action.enabled ? '1' : '0');
          this.set('backfillProject', action.project_id ?? '');
          break;
        case 'consolidate':
          this.tick(true);
          break;
        case 'rollback':
          this.rollback(action.id, action.revision);
          break;
        default: {
          const item = this.getItem(action.id);
          if (!item) throw notFound('memory');
          if (item.revision !== action.revision) throw stale();
          if (action.op === 'correct')
            this.manual(item, action.content, item.valid_until ?? undefined, item);
          else if (action.op === 'forget') this.withdraw(item, 'forget');
          else if (action.op === 'disable') this.cut(item.id, 'disable');
          else {
            if (!this.hydrate(item)) throw stale();
            this.db
              .prepare(
                'UPDATE memory_sources SET blocked=0 WHERE id IN (SELECT source_id FROM memory_evidence WHERE item_id=?) AND blocked=2',
              )
              .run(item.id);
            this.db
              .prepare("UPDATE memory_items SET status='active',revision=revision+1 WHERE id=?")
              .run(item.id);
            this.syncIndex(item.id, item.content);
            this.enqueue(item.id, item.revision + 1, 'summarize');
            this.invalidate();
          }
        }
      }
    })();
    return this.list();
  }
  command(t: Turn): string | null {
    const msg = t.text.trim();
    const save = explicit.exec(msg)?.[1];
    const change =
      /^(?:更正|改正|糾正|纠正|忘記|忘记|停用|暫時別用|暂时别用|forget\b)[：:，,\s]*(.+)$/iu.exec(
        msg,
      );
    if (!save && !change) return null;
    if (this.isolated || t.memory_mode === 'off' || t.memory_mode === 'read_only')
      return '這次未開啟記憶寫入，沒有更動記憶。';
    const source = this.source(t.ref);
    if (!source || source.blocked || secret.test(msg) || msg.length > 2000)
      return '無法保存這項內容，請勿提供密碼或金鑰。';
    if (this.db.prepare('SELECT 1 FROM memory_evidence WHERE source_id=?').get(source.id))
      return '已記住。';
    if (!save && change && /^(?:更正|改正|糾正|纠正)/u.test(msg))
      this.db
        .prepare("UPDATE memory_sources SET source_type='human_correction' WHERE id=?")
        .run(source.id);
    if (save) {
      if (/^(這篇|这篇|本篇)/u.test(save) && !t.work_id) return '請先選擇這篇作品。';
      if (/^(這個項目|这个项目|本專案|本项目)/u.test(save) && !t.project_id)
        return '請先選擇項目。';
      if (/^(本次對話|本次对话)/u.test(save) && !t.session_id)
        return '請在有會話的入口使用本次對話記憶。';
      const scope: Scope = /^(這篇|这篇|本篇)/u.test(save)
        ? { scope: 'work', scope_id: t.work_id ?? null }
        : /^(本次對話|本次对话)/u.test(save)
          ? { scope: 'session', scope_id: t.session_id ?? null }
          : target(t);
      if (!equal(source, scope)) {
        this.db
          .prepare('UPDATE memory_sources SET scope=?,scope_id=? WHERE id=?')
          .run(scope.scope, scope.scope_id, source.id);
        Object.assign(source, scope);
      }
      this.insert([source], save.trim(), 'explicit');
      return (
        '已記住（' +
        { work: '作品', personal: '個人', session: '會話', project: '項目' }[scope.scope] +
        '）。'
      );
    }
    const [query, replacement] = (change?.[1] ?? '').split(/(?:改成|改為|改为|更正為|更正为|→)/u);
    const needle = fold(query ?? '').replace(/[，,。\s]+$/u, '');
    const hits = this.eligible(t).filter(
      (i) => equal(i, target(t)) && needle && fold(i.content).includes(needle),
    );
    const item = hits[0];
    if (!item || hits.length !== 1) return '找不到唯一符合的記憶，請到設定選擇要更動的那一條。';
    if (/^忘|^forget/iu.test(msg)) this.withdraw(item, 'forget');
    else if (/^停|^暫|^暂/u.test(msg)) this.cut(item.id, 'disable');
    else if (replacement?.trim())
      this.insert([source], replacement.trim(), 'explicit', undefined, item);
    else return '請說明要改成的內容。';
    if (replacement)
      this.db
        .prepare('UPDATE memory_sources SET text=? WHERE id=?')
        .run(replacement.trim(), source.id);
    this.db
      .prepare(
        'UPDATE memory_sources SET blocked=1,text=? WHERE id=? AND NOT EXISTS(SELECT 1 FROM memory_evidence WHERE source_id=?)',
      )
      .run('', source.id, source.id);
    return '已更新記憶。';
  }
  private analyze(s: Source) {
    if (
      !s.text ||
      s.blocked ||
      s.source_type === 'manual' ||
      s.source_type === 'bot_tool' ||
      s.source_type === 'bot_pending' ||
      !this.active(s) ||
      !this.validContext(JSON.parse(s.options) as MemoryOptions)
    )
      return;
    if (this.db.prepare('SELECT 1 FROM memory_evidence WHERE source_id=?').get(s.id)) return;
    if (s.source_type === 'tool_result') {
      this.insert([s], s.text, 'verified_result', undefined, undefined, 'experience');
      return;
    }
    const text = s.text.trim();
    if (!canExtract(text) || text.length > 200 || /[?？]/u.test(text) || explicit.test(text))
      return;
    if (/^(?:這篇|这篇|本篇)/u.test(text) && s.scope === 'work' && /\d+\s*字/u.test(text)) {
      this.insert([s], text, 'explicit', undefined, undefined, 'constraint');
      return;
    }
    if (
      /^(?:以後|以后|往後|往后|我決定|我决定|我的目標是|我的目标是)/u.test(text) &&
      /標題|标题|語氣|语气|風格|风格|文章|讀者|读者|寫作|写作|用詞|用词|字數|字数/u.test(text)
    ) {
      this.insert([s], text, 'explicit');
      return;
    }
    if (
      !/^我(?:喜歡|喜欢|偏好|習慣|习惯).*(?:標題|标题|語氣|语气|風格|风格|短句|長文|长文|段落|用詞|用词)/u.test(
        text,
      )
    )
      return;
    const evidence = this.db
      .prepare<[string, string | null, string], Source>(
        'SELECT * FROM memory_sources WHERE blocked=0 AND scope=? AND scope_id IS ? AND search_fold(text)=search_fold(?) ORDER BY recorded_at',
      )
      .all(s.scope, s.scope_id, text);
    const origin = JSON.parse(s.options) as MemoryOptions;
    const independent = evidence.filter((row) => {
      const original = JSON.parse(row.options) as MemoryOptions;
      return original.project_id === origin.project_id && original.work_id === origin.work_id;
    });
    if (independent.length >= 2) this.insert(independent, text, 'inferred');
  }
  private topicItems(s: Scope, kind: string) {
    return this.db
      .prepare<[string, string | null, string, string], Item>(
        "SELECT * FROM memory_items WHERE scope=? AND scope_id IS ? AND kind=? AND status='active' AND (valid_until IS NULL OR valid_until>?) ORDER BY rowid DESC LIMIT 16",
      )
      .all(s.scope, s.scope_id, kind, now())
      .map((i) => this.hydrate(i))
      .filter((i) => i !== null);
  }
  private readSet(items: MemoryItem[]) {
    return JSON.stringify({
      epoch: this.epoch,
      items: items.map((i) => [i.id, i.revision, i.sources.map((s) => s.id)]),
    });
  }
  prepareView(scope: Scope, topic: string) {
    const items = this.topicItems(scope, topic);
    return {
      scope: scope.scope,
      scope_id: scope.scope_id,
      topic,
      read_set: this.readSet(items),
      content: items
        .map((i) => i.content)
        .join('\n')
        .slice(0, 1200),
    };
  }
  publish(candidate: ReturnType<MemoryService['prepareView']>) {
    return this.db.transaction(() => {
      const fresh = this.prepareView(candidate, candidate.topic);
      if (
        this.isolated ||
        !fresh.content ||
        fresh.content !== candidate.content ||
        fresh.read_set !== candidate.read_set
      )
        return false;
      const prev = this.views(candidate, candidate.topic)[0];
      if (prev?.read_set === fresh.read_set) return true;
      if (prev)
        this.db.prepare("UPDATE memory_views SET status='previous' WHERE id=?").run(prev.id);
      this.db
        .prepare("INSERT INTO memory_views VALUES(?,?,?,?,?,?,?,'active')")
        .run(
          randomUUID(),
          fresh.scope,
          fresh.scope_id,
          fresh.topic,
          fresh.content,
          (prev?.revision ?? 0) + 1,
          fresh.read_set,
        );
      return true;
    })();
  }
  private views(s: Scope, topic: string) {
    return this.db
      .prepare<[string, string | null, string], View>(
        'SELECT * FROM memory_views WHERE scope=? AND scope_id IS ? AND topic=? ORDER BY rowid DESC',
      )
      .all(s.scope, s.scope_id, topic);
  }
  private safeView(v: View) {
    const set = JSON.parse(v.read_set) as { items: [string, number, string[]][] };
    return (
      this.active(v) &&
      set.items.every(([id, revision]) => {
        const i = this.getItem(id);
        return (
          i &&
          equal(i, v) &&
          i.revision === revision &&
          i.status === 'active' &&
          (!i.valid_until || i.valid_until > now()) &&
          !!this.hydrate(i)
        );
      })
    );
  }
  private rollback(id: string, revision: number) {
    const current = this.db
      .prepare<[string], View>("SELECT * FROM memory_views WHERE id=? AND status='active'")
      .get(id);
    if (!current || current.revision !== revision) throw stale();
    const prev = this.views(current, current.topic).find((v) => v.id !== id && this.safeView(v));
    if (!prev) throw stale();
    this.db.prepare("UPDATE memory_views SET status='previous' WHERE id=?").run(id);
    this.db
      .prepare("INSERT INTO memory_views VALUES(?,?,?,?,?,?,?,'active')")
      .run(
        randomUUID(),
        prev.scope,
        prev.scope_id,
        prev.topic,
        prev.content,
        revision + 1,
        prev.read_set,
      );
  }

  private backfill() {
    const project = this.config('backfillProject') || null;
    const rows = this.db
      .prepare<
        [string | null, string | null],
        {
          ref: string;
          text: string;
          work_id: string | null;
          event_at: string;
          channel: 'conversation' | 'bot';
        }
      >(
        `SELECT * FROM (
  SELECT id ref,text,work_id,created_at event_at,'conversation' channel FROM work_conversation_messages
  WHERE role='author' AND status='done' AND seq<=(SELECT CAST(value AS INTEGER) FROM memory_config WHERE key='legacyConversation')
  UNION ALL SELECT id,json_extract(request,'$.text'),coalesce(json_extract(state,'$.task.work_id'),json_extract(request,'$.work_id')),json_extract(state,'$.task.created_at'),'bot'
  FROM bot_tasks WHERE seq<=(SELECT CAST(value AS INTEGER) FROM memory_config WHERE key='legacyBot')
  AND coalesce(json_extract(request,'$.memory_mode'),'normal')='normal'
  ) h WHERE NOT EXISTS(SELECT 1 FROM memory_sources WHERE source_ref=h.ref)
  AND NOT EXISTS(SELECT 1 FROM memory_revocations WHERE opaque_target=h.ref)
  AND CASE WHEN ? IS NULL THEN (SELECT count(*) FROM work_projects WHERE work_id=h.work_id)<2
           ELSE EXISTS(SELECT 1 FROM work_projects WHERE work_id=h.work_id AND project_id=?) END
  ORDER BY event_at,ref LIMIT 20`,
      )
      .all(project, project);
    for (const row of rows) {
      const turn: Turn = {
        ...row,
        work_id: row.work_id ?? undefined,
        project_id: project ?? undefined,
      };
      if (!this.validContext(turn)) {
        this.cut(turn.ref, 'source');
        continue;
      }
      const content = explicit.exec(row.text)?.[1];
      if (
        !canExtract(row.text) ||
        !content ||
        content.length > 2000 ||
        (/^(這篇|这篇|這個項目|这个项目)/u.test(content) && !turn.work_id)
      ) {
        this.recordSource({ ...turn, memory_mode: 'off' });
        continue;
      }
      // The selected project narrows the original work, never promotes a work note to the whole project.
      this.recordSource(
        turn,
        row.work_id ? { scope: 'work', scope_id: row.work_id } : target(turn),
      );
      const s = this.source(row.ref);
      if (s && !s.blocked) this.insert([s], content, 'explicit');
    }
    if (rows.length < 20) this.set('backfill', '0');
  }
  tick(force = false) {
    if (this.isolated || (!force && this.config('background') !== '1')) return;
    const start = Date.now();
    if (this.config('backfill') === '1')
      this.db.transaction(() => {
        this.backfill();
      })();
    const jobs = this.db
      .prepare<
        [number],
        {
          id: number;
          source_id: string;
          source_revision: number;
          operation: string;
          attempts: number;
        }
      >("SELECT * FROM memory_outbox WHERE status='pending' AND run_at<=? ORDER BY id LIMIT 32")
      .all(start);
    if (!jobs.length) return;
    for (const job of jobs) {
      try {
        this.db.transaction(() => {
          if (job.operation.startsWith('sync:')) {
            const item = this.getItem(job.source_id);
            if (item?.status === 'active' && this.hydrate(item))
              this.provider.index(item.id, item.content);
            else this.provider.remove(job.source_id);
          } else if (job.operation === 'extract') {
            const s = this.db
              .prepare<[string, number], Source>(
                'SELECT * FROM memory_sources WHERE id=? AND source_revision=? AND blocked=0',
              )
              .get(job.source_id, job.source_revision);
            if (
              s &&
              !this.db
                .prepare(
                  "SELECT 1 FROM memory_revocations WHERE opaque_target=? AND reason_code IN ('delete','source')",
                )
                .get(s.source_ref)
            )
              this.analyze(s);
          } else if (job.operation === 'summarize') {
            const item = this.getItem(job.source_id);
            if (item && item.revision === job.source_revision)
              this.publish(this.prepareView(item, item.kind));
          } else {
            for (const item of this.db
              .prepare<[], Item>(
                "SELECT * FROM memory_items WHERE status='active' GROUP BY scope,scope_id,kind",
              )
              .all())
              this.publish(this.prepareView(item, item.kind));
          }
          this.db
            .prepare("UPDATE memory_outbox SET status='done',attempts=attempts+1 WHERE id=?")
            .run(job.id);
        })();
      } catch {
        this.db
          .prepare('UPDATE memory_outbox SET attempts=attempts+1,run_at=? WHERE id=?')
          .run(Date.now() + Math.min(3600000, 1000 * 2 ** job.attempts), job.id);
      }
    }
    this.db
      .prepare(
        "INSERT INTO memory_usage(at,inputs,model,tokens,elapsed_ms,cost) VALUES(?,?,'local-rules-v1',0,?,0)",
      )
      .run(now(), jobs.length, Date.now() - start);
  }
  start(suspended: () => boolean) {
    this.timer = setInterval(() => {
      if (suspended()) return;
      try {
        this.tick();
      } catch {
        this.degraded = true;
      }
    }, 2000);
    this.timer.unref();
  }
  close() {
    clearInterval(this.timer);
    this.ledger.close();
  }
  list(): MemoryState {
    const items = this.isolated
      ? []
      : this.db
          .prepare<[], Item>('SELECT * FROM memory_items ORDER BY rowid DESC')
          .all()
          .map((i) => this.hydrate(i))
          .filter((i) => i !== null);
    const views = this.isolated
      ? []
      : this.db
          .prepare<[], View>("SELECT * FROM memory_views WHERE status='active' ORDER BY rowid DESC")
          .all()
          .filter((v) => this.safeView(v))
          .map((v) => ({
            ...v,
            previous:
              this.views(v, v.topic).find((p) => p.id !== v.id && this.safeView(p))?.content ??
              null,
          }));
    return {
      items,
      views,
      quarantined: this.isolated,
      degraded: this.degraded,
      background: this.config('background') === '1',
      backfill: this.config('backfill') === '1',
      policies: this.db
        .prepare<[], { key: string; value: string }>(
          "SELECT * FROM memory_config WHERE key LIKE 'project:%'",
        )
        .all()
        .map((r) => ({ project_id: r.key.slice(8), inherit: r.value === '1' })),
      pending:
        this.db
          .prepare<[], { n: number }>("SELECT count(*) n FROM memory_outbox WHERE status='pending'")
          .get()?.n ?? 0,
      usage: this.db
        .prepare<[], MemoryState['usage']>(
          'SELECT count(*) runs,coalesce(sum(elapsed_ms),0) elapsed_ms,coalesce(sum(cost),0) cost FROM memory_usage',
        )
        .get() ?? { runs: 0, elapsed_ms: 0, cost: 0 },
    };
  }
}
