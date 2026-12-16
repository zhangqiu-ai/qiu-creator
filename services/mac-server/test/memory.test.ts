import { ScriptedMemory, plan } from './semantic-fixture.js';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { MemoryService, type Turn } from '../src/memory/service.js';
import { openDatabase } from '../src/db/database.js';
import { makeTempHome } from './helpers.js';
import { Layout } from '../src/layout.js';
import { WorkService } from '../src/works/work-service.js';
import { ProjectService } from '../src/projects/project-service.js';

const clean: Array<() => void> = [];
afterEach(() => {
  for (const fn of clean.splice(0).reverse()) fn();
});
function create() {
  const home = makeTempHome();
  const layout = new Layout(home);
  layout.ensureBase();
  const file = layout.databaseFile;
  clean.push(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });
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
    return { m, db, close };
  }
  return { home, file, layout, open, ...open() };
}
function turn(text: string, extra: Partial<Turn> = {}): Turn {
  return { channel: 'bot', ref: randomUUID(), text, ...extra };
}
function confirm(m: MemoryService, t: Turn, content: string) {
  m.recordSource(t);
  return m.rememberBot(t, t.project_id ? 'project' : t.work_id ? 'work' : 'personal', content);
}
function installModel(m: MemoryService) {
  const model = new ScriptedMemory();
  model.plans.push(
    plan({ query: '敘述風格', attribute: 'title' }),
    plan({ query: '家庭', attribute: 'family' }),
  );
  model.verdicts.push(
    { decisions: [{ index: 0, relation: 'supports', group: 'style', score: 1 }] },
    { decisions: [{ index: 0, relation: 'insufficient', group: 'family', score: 0 }] },
  );
  m.pipeline.model = model;
}
it('recalls a cited preference across 100 turns, retry and restart without reading a fictional biography', async () => {
  const { m, close, open } = create();
  const t = turn('記住我的標題偏好是短句');
  const id = confirm(m, t, '我的標題偏好是短句');
  expect(confirm(m, t, '我的標題偏好是短句')).toBe(id);
  expect(m.list().items[0]?.revision).toBe(1);
  for (let i = 0; i < 100; i++) m.recordSource(turn('小說主角說「我有兩個女兒」' + String(i)));
  for (let i = 0; i < 6; i++) m.tick();
  expect(m.list().pending).toBe(100);
  for (let i = 0; i < 100; i++) {
    const source = m.nextExtraction();
    if (!source) throw new Error('Missing extraction');
    expect(source.text).toBe('小說主角說「我有兩個女兒」' + String(i));
    m.finishExtraction(source.ref, true);
  }
  close();
  const next = open().m;
  installModel(next);
  const used = await next.pipeline.context(turn('我偏好什么标题'));
  expect(used.decision).toBe('supported');
  expect(used.used.map((u) => u.id)).toEqual([id]);
  expect(next.list().items[0]?.sources.map((s) => s.ref)).toEqual([t.ref]);
  expect(next.list().items).toHaveLength(1);
  expect(await next.pipeline.context(turn('家裡有幾個女兒'))).toMatchObject({
    decision: 'no_evidence',
    used: [],
    notes: [],
  });
  expect(next.list().pending).toBe(0);
});
it('rejects stale publication, replays revocations over an old backup, quarantines a disconnected copy', async () => {
  const { m, db, close, open, file, home } = create();
  const t = turn('記住我喜歡短標題');
  confirm(m, t, '我喜歡短標題');
  m.tick();
  const old = m.list().items[0];
  if (!old) throw new Error('Expected old');
  const draft = m.prepareView(old, old.kind);
  const backup = path.join(home, 'before.sqlite');
  await db.backup(backup);
  const updated = m.apply({ op: 'correct', id: old.id, revision: 1, content: '以後用描述性標題' })
    .items[0];
  if (!updated) throw new Error('Expected updated');
  expect(updated.revision).toBe(2);
  expect(m.publish(draft)).toBe(false);
  expect(() => m.apply({ op: 'disable', id: old.id, revision: 1 })).toThrow();
  expect(m.eligible(turn('标题'))[0]?.content).toBe('以後用描述性標題');
  m.tick();
  m.apply({ op: 'forget', id: updated.id, revision: 2 });
  expect(m.historyAllowed(t.ref, {})).toBe(false);
  expect(m.list().views).toEqual([]);
  close();
  fs.copyFileSync(backup, file);
  const restored = open(true);
  restored.m.tick();
  expect(restored.m.list().items).toEqual([]);
  expect(restored.m.list().views).toEqual([]);
  expect(restored.db.prepare('SELECT * FROM memory_fts').all()).toEqual([]);
  restored.close();
  fs.renameSync(path.join(home, 'memory-revocations.sqlite'), path.join(home, 'offline'));
  fs.copyFileSync(backup, file);
  const other = open(true).m;
  expect(other.list().quarantined).toBe(true);
  expect(other.eligible(turn('標題'))).toEqual([]);
});
it('requires an independent scope and policy, honors mode and will not treat work limits as personal', () => {
  const { m, db, layout } = create();
  const works = new WorkService(db, layout);
  const projects = new ProjectService(db, works, undefined);
  const a = projects.create({ name: '海風', color: 0 }).id;
  const b = projects.create({ name: '海風號', color: 1 }).id;
  const work_id = works.create({ title: '稿', project_ids: [a, b] }).id;
  confirm(m, turn('記住標題偏好短句'), '標題偏好短句');
  confirm(m, turn('記住標題需包含客戶代碼', { project_id: a, work_id }), '標題需包含客戶代碼');
  confirm(m, turn('這篇 600 字', { work_id }), '這篇 600 字');
  m.tick();
  m.apply({ op: 'policy', project_id: b, inherit: false });
  expect(m.eligible(turn('标题字数', { work_id, project_id: b })).map((x) => x.content)).toEqual([
    '這篇 600 字',
  ]);
  expect(m.eligible(turn('标题字数', { work_id, project_id: a }))).toHaveLength(3);
  expect(m.eligible(turn('标题字数', { memory_mode: 'read_only' }))).toHaveLength(1);
  expect(m.eligible(turn('标题字数', { memory_mode: 'off' }))).toEqual([]);
  expect(() =>
    confirm(m, turn('記住不要保存這句', { memory_mode: 'read_only' }), '不要保存這句'),
  ).toThrow();
  expect(() => confirm(m, turn('記住密碼是秘密'), '密碼是秘密')).toThrow();
  m.recordSource(turn('我會替你發布'));
  m.tick();
  expect(m.list().items).toHaveLength(3);
});
it('uses separate evidence and supports reversible suspension, view comparison and rollback', () => {
  const { m } = create();
  const first = turn('我喜歡短句');
  m.recordSource(first);
  m.recordSource(first);
  m.tick();
  expect(m.list().items).toEqual([]);
  const other = turn('我喜歡短句');
  m.recordSource(other);
  m.tick();
  expect(m.list().items).toEqual([]);
  const refs = [m.nextExtraction(), m.nextExtraction()].map((s) => {
    if (!s?.source_id || !s.source_revision) throw new Error('Expected source');
    m.finishExtraction(s.ref, true);
    return { id: s.source_id, revision: s.source_revision };
  });
  const scope = { scope: 'personal' as const, scope_id: null };
  m.approveSources(refs, scope, first.text, 'preference');
  const approved = m.list().items[0];
  if (!approved) throw new Error('Expected approved preference');
  expect(approved.basis).toBe('explicit');
  expect(approved.sources.map((s) => s.ref).sort()).toEqual([first.ref, other.ref].sort());
  expect(m.publish(m.prepareView(scope, 'preference'))).toBe(true);
  m.apply({ op: 'remember', content: '我偏好繁體中文', scope: 'personal' });
  m.tick();
  expect(m.publish(m.prepareView(scope, 'preference'))).toBe(true);
  const view = m.list().views[0];
  if (!view) throw new Error('Expected view');
  expect(view.previous).toBe('我喜歡短句');
  expect(m.apply({ op: 'rollback', id: view.id, revision: view.revision }).views[0]?.content).toBe(
    '我喜歡短句',
  );
  m.apply({ op: 'disable', id: approved.id, revision: 1 });
  expect(m.eligible(turn('短句')).map((i) => i.content)).toEqual(['我偏好繁體中文']);
  m.apply({ op: 'enable', id: approved.id, revision: 2 });
  expect(m.eligible(turn('短句')).find((i) => i.id === approved.id)?.revision).toBe(3);
});
it('keeps SQLite recall, retries a down provider with live permissions and never indexes a retracted source', () => {
  const { m, db, home } = create();
  m.close();
  const indexed: string[] = [];
  const service = new MemoryService(db, home, false, {
    rank() {
      throw new Error('offline');
    },
    index(_id, text) {
      indexed.push(text);
    },
    remove() {
      throw new Error('offline');
    },
  });
  clean.push(() => {
    service.close();
  });
  const t = turn('記住標題簡短');
  confirm(service, t, '標題簡短');
  const item = service.eligible(turn('标题'))[0];
  if (!item) throw new Error('Expected fallback');

  const job = randomUUID();
  service.track(
    t.ref,
    [{ kind: 'memory', id: item.id, revision: String(item.revision), title: item.content }],
    job,
  );
  expect(service.canSend(job)).toBe(true);
  service.apply({ op: 'forget', id: item.id, revision: item.revision });
  expect(service.canSend(job)).toBe(false);
  service.recordSource(t);
  service.tick();
  service.tick();
  expect(service.list().degraded).toBe(true);
  expect(indexed).toEqual([]);
  expect(service.list().pending).toBeGreaterThan(0);
  expect(service.list().items).toEqual([]);
});
it('rechecks summary evidence when a paired editor corrects a preference and does not retain a deleted source in history', () => {
  const { m } = create();
  const t = turn('記住標題保持簡短');
  confirm(m, t, '標題保持簡短');
  m.tick();
  const before = m.list().items[0];
  if (!before) throw new Error('Missing original');
  const candidate = m.prepareView(before, before.kind);
  const updated = m.apply({
    op: 'correct',
    id: before.id,
    revision: before.revision,
    content: '標題要有描述性',
  });
  const next = updated.items[0]?.sources[0];
  if (!next) throw new Error('Expected correction');
  expect(updated.items[0]?.revision).toBe(before.revision + 1);
  expect(m.publish(candidate)).toBe(false);
  expect(m.list().items[0]?.sources[0]?.text).toBe('標題要有描述性');
  m.purge(next.ref);
  m.tick();
  expect(m.list().items).toHaveLength(0);
  expect(m.historyAllowed(next.ref, {})).toBe(false);
});

