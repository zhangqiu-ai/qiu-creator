// One record of what real-model tests spend, shared by every run, worktree and
// suite (Bot: QC-289, memory: QC-282). The author agreed to US$10 for both
// together (docs/decisions.md, 2026-12-17); nothing here can raise that.
//
// Money is set aside before a call and replaced by the real cost after it. A
// call whose cost never came back (cut off, crashed) keeps all that was set
// aside, so the record can be too high but never too low.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const LIMIT_USD = 10;
/** The first round may use this much, both suites together; the rest is for runs after fixes. */
export const FIRST_ROUND_USD = LIMIT_USD / 2;

/** Outside every repository: worktrees share it, and deleting one does not reset it. */
export const DEFAULT_LEDGER = path.join(
  os.homedir(),
  'code/qiu-creator-notes/ai-budget/bot-memory-2026-12-17.sqlite',
);

/** Micro-dollars, rounded up: sums stay exact. */
const micro = (usd) => {
  if (!Number.isFinite(usd) || usd < 0) throw new Error(`not an amount: ${String(usd)}`);
  return Math.ceil(usd * 1e6 - 1e-6);
};
// The service under test has its Date moved; this is not.
const realTime = () => new Date(performance.timeOrigin + performance.now()).toISOString();

export class BudgetReached extends Error {}

/** Make the record, once. An existing one is never replaced. */
export function createLedger(file = DEFAULT_LEDGER, limitUsd = LIMIT_USD) {
  if (!(limitUsd > 0 && limitUsd <= LIMIT_USD))
    throw new Error(`the agreed limit is US$${String(LIMIT_USD)}`);
  if (fs.existsSync(file)) throw new Error(`already there: ${file}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE budget (id INTEGER PRIMARY KEY CHECK (id = 1), limit_micro INTEGER NOT NULL);
    CREATE TABLE runs (
      id TEXT PRIMARY KEY, suite TEXT NOT NULL, model TEXT NOT NULL, round TEXT NOT NULL,
      cap_micro INTEGER NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
      turns INTEGER NOT NULL DEFAULT 0, note TEXT
    );
    CREATE TABLE calls (
      id INTEGER PRIMARY KEY, run TEXT NOT NULL REFERENCES runs (id), at TEXT NOT NULL,
      model TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('held','paid','failed','refused')),
      micro INTEGER NOT NULL, input_tokens INTEGER, output_tokens INTEGER, note TEXT
    );
  `);
  db.prepare('INSERT INTO budget VALUES (1, ?)').run(micro(limitUsd));
  db.close();
}

