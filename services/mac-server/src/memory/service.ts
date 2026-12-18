import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import type {
  AiJobRecord,
  BotMessagePart,
  MemoryMode,
  MemoryRule,
  MemoryScope,
  MemoryItem,
  MemoryAction,
  MemoryState,
  MemoryUnmet,
  MemoryUse,
  WritingMemoryMode,
} from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';
import { currentPrincipal } from '../auth/actor-context.js';
import { ServiceError, notFound } from '../errors.js';
import { LocalProvider, fold } from './retrieval.js';
import { memoryAlias, memoryBlock } from './prompt.js';
import { parseRules } from './rules.js';
import { selectMemories } from './select.js';
import { mentions, MemoryTraces } from './trace.js';
export type MemoryEntry =
  'bot' | 'home' | 'conversation' | 'draft' | 'continue' | 'rewrite' | 'suggest' | 'fill';
export interface MemoryNote {
  alias: string;
  item: MemoryItem;
}
export interface WorkMemorySelection {
  notes: MemoryNote[];
  items: MemoryItem[];
  omitted: number;
  block: string;
  rules: MemoryRule[];
  facts: string[];
}
export interface MemoryOptions {
  memory_mode?: MemoryMode;
  project_id?: string;
  work_id?: string;
  session_id?: string;
  /** Writing entries (`selectForWork`): union all active projects of `work_id`. */
  work_projects?: boolean;
  /** Eligible memories omitted due to budget (`MEMORY_MAX_ITEMS` / `MEMORY_MAX_CHARS`). */
  omitted?: number;
  /** Unmet rule summaries recorded for a turn (never raw memory text). */
  unmet?: MemoryUnmet[];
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
type Withdrawal = { opaque_target: string; reason_code: string; created_at: string };
type Cut = Withdrawal & { sequence: number };
/** Tries of one background step before it is left `failed`. */
const OUTBOX_ATTEMPTS = 5;
const now = () => new Date().toISOString();
/** Where the stored state of a Bot turn holds the author's words, beside its text. */
const BOT_WORDS = "'$.task.joined','$.joins','$.opening','$.log','$.calls'";
/** Where it holds what was answered and proposed. */
const BOT_REPLY =
  "'$.task.results','$.task.confirmation','$.task.memory_used','$.task.cards','$.task.next','$.proposals','$.failures','$.said','$.pending','$.resolution'";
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
    ...(t.work_projects === true ? { work_projects: true } : {}),
    ...(t.omitted !== undefined && t.omitted > 0 ? { omitted: t.omitted } : {}),
    ...(t.unmet !== undefined && t.unmet.length > 0 ? { unmet: t.unmet } : {}),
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
  private readonly local: LocalProvider;
  private readonly traces: MemoryTraces;
  private degraded = false;
  /** The ledger is missing, another one or behind: nothing is written to it. */
  private readonly foreign: boolean;
  /** What was withdrawn is not certain: no memory and no earlier turn is used. */
  private readonly isolated: boolean;
  private stopJob?: (id: string) => void;
  private readonly unstopped = new Set<string>();
  onWithdraw?: (id: string) => void;
  constructor(
    private readonly db: Db,
    home: string,
    restored = false,
  ) {
    this.local = new LocalProvider(db);
    this.traces = new MemoryTraces(db, (id) => {
      this.cancelJob(id);
    });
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
    this.foreign =
      !current || !!(marker && marker !== current) || max < Number(this.config('ledger'));
    if (!this.foreign && current) this.set('identity', current);
    this.isolated = this.db.transaction(() => {
      const known = !this.foreign && this.catchUp();
      if (restored) {
        // The ledger says what was withdrawn since; the rest of the history is as good as before.
        this.traces.stopPending();
        this.set('backfill', '0');
        this.db.exec('DELETE FROM memory_views');
      }
      return !known;
    })();
  }
  /**
   * How to stop a queued or running AI job. Set once the services that follow
   * jobs are listening; what was withdrawn while opening is stopped then.
   */
  onStopJob(stop: (id: string) => void) {
    this.stopJob = stop;
    for (const id of [...this.unstopped]) {
      this.unstopped.delete(id);
      this.cancelJob(id);
    }
  }
  private cancelJob(id: string) {
    if (
      !this.db
        .prepare("SELECT 1 FROM ai_jobs WHERE id=? AND status IN ('queued','running')")
        .get(id)
    )
      return;
    if (this.stopJob) this.stopJob(id);
    else this.unstopped.add(id);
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
  private workProjects(workId: string): string[] {
    return this.db
      .prepare<[string], { id: string }>(
        `SELECT p.project_id id FROM work_projects p
         JOIN projects pr ON pr.id = p.project_id
         WHERE p.work_id = ? AND pr.deleted_at IS NULL AND pr.archived_at IS NULL`,
      )
      .all(workId)
      .map((r) => r.id);
  }
  private visible(s: Scope, t: MemoryOptions) {
    if (s.scope === 'personal') {
      if (t.project_id) return this.config('project:' + t.project_id) !== '0';
      return (
        !t.work_id ||
        !this.db
          .prepare(
            `SELECT 1 FROM work_projects p
             JOIN projects pr ON pr.id = p.project_id
             JOIN memory_config c ON c.key = 'project:' || p.project_id
             WHERE p.work_id = ? AND pr.deleted_at IS NULL AND pr.archived_at IS NULL AND c.value = '0'`,
          )
          .get(t.work_id)
      );
    }
    if (s.scope === 'project' && t.work_projects === true && t.work_id !== undefined) {
      return s.scope_id !== null && this.workProjects(t.work_id).includes(s.scope_id);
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
  /** The item when it is active and `t` may see it, whether or not its time has passed. */
  private reachable(item: Item | undefined, t: MemoryOptions): MemoryItem | null {
    if (item?.status !== 'active' || !this.visible(item, t)) return null;
    const projects =
      t.work_projects === true && t.work_id !== undefined ? this.workProjects(t.work_id) : null;
    const own = this.sources(item.id).every((source) => {
      const original = JSON.parse(source.options) as MemoryOptions;
      const projectOk =
        !original.project_id ||
        (projects !== null
          ? projects.includes(original.project_id)
          : original.project_id === t.project_id);
      return (
        projectOk &&
        (!(item.scope === 'session' && original.work_id) || original.work_id === t.work_id)
      );
    });
    return own ? this.hydrate(item) : null;
  }
  private current(item: Pick<Item, 'valid_from' | 'valid_until'>, time = now()) {
    return item.valid_from <= time && (!item.valid_until || item.valid_until > time);
  }
  private readable(t: MemoryOptions) {
    return !this.isolated && t.memory_mode !== 'off' && this.validContext(t);
  }
  eligible(t: Turn) {
    if (!this.readable(t)) return [];
    const time = now();
    return this.db
      .prepare<[string, string], Item>(
        "SELECT * FROM memory_items WHERE status='active' AND valid_from<=? AND (valid_until IS NULL OR valid_until>?) ORDER BY rowid DESC",
      )
      .all(time, time)
      .map((i) => this.reachable(i, t))
      .filter((i) => i !== null);
  }
  personal(id: string) {
    return (
      this.eligible({ ref: '', channel: 'manual', text: '' }).find((i) => i.id === id)?.content ??
      null
    );
  }
  /**
   * What a request of this turn is given (v3 7.2): the block for the prompt and
   * the memories in it, in the order of their numbers.
   */
  notes(t: Turn): { block: string; items: MemoryItem[]; omitted: number } {
    this.assertContext(t);
    const eligible = this.eligible(t);
    const { items, omitted } = selectMemories(eligible, {
      inferred: t.channel === 'bot' || t.channel === 'home' || t.channel === 'conversation',
      ranked: this.local.rank(t.text, eligible).map((i) => i.id),
    });
    return { block: memoryBlock(items), items, omitted };
  }
  /**
   * Select memories for one of the five writing entries (`draft | continue | rewrite | suggest | fill`).
   * Unions memories across all active projects of `workId`, excludes `inferred` memories, and
   * excludes personal memories whenever any active linked project has `inherit = false`.
   */
  selectForWork(
    workId: string,
    _entry: Exclude<MemoryEntry, 'bot' | 'home' | 'conversation'>,
    mode: WritingMemoryMode | undefined,
    text: string,
  ): WorkMemorySelection {
    if (this.isolated || mode === 'off' || !this.active({ scope: 'work', scope_id: workId })) {
      return { notes: [], items: [], omitted: 0, block: '', rules: [], facts: [] };
    }
    const turn: Turn = {
      ref: '',
      channel: 'manual',
      work_id: workId,
      work_projects: true,
      memory_mode: 'normal',
      text,
    };
    const eligible = this.eligible(turn);
    const { items, omitted } = selectMemories(eligible, {
      inferred: false,
      ranked: this.local.rank(text, eligible).map((i) => i.id),
    });
    const notes = items.map((item, n) => ({ alias: memoryAlias(n), item }));
    const rules = notes.flatMap(({ alias, item }) =>
      parseRules(item.content, {
        alias,
        scope: item.scope,
        valid_from: item.valid_from,
        basis: item.basis,
      }),
    );
    const facts = items
      .filter((i) => i.kind === 'fact' && i.basis === 'explicit')
      .map((i) => i.content);
    return { notes, items, omitted, block: memoryBlock(items), rules, facts };
  }
  /** Record the trace of a writing job (`ref = 'job:' + jobId`). */
  traceWork(
    jobId: string,
    workId: string,
    entry: Exclude<MemoryEntry, 'bot' | 'home' | 'conversation'>,
    mode: WritingMemoryMode | undefined,
    selection: WorkMemorySelection,
  ) {
    this.traces.record(
      `job:${jobId}`,
      jobId,
      entry,
      options({
        work_id: workId,
        work_projects: true,
        memory_mode: mode ?? 'normal',
        omitted: selection.omitted,
      }),
      selection.notes.map(({ alias, item }) => ({
        kind: 'memory' as const,
        id: item.id,
        revision: String(item.revision),
        title: '',
        used: false,
        alias,
      })),
    );
  }
  /** Rules parsed from the exact memories that were attached to `jobId`. */
  rulesForJob(jobId: string): MemoryRule[] {
    if (this.isolated) return [];
    const rules: MemoryRule[] = [];
    const seen = new Set<string>();
    for (const trace of this.traces.ofJob(jobId)) {
      if (trace.stale || trace.blocked) continue;
      for (const i of trace.items) {
        if (i.kind !== 'memory' || i.alias === null || seen.has(i.alias)) continue;
        const item = this.getItem(i.id);
        if (!item || !this.current(item) || this.reachable(item, trace.context) === null) continue;
        seen.add(i.alias);
        rules.push(
          ...parseRules(item.content, {
            alias: i.alias,
            scope: item.scope,
            valid_from: item.valid_from,
            basis: item.basis,
          }),
        );
      }
    }
    return rules;
  }
  /** Confirmed explicit facts (`kind === 'fact' && basis === 'explicit'`) attached to `jobId`. */
  factsForJob(jobId: string): string[] {
    if (this.isolated) return [];
    const facts: string[] = [];
    const seen = new Set<string>();
    for (const trace of this.traces.ofJob(jobId)) {
      if (trace.stale || trace.blocked) continue;
      for (const i of trace.items) {
        if (i.kind !== 'memory' || seen.has(i.id)) continue;
        const item = this.getItem(i.id);
        if (!item || !this.current(item) || this.reachable(item, trace.context) === null) continue;
        seen.add(i.id);
        if (item.kind === 'fact' && item.basis === 'explicit') facts.push(item.content);
      }
    }
    return facts;
  }
  /**
   * The request `jobId` was given these memories, and its answer rests on
   * `read`. Being given a memory is not using it: see `noteUsed`.
   */
  attach(
    t: Turn,
    jobId: string,
    memories: readonly Pick<MemoryItem, 'id' | 'revision'>[],
    read: readonly MemoryUse[] = [],
    omitted = 0,
  ) {
    this.traces.record(
      t.ref,
      jobId,
      t.channel,
      options({ ...t, ...(omitted > 0 ? { omitted } : {}) }),
      [
        ...read.map((use) => ({ ...use, used: true })),
        ...memories.map((i, n) => ({
          kind: 'memory' as const,
          id: i.id,
          revision: String(i.revision),
          title: '',
          used: false,
          alias: memoryAlias(n),
        })),
      ],
    );
  }
  /**
   * The turn used these of the memories it was given: the model said so, or
   * their words are in what the author asked or what was answered.
   */
  noteUsed(ref: string, reported: readonly string[], texts: readonly string[]) {
    const said = new Set(reported);
    for (const id of this.traces.given(ref)) {
      const content = this.getItem(id)?.content;
      if (said.has(id) || (content !== undefined && texts.some((t) => mentions(content, t))))
        this.traces.markUsed(ref, id);
    }
  }
  /** How many memories the requests of a turn were given. */
  sent(ref: string): number {
    return this.traces.given(ref).length;
  }
  /** Whether any trace is recorded under `ref`. */
  hasTrace(ref: string): boolean {
    return this.traces.ofTurn(ref).length > 0;
  }
  /**
   * Active memories attached to `ref` with `used = 0` (sent for reference, not
   * reported/matched as used). Computed from traces so raw memory text is never
   * persisted in job results.
   */
  sentUses(ref: string): MemoryUse[] {
    if (this.isolated) return [];
    const traces = this.traces.ofTurn(ref);
    const usedIds = new Set<string>();
    for (const trace of traces) {
      for (const i of trace.items) {
        if (i.used && i.kind === 'memory') usedIds.add(i.id);
      }
    }
    const uses = new Map<string, MemoryUse>();
    for (const trace of traces) {
      if (trace.blocked) continue;
      for (const { kind, id, revision, used } of trace.items) {
        if (used || kind !== 'memory' || usedIds.has(id)) continue;
        const item = this.getItem(id);
        if (item?.status === 'active' && this.current(item) && this.reachable(item, trace.context))
          uses.set(kind + ':' + id, { kind, id, title: item.content.slice(0, 64), revision });
      }
    }
    return [...uses.values()];
  }
  /** How many eligible memories were omitted due to budget on `ref`. */
  omitted(ref: string): number {
    if (this.isolated) return 0;
    let max = 0;
    for (const trace of this.traces.ofTurn(ref)) {
      if (!trace.blocked && (trace.context.omitted ?? 0) > max) max = trace.context.omitted ?? 0;
    }
    return max;
  }
  /** Store unmet rule summaries (never raw memory text) on a turn's trace. */
  noteUnmet(ref: string, unmet: readonly MemoryUnmet[]) {
    if (unmet.length === 0) return;
    this.traces.patchContext(ref, { unmet: [...unmet] });
  }
  /** Active unmet rule summaries recorded on `ref`, dropping any forgotten/retracted memory. */
  unmet(ref: string): MemoryUnmet[] {
    if (this.isolated) return [];
    const raw = this.traces.ofTurn(ref).flatMap((t) => t.context.unmet ?? []);
    return this.filterUnmet(ref, raw);
  }
  /**
   * Filter `unmet` entries against active, still-reachable memories of `ref`,
   * and strip internal `alias` markers before returning to clients.
   */
  filterUnmet(ref: string, unmet: readonly MemoryUnmet[] | undefined): MemoryUnmet[] {
    if (unmet === undefined || unmet.length === 0 || this.isolated) return [];
    const activeAliases = new Set<string>();
    for (const trace of this.traces.ofTurn(ref)) {
      for (const i of trace.items) {
        if (i.kind !== 'memory' || i.alias === null) continue;
        const item = this.getItem(i.id);
        if (
          item?.status === 'active' &&
          this.current(item) &&
          this.reachable(item, trace.context) !== null &&
          !(trace.blocked && Number(i.revision) !== item.revision)
        ) {
          activeAliases.add(i.alias);
        }
      }
    }
    const out: MemoryUnmet[] = [];
    for (const u of unmet) {
      if (u.alias !== undefined && !activeAliases.has(u.alias)) continue;
      const clean: MemoryUnmet = {
        content: u.content,
        ...(u.actual === undefined ? {} : { actual: u.actual }),
        ...(u.limit === undefined ? {} : { limit: u.limit }),
      };
      out.push(clean);
    }
    return out;
  }
  /**
   * Attach live `memory_sent`, `memory_omitted` and filtered `memory_unmet` to
   * a writing job's `result.json` at read time (hidden from external agent tokens).
   */
  decorateJob(job: AiJobRecord): AiJobRecord {
    const raw = job.result?.json;
    if (raw === null || raw === undefined || typeof raw !== 'object') return job;
    const json = raw as Record<string, unknown>;
    const type = json['type'];
    if (type !== 'rewrite' && type !== 'platform_suggestions' && type !== 'platform_extract') {
      return job;
    }
    const isAgent = currentPrincipal()?.kind === 'agent';
    const ref = `job:${job.id}`;
    const keepUnmet = (value: unknown): { memory_unmet?: MemoryUnmet[] } => {
      if (isAgent || !Array.isArray(value)) return {};
      const filtered = this.filterUnmet(ref, value as MemoryUnmet[]);
      return filtered.length === 0 ? {} : { memory_unmet: filtered };
    };
    const stripMarks = (obj: Record<string, unknown>): Record<string, unknown> => {
      const copy = { ...obj };
      delete copy['memory_sent'];
      delete copy['memory_unmet'];
      delete copy['memory_omitted'];
      return copy;
    };
    let decorated: Record<string, unknown> = {
      ...stripMarks(json),
      ...keepUnmet(json['memory_unmet']),
    };
    if (type === 'platform_extract') {
      if (Array.isArray(json['fields'])) {
        decorated['fields'] = (json['fields'] as Record<string, unknown>[]).map((f) => ({
          ...stripMarks(f),
          ...keepUnmet(f['memory_unmet']),
        }));
      }
      if (Array.isArray(json['work_fields'])) {
        decorated['work_fields'] = (json['work_fields'] as Record<string, unknown>[]).map((f) => ({
          ...stripMarks(f),
          ...keepUnmet(f['memory_unmet']),
        }));
      }
    } else if (type === 'platform_suggestions' && Array.isArray(json['platforms'])) {
      decorated['platforms'] = (json['platforms'] as Record<string, unknown>[]).map((p) => {
        const next = { ...p };
        for (const key of ['titles', 'summaries', 'tags'] as const) {
          if (Array.isArray(p[key])) {
            next[key] = (p[key] as Record<string, unknown>[]).map((c) => ({
              ...stripMarks(c),
              ...keepUnmet(c['memory_unmet']),
            }));
          }
        }
        return next;
      });
    }
    if (!isAgent) {
      const sent = this.sentUses(ref);
      const omitted = this.omitted(ref);
      if (sent.length > 0) decorated = { ...decorated, memory_sent: sent };
      if (omitted > 0) decorated = { ...decorated, memory_omitted: omitted };
    }
    return {
      ...job,
      result: job.result === null ? null : { ...job.result, json: decorated },
    };
  }
  /** The revision of a memory the author still has, else null. */
  revision(id: string): number | null {
    return this.getItem(id)?.revision ?? null;
  }
  /** What a turn used, as its citations show it now. */
  used(ref: string): MemoryUse[] {
    if (this.isolated) return [];
    const uses = new Map<string, MemoryUse>();
    for (const trace of this.traces.ofTurn(ref)) {
      if (trace.blocked) continue;
      for (const { kind, id, title, revision, used } of trace.items) {
        if (!used) continue;
        if (kind !== 'memory') {
          uses.set(kind + ':' + id, { kind, id, title, revision });
          continue;
        }
        const item = this.getItem(id);
        if (item?.status === 'active' && this.current(item) && this.hydrate(item))
          uses.set(kind + ':' + id, { kind, id, title: item.content.slice(0, 64), revision });
      }
    }
    return [...uses.values()];
  }
  /** Whether a job may be sent: everything it was given may still be shown to a model. */
  canSend(job: string) {
    return this.traces
      .ofJob(job)
      .every(
        (trace) =>
          !trace.stale &&
          !trace.blocked &&
          trace.items.every((i) => i.kind !== 'memory' || this.usable(i.id, trace.context)),
      );
  }
  /**
   * Whether what a turn proposed may be done now: the memories it rests on are
   * still there. `own`: those the author changed by confirming this turn's other
   * cards, which do not stand in the way of the next one.
   */
  canReuse(ref: string, own: readonly string[] = []) {
    const traces = this.traces.ofTurn(ref);
    return (
      traces.length > 0 &&
      traces.every(
        (trace) =>
          (!trace.blocked || trace.items.some((i) => i.used && own.includes(i.id))) &&
          this.validContext(trace.context) &&
          trace.items.every(
            (i) =>
              !i.used ||
              i.kind !== 'memory' ||
              own.includes(i.id) ||
              this.usable(i.id, trace.context),
          ),
      )
    );
  }
  private usable(id: string, t: MemoryOptions) {
    const item = this.getItem(id);
    return !!item && this.current(item) && this.readable(t) && this.reachable(item, t) !== null;
  }
  /** The current version of a cited work or asset, or null once it is deleted. */
  private cited(kind: 'work' | 'asset', id: string) {
    return (
      this.db
        .prepare<[string], { revision: string }>(
          kind === 'work'
            ? 'SELECT current_revision_id revision FROM works WHERE id=? AND deleted_at IS NULL'
            : 'SELECT CAST(revision AS TEXT) revision FROM assets WHERE id=? AND deleted_at IS NULL',
        )
        .get(id)?.revision ?? null
    );
  }
  /**
   * Whether the turn `ref` may be shown to the model in the turn `t`. A memory
   * said again, one that ran out and a work saved since change nothing: the turn
   * is what was said then.
   */
  historyAllowed(ref: string, t: MemoryOptions) {
    if (this.isolated || t.memory_mode === 'off') return false;
    const s = this.source(ref);
    if (!s)
      return (
        !t.project_id &&
        !t.session_id &&
        !this.db
          .prepare(
            "SELECT 1 FROM memory_revocations WHERE opaque_target=? AND reason_code<>'reply_deleted'",
          )
          .get(ref)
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
      this.traces
        .ofTurn(ref)
        .every(
          (trace) =>
            !trace.blocked &&
            trace.items.every(
              (i) =>
                !i.used ||
                (i.kind === 'memory'
                  ? this.reachable(this.getItem(i.id), t) !== null
                  : this.cited(i.kind, i.id) !== null),
            ),
        )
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
    // One source stands for one memory: forgetting it must not block another's evidence.
    const held = this.db
      .prepare<[string], Item>(
        'SELECT i.* FROM memory_items i JOIN memory_evidence e ON i.id=e.item_id WHERE e.source_id=?',
      )
      .get(s.id);
    if (held) {
      if (held.scope === scope && held.content === content) return held.id;
      throw stale();
    }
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

  /** Withdraw something: in the ledger first, so that no restore brings it back. */
  private cut(id: string, reason: string) {
    const w: Withdrawal = { opaque_target: id, reason_code: reason, created_at: now() };
    if (!this.foreign)
      this.ledger
        .prepare('INSERT INTO cuts(opaque_target,reason_code,created_at) VALUES(?,?,?)')
        .run(w.opaque_target, w.reason_code, w.created_at);
    // Isolated, the ledger has an entry that is not understood yet. Its place is kept,
    // so a version that does understand it goes on from there, over this one too.
    if (this.isolated) this.carryOut(w);
    else this.catchUp();
  }
  /**
   * Carry out every ledger entry the database has not seen, in order: what was
   * withdrawn since a backup, and what a failed transaction rolled back. False at
   * an entry this version does not know; it and what follows stay pending.
   */
  private catchUp(): boolean {
    for (const c of this.ledger
      .prepare<[number], Cut>('SELECT * FROM cuts WHERE sequence>? ORDER BY sequence')
      .all(Number(this.config('ledger')))) {
      if (!this.carryOut(c)) return false;
      this.db
        .prepare('INSERT OR IGNORE INTO memory_revocations VALUES(?,?,?,?)')
        .run(c.sequence, c.opaque_target, c.reason_code, c.created_at);
      this.set('ledger', String(c.sequence));
    }
    return true;
  }
  /** Repeatable. False, and nothing changed, for a reason this version does not know. */
  private carryOut(w: Withdrawal): boolean {
    const id = w.opaque_target;
    switch (w.reason_code) {
      case 'policy':
        this.set('project:' + id, '0');
        this.db.exec('DELETE FROM memory_views');
        return true;
      case 'disable':
        // Nothing is erased: what used it is left out while it is off.
        this.db
          .prepare("UPDATE memory_items SET status='disabled',revision=revision+1 WHERE id=?")
          .run(id);
        this.syncIndex(id);
        this.dropViews(id);
        this.db
          .prepare(
            'UPDATE memory_sources SET blocked=2 WHERE id IN (SELECT source_id FROM memory_evidence WHERE item_id=?) AND blocked=0',
          )
          .run(id);
        return true;
      case 'source':
        this.blockSource(id);
        return true;
      case 'delete':
        this.blockSource(id);
        this.db
          .prepare(
            `UPDATE bot_tasks SET request=json_set(request,'$.text','已刪除'),state=json_remove(json_set(state,'$.task.text','已刪除','$.task.reply','','$.task.steps',json_array()),${BOT_WORDS},${BOT_REPLY}) WHERE id=?`,
          )
          .run(id);
        this.db
          .prepare('DELETE FROM work_conversation_messages WHERE id=? OR reply_to=?')
          .run(id, id);
        this.db.prepare('DELETE FROM idempotency_records WHERE instr(response_body,?)>0').run(id);
        return true;
      case 'author_recalled':
        this.removeAgain(id, 'text', w.created_at);
        return true;
      case 'reply_deleted':
        this.removeAgain(id, 'reply', w.created_at);
        return true;
      case 'forget':
      case 'correct':
      case 'retract':
        this.dropViews(id);
        this.traces.withdrawMemory(id);
        this.syncIndex(id);
        this.db.prepare('DELETE FROM memory_items WHERE id=?').run(id);
        if (w.reason_code === 'forget') {
          if (this.onWithdraw) this.onWithdraw(id);
          else this.db.prepare('DELETE FROM reminder_goals WHERE memory_id=?').run(id);
        }
        return true;
      default:
        return false;
    }
  }
  private blockSource(ref: string) {
    const s = this.source(ref);
    this.db.prepare("UPDATE memory_sources SET blocked=1,text='' WHERE source_ref=?").run(ref);
    if (s)
      this.db.prepare("UPDATE memory_outbox SET status='withdrawn' WHERE source_id=?").run(s.id);
    this.traces.withdrawTurn(ref);
  }
  /**
   * Remove one part of a Bot turn that a restored backup, or a rolled back
   * transaction, still has. A part already removed keeps its time. A turn still
   * in progress ends here, without the reply it had not finished.
   */
  private removeAgain(id: string, part: BotMessagePart, at: string) {
    const row = this.db
      .prepare<
        [string],
        { text: string | null; reply: string | null; status: string; job_id: string | null }
      >(
        `SELECT text_recalled_at text,reply_deleted_at reply,job_id,
           json_extract(state,'$.task.status') status FROM bot_tasks WHERE id=?`,
      )
      .get(id);
    if (!row || row[part] !== null) return;
    const open = ['queued', 'running', 'waiting'].includes(row.status);
    if (part === 'text')
      this.db
        .prepare(
          `UPDATE bot_tasks SET text_recalled_at=?,request=json_set(request,'$.text','已撤回'),
             state=json_remove(json_set(state,'$.task.text',''),${BOT_WORDS}) WHERE id=?`,
        )
        .run(at, id);
    if (part === 'reply' || (open && row.reply === null))
      this.db
        .prepare(
          `UPDATE bot_tasks SET reply_deleted_at=?,
             state=json_remove(json_set(state,'$.task.reply','','$.task.steps',json_array()),
               ${BOT_REPLY},'$.log','$.calls')
           WHERE id=?`,
        )
        .run(at, id);
    if (!open) return;
    if (row.job_id !== null) this.cancelJob(row.job_id);
    // A claimed task still has its receipt to settle.
    this.db
      .prepare(
        `UPDATE bot_tasks SET job_id=NULL,
           due_at=CASE WHEN json_extract(state,'$.claimed') OR json_extract(state,'$.phase')='claiming'
             THEN ? END,
           state=json_set(state,'$.task.status','cancelled','$.task.next_run_at',NULL,
             '$.phase',CASE WHEN json_extract(state,'$.claimed') OR json_extract(state,'$.phase')='claiming'
               THEN 'settle' ELSE 'done' END)
         WHERE id=?`,
      )
      .run(at, id);
  }
  private dropViews(id: string) {
    this.db.prepare('DELETE FROM memory_views WHERE instr(read_set,?)>0').run(id);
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
   * stop using it as a source and withdraw every memory with evidence from it
   * (a memory is never shown once one of its sources is blocked). Unlike
   * `purge`, the turn itself, its other half and reminders tied to memories
   * stay, and the other messages remain usable sources.
   */
  retract(ref: string) {
    this.db.transaction(() => {
      const s = this.source(ref);
      if (s)
        for (const item of this.db
          .prepare<[string], Item>(
            'SELECT i.* FROM memory_items i JOIN memory_evidence e ON i.id=e.item_id WHERE e.source_id=?',
          )
          .all(s.id)) {
          this.cut(item.id, 'retract');
          this.enqueue(item.id, item.revision, 'withdraw');
        }
      this.cut(ref, 'source');
    })();
  }
  /**
   * The Bot turn `id` lost this part: noted in the ledger, so that restoring an
   * older backup removes it again. The caller has already removed it here.
   */
  messageRemoved(id: string, part: BotMessagePart) {
    this.cut(id, part === 'text' ? 'author_recalled' : 'reply_deleted');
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
      .prepare<[string, string | null, string, string], Source>(
        `SELECT * FROM memory_sources s WHERE blocked=0 AND scope=? AND scope_id IS ? AND search_fold(text)=search_fold(?)
         AND NOT EXISTS(SELECT 1 FROM memory_evidence e JOIN memory_items i ON i.id=e.item_id WHERE e.source_id=s.id AND i.content<>?)
         ORDER BY recorded_at`,
      )
      .all(s.scope, s.scope_id, text, text);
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
  AND NOT EXISTS(SELECT 1 FROM memory_revocations WHERE opaque_target=h.ref AND reason_code<>'reply_deleted')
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
          if (job.operation === 'extract') {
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
          .prepare('UPDATE memory_outbox SET attempts=attempts+1,run_at=?,status=? WHERE id=?')
          .run(
            Date.now() + Math.min(3600000, 1000 * 2 ** job.attempts),
            job.attempts + 1 < OUTBOX_ATTEMPTS ? 'pending' : 'failed',
            job.id,
          );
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
        this.degraded = false;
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
    const items = (
      this.isolated
        ? []
        : this.db
            .prepare<[], Item>('SELECT * FROM memory_items ORDER BY rowid DESC')
            .all()
            .map((i) => this.hydrate(i))
            .filter((i) => i !== null)
    ).map((i) => ({
      ...i,
      rules: parseRules(i.content, {
        alias: i.id,
        scope: i.scope,
        valid_from: i.valid_from,
        basis: i.basis,
      }),
    }));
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
      failed:
        this.db
          .prepare<[], { n: number }>("SELECT count(*) n FROM memory_outbox WHERE status='failed'")
          .get()?.n ?? 0,
      usage: this.db
        .prepare<[], MemoryState['usage']>(
          'SELECT count(*) runs,coalesce(sum(elapsed_ms),0) elapsed_ms,coalesce(sum(cost),0) cost FROM memory_usage',
        )
        .get() ?? { runs: 0, elapsed_ms: 0, cost: 0 },
    };
  }
}
