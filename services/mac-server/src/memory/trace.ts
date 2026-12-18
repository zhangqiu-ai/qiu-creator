import type { MemoryUse } from '@qiu-creator/contracts';
import { foldForSearch } from '@qiu-creator/domain/search';
import type { Db } from '../db/database.js';
import type { MemoryOptions } from './service.js';

/** What replaces a stored request that held withdrawn words. */
const REDACTED = JSON.stringify({ system: '', prompt: '已撤回', max_output_tokens: 16 });
/** Answers of these only exist in the chat; other entries write into works, which stay. */
const CHAT: ReadonlySet<string> = new Set(['bot', 'home', 'conversation']);

const letters = (text: string): string => foldForSearch(text).replace(/[\s\p{P}\p{S}]+/gu, '');
/** Shared letters that are no accident. */
const SHARED = 6;

/** Whether `text` says what the memory says: six letters in a row, or all of a shorter one. */
export function mentions(memory: string, text: string): boolean {
  const [needle, hay] = [Array.from(letters(memory)), letters(text)];
  if (needle.length === 0) return false;
  if (needle.length <= SHARED) return hay.includes(needle.join(''));
  return needle.some(
    (_, i) => i + SHARED <= needle.length && hay.includes(needle.slice(i, i + SHARED).join('')),
  );
}

export interface TraceItem {
  kind: MemoryUse['kind'];
  id: string;
  revision: string;
  title: string;
  alias: string | null;
  /** Given to the model and used, not only given. */
  used: boolean;
}
export interface Trace {
  id: number;
  entry: string;
  context: MemoryOptions;
  stale: boolean;
  blocked: boolean;
  items: TraceItem[];
}
interface TraceRow {
  id: number;
  ref: string;
  job_id: string | null;
  entry: string;
  context: string;
  stale: number;
  blocked: number;
}

/**
 * Which memories, works and assets each request was given (QC-278), and so what
 * withdrawing one of them reaches. A turn has one trace per AI job.
 */
export class MemoryTraces {
  constructor(
    private readonly db: Db,
    /** Stop a queued or running job. */
    private readonly cancel: (jobId: string) => void,
  ) {}

