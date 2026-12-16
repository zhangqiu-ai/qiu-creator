import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { openDatabase, type Db } from '../src/db/database.js';
import { migrations } from '../src/db/migrations.js';
import { MemoryService, type Turn } from '../src/memory/service.js';
import { Layout } from '../src/layout.js';
import { WorkService } from '../src/works/work-service.js';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const fn of clean.splice(0).reverse()) fn();
});
function fixture() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qc274-'));
  clean.push(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });
  const layout = new Layout(home);
  layout.ensureBase();
  const file = layout.databaseFile;
  const ledger = path.join(home, 'memory-revocations.sqlite');
  const backup = path.join(home, 'old.sqlite');
  function open(restored = false) {
    const db = openDatabase(file);
    const m = new MemoryService(db, home, restored);
    function close() {
      if (db.open) {
        m.close();
        db.close();
      }
    }
    clean.push(close);
    return {
      db,
      m,
      close,
      restore: () => {
        close();
        fs.copyFileSync(backup, file);
        return open(true);
      },
    };
  }
  function editLedger(sql: string) {
    const external = new Database(ledger);
    try {
      external.exec(sql);
    } finally {
      external.close();
    }
  }
  return { home, layout, file, ledger, backup, open, editLedger };
}
function turn(text: string): Turn {
  return { ref: randomUUID(), text, channel: 'bot' };
}
function chat(db: Db, m: MemoryService) {
  const t = turn('作者的原話');
  db.prepare(
    "INSERT INTO bot_tasks(id,actor,request_key,request,state) VALUES(?,'owner',?,?,?)",
  ).run(
    t.ref,
    t.ref,
    JSON.stringify({ text: t.text }),
    JSON.stringify({
      task: {
        text: t.text,
        reply: '完成的回覆',
        steps: [{ detail: '過程' }],
        results: [{}],
        memory_used: [{}],
        status: 'succeeded',
      },
    }),
  );
  m.recordSource(t, undefined, 'bot_pending');
  m.finishBotSource(t.ref, true);
  m.recordSource(
    { ref: t.ref + ':result', text: '回執', channel: 'result' },
    undefined,
    'tool_result',
  );
  return t;
}
function visible(db: Db) {
  return db
    .prepare<[], { author: string | null; reply: string | null }>(
      `SELECT text_recalled_at author,reply_deleted_at reply,
 json_extract(state,'$.task.text') original,json_extract(state,'$.task.reply') answer,
 json_extract(state,'$.task.steps') steps,json_extract(state,'$.task.results') results,
 json_extract(state,'$.task.memory_used') citations FROM bot_tasks`,
    )
    .get();
}

