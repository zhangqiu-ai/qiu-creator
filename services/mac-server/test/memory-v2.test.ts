import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { afterEach, it, expect, vi } from 'vitest';
import { MemoryService, type Turn } from '../src/memory/service.js';
import { extractClaims, interpret, type Claim } from '../src/memory/semantic.js';
import { LocalProvider } from '../src/memory/retrieval.js';
import { openDatabase } from '../src/db/database.js';
import { makeTempHome } from './helpers.js';
import { Layout } from '../src/layout.js';
import { WorkService } from '../src/works/work-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { plan, ScriptedMemory } from './semantic-fixture.js';

const close: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const f of close.splice(0)) f();
});
function turn(text: string, opts: Partial<Turn> = {}): Turn {
  return { ref: randomUUID(), channel: 'bot', text, ...opts };
}
function setup() {
  const home = makeTempHome(),
    layout = new Layout(home);
  layout.ensureBase();
  const db = openDatabase(layout.databaseFile);
  const m = new MemoryService(db, home);
  const model = new ScriptedMemory();
  m.pipeline.model = model;
  const works = new WorkService(db, layout);
  const project = new ProjectService(db, works, undefined).create({ name: '海風', color: 1 }).id;
  close.push(() => {
    m.close();
    db.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  return { db, m, model, project };
}
function memory(t: Turn): Claim {
  return {
    subject: 'author',
    platform: 'wechat_mp',
    predicate: 'writing.opening',
    value: 'experience',
    scope: 'project',
    content: '公眾號開頭先談真實經歷',
    evidence: t.text,
    disposition: 'propose',
    stance: 'affirmed',
  };
}
it('carries a source through extraction, review, independent summary approval, scoped use and withdrawal', async () => {
  const { m, model, project, db } = setup();
  const v = m.pipeline.reviews;
  const a = turn('往後訂閱號的文章先把我碰到的麻煩說清楚。', { project_id: project });
  m.apply({
    op: 'review_settings',
    ...v.settings(),
    project_id: project,
    semantic: true,
    summaries: true,
  });
  model.claims.push([memory(a)]);
  model.outputs.push({
    operation: 'summary',
    sentences: ['起筆時先交代親身碰到的問題。'],
    reason: '有作者原話',
  });
  m.recordSource(a);
  m.tick(true);
  await expect.poll(() => v.list().items.length).toBe(1);
  expect(m.eligible(a)).toEqual([]);
  const pending = v.list().items[0];
  if (!pending) throw new Error('Expected a pending candidate');
  expect(pending.support[0]?.text).toBe(a.text);
  const approve = (id: string, revision: number) =>
    v.resolve(id, { revision, action: 'approve', idempotency_key: randomUUID() }, 'owner');
  const result = approve(pending.id, pending.revision);
  expect(result.item_id).toBeTruthy();
  m.tick(true);
  await expect.poll(() => v.list().items[0]?.operation).toBe('summary');
  const next = turn('替下一篇取個開場', { project_id: project });
  m.recordSource(next);
  const p = plan({ summary: true, platform: 'wechat_mp', memory: 'apply' });
  model.plans.push(p, p, plan({ platform: 'xiaohongshu' }));
  const before = await m.pipeline.context(next);
  expect(before.notes.join('')).not.toContain('起筆時');
  const summary = v.list().items[0];
  if (!summary) throw new Error('Expected a new summary');
  approve(summary.id, summary.revision);
  const after = await m.pipeline.context(next);
  expect(after.notes.join('')).toContain('起筆時');
  expect(after.used[0]?.id).toBe(result.item_id);
  expect((await m.pipeline.context(turn('另外的平台', { project_id: project }))).used).toEqual([]);
  m.track(next.ref, after.used, 'delivery');
  expect(m.canSend('delivery')).toBe(true);
  const item = m.eligible(next)[0];
  if (!item) throw new Error('Missing approved preference');
  m.apply({ op: 'forget', id: item.id, revision: item.revision });
  expect(m.canSend('delivery')).toBe(false);
  expect(db.prepare('SELECT * FROM memory_vectors').all()).toEqual([]);
  expect(m.eligible(next)).toEqual([]);
});
it('judges paraphrases without consulting the legacy provider and abstains on unrelated, conflicting and broken evidence', async () => {
  const { m, model } = setup();
  const t = turn('同來賓交談講哪種方言？');
  const old = vi.spyOn(LocalProvider.prototype, 'rank').mockImplementation(() => {
    throw new Error('Forbidden legacy fallback');
  });
  m.apply({ op: 'remember', scope: 'personal', content: '採訪使用粵語' });
  const first = await m.pipeline.context(t);
  expect(first.used).toHaveLength(1);
  expect(first.notes.join('')).toContain('粵語');
  model.verdicts.push({
    decisions: [{ index: 0, relation: 'related_only', group: 'language', score: 1 }],
  });
  expect((await m.pipeline.context(turn('收音設備是哪一家？'))).used).toEqual([]);
  m.apply({ op: 'remember', scope: 'personal', content: '採訪使用英文' });
  model.verdicts.push({
    decisions: ['supports', 'contradicts'].map((relation, index) => ({
      index,
      relation,
      group: 'language',
      score: 1,
    })),
  });
  expect(await m.pipeline.context(t)).toMatchObject({ decision: 'conflict', used: [] });
  model.verdicts.push({
    decisions: [{ index: 99, relation: 'supports', group: 'language', score: 1 }],
  });
  expect(await m.pipeline.context(t)).toMatchObject({ decision: 'unavailable', used: [] });
  model.embed = () => Promise.reject(new Error('Unavailable'));
  expect(await m.pipeline.context(t)).toMatchObject({ decision: 'unavailable', used: [] });
  expect(old).not.toHaveBeenCalled();
});
it('requires grounded evidence, independent verification, opt-in and non-expanded scope', async () => {
  const model = new ScriptedMemory();
  const t = turn('小說裡說「記住我不吃魚」', { project_id: randomUUID() });
  const claim = memory(t);
  model.claims.push([
    { ...claim, scope: 'personal' },
    { ...claim, evidence: 'invented' },
    { ...claim, disposition: 'discard' },
  ]);
  expect(await extractClaims(model, t)).toEqual([]);
  expect(model.requests).toEqual(['extract']);
  for (const memory_mode of ['read_only', 'off'] as const)
    expect(await extractClaims(model, { ...t, memory_mode })).toEqual([]);
  expect(model.requests).toHaveLength(1);
  model.plans.push(
    plan({
      deny: ['memory', 'works', 'history'],
      documents: {
        query: 'topic',
        literal: null,
        works: true,
        assets: false,
        from: null,
        to: null,
      },
    }),
  );
  expect(await interpret(model, t)).toMatchObject({
    memory: 'none',
    history: false,
    documents: null,
  });
});
it('invalidates retrieval when another device changes a source during ranking', async () => {
  const { m, model } = setup();
  const item = m.apply({ op: 'remember', scope: 'personal', content: '先談路線' }).items[0];
  if (!item) throw new Error('Missing note');
  const generate = model.generate.bind(model);
  model.generate = (system, prompt) => {
    if (system.startsWith('judge\n'))
      m.apply({ op: 'correct', id: item.id, revision: item.revision, content: '先談動機' });
    return generate(system, prompt);
  };
  const result = await m.pipeline.context(turn('第一段？'));
  expect(result.used).toEqual([]);
  expect(result.notes).toEqual([]);
});
