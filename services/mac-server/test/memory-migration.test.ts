import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations, type Db } from '../src/db/database.js';
import { MEMORY_TRACES_V3_ROLLBACK_SQL, migrations } from '../src/db/migrations.js';
import { Layout } from '../src/layout.js';
import { MemoryService } from '../src/memory/service.js';
import { makeTempHome } from './helpers.js';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const fn of clean.splice(0).reverse()) fn();
});

const upTo = (id: string) => migrations.filter((m) => m.id <= id);
const schema = (db: Db) =>
  db
    .prepare<[], { name: string; sql: string | null }>(
      "SELECT name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map((r) => ({ ...r, sql: r.sql?.replace(/\s+/g, ' ').replace(/"/g, '') }));

/** A database as 0037 left it, with traces of every kind v1 wrote. */
function legacy() {
  const home = makeTempHome();
  clean.push(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });
  const layout = new Layout(home);
  layout.ensureBase();
  const file = layout.databaseFile;
  const db = openDatabase(file, upTo('0037'));
  const before = schema(db);
  const source = db.prepare(
    "INSERT INTO memory_sources VALUES(?,?,?,1,'owner','personal',NULL,'2026-01-01','2026-01-02','{}',?,?)",
  );
  source.run('s1', 'told', 'user_statement', '標題用短句', 0);
  source.run('s2', 'kept', 'bot', '天氣如何', 0);
  source.run('s3', 'gone', 'conversation', '', 0);
  source.run('s4', 'home', 'home', '討論', 0);
  db.exec(`
    INSERT INTO memory_items VALUES('m1','owner','preference','標題用短句','personal',NULL,'explicit','active','2026-01-01',NULL,1,NULL);
    INSERT INTO memory_evidence VALUES('m1','s1',1,'explicit');
    INSERT INTO ai_jobs(id,model,action,status,provider,input,created_at,updated_at)
      VALUES('j1','m','conversation','succeeded','openai','{"prompt":"標題用短句"}','t','t');
  `);
  const trace = db.prepare('INSERT INTO memory_traces VALUES(?,?,?,?,?)');
  const memory = { kind: 'memory', id: 'm1', revision: '1', title: '' };
  const work = { kind: 'work', id: 'w1', revision: 'r1', title: '舊稿' };
  // Epochs long past: v1 refused all of these.
  trace.run('kept', 'j1', JSON.stringify([memory, memory]), 1, 0);
  trace.run('gone', 'j2', '[]', 1, 1);
  trace.run('home', null, JSON.stringify([work]), 2, 0);
  trace.run('lost', 'j3', JSON.stringify([memory]), 3, 0);
  db.exec("UPDATE memory_config SET value='9' WHERE key='epoch'");
  return { home, file, db, before };
}
const traces = (db: Db) =>
  db
    .prepare(
      `SELECT t.ref,t.job_id,t.entry,t.context,t.stale,t.blocked,
         (SELECT group_concat(kind||':'||target_id||':'||revision||':'||title||':'||used) FROM memory_trace_items WHERE trace_id=t.id) items
       FROM memory_traces t ORDER BY t.ref`,
    )
    .all();

describe('migration 0035 (QC-278)', () => {
  it('is frozen as it was applied', () => {
    const sql = migrations.find((m) => m.id === '0035')?.sql ?? '';
    expect(createHash('sha256').update(sql).digest('hex')).toBe(
      '0ba44f1f468a0a378ded91f832b18f4fc57778aa6dacded0813356366273202b',
    );
  });
});