export function openLedger(file = DEFAULT_LEDGER) {
  if (!fs.existsSync(file))
    throw new Error(
      `找不到費用帳 ${file}。第一次使用先執行 node scripts/ai-budget/cli.mjs init；如果以前有，不要重建，先查清楚`,
    );
  const db = new DatabaseSync(file, { timeout: 10_000 });
  // Added later (QC-289): how long a call took and what came from the provider's cache.
  const columns = new Set(
    db
      .prepare('PRAGMA table_info(calls)')
      .all()
      .map((c) => c.name),
  );
  for (const name of ['ms', 'first_ms', 'cached_tokens'])
    if (!columns.has(name))
      try {
        db.exec(`ALTER TABLE calls ADD COLUMN ${name} INTEGER`);
      } catch (err) {
        // Another process was first.
        if (!String(err).includes('duplicate column')) throw err;
      }
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const limit = () => Math.min(one('SELECT limit_micro AS n FROM budget').n, micro(LIMIT_USD));
  const spent = (run) =>
    run === undefined
      ? one('SELECT coalesce(sum(micro), 0) AS n FROM calls').n
      : one('SELECT coalesce(sum(micro), 0) AS n FROM calls WHERE run = ?', run).n;
  const ceiling = (round) =>
    round === 'rerun'
      ? limit()
      : Math.min(limit(), Math.floor((limit() * FIRST_ROUND_USD) / LIMIT_USD));
  /** Check and write as one step, also against other processes. */
  const together = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };
  return {
    file,
    /** What is left for a round, in dollars. */
    left: (round) => Math.max(0, ceiling(round) - spent()) / 1e6,
    spentUsd: (run) => spent(run) / 1e6,
    start({ id, suite, model, round, capUsd }) {
      if (round !== 'first' && round !== 'rerun')
        throw new Error(`no such round: ${String(round)}`);
      db.prepare(
        'INSERT INTO runs (id, suite, model, round, cap_micro, started_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(id, suite, model, round, micro(capUsd), realTime());
    },
    finish(id, { turns, note = null }) {
      db.prepare('UPDATE runs SET ended_at = ?, turns = ?, note = ? WHERE id = ?').run(
        realTime(),
        turns,
        note,
        id,
      );
    },
    /** Set money aside for one call; throws BudgetReached, and records that, when there is not enough. */
    hold(run, model, usd) {
      const need = micro(usd);
      const add = (state, amount, note) =>
        Number(
          db
            .prepare(
              'INSERT INTO calls (run, at, model, state, micro, note) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .run(run, realTime(), model, state, amount, note).lastInsertRowid,
        );
      const held = together(() => {
        const r = one('SELECT round, cap_micro FROM runs WHERE id = ?', run);
        if (r === undefined) throw new Error(`no such run: ${run}`);
        const left = Math.min(ceiling(r.round) - spent(), r.cap_micro - spent(run));
        if (need <= left) return { id: add('held', need, null) };
        const why = `這次呼叫最多 US$${(need / 1e6).toFixed(4)}，只剩 US$${(Math.max(0, left) / 1e6).toFixed(4)}`;
        add('refused', 0, why);
        return { why };
      });
      if (held.why !== undefined) throw new BudgetReached(held.why);
      return held.id;
    },
    /** Replace what was set aside by the real cost. */
    settle(id, more) {
      const { usd, state = 'paid', input = null, output = null, note = null } = more;
      const { ms = null, firstMs = null, cached = null } = more;
      db.prepare(
        `UPDATE calls SET state = ?, micro = ?, input_tokens = ?, output_tokens = ?, note = ?,
           ms = ?, first_ms = ?, cached_tokens = ?
         WHERE id = ? AND state = 'held'`,
      ).run(state, micro(usd), input, output, note, ms, firstMs, cached, id);
    },
    /** Why a call of this run was refused, if one was. */
    refused: (run) =>
      one("SELECT note FROM calls WHERE run = ? AND state = 'refused' LIMIT 1", run)?.note ?? null,
    count: (run, state) =>
      one('SELECT count(*) AS n FROM calls WHERE run = ? AND state = ?', run, state).n,
    /** Why a held call was not settled; the amount stays as it is. */
    note(id, note, ms = null, firstMs = null) {
      db.prepare(
        "UPDATE calls SET note = ?, ms = ?, first_ms = ? WHERE id = ? AND state = 'held'",
      ).run(note, ms, firstMs, id);
    },
    /** The calls of a run that were sent, in order. */
    calls: (run) =>
      db
        .prepare(
          `SELECT state, micro / 1e6 AS usd, input_tokens AS input, output_tokens AS output,
             cached_tokens AS cached, ms, first_ms AS firstMs, note
           FROM calls WHERE run = ? AND state != 'refused' ORDER BY id`,
        )
        .all(run),
    /** Dollars per turn so far, from runs that ended; null before the first. */
    perTurn(suite, model) {
      const r = one(
        `SELECT sum(turns) AS turns,
           (SELECT sum(c.micro) FROM calls c JOIN runs x ON x.id = c.run
             WHERE x.suite = ?1 AND x.model = ?2 AND x.ended_at IS NOT NULL) AS micro
         FROM runs WHERE suite = ?1 AND model = ?2 AND ended_at IS NOT NULL`,
        suite,
        model,
      );
      return r.turns > 0 && r.micro > 0 ? { turns: r.turns, usd: r.micro / r.turns / 1e6 } : null;
    },
    runs: () =>
      db
        .prepare(
          `SELECT r.*, count(CASE WHEN c.state != 'refused' THEN 1 END) AS calls,
             count(CASE WHEN c.state = 'failed' THEN 1 END) AS failed,
             count(CASE WHEN c.state = 'held' THEN 1 END) AS unknown,
             coalesce(sum(c.micro), 0) / 1e6 AS usd
           FROM runs r LEFT JOIN calls c ON c.run = r.id GROUP BY r.id ORDER BY r.started_at`,
        )
        .all(),
    close: () => db.close(),
  };
}
