import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { Db } from '../db/database.js';

export const INTEGRITY_SQL = /* sql */ `
ALTER TABLE memory_sources ADD COLUMN origin_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memory_sources ADD COLUMN completed_seq INTEGER;
ALTER TABLE memory_sources ADD COLUMN history_allowed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memory_sources ADD COLUMN channel TEXT;
CREATE TRIGGER memory_conversation_completed AFTER UPDATE OF status ON work_conversation_messages
WHEN NEW.role='assistant' AND NEW.status='done' AND OLD.status='streaming' BEGIN
 UPDATE memory_sources SET history_allowed=1 WHERE source_ref=NEW.reply_to AND source_type='conversation'
 AND blocked=0 AND text<>'';
END;
CREATE TRIGGER memory_conversation_immediate AFTER INSERT ON work_conversation_messages
WHEN NEW.role='assistant' AND NEW.status='done' BEGIN
 UPDATE memory_sources SET history_allowed=1 WHERE source_ref=NEW.reply_to AND source_type='conversation'
 AND blocked=0 AND text<>'';
END;
CREATE TABLE memory_source_versions(
 source_id TEXT NOT NULL,source_revision INTEGER NOT NULL,origin_seq INTEGER NOT NULL,
 PRIMARY KEY(source_id,source_revision)
);
INSERT INTO memory_source_versions SELECT id,source_revision,origin_seq FROM memory_sources;
CREATE TRIGGER memory_source_received AFTER INSERT ON memory_sources BEGIN
 INSERT INTO memory_source_versions VALUES(NEW.id,NEW.source_revision,NEW.origin_seq);
END;
CREATE TRIGGER memory_source_revised AFTER UPDATE OF source_revision ON memory_sources
WHEN OLD.source_revision<>NEW.source_revision BEGIN
 INSERT INTO memory_source_versions VALUES(NEW.id,NEW.source_revision,NEW.origin_seq);
 UPDATE memory_sources SET history_allowed=0,completed_seq=NULL WHERE id=NEW.id;
END;

-- A missing dependency must not silently shorten the required evidence set.
CREATE TABLE memory_evidence_counts(
 item_id TEXT PRIMARY KEY REFERENCES memory_items(id) ON DELETE CASCADE, required INTEGER NOT NULL
);
INSERT INTO memory_evidence_counts SELECT item_id,count(*) FROM memory_evidence GROUP BY item_id;
CREATE TRIGGER memory_evidence_added AFTER INSERT ON memory_evidence BEGIN
 INSERT INTO memory_evidence_counts VALUES(NEW.item_id,1)
 ON CONFLICT(item_id) DO UPDATE SET required=required+1;
END;
CREATE TABLE memory_action_receipts(
 key_hash TEXT PRIMARY KEY, fingerprint TEXT NOT NULL
);
CREATE TABLE memory_barriers(
 scope_key TEXT PRIMARY KEY,cutoff_seq INTEGER NOT NULL
);
CREATE TABLE memory_chat_quarantine(
 id TEXT PRIMARY KEY, text_recalled_at TEXT,reply_deleted_at TEXT,due_at TEXT
);
ALTER TABLE memory_outbox ADD COLUMN lease_until INTEGER;
ALTER TABLE memory_outbox ADD COLUMN extractor_version TEXT NOT NULL DEFAULT 'v1';
UPDATE memory_outbox SET status='needs_review' WHERE operation='extract' AND status IN ('pending','running');
UPDATE memory_outbox SET status='needs_review' WHERE operation IN ('summarize','withdraw') AND status='pending';
UPDATE memory_config SET value='0' WHERE key='backfill';
INSERT INTO memory_config VALUES ('completed','0');

-- Keep every dispatch, even when the same turn or job acquires more dependencies.
ALTER TABLE memory_traces RENAME TO memory_v1_traces;
CREATE TABLE memory_traces (
 ref TEXT NOT NULL,job_id TEXT,used TEXT NOT NULL,epoch INTEGER NOT NULL,
 blocked INTEGER NOT NULL DEFAULT 0,source_revision INTEGER,work_revision TEXT
);
INSERT INTO memory_traces(ref,job_id,used,epoch,blocked)
 SELECT ref,job_id,used,epoch,1 FROM memory_v1_traces;
DROP TABLE memory_v1_traces;
CREATE INDEX memory_job ON memory_traces(job_id);
CREATE INDEX memory_turn ON memory_traces(ref);
CREATE TABLE memory_vectors(item_id TEXT PRIMARY KEY REFERENCES memory_items(id) ON DELETE CASCADE, revision INTEGER NOT NULL, model TEXT NOT NULL, vector TEXT NOT NULL);
CREATE TRIGGER memory_vector_invalidate AFTER UPDATE ON memory_items BEGIN DELETE FROM memory_vectors WHERE item_id=NEW.id; END;
`;