describe('migration 0038 memory_traces_v3 (QC-278)', () => {
  const upgraded = [
    {
      ref: 'gone',
      job_id: 'j2',
      entry: 'conversation',
      context: '{}',
      stale: 1,
      blocked: 1,
      items: null,
    },
    {
      ref: 'home',
      job_id: null,
      entry: 'home',
      context: '{}',
      stale: 0,
      blocked: 0,
      items: 'work:w1:r1:舊稿:1',
    },
    {
      ref: 'kept',
      job_id: 'j1',
      entry: 'bot',
      context: '{}',
      stale: 0,
      blocked: 0,
      items: 'memory:m1:1::1',
    },
    {
      ref: 'lost',
      job_id: 'j3',
      entry: 'bot',
      context: '{"memory_mode":"off"}',
      stale: 0,
      blocked: 0,
      items: 'memory:m1:1::1',
    },
  ];

  it('upgrades 0037, goes back and upgrades again', () => {
    const { db, before } = legacy();
    clean.push(() => db.close());
    const last = upTo('0038');
    expect(runMigrations(db, last)).toEqual(['0038']);
    expect(traces(db)).toEqual(upgraded);
    expect(db.prepare("SELECT 1 FROM memory_config WHERE key='epoch'").get()).toBeUndefined();
    const after = schema(db);

    // A second request of the same turn, and something given but not used.
    db.exec(`
      INSERT INTO memory_traces(ref,job_id,entry,context,created_at) VALUES('kept','j9','bot','{}','t');
      INSERT INTO memory_trace_items(trace_id,kind,target_id,revision,used)
        SELECT id,'memory','m1','1',1 FROM memory_traces WHERE job_id='j9';
      INSERT INTO memory_trace_items(trace_id,kind,target_id,revision,used)
        SELECT id,'memory','m2','1',0 FROM memory_traces WHERE job_id='j9';
    `);
    const first = db
      .prepare<[], { id: number }>("SELECT id FROM memory_traces WHERE job_id='j1'")
      .get()?.id;
    db.exec(MEMORY_TRACES_V3_ROLLBACK_SQL);
    // The older build can open it: same schema, nothing it would not know.
    expect(schema(db)).toEqual(before);
    expect(runMigrations(db, upTo('0037'))).toEqual([]);
    expect(db.prepare("SELECT value FROM memory_config WHERE key='epoch'").get()).toEqual({
      value: '1',
    });
    const item = '{"kind":"memory","id":"m1","revision":"1","title":""}';
    expect(
      db.prepare('SELECT ref,job_id,used,blocked FROM memory_traces ORDER BY ref').all(),
    ).toEqual([
      { ref: 'gone', job_id: 'j2', used: '[]', blocked: 1 },
      {
        ref: 'home',
        job_id: null,
        used: '[{"kind":"work","id":"w1","revision":"r1","title":"舊稿"}]',
        blocked: 1,
      },
      { ref: 'kept', job_id: 'j9', used: `[${item}]`, blocked: 1 },
      { ref: 'kept#' + String(first), job_id: 'j1', used: `[${item}]`, blocked: 1 },
      { ref: 'lost', job_id: 'j3', used: `[${item}]`, blocked: 1 },
    ]);
    expect(db.prepare('SELECT id,content,status FROM memory_items').all()).toEqual([
      { id: 'm1', content: '標題用短句', status: 'active' },
    ]);

    expect(runMigrations(db, last)).toEqual(['0038']);
    expect(schema(db)).toEqual(after);
    expect(db.prepare('SELECT DISTINCT stale,blocked FROM memory_traces').all()).toEqual([
      { stale: 1, blocked: 1 },
    ]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('brings earlier turns back unless they used something withdrawn', () => {
    const { db, home, file } = legacy();
    db.close();
    const next = openDatabase(file, upTo('0038'));
    const m = new MemoryService(next, home);
    clean.push(() => {
      m.close();
      next.close();
    });
    expect(m.historyAllowed('kept', {})).toBe(true);
    expect(m.canSend('j1')).toBe(true);
    expect(m.used('kept').map((u) => u.title)).toEqual(['標題用短句']);
    expect(m.historyAllowed('gone', {})).toBe(false);
    expect(m.canSend('j2')).toBe(false);
    // Its cited work does not exist here, and its source is unknown there.
    expect(m.historyAllowed('home', {})).toBe(false);
    expect(m.canSend('j3')).toBe(false);
    // An upgraded trace is withdrawn like any other.
    m.apply({ op: 'forget', id: 'm1', revision: 1 });
    expect(m.historyAllowed('kept', {})).toBe(false);
    expect(next.prepare("SELECT input FROM ai_jobs WHERE id='j1'").get()).toEqual({
      input: JSON.stringify({ system: '', prompt: '已撤回', max_output_tokens: 16 }),
    });
  });

  it('keeps the triggers that follow a work in and out of a project', () => {
    const { db } = legacy();
    clean.push(() => db.close());
    runMigrations(db, upTo('0038'));
    db.exec(`
      PRAGMA foreign_keys=OFF;
      INSERT INTO memory_sources VALUES('s9','both','bot',1,'owner','project','p',
        '2026-01-01','2026-01-01','{"project_id":"p","work_id":"w"}','原話',0);
    `);
    const view = () =>
      db.exec(
        "INSERT INTO memory_views VALUES('v','project','p','fact','x',1,'{\"items\":[]}','active')",
      );
    const views = () => db.prepare('SELECT count(*) n FROM memory_views').get();
    view();
    db.exec(
      "INSERT INTO work_projects(work_id,project_id,added_by,added_at) VALUES('w','p','user','t')",
    );
    expect(views()).toEqual({ n: 0 });
    view();
    db.exec("DELETE FROM work_projects WHERE work_id='w'");
    expect(views()).toEqual({ n: 0 });
    expect(db.prepare('SELECT source_ref FROM memory_sources WHERE blocked=1').all()).toEqual([
      { source_ref: 'both' },
    ]);
  });
});
