import fs from 'node:fs';
import path from 'node:path';
import { ApiError } from '@qiu-creator/api-client';
import {
  AI_NOTICE_VERSION,
  ExtractPublishDataResultSchema,
  adaptToPlatform,
  cropAround,
  defaultWechatMasterCrops,
  type AiJobRecord,
  type ExtractPublishDataResult,
  type Platform,
} from '@qiu-creator/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, runMigrations } from '../src/db/database.js';
import { migrations, VARIANT_SUMMARY_MARKS_ROLLBACK_SQL } from '../src/db/migrations.js';
import { fail, FakeAiServer, ok } from './fake-ai.js';
import { mp4Bytes, pngBytes } from './fixtures.js';
import { makeTempHome, startTestServer, type TestServer } from './helpers.js';

/** QC-138 發布資料: 摘要, field marks, 從正文提取, revert and apply. Fake AI; temp home. */

const KEY = 'sk-proj-fake-publish-0123456789';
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

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err: unknown = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

const json = (value: unknown) => ok('openai', JSON.stringify(value), 'gpt-5.5');

/** An article with a small and a large picture. */
async function article(s: TestServer) {
  const work = await s.client.works.create({
    title: '京都秋天',
    markdown: '# 京都秋天\n\n紅葉提早。\n',
  });
  const small = (
    await s.client.assets.upload({ filename: 's.png', data: await pngBytes(200, 100, '#aa0000') })
  ).asset;
  const big = (
    await s.client.assets.upload({ filename: 'b.png', data: await pngBytes(1200, 800, '#00aa00') })
  ).asset;
  const srcs = [
    (await s.client.works.attachMedia(work.id, small.id)).src,
    (await s.client.works.attachMedia(work.id, big.id)).src,
  ];
  const fresh = await s.client.works.get(work.id);
  const updated = await s.client.works.patch(work.id, {
    base_revision: fresh.current_revision_id,
    markdown: `# 京都秋天\n\n紅葉提早。\n\n![](${srcs[0] ?? ''})\n\n![](${srcs[1] ?? ''})\n`,
  });
  return { work: updated, small, big };
}

async function extract(
  s: TestServer,
  workId: string,
  platform: Platform,
  fields?: ('title' | 'summary' | 'tags' | 'cover')[],
): Promise<{ job: AiJobRecord; result: ExtractPublishDataResult }> {
  const { job } = await s.client.ai.extract(workId, {
    platform,
    provider: 'openai',
    ...(fields === undefined ? {} : { fields }),
  });
  await s.ai.drain();
  const done = await s.client.ai.job(job.id);
  return { job: done, result: ExtractPublishDataResultSchema.parse(done.result?.json) };
}

