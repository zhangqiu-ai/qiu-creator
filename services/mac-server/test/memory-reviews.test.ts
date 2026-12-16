import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createClient } from '@qiu-creator/api-client';
import type { MemoryUse, MemoryReview } from '@qiu-creator/contracts';
import { afterEach, it, expect } from 'vitest';
import { digest } from '../src/memory/integrity.js';
import { openDatabase } from '../src/db/database.js';
import { Layout } from '../src/layout.js';
import { MemoryService, type Turn } from '../src/memory/service.js';
import type { Claim } from '../src/memory/semantic.js';
import { ProjectService } from '../src/projects/project-service.js';
import { WorkService } from '../src/works/work-service.js';
import { relayAllowed } from '../src/relay/allowlist.js';
import { makeTempHome, startTestServer } from './helpers.js';

const clean: Array<() => void> = [];
afterEach(() => {
  for (const f of clean.splice(0).reverse()) f();
});
function turn(project_id: string, text = '請以具體經歷開場。'): Turn {
  return { ref: randomUUID(), channel: 'bot', project_id, text };
}
function claim(t: Turn): Claim {
  return {
    subject: '文章',
    predicate: '開場',
    value: '經歷',
    content: '從經歷寫起',
    evidence: t.text,
    platform: 'wechat_mp',
    scope: 'project',
    disposition: 'propose',
    stance: 'affirmed',
  };
}
function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Missing fixture');
  return value;
}
function setup() {
  const home = makeTempHome();
  const layout = new Layout(home);
  layout.ensureBase();
  const db = openDatabase(layout.databaseFile);
  const m = new MemoryService(db, home);
  clean.push(() => {
    m.close();
    db.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  const works = new WorkService(db, layout);
  const projects = new ProjectService(db, works, undefined);
  const project = projects.create({ name: '海風', color: 0 }).id;
  const other = projects.create({ name: '潮汐', color: 1 }).id;
  const reviews = m.pipeline.reviews;
  const add = (t = turn(project), change: Partial<Claim> = {}) => {
    m.recordSource(t);
    reviews.propose(t, { ...claim(t), ...change });
  };
  const pending = () => must(reviews.list().items[0]);
  const approve = (r: MemoryReview = pending(), key: string = randomUUID()) =>
    reviews.resolve(
      r.id,
      { revision: r.revision, action: 'approve', idempotency_key: key },
      'owner',
    );
  const enable = () =>
    m.apply({ op: 'review_settings', ...reviews.settings(), project_id: project, semantic: true });
  return { db, m, works, project, other, reviews, add, pending, approve, enable };
}
const summary = {
  operation: 'summary' as const,
  sentences: ['開頭從經歷切入。'],
  reason: '保留已確認的寫作條件。',
};
it('isolates pending proposals, rejects forged evidence and only publishes once for the same request', () => {
  const { m, reviews, add, pending, approve, project } = setup();
  const t = turn(project);
  add(t, { evidence: '未說過的話' });
  add({ ...turn(project), memory_mode: 'read_only' });
  add({ ...turn(project), memory_mode: 'off' });
  add(turn(project), { scope: 'personal' });
  add(turn(project), { stance: 'uncertain' });
  expect(reviews.list().items).toEqual([]);
  add(t);
  add(t);
  expect(reviews.list().items).toHaveLength(1);
  const r = pending();
  expect(m.eligible(t)).toEqual([]);
  expect(r.support.map((x) => x.text)).toEqual([t.text]);
  const result = approve(r, 'double');
  expect(approve(r, 'double')).toEqual(result);
  expect(() =>
    reviews.resolve(r.id, { action: 'reject', revision: 1, idempotency_key: 'double' }, 'owner'),
  ).toThrow(/失效/);
  expect(() => approve(r)).toThrow(/失效/);
  expect(m.eligible(t)).toHaveLength(1);
  expect(reviews.claimFor(must(result.item_id), 1)).toEqual(claim(t));
  expect(reviews.get(r.id).support).toEqual([]);
});
it('collapses repeated evidence, removes rejected copies and requires fresh independent support', () => {
  const { reviews, add, pending, project, db } = setup();
  const t = { ...turn(project), session_id: randomUUID() };
  add(t);
  const r = pending();
  reviews.resolve(r.id, { action: 'reject', revision: 1, idempotency_key: 'reject' }, 'owner');
  add({ ...t, ref: randomUUID(), text: '同一會話重述。' });
  add(turn(project, t.text));
  expect(reviews.list().items).toEqual([]);
  expect(db.prepare('SELECT payload FROM memory_candidates').get()).toEqual({ payload: null });
  add(turn(project, '另外一篇也希望先寫我的經歷。'));
  expect(pending().support).toHaveLength(2);
});
it('edits to a new version and attributes a new fact to the author instead of the original quote', () => {
  const { reviews, m, add, pending, approve } = setup();
  add();
  const r = pending();
  const input = {
    action: 'edit' as const,
    revision: 1,
    idempotency_key: 'edit',
    content: '只在訪談稿採用。',
  };
  const edited = reviews.resolve(r.id, input, 'owner');
  expect(edited).toMatchObject({ revision: 2, status: 'pending' });
  expect(pending().manual).toBe(true);
  expect(() => approve(r)).toThrow(/失效/);
  expect(m.list().items).toEqual([]);
  approve();
  expect(m.list().items[0]?.sources.map((s) => s.text)).toEqual([input.content]);
});
it('commits expiry, counterevidence and a correction as conflicts even when resolve returns 409', () => {
  const { reviews, add, project, pending, approve, db, m } = setup();
  add();
  const first = pending();
  db.prepare("UPDATE memory_candidates SET expires_at='2000-01-01T00:00:00.000Z'").run();
  expect(() => approve(first)).toThrow(/失效/);
  expect(reviews.get(first.id)).toMatchObject({ status: 'expired', after: '' });
  add(turn(project, '希望先敘述自己遇到的問題。'));
  const second = pending();
  add(turn(project, '公告除外。'), { stance: 'denied' });
  expect(() => approve(second)).toThrow(/失效/);
  expect(reviews.get(second.id)).toMatchObject({ status: 'stale', support: [] });
  add(turn(project, '用親身經驗做開頭。'));
  expect(pending().counterevidence).toHaveLength(1);
  const result = approve();
  add(turn(project, '改用問句開頭。'), { value: '問句', content: '先提問' });
  const replace = pending();
  m.apply({ op: 'correct', id: must(result.item_id), revision: 1, content: '手機更正。' });
  expect(() => approve(replace)).toThrow(/失效/);
  expect(m.list().items[0]?.content).toBe('手機更正。');
});
it('merges corroboration and replaces only the approved target at the next revision', () => {
  const { reviews, m, add, project, pending, approve } = setup();
  add();
  const first = approve();
  add(turn(project, '用親歷的情境開篇。'));
  expect(pending().operation).toBe('merge');
  expect(approve()).toMatchObject({ item_id: first.item_id, item_revision: 2 });
  expect(m.list().items[0]?.sources).toHaveLength(2);
  add(turn(project, '現在改成提問。'), { value: '問句', content: '以問句開頭' });
  expect(pending().operation).toBe('replace');
  expect(approve()).toMatchObject({ item_id: first.item_id, item_revision: 3 });
  expect(m.list().items.map((i) => i.content)).toEqual(['以問句開頭']);
  expect(reviews.claimFor(must(first.item_id), 3)?.value).toBe('問句');
});
it('gates organization, leases and retries, rechecks job dependencies and skips unchanged data', () => {
  const { m, add, approve, reviews, project, enable, db } = setup();
  add();
  approve();
  expect(reviews.nextTopic()).toBeNull();
  enable();
  m.apply({ op: 'background', enabled: false });
  expect(reviews.nextTopic()).toBeNull();
  m.apply({ op: 'background', enabled: true });
  const job = must(reviews.nextTopic());
  expect(reviews.nextTopic()).toBeNull();
  reviews.failTopic(job);
  expect(reviews.nextTopic()).toBeNull();
  db.exec('UPDATE memory_review_topics SET run_at=0');
  const second = must(reviews.nextTopic());
  expect(reviews.finishTopic(job, summary, 'test')).toBe(false);
  expect(() => reviews.finishTopic(second, { ...summary, sentences: [] }, 'test')).toThrow();
  add(turn(project, '另有公告例外。'), { stance: 'denied' });
  expect(reviews.finishTopic(second, summary, 'test')).toBe(false);
  const next = must(reviews.nextTopic());
  expect(next.input.counterevidence).toEqual(['另有公告例外。']);
  expect(
    reviews.finishTopic(next, { ...summary, operation: 'no_change', sentences: [] }, 'test'),
  ).toBe(true);
  expect(reviews.nextTopic()).toBeNull();
});
it('only supplies an approved, enabled sentence backed by all live versions and records explicit use', () => {
  const { m, db, add, approve, reviews, project, other, enable, pending } = setup();
  enable();
  add();
  const item = approve();
  const job = must(reviews.nextTopic());
  expect(reviews.finishTopic(job, summary, 'fixture')).toBe(true);
  const t = turn(project, '寫一段開場。');
  m.recordSource(t);
  const used: MemoryUse[] = [
    { id: must(item.item_id), revision: '1', kind: 'memory', title: '開場' },
  ];
  expect(reviews.summaries(t, used)).toEqual([]);
  const r = pending();
  db.exec(
    "CREATE TRIGGER crash BEFORE INSERT ON memory_review_sentences BEGIN SELECT RAISE(ABORT,'crash'); END",
  );
  expect(() => approve(r)).toThrow('crash');
  expect(pending().id).toBe(r.id);
  expect(db.prepare('SELECT * FROM memory_review_views').all()).toEqual([]);
  db.exec('DROP TRIGGER crash');
  approve(r);
  expect(reviews.summaries(t, used)).toEqual([]);
  reviews.configure({ ...reviews.settings(), summaries: true });
  expect(reviews.summaries(t, [])).toEqual([]);
  expect(reviews.summaries(t, used, 1)).toEqual([]);
  expect(reviews.summaries(turn(other), used)).toEqual([]);
  expect(reviews.summaries({ ...t, memory_mode: 'off' }, used)).toEqual([]);
  expect(reviews.summaries(t, used)).toEqual(summary.sentences);
  m.track(t.ref, used, 'job');
  expect(reviews.uses(t.ref)).toMatchObject({
    supplied: [{ sentences: summary.sentences }],
    applied: [],
    cited: [],
  });
  reviews.recordUse(t.ref, 'applied', used);
  expect(reviews.uses(t.ref).applied[0]?.sources[0]?.text).toBe('請以具體經歷開場。');
  expect(reviews.nextTopic()).toBeNull();
  db.exec('DELETE FROM memory_evidence');
  expect(reviews.summaries(t, used)).toEqual([]);
  expect(m.canSend('job')).toBe(false);
  expect(() => reviews.uses(t.ref)).toThrow();
});
it('withdraws pending evidence and removes published summaries and replayed references on forget', () => {
  const { m, db, add, approve, reviews, project, enable, pending } = setup();
  enable();
  const source = turn(project);
  add(source);
  const stale = pending();
  m.retract(source.ref);
  expect(() => approve(stale)).toThrow(/失效/);
  add(turn(project, '從真實經歷開始。'));
  const r = pending();
  const result = approve(r, 'stable');
  reviews.finishTopic(must(reviews.nextTopic()), summary, 'test');
  approve();
  m.apply({ op: 'forget', id: must(result.item_id), revision: 1 });
  expect(db.prepare('SELECT * FROM memory_review_sentences').all()).toEqual([]);
  expect(approve(r, 'stable').item_id).toBeNull();
  expect(reviews.nextTopic()).toBeNull();
});
it('restricts routes to the owner and live devices and enforces strict settings and pagination', async () => {
  const server = await startTestServer({ memoryModel: null });
  try {
    const device = server.tokens.createDevice('測試', 'ios');
    const phone = createClient({ baseUrl: server.baseUrl, token: device.token });
    const agent = createClient({
      baseUrl: server.baseUrl,
      token: server.tokens.create({ name: 'test', scopes: ['read', 'write'] }).secret,
    });
    const project = server.projects.create({ name: '海風', color: 0 }).id;
    const state = await phone.memory.list();
    const settings = must(state.background_state);
    expect(settings).toMatchObject({ semantic: false, summaries: false, project_id: null });
    const input = {
      op: 'review_settings' as const,
      ...settings,
      project_id: project,
      semantic: true,
    };
    const updated = await phone.memory.apply(input);
    expect(updated.background_state?.revision).toBe(settings.revision + 1);
    await expect(server.client.memory.apply(input)).rejects.toMatchObject({ status: 409 });
    await expect(phone.memory.reviews({ limit: 51 })).rejects.toMatchObject({ status: 400 });
    await expect(agent.memory.reviews()).rejects.toMatchObject({ status: 403 });
    expect(relayAllowed('POST', '/api/v1/memory/reviews/:id/resolve')).toBe(true);
    const m = server.memory;
    for (const predicate of ['開場', '結尾']) {
      const t = turn(project, predicate);
      m.recordSource(t);
      m.pipeline.reviews.propose(t, { ...claim(t), predicate });
    }
    const page = await phone.memory.reviews({ limit: 1, scope: 'project', scope_id: project });
    const r = must(page.items[0]);
    expect((await phone.memory.review(r.id)).after).toBe(r.after);
    expect((await phone.memory.reviews({ cursor: must(page.next_cursor) })).items[0]?.id).not.toBe(
      r.id,
    );
    const action = { action: 'approve' as const, revision: 1, idempotency_key: 'tap' };
    await expect(agent.memory.resolve(r.id, action)).rejects.toMatchObject({ status: 403 });
    const result = await phone.memory.resolve(r.id, action);
    expect(result.status).toBe('approved');
    expect(await phone.memory.resolve(r.id, action)).toEqual(result);
    await expect(server.client.memory.resolve(r.id, action)).rejects.toMatchObject({
      status: 409,
    });
    const trace = turn(project, '新一輪。');
    m.recordSource(trace);
    const use: MemoryUse = {
      id: must(result.item_id),
      revision: '1',
      kind: 'memory',
      title: '結尾',
    };
    m.track(trace.ref, [use]);
    m.pipeline.reviews.recordUse(trace.ref, 'cited', [use, { ...use, id: randomUUID() }]);
    const uses = await phone.memory.uses(trace.ref);
    expect(uses.cited).toEqual(uses.supplied);
    expect(uses.cited).toHaveLength(1);
    expect(uses.cited[0]?.sources).toEqual(r.support);
    await expect(agent.memory.uses(trace.ref)).rejects.toMatchObject({ status: 403 });
    await expect(agent.memory.review(r.id)).rejects.toMatchObject({ status: 403 });
    m.retract(trace.ref);
    await expect(phone.memory.uses(trace.ref)).rejects.toMatchObject({ status: 404 });
    server.tokens.revokeDevice(device.device_id);
    await expect(phone.memory.resolve(r.id, action)).rejects.toMatchObject({ status: 401 });
  } finally {
    await server.close();
  }
});
it('revalidates an older summary as a new proposal and retains platform restrictions on corrections', () => {
  const { m, add, approve, reviews, enable, pending, project } = setup();
  enable();
  add();
  const item = approve();
  reviews.finishTopic(must(reviews.nextTopic()), summary, 'first');
  approve();
  m.pipeline.model = {
    version: 'second',
    embed: () => Promise.resolve([]),
    generate: () => Promise.reject(new Error('Unexpected inference')),
  };
  const alt = { ...summary, sentences: ['從當事人的經歷開始。'] };
  reviews.finishTopic(must(reviews.nextTopic()), alt, 'second');
  approve();
  const view = must(reviews.state(m.list()).views[0]);
  expect(view.previous).toEqual(summary.sentences[0]);
  expect(reviews.rollback(view.id, view.revision)).toBe(true);
  expect(pending().sentences).toEqual(summary.sentences);
  expect(reviews.state(m.list()).views[0]?.content).toBe(alt.sentences[0]);
  approve();
  expect(reviews.state(m.list()).views[0]).toMatchObject({
    revision: 3,
    content: summary.sentences[0],
  });
  const id = must(item.item_id);
  m.apply({ op: 'disable', id, revision: 1 });
  expect(reviews.state(m.list()).views).toEqual([]);
  m.apply({ op: 'enable', id, revision: 2 });
  expect(reviews.claimFor(id, 3)?.platform).toBe('wechat_mp');
  m.apply({ op: 'correct', id, revision: 3, content: '改用問題開場。' });
  expect(reviews.claimFor(id, 4)).toMatchObject({
    platform: 'wechat_mp',
    evidence: '改用問題開場。',
  });
  expect(m.eligible(turn(project))[0]?.revision).toBe(4);
});
it('rechecks authorizations on return from the worker and isolates a shared work between projects', () => {
  const { m, reviews, enable, add, project, other, works, approve, pending, db } = setup();
  const work_id = works.create({ title: '共用稿', project_ids: [project, other] }).id;
  enable();
  add({ ...turn(project), work_id });
  const r = pending();
  expect(reviews.list({ scope_id: other }).items).toEqual([]);
  approve(r);
  const job = must(reviews.nextTopic());
  reviews.configure({ ...reviews.settings(), paused: true });
  expect(reviews.finishTopic(job, summary, 'first')).toBe(false);
  expect(reviews.nextTopic()).toBeNull();
  reviews.configure({ ...reviews.settings(), paused: false });
  reviews.finishTopic(must(reviews.nextTopic()), summary, 'first');
  const proposal = pending();
  db.prepare('DELETE FROM work_projects WHERE work_id=? AND project_id=?').run(work_id, project);
  expect(() => approve(proposal)).toThrow(/失效/);
  expect(reviews.get(proposal.id).support).toEqual([]);
  expect(m.eligible({ ...turn(other), work_id })).toEqual([]);
});
it('requires a manual retry after repeated failures and an independent event after a rejection', () => {
  const { m, db, reviews, project, add, enable, approve, pending } = setup();
  enable();
  add();
  approve();
  for (let i = 0; i < 3; i++) {
    const job = must(reviews.nextTopic());
    reviews.failTopic(job);
    db.exec('UPDATE memory_review_topics SET run_at=0');
  }
  expect(reviews.nextTopic()).toBeNull();
  reviews.retryFailed();
  reviews.finishTopic(must(reviews.nextTopic()), summary, 'test');
  const r = pending();
  reviews.resolve(r.id, { action: 'reject', revision: r.revision, idempotency_key: 'no' }, 'owner');
  m.apply({ op: 'policy', project_id: project, inherit: false });
  expect(reviews.nextTopic()).toBeNull();
  add(turn(project, '本篇例外。'), { stance: 'denied' });
  expect(reviews.nextTopic()?.input.counterevidence).toEqual(['本篇例外。']);
});
it('locates evidence in original UTF-8 bytes across emoji, combining marks and CRLF', () => {
  const { db, m, reviews, project, enable, add, pending, approve } = setup();
  enable();
  const before = '🧑‍💻前言\r\n';
  const quote = '🏝️從 e\u0301 的親身經歷開始。';
  const t = turn(project, before + quote + '📝其他內容');
  add(t, { evidence: quote });
  const position = db.prepare('SELECT start,length FROM memory_review_signals').get();
  expect(position).toEqual({ start: Buffer.byteLength(before), length: Buffer.byteLength(quote) });
  expect(pending().support.map((s) => s.text)).toEqual([quote]);
  const result = approve();
  const next = turn(project, '準備開稿。');
  m.recordSource(next);
  m.track(next.ref, [{ kind: 'memory', id: must(result.item_id), revision: '1', title: '經歷' }]);
  expect(reviews.uses(next.ref).supplied[0]?.sources[0]?.text).toBe(quote);
  expect(must(reviews.nextTopic()).input.support).toEqual([quote]);
});
it.each([
  [1, 3],
  [0, 3],
  [-1, 4],
  [0, 100],
  [0, 0],
  [0, 4],
])(
  'rejects a broken byte range or a wrong hash at %i + %i even after approval',
  (start, length) => {
    const { db, m, reviews, project, enable, add, approve } = setup();
    enable();
    const t = turn(project, '🌊海風');
    add(t, { evidence: '🌊' });
    const result = approve();
    const follow = turn(project);
    m.recordSource(follow);
    m.track(follow.ref, [
      { kind: 'memory', id: must(result.item_id), revision: '1', title: '開頭' },
    ]);
    db.prepare('UPDATE memory_review_signals SET start=?,length=?,excerpt_hash=?').run(
      start,
      length,
      digest(
        Buffer.from(t.text)
          .subarray(start, start + length)
          .toString('utf8') + (start === 0 && length === 4 ? '!' : ''),
      ),
    );
    expect(() => reviews.uses(follow.ref)).toThrow(/找不到/);
    expect(reviews.nextTopic()).toBeNull();
  },
);