const legacy = ['source', 'delete', 'policy', 'forget', 'correct', 'disable', 'retract'] as const;
const reasons = [...legacy, 'author_recalled', 'reply_deleted'] as const;
export type Reason = (typeof reasons)[number];
export interface Event {
  opaque_target: string;
  reason_code: Reason;
  scope_key?: string | null;
  claim_key?: string | null;
}
export interface Cut extends Event {
  sequence: number;
  created_at: string;
  cutoff_seq: number;
}
export const digest = (key: string) => createHash('sha256').update(key).digest('hex');
const failed = () => new Error('撤回台帳無法核對');
const validSeq = (n: number) => Number.isSafeInteger(n) && n >= 0;

interface Header {
  format: number;
  store_id: string;
  high_water: number;
  head: number;
  legacy_end: number;
}

// Separate tables keep v2 operations away from the legacy catch-all deletion branch.
export class RevocationLedger {
  private constructor(
    private readonly file: Db,
    readonly identity: string,
    public head: number,
    readonly pending: Cut[],
  ) {}

  static open(db: Db, home: string, restored: boolean) {
    const config = (key: string) =>
      db
        .prepare<[string], { value: string }>('SELECT value FROM memory_config WHERE key=?')
        .get(key)?.value;
    const marker = config('identity');
    const cursor = Number(config('ledger'));
    const filename = path.join(home, 'memory-revocations.sqlite');
    const existing = fs.existsSync(filename);
    const required =
      restored ||
      !!marker ||
      cursor !== 0 ||
      !!config('ledgerFormat') ||
      config('quarantined') === '1';
    if (config('ledgerFormat') && config('ledgerFormat') !== '2') return null;
    if ((required && (!marker || !existing)) || (!marker && existing)) return null;
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    let file: Db | undefined;
    try {
      const ledger = new Database(filename, { fileMustExist: required });
      file = ledger;
      ledger.pragma('synchronous = FULL');
      return ledger
        .transaction(() => {
          if (!existing) {
            ledger.exec(
              'CREATE TABLE identity(id TEXT PRIMARY KEY); CREATE TABLE cuts(sequence INTEGER PRIMARY KEY AUTOINCREMENT,opaque_target TEXT,reason_code TEXT,created_at TEXT)',
            );
            ledger.prepare('INSERT INTO identity VALUES(?)').run(randomUUID());
          }
          const ids = ledger.prepare<[], { id: string }>('SELECT id FROM identity').all();
          const id = ids[0]?.id;
          if (!id || ids.length !== 1 || (marker && marker !== id)) throw failed();
          const old = ledger
            .prepare<[], Cut>('SELECT *,0 cutoff_seq FROM cuts ORDER BY sequence')
            .all();
          if (!ledger.prepare("SELECT 1 FROM sqlite_master WHERE name='ledger_header'").get()) {
            if (config('ledgerFormat')) throw failed();
            ledger.exec(`CREATE TABLE ledger_header(format INTEGER,store_id TEXT,high_water INTEGER,head INTEGER,legacy_end INTEGER);
            CREATE TABLE origins(ref_hash TEXT PRIMARY KEY,seq INTEGER NOT NULL UNIQUE);
            CREATE TABLE events(sequence INTEGER PRIMARY KEY,opaque_target TEXT NOT NULL,reason_code TEXT NOT NULL,
             scope_key TEXT,claim_key TEXT,cutoff_seq INTEGER NOT NULL,created_at TEXT NOT NULL)`);
            ledger
              .prepare('INSERT INTO ledger_header VALUES(2,?,0,?,?)')
              .run(id, old.length, old.length);
          }
          const headers = ledger.prepare<[], Header>('SELECT * FROM ledger_header').all();
          const h = headers[0];
          const all = old.concat(
            ledger.prepare<[], Cut>('SELECT * FROM events ORDER BY sequence').all(),
          );
          const applied = db
            .prepare<[], Cut>('SELECT * FROM memory_revocations ORDER BY sequence')
            .all();
          const origins = ledger
            .prepare<[], { n: number; last: number }>(
              'SELECT count(*) n,coalesce(max(seq),0) last FROM origins',
            )
            .get();
          if (
            !h ||
            headers.length !== 1 ||
            h.format !== 2 ||
            h.store_id !== id ||
            h.legacy_end !== old.length ||
            h.head !== all.length ||
            !validSeq(cursor) ||
            cursor > h.head ||
            applied.length !== cursor ||
            !validSeq(h.high_water) ||
            origins?.n !== h.high_water ||
            origins.last !== h.high_water ||
            db.prepare('SELECT 1 FROM memory_sources WHERE origin_seq>? LIMIT 1').get(h.high_water)
          )
            throw failed();
          let watermark = 0;
          for (const [index, event] of all.entries()) {
            const prior = applied[index];
            if (
              index < old.length &&
              !prior &&
              event.reason_code === 'source' &&
              db
                .prepare("SELECT 1 FROM bot_tasks WHERE id=? OR id||':result'=?")
                .get(event.opaque_target, event.opaque_target)
            )
              throw failed();
            if (
              event.sequence !== index + 1 ||
              !reasons.includes(event.reason_code) ||
              (index < old.length && !legacy.some((r) => r === event.reason_code)) ||
              typeof event.opaque_target !== 'string' ||
              !event.opaque_target ||
              (event.reason_code === 'reply_deleted' && !event.opaque_target.endsWith(':result')) ||
              (event.reason_code === 'author_recalled' &&
                event.opaque_target.endsWith(':result')) ||
              !Number.isFinite(Date.parse(event.created_at)) ||
              !validSeq(event.cutoff_seq) ||
              event.cutoff_seq < watermark ||
              event.cutoff_seq > h.high_water ||
              (index >= old.length &&
                (event.reason_code === 'forget' || event.reason_code === 'correct') &&
                (!event.scope_key ||
                  !event.claim_key ||
                  !/^[a-f0-9]{64}$/.test(event.scope_key) ||
                  !/^[a-f0-9]{64}$/.test(event.claim_key))) ||
              (prior &&
                (prior.sequence !== event.sequence ||
                  prior.reason_code !== event.reason_code ||
                  prior.opaque_target !== event.opaque_target ||
                  prior.created_at !== event.created_at))
            )
              throw failed();
            watermark = event.cutoff_seq;
          }
          return new RevocationLedger(ledger, id, h.head, all.slice(cursor));
        })
        .immediate();
    } catch {
      file?.close();
      return null;
    }
  }

