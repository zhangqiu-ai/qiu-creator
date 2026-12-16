import fs from 'node:fs';
import { createClient } from '@qiu-creator/api-client';
import {
  AI_NOTICE_VERSION,
  DraftFieldsSchema,
  ExtractPublishDataResultSchema,
  platformCompletion,
  publishChecklist,
  type ExtractPublishDataRequest,
  type ExtractPublishDataResult,
} from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeAiServer, ok } from './fake-ai.js';
import { authHeaders, startTestServer, type TestServer } from './helpers.js';

/**
 * QC-161 G6 (填寫進度), G3 (發布檢查 and the draft box's limits) and G4
 * (優化標題、AI 縮短 written directly). Fake AI; temporary home.
 */

const KEY = 'sk-proj-fake-publish-check-0123456789';
const servers: TestServer[] = [];
const fakes: FakeAiServer[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const f of fakes.splice(0)) await f.stop();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const fake = new FakeAiServer();
  await fake.start();
  fakes.push(fake);
  const s = await startTestServer({
    ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10, timeoutMs: 2000 },
  });
  servers.push(s);
  await s.client.ai.setKey('openai', KEY);
  await s.client.ai.consent('openai', AI_NOTICE_VERSION);
  return { s, fake };
}

const json = (value: unknown) => ok('openai', JSON.stringify(value), 'gpt-5.5');

async function article(s: TestServer, markdown = '# Kyoto\n\nRed leaves.\n') {
  return s.client.works.create({ title: 'Kyoto', markdown });
}

async function extract(
  s: TestServer,
  workId: string,
  req: Omit<ExtractPublishDataRequest, 'provider'>,
): Promise<ExtractPublishDataResult> {
  const { job } = await s.client.ai.extract(workId, { ...req, provider: 'openai' });
  await s.ai.drain();
  const done = await s.client.ai.job(job.id);
  return ExtractPublishDataResultSchema.parse(done.result?.json);
}

describe('填寫進度 (QC-161 G6)', () => {
  it('counts what each platform shows: a following title and the work cover count, over limits are listed', async () => {
    const { s } = await start();
    const work = await article(s);
    const all = (await s.client.variants.list(work.id)).items;
    expect(all.map((v) => [v.platform, v.completion])).toEqual([
      ['xiaohongshu', { filled: 1, total: 3, missing: ['tags', 'cover'], over: [] }],
      ['wechat_mp', { filled: 1, total: 4, missing: ['summary', 'tags', 'cover'], over: [] }],
      ['douyin', { filled: 1, total: 4, missing: ['summary', 'tags', 'cover'], over: [] }],
      ['wechat_channels', { filled: 1, total: 4, missing: ['summary', 'tags', 'cover'], over: [] }],
    ]);
    const v = await s.client.variants.patch(work.id, 'xiaohongshu', {
      base_revision: 0,
      title: '這是一個超過小紅書二十個字上限的很長很長的標題文字',
      tags: ['a'],
    });
    expect(v.completion).toEqual({ filled: 2, total: 3, missing: ['cover'], over: ['title'] });
  });

  it('is the same pure function the App runs on unsaved values', () => {
    expect(
      platformCompletion('wechat_mp', { title: 't', summary: ' ', tags: ['x'], hasCover: true }),
    ).toEqual({ filled: 3, total: 4, missing: ['summary'], over: [] });
  });
});