describe('摘要／描述 on platform versions (QC-138)', () => {
  it('stores a summary that never follows the work, warns over the limit, and refuses 小紅書', async () => {
    const { s } = await start();
    const work = await s.client.works.create({ title: 'T', markdown: '# T\n\n很長的正文。\n' });
    const before = await s.client.variants.get(work.id, 'wechat_mp');
    expect(before).toMatchObject({ summary: null, summary_max_chars: 120, field_marks: {} });
    const long = '摘'.repeat(130);
    const v = await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: 0,
      summary: long,
    });
    expect(v).toMatchObject({ summary: long, field_marks: { summary: 'user' } });
    expect(v.warnings).toContainEqual(
      expect.objectContaining({
        code: 'summary_too_long',
        field: 'summary',
        limit: 120,
        actual: 130,
      }),
    );
    const history = await s.client.variants.revisions(work.id, 'wechat_mp');
    expect(history.items[0]?.overrides).toMatchObject({
      summary: long,
      field_marks: { summary: 'user' },
    });
    const cleared = await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: 1,
      summary: null,
    });
    expect(cleared).toMatchObject({ summary: null, field_marks: {} });
    const xhs = await apiError(
      s.client.variants.patch(work.id, 'xiaohongshu', { base_revision: 0, summary: 'x' }),
    );
    expect(xhs.status).toBe(400);
    expect((await s.client.variants.get(work.id, 'douyin')).summary_max_chars).toBe(1000);
    expect((await s.client.variants.get(work.id, 'xiaohongshu')).summary_max_chars).toBeNull();
  });

  it('keeps cover crop boxes, a 1:1 one for 公眾號', async () => {
    const { s } = await start();
    const { work, big } = await article(s);
    const crop = cropAround(1200, 800, 2.35);
    const square = cropAround(1200, 800, 1);
    const v = await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: 0,
      cover: { asset_id: big.id, crop, crop_square: square },
    });
    expect(v.cover).toEqual({ asset_id: big.id, crop, crop_square: square });
    expect(v.field_marks).toEqual({ cover: 'user' });
    const outside = await apiError(
      s.client.variants.patch(work.id, 'wechat_mp', {
        base_revision: v.revision,
        cover: { asset_id: big.id, crop: { x: 0.8, y: 0, w: 0.5, h: 1 } },
      }),
    );
    expect(outside.status).toBe(400);

    // A ~3.35:1 master image defaults crop to the left 2.35:1 window and crop_square to the right 1:1 window.
    const master = (
      await s.client.assets.upload({
        filename: 'master.png',
        data: await pngBytes(1536, 459, '#225588'),
      })
    ).asset;
    const expected = defaultWechatMasterCrops(1536, 459);
    const patchedMaster = await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: v.revision,
      cover: { asset_id: master.id },
    });
    expect(patchedMaster.cover).toEqual({
      asset_id: master.id,
      crop: expected.crop,
      crop_square: expected.crop_square,
    });
  });
});