it('keeps legacy project backfill within the selected project on a shared work across restart', () => {
  const { m, db, layout, open, close } = create();
  const works = new WorkService(db, layout);
  const projects = new ProjectService(db, works, undefined);
  const a = projects.create({ name: '星河', color: 0 }).id;
  const b = projects.create({ name: '星河二', color: 1 }).id;
  const work_id = works.create({ title: '傳記', project_ids: [a, b] }).id;
  const legacy = db.prepare(
    'INSERT INTO bot_tasks(id,actor,request_key,request,state) VALUES(?,?,?,?,?)',
  );
  const event = '2026-01-10T00:00:00.000Z';
  for (let i = 0; i < 22; i++) {
    const id = randomUUID();
    legacy.run(
      id,
      'owner',
      id,
      JSON.stringify({ text: '記住這篇標題規則' + String(i) }),
      JSON.stringify({ task: { work_id, created_at: event } }),
    );
  }
  db.prepare("UPDATE memory_config SET value='22' WHERE key='legacyBot'").run();
  const late = randomUUID();
  legacy.run(
    late,
    'owner',
    late,
    JSON.stringify({ text: '記住這篇標題不可回填', work_id, memory_mode: 'off' }),
    JSON.stringify({ task: { work_id, created_at: event } }),
  );
  m.apply({ op: 'backfill', enabled: true, project_id: a });
  m.tick();
  expect(m.list().pending).toBe(20);
  m.apply({ op: 'backfill', enabled: false });
  m.tick();
  expect(m.list().pending).toBe(20);
  close();
  const next = open().m;
  next.apply({ op: 'backfill', enabled: true, project_id: a });
  next.tick();
  expect(next.list().backfill).toBe(false);
  expect(next.list().pending).toBe(22);
  for (let i = 0; i < 22; i++) {
    const s = next.nextExtraction();
    if (!s?.source_id || !s.source_revision) throw new Error('Missing source');
    expect(s.project_id).toBe(a);
    next.finishExtraction(s.ref, true);
    next.approveSources(
      [{ id: s.source_id, revision: s.source_revision }],
      { scope: 'work', scope_id: work_id },
      s.text,
      'constraint',
    );
  }
  expect(next.list().items).toHaveLength(22);
  expect(next.eligible(turn('标题', { work_id, project_id: a }))).toHaveLength(22);
  expect(next.eligible(turn('标题', { work_id, project_id: b }))).toEqual([]);
  expect(next.eligible(turn('标题', { work_id }))).toEqual([]);
});