  origin(ref: string) {
    return this.file
      .transaction(() => {
        const hash = digest(ref);
        const prior = this.file
          .prepare<[string], { seq: number }>('SELECT seq FROM origins WHERE ref_hash=?')
          .get(hash);
        if (prior) return prior.seq;
        const row = this.file
          .prepare<[], { seq: number }>(
            'UPDATE ledger_header SET high_water=high_water+1 RETURNING high_water seq',
          )
          .get();
        if (!row) throw failed();
        this.file.prepare('INSERT INTO origins VALUES(?,?)').run(hash, row.seq);
        return row.seq;
      })
      .immediate();
  }

  append(events: Event[]) {
    const cuts = this.file
      .transaction(() => {
        const header = this.file.prepare<[], Header>('SELECT * FROM ledger_header').get();
        if (
          !header ||
          header.head !== this.head ||
          header.store_id !== this.identity ||
          header.format !== 2
        )
          throw failed();
        const created_at = new Date().toISOString();
        const rows = events.map((event, index) => ({
          ...event,
          sequence: header.head + index + 1,
          created_at,
          cutoff_seq: header.high_water,
        }));
        const add = this.file.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?)');
        for (const row of rows)
          add.run(
            row.sequence,
            row.opaque_target,
            row.reason_code,
            row.scope_key ?? null,
            row.claim_key ?? null,
            row.cutoff_seq,
            row.created_at,
          );
        this.file.prepare('UPDATE ledger_header SET head=head+?').run(rows.length);
        return rows;
      })
      .immediate();
    this.head += cuts.length;
    return cuts;
  }

  close() {
    this.file.close();
  }
}