describe('發布檢查 (QC-161 G3)', () => {
  it('blocks only 傳到草稿箱 for a 公眾號 摘要 over 120 and a missing cover; others are suggestions', async () => {
    const { s } = await start();
    const work = await article(s);
    await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: 0,
      summary: '字'.repeat(121),
    });
    const list = await s.client.variants.checklist(work.id, 'wechat_mp');
    const by = Object.fromEntries(list.items.map((i) => [i.id, i]));
    expect(by['title']).toMatchObject({ level: 'ok', code: 'filled' });
    expect(by['summary']).toMatchObject({
      level: 'blocking',
      code: 'too_long',
      limit: 120,
      actual: 121,
      blocks: ['wechat_draft'],
    });
    expect(by['cover']).toMatchObject({ level: 'blocking', code: 'missing' });
    expect(by['tags']).toMatchObject({ level: 'suggestion', code: 'missing', blocks: [] });
    expect(by['account']).toMatchObject({ level: 'blocking', code: 'no_account', name: null });
    expect(list.actions).toEqual([
      { action: 'wechat_draft', blocked_by: ['summary', 'cover', 'account'] },
    ]);
    expect(list.counts).toEqual({ blocking: 3, suggestion: 1, unverified: 0 });
  });

  it('has no delivery on the other platforms: reference limits suggest, unverified ones say so', async () => {
    const { s } = await start();
    const work = await article(s);
    await s.client.variants.patch(work.id, 'douyin', {
      base_revision: 0,
      summary: '字'.repeat(1001),
      title: '字'.repeat(31),
    });
    const dy = await s.client.variants.checklist(work.id, 'douyin');
    expect(dy.actions).toEqual([]);
    const by = Object.fromEntries(dy.items.map((i) => [i.id, i]));
    expect(by['title']).toMatchObject({ level: 'suggestion', code: 'too_long', limit: 30 });
    expect(by['summary']).toMatchObject({ level: 'unverified', code: 'too_long', limit: 1000 });
    expect(by['cover']).toMatchObject({ level: 'suggestion', code: 'missing' });
    expect(by['account']).toBeUndefined();
    // 小紅書 has no 摘要 item.
    const xhs = await s.client.variants.checklist(work.id, 'xiaohongshu');
    expect(xhs.items.map((i) => i.id)).toEqual(['title', 'cover', 'tags', 'body']);
  });

  it('agents read it too', async () => {
    const { s } = await start();
    const work = await article(s);
    const t = s.tokens.create({ name: 'checker', scopes: ['read'] });
    const bot = createClient({ baseUrl: s.baseUrl, token: t.secret });
    const list = await bot.variants.checklist(work.id, 'wechat_mp');
    expect(list.platform).toBe('wechat_mp');
  });

  it('as a pure function: a frame cover cannot go to the draft box, an account is named', () => {
    const list = publishChecklist(
      'wechat_mp',
      {
        title: 't',
        summary: null,
        tags: [],
        cover: { time_seconds: 3 },
        body: 'x',
        images: [],
      },
      { workType: 'article', accounts: [{ name: '我的賬號' }] },
    );
    const by = Object.fromEntries(list.items.map((i) => [i.id, i]));
    expect(by['cover']).toMatchObject({ level: 'blocking', code: 'cover_not_image' });
    expect(by['summary']).toMatchObject({ level: 'suggestion', code: 'missing' });
    expect(by['account']).toMatchObject({ level: 'ok', code: 'account_ready', name: '我的賬號' });
    // An image post on 公眾號 has no draft delivery.
    expect(
      publishChecklist(
        'wechat_mp',
        { title: '', summary: null, tags: [], cover: null, body: '', images: [] },
        { workType: 'image', accounts: [] },
      ).actions,
    ).toEqual([]);
  });

  it('the draft box refuses exactly what the checklist blocks, counted in code points', () => {
    const base = { author: '', digest: '', content_source_url: '' };
    expect(DraftFieldsSchema.safeParse({ ...base, title: '😀'.repeat(64) }).success).toBe(true);
    expect(DraftFieldsSchema.safeParse({ ...base, title: '😀'.repeat(65) }).success).toBe(false);
    expect(DraftFieldsSchema.safeParse({ ...base, title: ' ' }).success).toBe(false);
    expect(
      DraftFieldsSchema.safeParse({ ...base, title: 't', digest: '字'.repeat(120) }).success,
    ).toBe(true);
    expect(
      DraftFieldsSchema.safeParse({ ...base, title: 't', digest: '字'.repeat(121) }).success,
    ).toBe(false);
  });
});