describe('從正文提取 (QC-138)', () => {
  it('fills empty and following fields field by field, each an ai revision, picking the largest picture', async () => {
    const { s, fake } = await start();
    const { work, big } = await article(s);
    fake.script(
      'openai',
      json({
        wechat_mp: {
          title: '京都紅葉提早的一年',
          summary: '今年紅葉比往年早，嵐山比較安靜。',
          tags: ['#京都', '紅葉', '京都', '旅行'],
        },
      }),
    );
    const { job, result } = await extract(s, work.id, 'wechat_mp');
    expect(job.status).toBe('succeeded');
    expect(job.task).toMatchObject({
      type: 'platform_extract',
      platform: 'wechat_mp',
      fields: ['title', 'summary', 'tags', 'cover'],
    });
    expect(result.before_revision).toBe(0);
    expect(result.fields.map((f) => [f.field, f.status, f.revision])).toEqual([
      ['title', 'written', 1],
      ['summary', 'written', 2],
      ['tags', 'written', 3],
      ['cover', 'written', 4],
    ]);
    expect(result.cover_choice).toMatchObject({ basis: 'largest', cover: { asset_id: big.id } });
    const v = await s.client.variants.get(work.id, 'wechat_mp');
    expect(v).toMatchObject({
      title: '京都紅葉提早的一年',
      summary: '今年紅葉比往年早，嵐山比較安靜。',
      tags: ['京都', '紅葉', '旅行'],
      cover: {
        asset_id: big.id,
        crop: cropAround(1200, 800, 2.35),
        crop_square: cropAround(1200, 800, 1),
      },
      field_marks: { title: 'ai', summary: 'ai', tags: 'ai', cover: 'ai' },
    });
    const history = await s.client.variants.revisions(work.id, 'wechat_mp');
    expect(history.items.map((r) => [r.source, r.ai_job_id])).toEqual(
      Array(4).fill(['ai', job.id]),
    );
    // Each field went out as it was written.
    const events = s.feed.since(0).filter((e) => e.action === 'work.variant_changed');
    expect(events.map((e) => e.data['fields'])).toEqual([
      ['title'],
      ['summary'],
      ['tags'],
      ['cover'],
    ]);
    const progress = s.feed
      .since(0)
      .filter((e) => e.action === 'ai_job.progress' && e.entity_id === job.id);
    expect(progress.length).toBeGreaterThanOrEqual(5);
    // One call for every text field (no AI for the cover), each within its limit.
    const calls = fake.for('openai');
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0]?.body)).toContain('上限 32 字');
    expect(JSON.stringify(calls[0]?.body)).toContain('上限 120 字');
  });

  it('stops extraction when the source changes during a model call, keeping earlier fields', async () => {
    const { s, fake } = await start();
    const { work } = await article(s);
    fake.script(
      'openai',
      json({ title: '已寫入的標題' }),
      { ...json({ summary: '舊稿摘要' }), delayMs: 800 },
      json({ tags: ['舊稿'] }),
    );
    const { job } = await s.client.ai.extract(work.id, {
      platform: 'wechat_mp',
      provider: 'openai',
    });
    await vi.waitFor(() => {
      expect(fake.for('openai')).toHaveLength(2);
    });
    await s.client.works.patch(work.id, {
      base_revision: work.current_revision_id,
      markdown: work.markdown.replace('紅葉提早', '紅葉延後'),
    });
    await s.ai.drain();
    expect(await s.client.variants.get(work.id, 'wechat_mp')).toMatchObject({
      revision: 1,
      title: '已寫入的標題',
      summary: null,
      field_marks: { title: 'ai' },
      cover_source: 'work',
    });
    expect((await s.client.variants.revisions(work.id, 'wechat_mp')).items).toMatchObject([
      { source: 'ai', ai_job_id: job.id },
    ]);
    const done = await s.client.ai.job(job.id);
    const result = ExtractPublishDataResultSchema.parse(done.result?.json);
    expect(result.fields.map((f) => [f.field, f.status, f.reason])).toEqual([
      ['title', 'written', null],
      ['summary', 'skipped', 'user_edited'],
      ['tags', 'skipped', 'user_edited'],
      ['cover', 'skipped', 'user_edited'],
    ]);
    expect(result.cover_choice).toBeNull();
    expect(fake.for('openai')).toHaveLength(2);
  });

  it('discards a successful model reply delivered after cancellation', async () => {
    const { s, fake } = await start();
    const { work } = await article(s);
    fake.script('openai', { ...json({ title: '取消後才到的標題' }), delayMs: 800 });
    // Simulate a transport that cannot abort a request already in flight.
    const generate = s.ai.generateText.bind(s.ai);
    vi.spyOn(s.ai, 'generateText').mockImplementationOnce((provider, request, key, url) =>
      generate(provider, { ...request, signal: new AbortController().signal }, key, url),
    );
    const { job } = await s.client.ai.extract(work.id, {
      platform: 'wechat_mp',
      provider: 'openai',
    });
    await vi.waitFor(() => {
      expect(fake.for('openai')).toHaveLength(1);
    });
    await s.client.ai.cancel(job.id);
    await s.ai.drain();
    expect((await s.client.ai.job(job.id)).status).toBe('cancelled');
    await expect(s.client.variants.revisions(work.id, 'wechat_mp')).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
    });
    expect(fake.for('openai')).toHaveLength(1);
  });

  it.each(['edit', 'cancel'])(
    'does not commit a cover after %s during media resolution',
    async (action) => {
      const { s, fake } = await start();
      const { work } = await article(s);
      const write = s.variants.writeAi.bind(s.variants);
      // Interrupt the real write at its first await, after cover selection.
      const writing = vi.spyOn(s.variants, 'writeAi').mockImplementationOnce((...args) => {
        const pending = write(...args);
        if (action === 'cancel') s.ai.cancel(args[4]);
        else s.works.patch(work.id, { baseRevision: work.current_revision_id, title: '京都冬天' });
        return pending;
      });
      const { job } = await s.client.ai.extract(work.id, {
        platform: 'wechat_mp',
        provider: 'openai',
        fields: ['cover'],
      });
      await s.ai.drain();
      expect(writing).toHaveBeenCalledOnce();
      const done = await s.client.ai.job(job.id);
      if (action === 'cancel') expect(done.status).toBe('cancelled');
      else {
        const result = ExtractPublishDataResultSchema.parse(done.result?.json);
        expect(result.cover_choice).toBeNull();
        expect(result.fields).toMatchObject([
          { field: 'cover', status: 'skipped', reason: 'user_edited' },
        ]);
      }
      expect(await s.client.variants.get(work.id, 'wechat_mp')).toMatchObject({
        revision: 0,
        field_marks: {},
        cover_source: 'work',
      });
      await expect(s.client.variants.revisions(work.id, 'wechat_mp')).rejects.toMatchObject({
        status: 404,
        code: 'not_found',
      });
      expect(fake.seen).toHaveLength(0);
    },
  );

  it('never overwrites what the user changed, fills again what it wrote', async () => {
    const { s, fake } = await start();
    const { work } = await article(s);
    await s.client.variants.patch(work.id, 'douyin', { base_revision: 0, tags: ['我的標籤'] });
    fake.script('openai', json({ title: '第一版標題' }), json({ summary: '第一版描述' }));
    const first = await extract(s, work.id, 'douyin');
    expect(first.result.fields.map((f) => [f.field, f.status, f.reason])).toEqual([
      ['title', 'written', null],
      ['summary', 'written', null],
      ['tags', 'skipped', 'user_edited'],
      ['cover', 'written', null],
    ]);
    expect((await s.client.variants.get(work.id, 'douyin')).tags).toEqual(['我的標籤']);
    // The user edits the title; a second extraction rewrites only what AI wrote.
    const now = await s.client.variants.get(work.id, 'douyin');
    await s.client.variants.patch(work.id, 'douyin', {
      base_revision: now.revision,
      title: '我改的標題',
    });
    fake.script('openai', json({ summary: '第二版描述' }));
    const second = await extract(s, work.id, 'douyin');
    expect(second.result.fields.map((f) => [f.field, f.status, f.reason])).toEqual([
      ['title', 'skipped', 'user_edited'],
      ['summary', 'written', null],
      ['tags', 'skipped', 'user_edited'],
      ['cover', 'unchanged', 'same'],
    ]);
    const v = await s.client.variants.get(work.id, 'douyin');
    expect(v).toMatchObject({
      title: '我改的標題',
      summary: '第二版描述',
      field_marks: { title: 'user', summary: 'ai', tags: 'user', cover: 'ai' },
    });
    expect(fake.for('openai')).toHaveLength(3);
  });

  it('undoes the whole run, or one field, as new revisions; a stale base is 409', async () => {
    const { s, fake } = await start();
    const { work } = await article(s);
    fake.script(
      'openai',
      json({ title: 'AI 標題' }),
      json({ summary: 'AI 摘要' }),
      json({ tags: ['京都'] }),
    );
    const { result } = await extract(s, work.id, 'wechat_mp');
    const after = await s.client.variants.get(work.id, 'wechat_mp');
    // One field: the summary only.
    const one = await s.client.variants.revert(work.id, 'wechat_mp', {
      base_revision: after.revision,
      to_revision: result.before_revision,
      fields: ['summary'],
    });
    expect(one).toMatchObject({
      summary: null,
      title: 'AI 標題',
      field_marks: { title: 'ai', tags: 'ai', cover: 'ai' },
    });
    expect(one.field_marks.summary).toBeUndefined();
    const stale = await apiError(
      s.client.variants.revert(work.id, 'wechat_mp', {
        base_revision: after.revision,
        to_revision: 0,
      }),
    );
    expect(stale.status).toBe(409);
    // The whole run.
    const all = await s.client.variants.revert(work.id, 'wechat_mp', {
      base_revision: one.revision,
      to_revision: result.before_revision,
    });
    expect(all).toMatchObject({
      title: work.title,
      title_source: 'work',
      summary: null,
      cover_source: 'work',
      field_marks: {},
    });
    expect(all.revision).toBe(one.revision + 1);
    const missing = await apiError(
      s.client.variants.revert(work.id, 'wechat_mp', {
        base_revision: all.revision,
        to_revision: 99,
      }),
    );
    expect(missing.status).toBe(404);
  });

  it('keeps what was written when a field fails; that field is extracted again alone', async () => {
    const { s, fake } = await start();
    const { work } = await article(s);
    fake.script(
      'openai',
      json({ wechat_channels: { title: '京都的紅葉季', summary: '', tags: ['京都'] } }),
      fail('openai', 400, 'bad request'),
    );
    const { job, result } = await extract(s, work.id, 'wechat_channels');
    expect(job.status).toBe('succeeded');
    expect(result.fields.map((f) => [f.field, f.status, f.error_code])).toEqual([
      ['title', 'written', null],
      ['summary', 'failed', 'bad_request'],
      ['tags', 'written', null],
      ['cover', 'written', null],
    ]);
    fake.script('openai', json({ summary: '補上的描述' }));
    const retry = await extract(s, work.id, 'wechat_channels', ['summary']);
    expect(retry.result.fields.map((f) => [f.field, f.status])).toEqual([['summary', 'written']]);
    expect((await s.client.variants.get(work.id, 'wechat_channels')).summary).toBe('補上的描述');
  });

  it('says when there is no picture for a cover; 小紅書 has no 摘要', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({
      title: '純文字',
      markdown: '# 純文字\n\n只有字。\n',
    });
    fake.script('openai', json({ title: '純文字的標題' }), json({ tags: ['文字'] }));
    const { result } = await extract(s, work.id, 'xiaohongshu');
    expect(result.fields.map((f) => [f.field, f.status, f.reason])).toEqual([
      ['title', 'written', null],
      ['tags', 'written', null],
      ['cover', 'unchanged', 'no_image'],
    ]);
    expect(result.cover_choice).toBeNull();
  });

  it.each([
    [0.6, 0.3],
    [1, 0.5],
    [5, 1],
  ])('takes the default frame of a %d s video at %d s', async (duration, at) => {
    const { s } = await start();
    const { asset } = await s.client.assets.upload({ filename: 'v.mp4', data: mp4Bytes(4096) });
    s.db.prepare('UPDATE assets SET duration = ? WHERE id = ?').run(duration, asset.id);
    const work = await s.client.works.create({ title: '影片', type: 'video', description: '短。' });
    await s.client.workAssets.link(work.id, { asset_id: asset.id, role: 'video' });
    const { result } = await extract(s, work.id, 'douyin', ['cover']);
    expect(result.cover_choice).toEqual({ cover: { time_seconds: at }, basis: 'video_frame' });
  });

  it('uses a video frame for a video work, and the first image for an image post', async () => {
    const { s, fake } = await start();
    const video = await s.client.works.create({
      title: '影片',
      type: 'video',
      description: '一段影片。',
    });
    fake.script(
      'openai',
      json({ title: '影片標題' }),
      json({ summary: '影片描述' }),
      json({ tags: ['影片'] }),
    );
    const v = await extract(s, video.id, 'douyin');
    expect(v.result.cover_choice).toEqual({ cover: { time_seconds: 1 }, basis: 'video_frame' });
    expect((await s.client.variants.get(video.id, 'douyin')).cover).toEqual({ time_seconds: 1 });

    const post = await s.client.works.create({
      title: '貼圖',
      type: 'image',
      description: '三張圖。',
    });
    const first = (
      await s.client.assets.upload({ filename: '1.png', data: await pngBytes(300, 400, '#111111') })
    ).asset;
    const second = (
      await s.client.assets.upload({ filename: '2.png', data: await pngBytes(900, 900, '#222222') })
    ).asset;
    await s.client.workAssets.link(post.id, { asset_id: first.id, role: 'body' });
    await s.client.workAssets.link(post.id, { asset_id: second.id, role: 'body' });
    fake.script('openai', json({ title: '貼圖標題' }), json({ tags: ['貼圖'] }));
    const p = await extract(s, post.id, 'xiaohongshu');
    expect(p.result.cover_choice).toMatchObject({
      basis: 'first_image',
      cover: { asset_id: first.id },
    });
    expect(p.result.fields.find((f) => f.field === 'cover')).toMatchObject({
      status: 'unchanged',
      reason: 'same',
    });
  });

  it('is the owner’s alone, like every AI route', async () => {
    const { s } = await start();
    const work = await s.client.works.create({ title: 'T', markdown: '# T\n' });
    const agent = s.tokens.create({ name: 'agent', scopes: ['read', 'write'] });
    const res = await fetch(`${s.baseUrl}/api/v1/works/${work.id}/ai/extract`, {
      method: 'POST',
      headers: { authorization: `Bearer ${agent.secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({ platform: 'douyin', provider: 'openai' }),
    });
    expect(res.status).toBe(403);
  });
});

describe('套用到其他平台 (QC-138)', () => {
  it('fits each field to the target, reports what it changed, and a stale target alone', async () => {
    const { s } = await start();
    const { work, big } = await article(s);
    const from = await s.client.variants.patch(work.id, 'xiaohongshu', {
      base_revision: 0,
      title: '這是一個超過視頻號十六字短標題上限的標題',
      tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
      cover: { asset_id: big.id, crop: cropAround(1200, 800, 3 / 4, 0.3, 0.5) },
    });
    expect(from.revision).toBe(1);
    await s.client.variants.patch(work.id, 'douyin', { base_revision: 0, title: '抖音自己的' });
    const res = await s.client.variants.apply(work.id, {
      from: 'xiaohongshu',
      fields: ['title', 'tags', 'cover', 'summary'],
      targets: [
        { platform: 'douyin', base_revision: 1 },
        { platform: 'wechat_channels', base_revision: 0 },
        { platform: 'wechat_mp', base_revision: 5 },
      ],
    });
    const [douyin, channels, wechat] = res.items;
    expect(douyin?.fields.map((f) => [f.field, f.result, f.reason])).toEqual([
      ['title', 'applied', null],
      ['tags', 'adjusted', 'tags_trimmed'],
      ['cover', 'adjusted', 'cover_recropped'],
      ['summary', 'skipped', 'source_empty'],
    ]);
    expect(douyin?.variant).toMatchObject({
      tags: ['a', 'b', 'c', 'd', 'e'],
      field_marks: { title: 'user', tags: 'user', cover: 'user' },
    });
    expect(channels?.fields[0]).toEqual({
      field: 'title',
      result: 'skipped',
      reason: 'title_too_long',
    });
    expect(channels?.variant?.title).toBe(work.title);
    expect(wechat).toMatchObject({ error: 'revision_conflict', variant: null });
    // The same function the App previews with.
    const local = adaptToPlatform(
      'tags',
      {
        title: '',
        summary: null,
        tags: ['a', 'b', 'c', 'd', 'e', 'f'],
        cover: null,
        coverSize: null,
      },
      'douyin',
    );
    expect(local.value).toEqual(['a', 'b', 'c', 'd', 'e']);
    // Undo one platform's apply.
    const undone = await s.client.variants.revert(work.id, 'douyin', {
      base_revision: douyin?.variant?.revision ?? 0,
      to_revision: douyin?.before_revision ?? 0,
    });
    expect(undone).toMatchObject({ title: '抖音自己的', tags_source: 'work' });
  });
});

describe('migration 0028 rollback', () => {
  it('drops the summary, marks and job columns only, and re-applies', () => {
    const home = makeTempHome();
    dirs.push(home);
    const upTo = migrations.filter((m) => m.id <= '0028');
    const db = openDatabase(path.join(home, 'db.sqlite'), upTo);
    try {
      db.exec(VARIANT_SUMMARY_MARKS_ROLLBACK_SQL);
      const cols = (t: string) =>
        db
          .prepare<[], { name: string }>(`PRAGMA table_info(${t})`)
          .all()
          .map((c) => c.name);
      expect(cols('platform_variants')).not.toContain('summary_override');
      expect(cols('platform_variants')).not.toContain('field_marks');
      expect(cols('platform_variant_revisions')).not.toContain('ai_job_id');
      expect(cols('platform_variants')).toContain('layout_theme');
      expect(runMigrations(db, upTo)).toEqual(['0028']);
      expect(cols('platform_variant_revisions')).toContain('summary_override');
    } finally {
      db.close();
    }
  });
});
