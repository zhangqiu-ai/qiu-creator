import { randomUUID } from 'node:crypto';
import { RevocationLedger, digest, type Cut, type Event } from './integrity.js';
import { MemoryPipeline } from './pipeline.js';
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
import { LocalProvider, type MemoryProvider } from './retrieval.js';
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
  source_id?: string;
  source_revision?: number;
}
type Scope = { scope: MemoryScope; scope_id: string | null };
interface Source extends Scope {
  id: string;
  source_ref: string;
  source_type: string;
  channel: Turn['channel'] | null;
  actor: string;
  origin_seq: number;
  history_allowed: number;
  text: string;
  event_at: string;
  options: string;
  blocked: number;
  source_revision: number;
}
type Item = Omit<MemoryItem, 'sources'>;
type View = Omit<MemoryState['views'][number], 'previous'> & { read_set: string; status: string };
interface Trace {
  ref: string;
  used: string;
  blocked: number;
  epoch: number;
  source_revision: number | null;
  work_revision: string | null;
}
const scopeKey = (s: Scope) => digest(JSON.stringify([s.scope, s.scope_id]));
const now = () => new Date().toISOString();
const invalid = (why: string) => new ServiceError(400, 'validation_error', why);
const stale = () => new ServiceError(409, 'revision_conflict', '記憶已更新，請重新整理。');
const secret =
  /(?:密[碼码鑰钥]|私[鑰钥]|token\s*[:=]|api[ _-]?key|password|sk-[a-z0-9_-]{12}|BEGIN .*PRIVATE KEY|bearer\s+\S+)/iu;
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
export class MemoryService {
  private timer?: NodeJS.Timeout;
  private readonly ledger: RevocationLedger | null;
  readonly pipeline: MemoryPipeline;
  private readonly extracting = new Map<
    string,
    { id: number; source: string; revision: number; epoch: number; workRevision: string | null }
  >();
  private readonly provider: MemoryProvider;
  private readonly local: LocalProvider;
  private degraded = false;
  get isolated() {
    // Also catches a rollback of a caller's outer transaction after the ledger committed.
    return !this.ledger || this.ledger.head !== Number(this.config('ledger'));
  }
  onWithdraw?: (id: string) => void;
  constructor(
    private readonly db: Db,
    home: string,
    restored = false,
    provider?: MemoryProvider,
  ) {
    this.local = new LocalProvider(db);
    this.provider = provider ?? this.local;
    this.ledger = RevocationLedger.open(db, home, restored);
    this.pipeline = new MemoryPipeline(db, this);
    const ledger = this.ledger;
    if (!ledger) {
      this.quarantine();
      return;
    }
    try {
      db.transaction(() => {
        this.set('identity', ledger.identity);
        this.set('quarantined', '0');
        this.set('ledgerFormat', '2');
        db.exec(`UPDATE bot_tasks SET (text_recalled_at,reply_deleted_at,due_at)=
          (SELECT text_recalled_at,reply_deleted_at,due_at FROM memory_chat_quarantine q WHERE q.id=bot_tasks.id)
          WHERE id IN (SELECT id FROM memory_chat_quarantine);
          DELETE FROM memory_chat_quarantine;`);
        for (const cut of ledger.pending) this.replay(cut);
        if (restored) {
          this.invalidate();
          this.set('backfill', '0');
          db.exec('UPDATE memory_traces SET blocked=1; DELETE FROM memory_views');
        }
        db.exec(
          "UPDATE memory_outbox SET status='pending',lease_until=NULL WHERE operation='extract' AND status='running'",
        );
      }).immediate();
    } catch (error) {
      ledger.close();
      throw error;
    }
  }
  private quarantine() {
    this.db.transaction(() => {
      this.set('quarantined', '1');
      // Preserve the original markers and schedule until the matching ledger returns.
      this.db
        .exec(`INSERT OR IGNORE INTO memory_chat_quarantine SELECT id,text_recalled_at,reply_deleted_at,due_at FROM bot_tasks;
        UPDATE bot_tasks SET text_recalled_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
          reply_deleted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),due_at=NULL;`);
    })();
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
    if (this.isolated) return { memory_mode: 'off' };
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
  private hydrate(item: Item, evidence?: { rows: Source[]; required: number }): MemoryItem | null {
    if (!this.active(item)) return null;
    const rows = evidence?.rows ?? this.sources(item.id);
    if (
      !rows.length ||
      rows.length !==
        (evidence?.required ??
          this.db
            .prepare<[string], { required: number }>(
              'SELECT required FROM memory_evidence_counts WHERE item_id=?',
            )
            .get(item.id)?.required) ||
      rows.some(
        (s) =>
          !s.text ||
          ((JSON.parse(s.options) as MemoryOptions).memory_mode ?? 'normal') !== 'normal' ||
          (s.blocked !== 0 && !(s.blocked === 2 && item.status === 'disabled')) ||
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
    const inherit = this.visible({ scope: 'personal', scope_id: null }, t);
    const items = this.db
      .prepare<[string, string, number, string | null, string | null, string | null], Item>(
        `SELECT * FROM memory_items WHERE status='active' AND valid_from<=? AND (valid_until IS NULL OR valid_until>?)
        AND ((scope='personal' AND scope_id IS NULL AND ?=1) OR (scope='project' AND scope_id=?)
         OR (scope='work' AND scope_id=?) OR (scope='session' AND scope_id=?)) ORDER BY rowid DESC`,
      )
      .all(time, time, +inherit, t.project_id ?? null, t.work_id ?? null, t.session_id ?? null);
    if (!items.length) return [];
    const byItem = new Map<string, { rows: Source[]; required: number }>();
    const rows = this.db
      .prepare<[string], Source & { item_id: string; required: number }>(
        `SELECT s.*,e.item_id,c.required FROM memory_evidence e
         JOIN memory_evidence_counts c ON c.item_id=e.item_id
         JOIN memory_sources s ON s.id=e.source_id AND e.source_revision=s.source_revision
         WHERE e.item_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(items.map((i) => i.id)));
    for (const row of rows) {
      const group = byItem.get(row.item_id) ?? { rows: [], required: row.required };
      group.rows.push(row);
      byItem.set(row.item_id, group);
    }
    const out: MemoryItem[] = [];
    for (const item of items) {
      const group = byItem.get(item.id);
      if (
        !group ||
        !group.rows.every((source) => {
          const original = JSON.parse(source.options) as MemoryOptions;
          return (
            (!original.project_id || original.project_id === t.project_id) &&
            (!(item.scope === 'session' && original.work_id) || original.work_id === t.work_id)
          );
        })
      )
        continue;
      const hydrated = this.hydrate(item, group);
      if (hydrated) out.push(hydrated);
    }
    return out;
  }
  personal(id: string) {
    return (
      this.eligible({ ref: '', channel: 'manual', text: '' }).find((i) => i.id === id)?.content ??
      null
    );
  }
  private workRevision(id?: string) {
    if (!id) return null;
    return (
      this.db
        .prepare<[string], { current_revision_id: string }>(
          'SELECT current_revision_id FROM works WHERE id=? AND deleted_at IS NULL',
        )
        .get(id)?.current_revision_id ?? null
    );
  }
  track(ref: string, used: MemoryUse[], jobId?: string) {
    const source = this.source(ref);
    const selected = this.options(ref).work_id;
    const original =
      jobId && selected
        ? this.db
            .prepare<[string, string], { source_revision: string | null }>(
              'SELECT source_revision FROM ai_jobs WHERE id=? AND work_id=?',
            )
            .get(jobId, selected)?.source_revision
        : null;
    this.db
      .prepare(
        'INSERT INTO memory_traces(ref,job_id,used,epoch,source_revision,work_revision,blocked) VALUES (?,?,?,?,?,?,?)',
      )
      .run(
        ref,
        jobId ?? null,
        JSON.stringify(used.map((u) => (u.kind === 'memory' ? { ...u, title: '' } : u))),
        this.epoch,
        source?.source_revision ?? null,
        original ?? this.workRevision(selected),
        this.isolated || !source || source.blocked ? 1 : 0,
      );
  }
  private traces(ref: string) {
    return this.db
      .prepare<[string], Trace>('SELECT * FROM memory_traces WHERE ref=? ORDER BY rowid')
      .all(ref);
  }
  used(ref: string): MemoryUse[] {
    const rows = this.traces(ref);
    if (!rows.every((r) => this.traceValid(r))) return [];
    const uses = new Map<string, MemoryUse>();
    for (const row of rows) {
      for (const u of JSON.parse(row.used) as MemoryUse[]) {
        uses.set(
          u.kind + ':' + u.id,
          u.kind === 'memory' ? { ...u, title: this.getItem(u.id)?.content.slice(0, 64) ?? '' } : u,
        );
      }
    }
    return [...uses.values()];
  }
  canSend(job: string) {
    return this.jobValid(job, 'strict');
  }
  // Only after generation. The writer must still compare the base revision and save conflicts.
  canFinishRewrite(job: string) {
    return this.jobValid(job, 'rewrite');
  }
  private jobValid(job: string, mode: 'strict' | 'rewrite') {
    const rows = this.db
      .prepare<[string], Trace>(
        'SELECT * FROM memory_traces WHERE ref IN (SELECT ref FROM memory_traces WHERE job_id=?)',
      )
      .all(job);
    return rows.every((row) => this.traceValid(row, mode));
  }
  canReuse(ref: string, required = true) {
    const rows = this.traces(ref);
    return (
      !this.isolated &&
      !this.source(ref)?.blocked &&
      (rows.length > 0 || !required) &&
      rows.every((r) => this.traceValid(r))
    );
  }
  private traceValid(row: Trace, mode: 'strict' | 'reference' | 'rewrite' = 'strict') {
    const opts = this.options(row.ref);
    const source = this.source(row.ref);
    if (
      this.isolated ||
      row.blocked ||
      !source ||
      source.blocked ||
      source.source_revision !== row.source_revision ||
      !this.validContext(opts) ||
      row.epoch !== this.epoch ||
      (mode === 'strict' && row.work_revision !== this.workRevision(opts.work_id))
    )
      return false;
    const uses = JSON.parse(row.used) as MemoryUse[];
    if (!this.pipeline.reviews.validSummaryTrace(row.ref)) return false;
    if (!uses.length) return true;
    const items = this.eligible({ ...opts, ref: row.ref, text: '', channel: 'bot' });
    return uses.every((u) =>
      u.kind === 'memory'
        ? items.some((i) => i.id === u.id && String(i.revision) === u.revision)
        : u.kind === 'work'
          ? (mode === 'reference' && u.id === opts.work_id) ||
            this.workRevision(u.id) === u.revision
          : !!this.db
              .prepare('SELECT 1 FROM assets WHERE id=? AND revision=? AND deleted_at IS NULL')
              .get(u.id, u.revision),
    );
  }
  // Only for resolving the previous work ID before the caller checks its base revision.
  // A stale base must produce a conflict, never silently start an unrelated turn.
  canReferenceWork(ref: string, t: MemoryOptions) {
    return !!t.work_id && this.historyAccess(ref, t, true);
  }
  historyAllowed(ref: string, t: MemoryOptions) {
    return this.historyAccess(ref, t, false);
  }
  private historyAccess(ref: string, t: MemoryOptions, referenceOnly: boolean) {
    if (this.isolated || t.memory_mode === 'off' || !this.validContext(t)) return false;
    const s = this.source(ref);
    if (!s)
      return (
        !referenceOnly &&
        !t.session_id &&
        !t.project_id &&
        !!this.db
          .prepare(
            `SELECT 1 FROM bot_tasks WHERE id=? AND json_extract(state,'$.task.origin')='proactive_reminder'
       AND json_extract(state,'$.task.status')='succeeded' AND text_recalled_at IS NULL AND reply_deleted_at IS NULL`,
          )
          .get(ref)
      );
    if (
      !s.history_allowed ||
      !this.sourceAllowed(s) ||
      this.db
        .prepare('SELECT 1 FROM memory_review_signals WHERE source_id=? AND revision=?')
        .get(s.id, s.source_revision)
    )
      return false;
    const old = this.options(ref);
    return (
      old.project_id === t.project_id &&
      old.session_id === t.session_id &&
      (!old.work_id || old.work_id === t.work_id) &&
      this.traces(ref).every((row) => this.traceValid(row, referenceOnly ? 'reference' : 'strict'))
    );
  }
  private pastBarrier(s: Source) {
    const opts = JSON.parse(s.options) as MemoryOptions;
    const keys: Scope[] = [s, { scope: 'personal', scope_id: null }];
    if (opts.project_id) keys.push({ scope: 'project', scope_id: opts.project_id });
    if (opts.work_id) keys.push({ scope: 'work', scope_id: opts.work_id });
    if (opts.session_id) keys.push({ scope: 'session', scope_id: opts.session_id });
    return !this.db
      .prepare(
        'SELECT 1 FROM memory_barriers WHERE cutoff_seq>=? AND scope_key IN (SELECT value FROM json_each(?))',
      )
      .get(s.origin_seq, JSON.stringify(keys.map(scopeKey)));
  }
  private sourceAllowed(s: Source) {
    const opts = JSON.parse(s.options) as MemoryOptions;
    return (
      !this.isolated &&
      !s.blocked &&
      !!s.text &&
      (opts.memory_mode ?? 'normal') === 'normal' &&
      this.active(s) &&
      this.validContext(opts) &&
      this.pastBarrier(s) &&
      !this.db
        .prepare(
          'SELECT 1 FROM bot_tasks WHERE (id=? AND text_recalled_at IS NOT NULL) OR (id=? AND reply_deleted_at IS NOT NULL)',
        )
        .get(
          s.source_ref,
          s.source_ref.endsWith(':result') ? s.source_ref.slice(0, -7) : s.source_ref,
        )
    );
  }
  canExtract(id: string, revision: number) {
    const s = this.db
      .prepare<[string, number], Source>(
        'SELECT * FROM memory_sources WHERE id=? AND source_revision=?',
      )
      .get(id, revision);
    if (
      !s ||
      !['bot', 'conversation', 'home', 'tool_result'].includes(s.source_type) ||
      !this.sourceAllowed(s)
    )
      return false;
    const claim = this.extracting.get(s.source_ref);
    return (
      (!claim ||
        (claim.epoch === this.epoch &&
          claim.revision === revision &&
          claim.source === id &&
          claim.workRevision === this.workRevision(this.options(s.source_ref).work_id))) &&
      !this.db.prepare('SELECT 1 FROM memory_evidence WHERE source_id=?').get(id)
    );
  }
  allowHistory(id: string, revision: number) {
    if (!this.canExtract(id, revision)) return;
    this.db
      .prepare(
        "UPDATE memory_sources SET history_allowed=1 WHERE id=? AND source_revision=? AND source_type IN ('bot','home','conversation')",
      )
      .run(id, revision);
  }
  nextExtraction(): Turn | null {
    if (this.isolated || this.config('background') !== '1') return null;
    const policy = this.pipeline.reviews.settings();
    if (policy.paused) return null;
    const project = policy.project_id;
    return this.db
      .transaction(() => {
        const jobs = this.db
          .prepare<
            [number, string | null, string | null],
            { id: number; source_id: string; source_revision: number }
          >(
            `SELECT o.* FROM memory_outbox o LEFT JOIN memory_sources s ON o.source_id=s.id
              WHERE operation='extract' AND status='pending' AND run_at<=?
              AND (? IS NULL OR json_extract(s.options,'$.project_id')=?) ORDER BY o.id LIMIT 32`,
          )
          .all(Date.now(), project, project);
        for (const job of jobs) {
          const s = this.db
            .prepare<[string], Source>('SELECT * FROM memory_sources WHERE id=?')
            .get(job.source_id);
          if (!s || !this.canExtract(job.source_id, job.source_revision) || !s.channel) {
            this.db.prepare("UPDATE memory_outbox SET status='withdrawn' WHERE id=?").run(job.id);
            continue;
          }
          if (this.extracting.has(s.source_ref)) continue;
          this.db
            .prepare(
              "UPDATE memory_outbox SET status='running', attempts=attempts+1,lease_until=? WHERE id=?",
            )
            .run(Date.now() + 300000, job.id);
          this.extracting.set(s.source_ref, {
            id: job.id,
            source: s.id,
            revision: s.source_revision,
            epoch: this.epoch,
            workRevision: this.workRevision(this.options(s.source_ref).work_id),
          });
          return {
            ...this.options(s.source_ref),
            ref: s.source_ref,
            channel: s.channel,
            text: s.text,
            event_at: s.event_at,
            actor: s.actor,
            source_id: s.id,
            source_revision: s.source_revision,
          };
        }
        return null;
      })
      .immediate();
  }
  finishExtraction(ref: string, ok: boolean): void {
    const claim = this.extracting.get(ref);
    if (!claim || this.isolated) return;
    this.db.transaction(() => {
      const s = this.source(ref);
      const valid =
        s && s.id === claim.source && s.source_revision === claim.revision && this.sourceAllowed(s);
      const status = !valid
        ? 'withdrawn'
        : ok && this.canExtract(claim.source, claim.revision)
          ? 'done'
          : 'pending';
      const result = this.db
        .prepare(
          `UPDATE memory_outbox SET status=?,lease_until=NULL,run_at=?+min(3600000,1000*(1<<min(12,attempts))) WHERE id=? AND status='running'`,
        )
        .run(status, Date.now(), claim.id);
      if (result.changes && status === 'done') {
        const seq = Number(this.config('completed')) + 1;
        this.set('completed', String(seq));
        this.db
          .prepare('UPDATE memory_sources SET completed_seq=? WHERE id=?')
          .run(seq, claim.source);
      }
    })();
    this.extracting.delete(ref);
  }
  sourceValid(id: string, revision: number) {
    const s = this.db
      .prepare<[string, number], Source>(
        'SELECT * FROM memory_sources WHERE id=? AND source_revision=?',
      )
      .get(id, revision);
    if (
      !s ||
      this.isolated ||
      s.blocked ||
      !s.text ||
      !this.active(s) ||
      !this.validContext(this.options(s.source_ref))
    )
      return false;
    return (
      this.sourceAllowed(s) ||
      !!this.db
        .prepare(
          "SELECT 1 FROM memory_evidence e JOIN memory_items i ON e.item_id=i.id WHERE e.source_id=? AND e.source_revision=? AND i.status='active'",
        )
        .get(s.id, revision)
    );
  }
  recordSource(t: Turn, scope = target(t), type: string = t.channel) {
    this.db
      .transaction(() => {
        this.receive(t, scope, type, false);
      })
      .immediate();
  }
  private receive(t: Turn, scope: Scope, type: string, historical: boolean) {
    if (
      this.isolated ||
      !this.ledger ||
      this.source(t.ref) ||
      this.db
        .prepare(
          "SELECT 1 FROM memory_revocations WHERE opaque_target=? AND reason_code IN ('source','delete','author_recalled','reply_deleted')",
        )
        .get(t.ref)
    )
      return;
    this.assertContext(t);
    const text = (t.memory_mode ?? 'normal') === 'normal' && !secret.test(t.text) ? t.text : '';
    const id = randomUUID();
    // Zero is reserved for historical material without a provable reception order.
    const seq = historical ? 0 : this.ledger.origin(t.ref);
    this.db
      .prepare(
        `INSERT INTO memory_sources(id,source_ref,source_type,source_revision,actor,scope,scope_id,event_at,recorded_at,options,text,origin_seq,channel)
      VALUES(?,?,?,1,?,?,?,?,?,?,?,?,?)`,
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
        seq,
        t.channel,
      );
    const received = this.source(t.ref);
    if (received && t.channel !== 'manual' && !this.pastBarrier(received)) {
      this.block(t.ref);
      return;
    }
    if (text && t.channel !== 'manual' && type !== 'bot_pending' && this.canExtract(id, 1))
      this.enqueue(id, 1, 'extract');
  }
  finishBotSource(ref: string, extract: boolean) {
    this.db
      .transaction(() => {
        const s = this.source(ref);
        if (this.isolated || !s || s.blocked) return;
        if (s.source_type === 'home' && extract) this.finishHistory(ref, 'answer');
        if (s.source_type !== 'bot_pending') return;
        this.db
          .prepare('UPDATE memory_sources SET source_type=? WHERE id=?')
          .run(extract ? 'bot' : 'bot_tool', s.id);
        if (extract) this.finishHistory(ref, 'answer');
        if (extract && this.canExtract(s.id, s.source_revision))
          this.enqueue(s.id, s.source_revision, 'extract');
      })
      .immediate();
  }
  finishHistory(ref: string, action: string) {
    const s = this.source(ref);
    if (
      !s ||
      !this.sourceAllowed(s) ||
      !['bot', 'bot_pending', 'home', 'bot_tool', 'conversation'].includes(s.source_type)
    )
      return;
    const allowed = [
      'answer',
      'draft',
      'rewrite',
      'watch',
      'check',
      'prepare',
      'works_count',
      'works_open',
      'works_search',
      'reminder_create',
      'reminder_update',
      'reminder_cancel',
      'reminder_resume',
      'reminder_list',
    ].includes(action);
    this.db.prepare('UPDATE memory_sources SET history_allowed=? WHERE id=?').run(+allowed, s.id);
  }
  rememberBot(t: Turn, scope: MemoryScope, content: string, kind = 'preference') {
    const scope_id =
      scope === 'personal'
        ? null
        : ((scope === 'work' ? t.work_id : scope === 'project' ? t.project_id : t.session_id) ??
          null);
    const target = { scope, scope_id };
    this.assertContext(t);
    if (
      (t.memory_mode ?? 'normal') !== 'normal' ||
      !this.visible(target, t) ||
      !this.active(target)
    )
      throw stale();
    return this.db
      .transaction(() => {
        const s = this.source(t.ref);
        if (
          !s ||
          !this.sourceAllowed(s) ||
          s.text !== t.text ||
          s.actor !== (t.actor ?? 'owner') ||
          !this.canReuse(t.ref, false)
        )
          throw stale();
        const opts = this.options(t.ref);
        if (
          opts.project_id !== t.project_id ||
          opts.work_id !== t.work_id ||
          opts.session_id !== t.session_id
        )
          throw stale();
        const saved = this.db
          .prepare<[string], Item>(
            'SELECT i.* FROM memory_items i JOIN memory_evidence e ON e.item_id=i.id WHERE e.source_id=?',
          )
          .get(s.id);
        if (saved) {
          if (saved.content !== content || !equal(saved, target)) throw stale();
          return saved.id;
        }
        return this.confirm([s], target, content, kind);
      })
      .immediate();
  }
  approveSources(
    sources: { id: string; revision: number }[],
    scope: Scope,
    content: string,
    kind: string,
    prior?: { id: string; revision: number },
  ) {
    return this.db
      .transaction(() => {
        const rows = sources.map(({ id, revision }) => {
          const s = this.db
            .prepare<[string], Source>('SELECT * FROM memory_sources WHERE id=?')
            .get(id);
          if (!s || !this.canExtract(id, revision) || s.channel === 'result') throw stale();
          const opts = this.options(s.source_ref);
          if (
            !equal(s, scope) &&
            (scope.scope === 'personal' ||
              !this.visible(scope, opts) ||
              (s.scope === 'work' && scope.scope === 'project'))
          )
            throw stale();
          return s;
        });
        const item = prior && this.getItem(prior.id);
        if (
          prior &&
          (!item ||
            item.revision !== prior.revision ||
            item.status !== 'active' ||
            !equal(item, scope) ||
            !this.hydrate(item))
        )
          throw stale();
        return this.confirm(rows, scope, content, kind, item);
      })
      .immediate();
  }
  private confirm(sources: Source[], scope: Scope, content: string, kind: string, prior?: Item) {
    for (const s of sources) {
      this.db
        .prepare(
          "UPDATE memory_sources SET scope=?,scope_id=?,history_allowed=0,source_type='user_statement' WHERE id=?",
        )
        .run(scope.scope, scope.scope_id, s.id);
      this.db
        .prepare(
          "UPDATE memory_outbox SET status='done',lease_until=NULL WHERE operation='extract' AND source_id=? AND status IN ('pending','running')",
        )
        .run(s.id);
    }
    return this.insert(
      sources.map((s) => ({ ...s, ...scope })),
      content,
      'explicit',
      prior?.valid_until ?? undefined,
      prior,
      kind,
    );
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
        "INSERT OR IGNORE INTO memory_outbox(source_id,source_revision,operation,idempotency_key,extractor_version) VALUES(?,?,?,?,'v2')",
      )
      .run(id, revision, op, [id, revision, op, 'v2'].join(':'));
  }
  private insert(
    sources: Source[],
    content: string,
    basis: Item['basis'],
    until?: string,
    prior?: Item,
    kind = prior?.kind ?? 'preference',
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
      .prepare<[string, string | null, string, string], Item>(
        "SELECT * FROM memory_items WHERE scope=? AND scope_id IS ? AND content=? AND kind=? AND status='active'",
      )
      .all(s.scope, s.scope_id, content, kind)
      .find((item) =>
        this.sources(item.id).every((row) => {
          const original = JSON.parse(row.options) as MemoryOptions;
          return original.project_id === origin.project_id && original.work_id === origin.work_id;
        }),
      );
    if (same && !this.hydrate(same)) throw stale();
    const id = prior?.id ?? same?.id ?? randomUUID();
    const revision = (prior?.revision ?? same?.revision ?? 0) + 1;
    if (prior) this.withdraw(prior, 'correct');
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
          'active',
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

    return id;
  }

  private commit(events: Event[]) {
    if (!this.ledger || this.isolated) throw stale();
    for (const cut of this.ledger.append(events)) this.replay(cut);
  }
  private cut(id: string, reason: 'source' | 'policy' | 'disable') {
    this.commit([{ opaque_target: id, reason_code: reason }]);
  }
  private barrier(c: Cut) {
    const key = c.scope_key ?? scopeKey({ scope: 'personal', scope_id: null });
    this.db
      .prepare(
        `INSERT INTO memory_barriers VALUES(?,?) ON CONFLICT(scope_key)
      DO UPDATE SET cutoff_seq=max(cutoff_seq,excluded.cutoff_seq)`,
      )
      .run(key, c.cutoff_seq);
    const pending = this.db
      .prepare<[number], Source>(
        `SELECT * FROM memory_sources s
      WHERE blocked=0 AND origin_seq<=? AND channel IS NOT 'manual' AND source_type NOT IN ('user_statement','human_correction')
      AND NOT EXISTS(SELECT 1 FROM memory_evidence e WHERE e.source_id=s.id)`,
      )
      .all(c.cutoff_seq);
    for (const s of pending) {
      if (this.pastBarrier(s)) continue;
      this.block(s.source_ref);
    }
  }
  private block(ref: string) {
    this.db
      .prepare("UPDATE memory_sources SET blocked=1,history_allowed=0,text='' WHERE source_ref=?")
      .run(ref);
    this.db
      .prepare(
        `UPDATE memory_outbox SET status='withdrawn',lease_until=NULL
      WHERE source_id IN (SELECT id FROM memory_sources WHERE source_ref=?)`,
      )
      .run(ref);
    this.scrub(ref);
    this.db.prepare('DELETE FROM idempotency_records WHERE instr(response_body,?)>0').run(ref);
  }
  private removeMessage(c: Cut) {
    const reply = c.reason_code === 'reply_deleted';
    const id = reply ? c.opaque_target.slice(0, -7) : c.opaque_target;
    const row = this.db
      .prepare<[string], { status: string; job_id: string | null }>(
        "SELECT json_extract(state,'$.task.status') status,job_id FROM bot_tasks WHERE id=?",
      )
      .get(id);
    this.block(c.opaque_target);
    this.scrub(id);
    if (!row) return;
    const running = ['queued', 'running', 'waiting'].includes(row.status);
    if (running) {
      if (row.job_id) this.scrubJob(row.job_id);
      this.db
        .prepare(
          `UPDATE bot_tasks SET due_at=NULL,job_id=NULL,
        state=json_remove(json_set(state,'$.task.status','cancelled','$.task.next_run_at',NULL,'$.phase','done'),'$.pending','$.task.confirmation')
        WHERE id=?`,
        )
        .run(id);
    }
    if (!reply) {
      this.db
        .prepare(
          `UPDATE bot_tasks SET text_recalled_at=coalesce(text_recalled_at,?),
        request=json_set(request,'$.text','已撤回'),state=json_set(state,'$.task.text','') WHERE id=?`,
        )
        .run(c.created_at, id);
    }
    if (reply || running) {
      this.db
        .prepare(
          `UPDATE bot_tasks SET reply_deleted_at=coalesce(reply_deleted_at,?),
        state=json_remove(json_set(state,'$.task.reply','','$.task.steps',json_array()),
          '$.task.results','$.task.confirmation','$.task.memory_used','$.pending','$.resolution') WHERE id=?`,
        )
        .run(c.created_at, id);
      this.db.prepare('DELETE FROM idempotency_records WHERE instr(response_body,?)>0').run(id);
    }
  }
  private replay(c: Cut) {
    const id = c.opaque_target;
    this.db
      .prepare('INSERT INTO memory_revocations VALUES(?,?,?,?)')
      .run(c.sequence, id, c.reason_code, c.created_at);
    switch (c.reason_code) {
      case 'policy':
        this.set('project:' + id, '0');
        this.db.exec('DELETE FROM memory_views');
        break;
      case 'disable':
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
        break;
      case 'reply_deleted':
      case 'author_recalled':
        this.removeMessage(c);
        break;
      case 'source':
      case 'delete':
        this.block(id);
        if (c.reason_code === 'delete') {
          this.db
            .prepare(
              `UPDATE bot_tasks SET request=json_set(request,'$.text','已刪除'),
            state=json_remove(json_set(state,'$.task.text','已刪除','$.task.reply','','$.task.steps',json_array()),
             '$.task.results','$.task.confirmation','$.task.memory_used','$.pending') WHERE id=?`,
            )
            .run(id);
          this.db
            .prepare('DELETE FROM work_conversation_messages WHERE id=? OR reply_to=?')
            .run(id, id);
        }
        break;
      case 'correct':
      case 'forget':
      case 'retract':
        this.cleanup(id);
        this.syncIndex(id);
        this.db.prepare('DELETE FROM memory_items WHERE id=?').run(id);
        if (c.reason_code !== 'retract') this.barrier(c);
        if (c.reason_code === 'forget') {
          if (this.onWithdraw) this.onWithdraw(id);
          else this.db.prepare('DELETE FROM reminder_goals WHERE memory_id=?').run(id);
        }
        break;
    }
    this.invalidate();
    this.set('ledger', String(c.sequence));
    this.db
      .prepare(
        "INSERT INTO change_log(entity,entity_id,action,data,created_at) VALUES('system','bot','bot.changed',?,?)",
      )
      .run(JSON.stringify({ sequence: c.sequence, reason: c.reason_code }), c.created_at);
  }
  private scrubJob(job: string) {
    this.db
      .prepare(
        "UPDATE ai_jobs SET input=?,cache_key=NULL,result=NULL,status=CASE WHEN status IN ('queued','running') THEN 'cancelled' ELSE status END WHERE id=?",
      )
      .run(JSON.stringify({ system: '', prompt: '已撤回', max_output_tokens: 16 }), job);
  }
  private scrub(ref: string) {
    for (const row of this.db
      .prepare<[string], { job_id: string }>(
        'SELECT DISTINCT job_id FROM memory_traces WHERE ref=? AND job_id IS NOT NULL',
      )
      .all(ref))
      this.scrubJob(row.job_id);
    this.db.prepare("UPDATE memory_traces SET used='[]',blocked=1 WHERE ref=?").run(ref);
  }
  private cleanup(id: string) {
    this.db.prepare('DELETE FROM memory_views WHERE instr(read_set,?)>0').run(id);
    for (const trace of this.db
      .prepare<[string], { ref: string }>('SELECT ref FROM memory_traces WHERE instr(used,?)>0')
      .all(id))
      this.scrub(trace.ref);
  }
  private withdrawal(item: Item, why: 'forget' | 'correct'): Event[] {
    const topic = this.db
      .prepare<[string], { topic: string }>(
        'SELECT topic FROM memory_review_topics WHERE item_id=?',
      )
      .get(item.id);
    return [
      ...this.sources(item.id).map((s) => ({
        opaque_target: s.source_ref,
        reason_code: 'source' as const,
      })),
      {
        opaque_target: item.id,
        reason_code: why,
        scope_key: scopeKey(item),
        claim_key: digest(topic?.topic ?? item.id),
      },
    ];
  }
  private withdraw(item: Item, why: 'forget' | 'correct') {
    this.commit(this.withdrawal(item, why));
  }
  private dependent(ref: string) {
    return this.db
      .prepare<[string], Item>(
        `SELECT i.* FROM memory_items i JOIN memory_evidence e ON i.id=e.item_id
      JOIN memory_sources s ON s.id=e.source_id WHERE s.source_ref=?`,
      )
      .all(ref);
  }
  purge(ref: string) {
    this.db
      .transaction(() => {
        this.commit([
          ...this.dependent(ref).flatMap((i) => this.withdrawal(i, 'forget')),
          { opaque_target: ref, reason_code: 'delete' },
        ]);
      })
      .immediate();
  }
  retract(ref: string) {
    this.db
      .transaction(() => {
        const reason = ref.endsWith(':result') ? 'reply_deleted' : 'author_recalled';
        if (
          this.db
            .prepare('SELECT 1 FROM memory_revocations WHERE opaque_target=? AND reason_code=?')
            .get(ref, reason)
        )
          return;
        this.commit([
          ...this.dependent(ref).map((i) => ({
            opaque_target: i.id,
            reason_code: 'retract' as const,
          })),
          { opaque_target: ref, reason_code: reason },
        ]);
      })
      .immediate();
  }
  private manual(scope: Scope, content: string, until?: string, old?: Item, kind?: string) {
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
    this.insert([source], content, 'explicit', until, old, kind);
  }
  apply(action: MemoryAction & { kind?: string; idempotency_key?: string }) {
    if (this.isolated) throw invalid('缺少對應的撤回台帳，記憶已隔離');
    this.db
      .transaction(() => {
        if (action.idempotency_key) {
          const key = digest(action.idempotency_key);
          const fingerprint = digest(JSON.stringify(action, Object.keys(action).sort()));
          const prior = this.db
            .prepare<[string], { fingerprint: string }>(
              'SELECT fingerprint FROM memory_action_receipts WHERE key_hash=?',
            )
            .get(key);
          if (prior) {
            if (prior.fingerprint !== fingerprint) throw stale();
            return;
          }
          this.db.prepare('INSERT INTO memory_action_receipts VALUES(?,?)').run(key, fingerprint);
        }
        switch (action.op) {
          case 'review_settings':
            this.pipeline.reviews.configure(action);
            break;
          case 'remember':
            this.manual(
              { scope: action.scope, scope_id: action.scope_id ?? null },
              action.content,
              action.valid_until,
              undefined,
              action.kind,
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
            if (!item) throw stale();
            if (item.revision !== action.revision) throw stale();
            if (action.op === 'correct')
              this.manual(item, action.content, item.valid_until ?? undefined, item, action.kind);
            else if (action.op === 'forget') this.withdraw(item, 'forget');
            else if (action.op === 'disable') {
              if (item.status !== 'active') throw stale();
              this.cut(item.id, 'disable');
            } else {
              if (
                item.status !== 'disabled' ||
                !this.hydrate(item) ||
                item.valid_from > now() ||
                (item.valid_until && item.valid_until <= now())
              )
                throw stale();
              this.db
                .prepare(
                  'UPDATE memory_sources SET blocked=0 WHERE id IN (SELECT source_id FROM memory_evidence WHERE item_id=?) AND blocked=2',
                )
                .run(item.id);
              this.db
                .prepare("UPDATE memory_items SET status='active',revision=revision+1 WHERE id=?")
                .run(item.id);
              this.syncIndex(item.id, item.content);

              this.invalidate();
            }
          }
        }
      })
      .immediate();
    return this.list();
  }
  private topicItems(s: Scope, kind: string) {
    if (this.isolated) return [];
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
  FROM bot_tasks WHERE text_recalled_at IS NULL AND reply_deleted_at IS NULL AND seq<=(SELECT CAST(value AS INTEGER) FROM memory_config WHERE key='legacyBot')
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
      this.receive(
        turn,
        row.work_id ? { scope: 'work', scope_id: row.work_id } : target(turn),
        turn.channel,
        true,
      );
    }
    if (rows.length < 20) this.set('backfill', '0');
  }
  tick(force = false) {
    if (this.isolated || (!force && this.config('background') !== '1')) return;
    const start = Date.now();
    if (this.config('backfill') === '1')
      this.db
        .transaction(() => {
          this.backfill();
        })
        .immediate();
    this.pipeline.wake();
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
      >(
        "SELECT * FROM memory_outbox WHERE operation LIKE 'sync:%' AND status='pending' AND run_at<=? ORDER BY id LIMIT 32",
      )
      .all(start);
    if (!jobs.length) return;
    for (const job of jobs) {
      try {
        this.db.transaction(() => {
          const item = this.getItem(job.source_id);
          if (!item || item.status !== 'active' || !this.hydrate(item))
            this.provider.remove(job.source_id);
          else if (item.revision === job.source_revision && job.operation.endsWith(':index'))
            this.provider.index(item.id, item.content);
          this.db
            .prepare("UPDATE memory_outbox SET status='done',attempts=attempts+1 WHERE id=?")
            .run(job.id);
        })();
      } catch {
        this.degraded = true;
        this.db
          .prepare('UPDATE memory_outbox SET attempts=attempts+1,run_at=? WHERE id=?')
          .run(Date.now() + Math.min(3600000, 1000 * 2 ** job.attempts), job.id);
      }
    }
    this.db
      .prepare(
        "INSERT INTO memory_usage(at,inputs,model,tokens,elapsed_ms,cost) VALUES(?,?,'index-sync-v2',0,?,0)",
      )
      .run(now(), jobs.length, Date.now() - start);
  }
  start(suspended: () => boolean) {
    if (this.isolated || this.timer) return;
    this.pipeline.start();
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
    this.pipeline.close();
    this.ledger?.close();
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