describe('優化標題、AI 縮短 (QC-161 G4)', () => {
  it('shortens the user’s own 摘要 when asked, marked ai and undoable', async () => {
    const { s, fake } = await start();
    const work = await article(s);
    const mine = await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: 0,
      summary: '字'.repeat(130),
    });
    fake.script('openai', json({ summary: '短的摘要' }));
    const { job } = await s.client.ai.extract(work.id, {
      platform: 'wechat_mp',
      fields: ['summary'],
      instruction: 'shorten',
      target_chars: 100,
      provider: 'openai',
    });
    await s.ai.drain();
    const result = ExtractPublishDataResultSchema.parse(
      (await s.client.ai.job(job.id)).result?.json,
    );
    expect(result.fields).toMatchObject([{ field: 'summary', status: 'written', reason: null }]);
    const v = await s.client.variants.get(work.id, 'wechat_mp');
    expect(v).toMatchObject({ summary: '短的摘要', field_marks: { summary: 'ai' } });
    const [request] = fake.for('openai');
    const sent = JSON.stringify(request);
    expect(sent).toContain('縮短');
    expect(sent).toContain('上限 100 字');
    expect(sent).toContain('<目前>');
    // Undo brings the user's own text back.
    const undone = await s.client.variants.undo(work.id, {
      changes: [{ platform: 'wechat_mp', base_revision: v.revision, ai_job_id: job.id }],
    });
    expect(undone.items[0]?.variant).toMatchObject({
      summary: '字'.repeat(130),
      field_marks: { summary: 'user' },
    });
    expect(mine.revision).toBe(1);
  });

  it('optimizes a following title from the work’s; an empty 摘要 has nothing to shorten', async () => {
    const { s, fake } = await start();
    const work = await article(s);
    fake.script('openai', json({ title: 'Kyoto in red' }));
    const optimized = await extract(s, work.id, {
      platform: 'douyin',
      fields: ['title'],
      instruction: 'optimize',
    });
    expect(optimized.fields[0]).toMatchObject({ status: 'written' });
    expect(JSON.stringify(fake.for('openai')[0])).toContain('Kyoto');
    const empty = await extract(s, work.id, {
      platform: 'douyin',
      fields: ['summary'],
      instruction: 'shorten',
    });
    expect(empty.fields[0]).toMatchObject({ status: 'unchanged', reason: 'no_value' });
    expect(fake.for('openai')).toHaveLength(1);
  });

  it('optimize that comes back as it was writes nothing and is not asked again', async () => {
    const { s, fake } = await start();
    const work = await article(s);
    const before = await s.client.variants.patch(work.id, 'douyin', {
      base_revision: 0,
      title: 'Kyoto in red',
    });
    fake.script('openai', json({ title: 'Kyoto in red' }));
    const same = await extract(s, work.id, {
      platform: 'douyin',
      fields: ['title'],
      instruction: 'optimize',
    });
    expect(same.fields[0]).toMatchObject({ status: 'unchanged', reason: 'same' });
    expect(fake.for('openai')).toHaveLength(1);
    expect(JSON.stringify(fake.for('openai')[0])).toContain('至少要有一處實際改進');
    const now = await s.client.variants.get(work.id, 'douyin');
    expect([now.revision, now.field_marks.title]).toEqual([before.revision, 'user']);
  });

  it('智能完善 still skips the user’s fields; explicit fill writes one, unless it changed after asking', async () => {
    const { s, fake } = await start();
    const work = await article(s);
    await s.client.variants.patch(work.id, 'douyin', { base_revision: 0, title: 'mine' });
    const batch = await extract(s, work.id, { platform: 'douyin', fields: ['title'] });
    expect(batch.fields[0]).toMatchObject({ status: 'skipped', reason: 'user_edited' });

    fake.script('openai', json({ title: 'AI title' }));
    const asked = await extract(s, work.id, {
      platform: 'douyin',
      fields: ['title'],
      explicit: true,
    });
    expect(asked.fields[0]).toMatchObject({ status: 'written' });

    // The user changes the field while the job waits for the AI: it is left
    // alone. The fake holds its reply, and the field is changed only once the
    // job's request has arrived, so the change always lands mid-job.
    fake.script('openai', { ...json({ title: 'AI again' }), delayMs: 1500 });
    const { job } = await s.client.ai.extract(work.id, {
      platform: 'douyin',
      fields: ['title'],
      explicit: true,
      provider: 'openai',
    });
    for (let i = 0; fake.for('openai').length < 2; i += 1) {
      if (i > 500) throw new Error('the job never asked the AI');
      await new Promise((r) => setTimeout(r, 10));
    }
    const now = await s.client.variants.get(work.id, 'douyin');
    await s.client.variants.patch(work.id, 'douyin', {
      base_revision: now.revision,
      title: 'mine again',
    });
    await s.ai.drain();
    const raced = ExtractPublishDataResultSchema.parse(
      (await s.client.ai.job(job.id)).result?.json,
    );
    expect(raced.fields[0]).toMatchObject({ status: 'skipped', reason: 'user_edited' });
    expect((await s.client.variants.get(work.id, 'douyin')).title).toBe('mine again');
  });

  it('refuses optimize on several fields or on a cover, and target_chars without text to shorten', async () => {
    const { s } = await start();
    const work = await article(s);
    for (const body of [
      { fields: ['title', 'summary'], instruction: 'optimize' },
      { fields: ['cover'], instruction: 'shorten' },
      { fields: ['tags'], instruction: 'shorten', target_chars: 3 },
      { fields: ['title'], target_chars: 10 },
      { fields: ['title', 'tags'], explicit: true },
    ]) {
      // Raw request: the client would refuse these before sending.
      const res = await fetch(`${s.baseUrl}/api/v1/works/${work.id}/ai/extract`, {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ platform: 'douyin', provider: 'openai', ...body }),
      });
      expect(res.status).toBe(400);
    }
  });
});