  /**
   * Remember what the request `jobId` of the turn `ref` was given. The same
   * request again replaces the list and stays withdrawn if it was.
   */
  record(
    ref: string,
    jobId: string | null,
    entry: string,
    context: MemoryOptions,
    uses: readonly (MemoryUse & { used: boolean; alias?: string })[],
  ): void {
    const known = this.db
      .prepare<[string, string | null], { id: number }>(
        'SELECT id FROM memory_traces WHERE ref=? AND job_id IS ?',
      )
      .get(ref, jobId)?.id;
    if (known !== undefined) {
      this.db
        .prepare('UPDATE memory_traces SET entry=?,context=? WHERE id=?')
        .run(entry, JSON.stringify(context), known);
      this.db.prepare('DELETE FROM memory_trace_items WHERE trace_id=?').run(known);
    }
    const id =
      known ??
      this.db
        .prepare('INSERT INTO memory_traces(ref,job_id,entry,context,created_at) VALUES(?,?,?,?,?)')
        .run(ref, jobId, entry, JSON.stringify(context), new Date().toISOString()).lastInsertRowid;
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO memory_trace_items(trace_id,kind,target_id,revision,title,alias,used) VALUES(?,?,?,?,?,?,?)',
    );
    // The words of a memory live in one place only, so forgetting it is enough.
    for (const u of uses)
      insert.run(
        id,
        u.kind,
        u.id,
        u.revision,
        u.kind === 'memory' ? '' : u.title,
        u.alias ?? null,
        u.used ? 1 : 0,
      );
  }

  /** The memories given to any request of the turn. */
  given(ref: string): string[] {
    return this.db
      .prepare<[string], { id: string }>(
        `SELECT DISTINCT i.target_id id FROM memory_trace_items i JOIN memory_traces t ON t.id=i.trace_id
         WHERE t.ref=? AND i.kind='memory'`,
      )
      .all(ref)
      .map((row) => row.id);
  }

  /** The turn used this memory, in whichever of its requests it was given. */
  markUsed(ref: string, memory: string): void {
    this.db
      .prepare(
        `UPDATE memory_trace_items SET used=1 WHERE kind='memory' AND target_id=?
         AND trace_id IN (SELECT id FROM memory_traces WHERE ref=?)`,
      )
      .run(memory, ref);
  }

  ofTurn(ref: string): Trace[] {
    return this.rows('ref', ref).map((row) => this.load(row));
  }

  ofJob(jobId: string): Trace[] {
    return this.rows('job_id', jobId).map((row) => this.load(row));
  }

  /** Merge extra fields (such as `omitted` or `unmet`) into the latest trace context of `ref`. */
  patchContext(ref: string, patch: Partial<MemoryOptions>): void {
    const row = this.rows('ref', ref).at(-1);
    if (row === undefined) return;
    const current = JSON.parse(row.context) as MemoryOptions;
    this.db
      .prepare('UPDATE memory_traces SET context=? WHERE id=?')
      .run(JSON.stringify({ ...current, ...patch }), row.id);
  }

  /**
   * A memory was forgotten, corrected or lost its source. Every request it was
   * given to holds its words and is redacted; only the turns that used it leave
   * the history.
   */
  withdrawMemory(id: string): void {
    const rows = this.db
      .prepare<[string], TraceRow & { used: number }>(
        `SELECT t.*,i.used FROM memory_traces t JOIN memory_trace_items i ON i.trace_id=t.id
         WHERE i.kind='memory' AND i.target_id=? ORDER BY t.id`,
      )
      .all(id);
    for (const row of rows) {
      this.redact(row, row.used === 1);
      if (row.used === 1)
        this.db.prepare('UPDATE memory_traces SET blocked=1 WHERE id=?').run(row.id);
      else
        this.db
          .prepare(
            "DELETE FROM memory_trace_items WHERE trace_id=? AND kind='memory' AND target_id=?",
          )
          .run(row.id, id);
    }
  }

  /** The words of the turn itself were withdrawn. */
  withdrawTurn(ref: string): void {
    for (const row of this.rows('ref', ref)) this.redact(row, true);
    this.db.prepare('UPDATE memory_traces SET blocked=1 WHERE ref=?').run(ref);
  }

  /** After a restore: nothing the backup was still sending goes out by itself. */
  stopPending(): void {
    const jobs = this.db
      .prepare<[], { id: string }>(
        "SELECT id FROM ai_jobs WHERE provider IS NOT NULL AND status IN ('queued','running')",
      )
      .all();
    for (const { id } of jobs) {
      this.db.prepare('UPDATE memory_traces SET stale=1 WHERE job_id=?').run(id);
      this.cancel(id);
    }
  }

  private redact(row: TraceRow, dropResult: boolean): void {
    this.db.prepare('UPDATE memory_traces SET stale=1 WHERE id=?').run(row.id);
    // A Bot turn keeps what its next request would be sent with (QC-285).
    this.db
      .prepare(
        "UPDATE bot_tasks SET state=json_remove(state,'$.opening','$.log','$.calls','$.failures') WHERE id=?",
      )
      .run(row.ref);
    if (row.job_id === null) return;
    this.db
      .prepare(
        `UPDATE ai_jobs SET input=?,cache_key=NULL,result=CASE WHEN ? THEN NULL ELSE result END
         WHERE id=?`,
      )
      .run(REDACTED, dropResult && CHAT.has(row.entry) ? 1 : 0, row.job_id);
    this.cancel(row.job_id);
  }

  private rows(by: 'ref' | 'job_id', value: string): TraceRow[] {
    return this.db
      .prepare<[string], TraceRow>(`SELECT * FROM memory_traces WHERE ${by}=? ORDER BY id`)
      .all(value);
  }

  private load(row: TraceRow): Trace {
    return {
      id: row.id,
      entry: row.entry,
      context: JSON.parse(row.context) as MemoryOptions,
      stale: row.stale === 1,
      blocked: row.blocked === 1,
      items: this.db
        .prepare<[number], Omit<TraceItem, 'used'> & { used: number }>(
          `SELECT kind,target_id id,revision,title,alias,used FROM memory_trace_items
           WHERE trace_id=? ORDER BY rowid`,
        )
        .all(row.id)
        .map((i) => ({ ...i, used: i.used === 1 })),
    };
  }
}