it.each(['author', 'reply'] as const)(
  'replays %s deletion independently on restore and restart',
  async (part) => {
    const f = fixture();
    const before = f.open();
    const t = chat(before.db, before.m);
    expect(before.m.historyAllowed(t.ref, {})).toBe(true);
    before.m.track(t.ref, [], 'first');
    const ref = part === 'author' ? t.ref : t.ref + ':result';
    await before.db.backup(f.backup);
    before.m.retract(ref);
    const expected = visible(before.db);
    const restored = before.restore();
    expect(visible(restored.db)).toEqual(expected);
    expect(expected?.[part]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(expected).toMatchObject(
      part === 'author'
        ? { original: '', reply: null, answer: '完成的回覆' }
        : {
            author: null,
            original: t.text,
            answer: '',
            steps: '[]',
            results: null,
            citations: null,
          },
    );
    expect(restored.m.isolated).toBe(false);
    expect(restored.m.historyAllowed(t.ref, {})).toBe(false);
    expect(restored.m.canSend('first')).toBe(false);
    expect(restored.m.used(t.ref)).toEqual([]);
    expect(
      restored.db.prepare('SELECT text,blocked FROM memory_sources WHERE source_ref=?').get(ref),
    ).toEqual({ text: '', blocked: 1 });
    restored.close();
    const restart = f.open();
    expect(visible(restart.db)).toEqual(expected);
    expect(restart.m.historyAllowed(t.ref, {})).toBe(false);
    expect(restart.m.list().quarantined).toBe(false);
  },
);

it('withdraws pending, leased and backfilled evidence, including older events absent from the backup', async () => {
  const f = fixture();
  const { m, db, restore } = f.open();
  const first = turn('偏好短句');
  m.recordSource(first);
  const id = m.rememberBot(first, 'personal', first.text);
  const duplicate = turn(first.text);
  const paraphrase = turn('用簡短的句子表達');
  m.recordSource(duplicate);
  const leased = m.nextExtraction();
  if (!leased?.source_id || !leased.source_revision) throw new Error('Expected leased source');
  const leasedId = leased.source_id;
  expect(leased.ref).toBe(duplicate.ref);
  m.recordSource(paraphrase);
  const legacy = turn('過去一律採用短句');
  db.prepare(
    "INSERT INTO bot_tasks(id,actor,request_key,request,state) VALUES(?,'owner',?,?,?)",
  ).run(
    legacy.ref,
    legacy.ref,
    JSON.stringify({ text: legacy.text }),
    JSON.stringify({ task: { created_at: '2026-01-01T00:00:00.000Z' } }),
  );
  db.exec("UPDATE memory_config SET value='1' WHERE key='legacyBot'");
  db.prepare("INSERT INTO memory_vectors VALUES(?,1,'synthetic','[1]')").run(id);
  await db.backup(f.backup);
  const missing = turn('用短句');
  m.recordSource(missing);
  m.apply({ op: 'forget', id, revision: 1 });
  m.finishExtraction(leased.ref, true);
  expect(m.canExtract(leased.source_id, leased.source_revision)).toBe(false);
  expect(() =>
    m.approveSources(
      [{ id: leasedId, revision: 1 }],
      { scope: 'personal', scope_id: null },
      duplicate.text,
      'preference',
    ),
  ).toThrow();
  expect(m.nextExtraction()).toBeNull();
  const next = restore();
  next.m.recordSource(missing);
  next.m.apply({ op: 'backfill', enabled: true });
  next.m.tick();
  expect(next.m.nextExtraction()).toBeNull();
  expect(next.m.eligible(first)).toEqual([]);
  expect(next.m.historyAllowed(duplicate.ref, {})).toBe(false);
  expect(() => next.m.rememberBot(missing, 'personal', missing.text)).toThrow();
  expect(next.db.prepare('SELECT * FROM memory_vectors').all()).toEqual([]);
  expect(next.db.prepare('SELECT * FROM memory_fts').all()).toEqual([]);
  const fresh = turn(first.text);
  next.m.recordSource(fresh);
  expect(next.m.rememberBot(fresh, 'personal', fresh.text)).not.toBe(id);
  expect(next.m.eligible(first)[0]?.sources.map((s) => s.ref)).toEqual([fresh.ref]);
});

it('preserves readable chat on forget, cancels linked reminders and keeps source deletion separate', async () => {
  const f = fixture();
  const before = f.open();
  const { db, m } = before;
  const t = chat(db, m);
  const id = m.rememberBot(t, 'personal', '短句');
  db.prepare(
    "INSERT INTO reminder_goals(id,title,memory_id,created_at) VALUES('g','寫作',?,CURRENT_TIMESTAMP)",
  ).run(id);
  await db.backup(f.backup);
  m.apply({ op: 'forget', id, revision: 1 });
  const next = before.restore();
  expect(visible(next.db)).toMatchObject({
    original: t.text,
    answer: '完成的回覆',
    author: null,
    reply: null,
  });
  expect(next.db.prepare('SELECT * FROM reminder_goals').all()).toEqual([]);
  expect(next.m.historyAllowed(t.ref, {})).toBe(false);
  const src = next.db
    .prepare<[string], { id: string }>('SELECT id FROM memory_sources WHERE source_ref=?')
    .get(t.ref);
  if (!src) throw new Error('Missing source');
  next.m.apply({ op: 'delete_source', id: src.id });
  expect(visible(next.db)).toMatchObject({
    original: '已刪除',
    answer: '',
    steps: '[]',
    results: null,
    citations: null,
  });
});

it.each(['missing', 'wrong identity', 'unknown operation', 'gap', 'old format'])(
  'quarantines a %s ledger before disclosure',
  async (damage) => {
    const f = fixture();
    const before = f.open();
    const t = chat(before.db, before.m);
    await before.db.backup(f.backup);
    before.m.retract(t.ref);
    before.close();
    if (damage === 'missing') fs.renameSync(f.ledger, f.ledger + '.offline');
    else
      f.editLedger(
        {
          'wrong identity': "UPDATE identity SET id='another'",
          'unknown operation': "UPDATE events SET reason_code='future'",
          gap: 'DELETE FROM events',
          'old format': 'UPDATE ledger_header SET format=1',
        }[damage] ?? '',
      );
    const next = before.restore();
    expect(next.m.isolated).toBe(true);
    expect(next.m.nextExtraction()).toBeNull();
    expect(next.m.historyAllowed(t.ref, {})).toBe(false);
    expect(visible(next.db)?.author).toMatch(/^\d{4}-/);
    expect(visible(next.db)?.reply).toMatch(/^\d{4}-/);
    expect(() => next.m.apply({ op: 'remember', scope: 'personal', content: '新內容' })).toThrow();
    next.close();
    if (damage === 'missing') {
      expect(fs.existsSync(f.ledger)).toBe(false);
      fs.renameSync(f.ledger + '.offline', f.ledger);
      const fixed = f.open();
      expect(fixed.m.isolated).toBe(false);
      expect(visible(fixed.db)).toMatchObject({ original: '', reply: null, answer: '完成的回覆' });
    }
  },
);

it('isolates after a rolled-back business transaction and resumes by replaying the durable cut', () => {
  const f = fixture();
  const { m, db, close } = f.open();
  const t = chat(db, m);
  expect(() =>
    db.transaction(() => {
      m.retract(t.ref);
      throw new Error('rollback');
    })(),
  ).toThrow('rollback');
  expect(m.isolated).toBe(true);
  expect(m.nextExtraction()).toBeNull();
  close();
  const next = f.open();
  expect(next.m.isolated).toBe(false);
  expect(visible(next.db)).toMatchObject({ original: '', answer: '完成的回覆' });
});

it('pins 0035, upgrades 0037 without losing evidence and refuses older binaries', () => {
  const f = fixture();
  const legacy = migrations.filter((x) => x.id <= '0037');
  const db = openDatabase(f.file, legacy);
  expect(
    createHash('sha256')
      .update(legacy.find((x) => x.id === '0035')?.sql ?? '')
      .digest('hex'),
  ).toBe('0ba44f1f468a0a378ded91f832b18f4fc57778aa6dacded0813356366273202b');
  db.exec(`INSERT INTO memory_sources VALUES('s','ref','user_statement',1,'owner','personal',NULL,'2000','2000','{}','舊條目',0);
 INSERT INTO memory_items VALUES('i','owner','preference','舊條目','personal',NULL,'explicit','active','2000',NULL,3,NULL);
 INSERT INTO memory_evidence VALUES('i','s',1,'explicit');
 INSERT INTO memory_outbox(source_id,source_revision,operation,idempotency_key) VALUES('s',1,'extract','legacy');`);
  db.close();
  const next = f.open();
  expect(next.m.list().items[0]).toMatchObject({ id: 'i', revision: 3, sources: [{ id: 's' }] });
  expect(next.db.pragma('foreign_key_check')).toEqual([]);
  expect(next.db.prepare('SELECT status FROM memory_outbox').get()).toEqual({
    status: 'needs_review',
  });
  expect(next.m.nextExtraction()).toBeNull();
  expect(next.m.historyAllowed('ref', {})).toBe(false);
  next.close();
  expect(() => openDatabase(f.file, legacy)).toThrow('unknown to this build');
});

it('retains each phase dependency, including an implicit selected work revision', () => {
  const f = fixture();
  const { m, db } = f.open();
  const works = new WorkService(db, f.layout);
  const work = works.create({ title: '草稿' });
  const t = { ...turn('處理這一篇'), work_id: work.id };
  m.recordSource(t);
  m.finishHistory(t.ref, 'check');
  m.track(t.ref, [], 'first');
  m.track(t.ref, [], 'second');
  expect(m.canSend('first')).toBe(true);
  expect(m.canSend('second')).toBe(true);
  works.patch(work.id, { baseRevision: work.current_revision_id, markdown: '外部修訂' });
  expect(m.canSend('first')).toBe(false);
  expect(m.canSend('second')).toBe(false);
  expect(m.canFinishRewrite('second')).toBe(true);
  expect(m.canReuse(t.ref)).toBe(false);
  expect(m.historyAllowed(t.ref, t)).toBe(false);
  expect(m.canReferenceWork(t.ref, t)).toBe(true);
  m.retract(t.ref);
  expect(m.canReferenceWork(t.ref, t)).toBe(false);
  expect(m.canFinishRewrite('second')).toBe(false);
  expect(m.used(t.ref)).toEqual([]);
});

it('keeps everyday follow-ups immediately and denies pending memory actions without a background model', () => {
  const f = fixture();
  const { m, db } = f.open();
  for (const action of [
    'answer',
    'reminder_create',
    'reminder_update',
    'memory_remember',
    'memory_forget',
  ]) {
    const t = turn('合成對話');
    m.recordSource(t, undefined, 'bot_pending');
    expect(m.historyAllowed(t.ref, {})).toBe(false);
    m.finishHistory(t.ref, action);
    m.finishBotSource(t.ref, action === 'answer');
    expect(m.historyAllowed(t.ref, {})).toBe(
      ['answer', 'reminder_create', 'reminder_update'].includes(action),
    );
    expect(m.historyAllowed(t.ref, { memory_mode: 'off' })).toBe(false);
  }
  const home: Turn = { ...turn('首頁接續'), channel: 'home', session_id: 'one' };
  m.recordSource(home);
  m.finishBotSource(home.ref, true);
  expect(m.historyAllowed(home.ref, { session_id: 'one' })).toBe(true);
  expect(m.historyAllowed(home.ref, { session_id: 'two' })).toBe(false);
  const work_id = new WorkService(db, f.layout).create({ title: '訪談稿' }).id;
  const author: Turn = { ...turn('作品助手接續'), channel: 'conversation', work_id };
  m.recordSource(author);
  db.prepare(
    `INSERT INTO work_conversation_messages(id,work_id,role,text,target,status,reply_to,created_at,updated_at)
 VALUES('reply',?,'assistant','','{}','streaming',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
  ).run(work_id, author.ref);
  expect(m.historyAllowed(author.ref, { work_id })).toBe(false);
  db.exec("UPDATE work_conversation_messages SET status='done' WHERE id='reply'");
  expect(m.historyAllowed(author.ref, { work_id })).toBe(true);
});

it('keeps a failed extraction for retry, recovers a lease, and refuses a different source version', () => {
  const f = fixture();
  const { m, db, close } = f.open();
  const t = turn('第一段？\n「很長的引文」'.repeat(45));
  m.recordSource(t);
  expect(m.nextExtraction()).toMatchObject(t);
  expect(m.nextExtraction()).toBeNull();
  m.finishExtraction(t.ref, false);
  expect(m.nextExtraction()).toBeNull();
  expect(m.list().pending).toBe(1);
  db.exec('UPDATE memory_outbox SET run_at=0');
  expect(m.nextExtraction()).toMatchObject(t);
  close();
  const next = f.open();
  const retry = next.m.nextExtraction();
  expect(retry).toMatchObject(t);
  if (!retry?.source_id) throw new Error('Missing source');
  next.db.exec('UPDATE memory_sources SET source_revision=2');
  expect(next.m.canExtract(retry.source_id, 1)).toBe(false);
  expect(next.m.canExtract(retry.source_id, 2)).toBe(false);
  next.m.finishExtraction(t.ref, true);
  expect(next.db.prepare('SELECT status FROM memory_outbox').get()).toEqual({
    status: 'withdrawn',
  });
  expect(next.db.prepare('SELECT completed_seq FROM memory_sources').get()).toEqual({
    completed_seq: null,
  });
});

it('serializes corrections, replays the same key once, and invalidates cached vectors', () => {
  const { m, db } = fixture().open();
  const original = m.apply({ op: 'remember', scope: 'personal', kind: 'decision', content: '甲' })
    .items[0];
  if (!original) throw new Error('Expected item');
  expect(original.kind).toBe('decision');
  db.prepare("INSERT INTO memory_vectors VALUES(?,1,'local','[0]')").run(original.id);
  const change = {
    op: 'correct' as const,
    id: original.id,
    revision: 1,
    content: '乙',
    idempotency_key: randomUUID(),
  };
  const state = m.apply(change);
  expect(state.items).toMatchObject([
    { id: original.id, revision: 2, content: '乙', kind: 'decision' },
  ]);
  expect(m.apply(change)).toEqual(state);
  expect(() => m.apply({ ...change, content: '丙' })).toThrow();
  expect(() => m.apply({ ...change, idempotency_key: randomUUID() })).toThrow();
  expect(db.prepare('SELECT * FROM memory_vectors').all()).toEqual([]);
  expect(
    db.prepare("SELECT count(*) n FROM memory_revocations WHERE reason_code='correct'").get(),
  ).toEqual({ n: 1 });
});

it('keeps the approved replacement evidence, denies prior jobs and detects a missing dependency', () => {
  const { m, db } = fixture().open();
  const original = m.apply({ op: 'remember', scope: 'personal', content: '甲' }).items[0];
  if (!original) throw new Error('Expected item');
  const request = turn('請沿用');
  m.recordSource(request);
  m.track(request.ref, [{ id: original.id, kind: 'memory', revision: '1', title: '甲' }], 'job1');
  m.track(request.ref, [], 'job2');
  expect(m.used(request.ref)).toHaveLength(1);
  const refs = [turn('乙'), turn('另一份支持乙的資料')];
  for (const t of refs) m.recordSource(t);
  const evidence = refs.map((t) => {
    const row = db
      .prepare<[string], { id: string; revision: number }>(
        'SELECT id,source_revision revision FROM memory_sources WHERE source_ref=?',
      )
      .get(t.ref);
    if (!row) throw new Error('Expected evidence');
    return row;
  });
  expect(
    m.approveSources(evidence, { scope: 'personal', scope_id: null }, '乙', 'preference', original),
  ).toBe(original.id);
  expect(m.eligible(request)[0]?.sources).toHaveLength(2);
  expect(m.canSend('job1')).toBe(false);
  expect(m.canSend('job2')).toBe(false);
  expect(m.used(request.ref)).toEqual([]);
  db.prepare('DELETE FROM memory_evidence WHERE source_id=?').run(evidence[1]?.id);
  expect(m.eligible(request)).toEqual([]);
});

it('never initializes a new ledger after restarting an unidentified restore', () => {
  const f = fixture();
  const restored = f.open(true);
  expect(restored.m.isolated).toBe(true);
  restored.close();
  const restarted = f.open();
  expect(restarted.m.isolated).toBe(true);
  expect(fs.existsSync(f.ledger)).toBe(false);
});

it('isolates an ambiguous legacy source event without inferring either chat deletion', () => {
  const f = fixture();
  const db = openDatabase(
    f.file,
    migrations.filter((x) => x.id <= '0037'),
  );
  db.exec(`INSERT INTO memory_config VALUES('identity','legacy');
    INSERT INTO bot_tasks(id,actor,request_key,request,state)
    VALUES('turn','owner','old','{}','{"task":{"text":"作者原文","reply":"已完成的回覆"}}');`);
  db.close();
  f.editLedger(`CREATE TABLE identity(id TEXT PRIMARY KEY);
    INSERT INTO identity VALUES('legacy');
    CREATE TABLE cuts(sequence INTEGER PRIMARY KEY AUTOINCREMENT,opaque_target TEXT,reason_code TEXT,created_at TEXT);
    INSERT INTO cuts VALUES(1,'turn','source','2026-01-01T00:00:00.000Z');`);
  const restored = f.open(true);
  expect(restored.m.isolated).toBe(true);
  expect(visible(restored.db)).toMatchObject({ original: '作者原文', answer: '已完成的回覆' });
  expect(restored.db.prepare('SELECT * FROM memory_revocations').all()).toEqual([]);
  expect(restored.m.historyAllowed('turn', {})).toBe(false);
});

it('keeps explicit citations and earlier phases binding when finishing a returned rewrite', () => {
  const f = fixture();
  const { m, db } = f.open();
  const works = new WorkService(db, f.layout);
  const work = works.create({ title: '草稿' });
  const t: Turn = { ...turn('改寫這一篇'), channel: 'conversation', work_id: work.id };
  m.recordSource(t);
  m.track(
    t.ref,
    [{ kind: 'work', id: work.id, title: work.title, revision: work.current_revision_id }],
    'research',
  );
  m.track(t.ref, [], 'rewrite');
  expect(m.canFinishRewrite('rewrite')).toBe(true);
  works.patch(work.id, { baseRevision: work.current_revision_id, markdown: '作者改稿' });
  expect(m.canFinishRewrite('rewrite')).toBe(false);
});
