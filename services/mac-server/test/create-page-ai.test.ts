import { AI_NOTICE_VERSION, RewriteResultSchema } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeAiServer, ok, streamed } from './fake-ai.js';
import { FakeGeminiVideo } from './fake-gemini-video.js';
import { mp4Bytes } from './fixtures.js';
import { startTestServer, type TestServer } from './helpers.js';

/** QC-268: what the create page asks of the AI. Fake AI; temp home. */

const servers: TestServer[] = [];
const fakes: { stop: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const f of fakes.splice(0)) await f.stop();
});

async function start() {
  const fake = new FakeAiServer();
  const video = new FakeGeminiVideo();
  await fake.start();
  await video.start();
  fakes.push(fake, video);
  const s = await startTestServer({
    ai: {
      baseUrls: { ...fake.baseUrls(), gemini: video.baseUrl() },
      retryBaseMs: 10,
      pollMs: 10,
      timeoutMs: 5000,
      video: { pollMs: 10, processingTimeoutMs: 2000 },
    },
  });
  servers.push(s);
  for (const provider of ['openai', 'gemini'] as const) {
    await s.client.ai.setKey(provider, `fake-${provider}-0123456789abcdef`);
    await s.client.ai.consent(provider, AI_NOTICE_VERSION);
  }
  return { s, fake, video };
}

const json = (value: unknown) => ok('openai', JSON.stringify(value));
const prompt = (fake: FakeAiServer, n = 0) => String(fake.for('openai')[n]?.body['input']);

async function rewritten(s: TestServer, jobId: string) {
  await s.ai.drain();
  const job = await s.client.ai.job(jobId);
  expect([job.status, job.error]).toEqual(['succeeded', null]);
  return { job, result: RewriteResultSchema.parse(job.result?.json) };
}

async function videoWork(s: TestServer, description = '清晨的竹林，人少光也好。') {
  const { asset } = await s.client.assets.upload({ filename: 'v.mp4', data: mp4Bytes(64 * 1024) });
  s.db.prepare('UPDATE assets SET duration = 600 WHERE id = ?').run(asset.id);
  const work = await s.client.works.create({
    title: '竹林',
    type: 'video',
    description,
  });
  await s.client.workAssets.link(work.id, { asset_id: asset.id, role: 'video' });
  return { work: await s.client.works.get(work.id), asset };
}

describe('接著往下寫', () => {
  it('adds only what is new after the end, to be accepted like a rewrite', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({
      title: '阳台种番茄',
      markdown: '# 阳台\n\n今年在阳台种了四棵番茄。\n',
    });
    // The model repeats the last line before going on.
    fake.script(
      'openai',
      ok('openai', '今年在阳台种了四棵番茄。\n\n到了六月，第一批果子开始变红。'),
    );
    const { job: queued } = await s.client.ai.rewrite(work.id, {
      mode: 'continue',
      target_chars: 300,
      instruction: '写到收成',
      provider: 'openai',
    });
    const { job, result } = await rewritten(s, queued.id);
    expect(job.task).toMatchObject({ mode: 'custom', continues: true, target_chars: 300 });
    expect(result.text).toBe('\n到了六月，第一批果子开始变红。\n');
    expect(result.range).toEqual({ start: work.markdown.length, end: work.markdown.length });
    expect(result.full_markdown).toBe(
      '# 阳台\n\n今年在阳台种了四棵番茄。\n\n到了六月，第一批果子开始变红。\n',
    );
    expect(prompt(fake)).toContain('約 300 字');
    expect(prompt(fake)).toContain('写到收成');
    expect(String(fake.for('openai')[0]?.body['instructions'])).toContain('简体');
    // Nothing is written until the user takes it.
    expect((await s.client.works.get(work.id)).markdown).toBe(work.markdown);
    const taken = await s.client.ai.accept(work.id, queued.id, { markdown: result.full_markdown });
    expect(taken.markdown).toBe(result.full_markdown);
  });

  it('fails when nothing new came back, and needs some text to go on from', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({
      title: '短',
      markdown: '今年在陽台種了四棵番茄。\n',
    });
    fake.script('openai', ok('openai', '今年在陽台種了四棵番茄。'));
    const { job } = await s.client.ai.rewrite(work.id, { mode: 'continue', provider: 'openai' });
    await s.ai.drain();
    expect(await s.client.ai.job(job.id)).toMatchObject({
      status: 'failed',
      error_code: 'nothing_to_add',
    });
    const blank = await s.client.works.create({ title: '空', markdown: '' });
    await expect(
      s.client.ai.rewrite(blank.id, { mode: 'continue', provider: 'openai' }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('what real runs got wrong', () => {
  it('keeps the credit of the music as it is when the description is reworked', async () => {
    const { s, fake } = await start();
    const credit = '配樂："Song" by Somebody，Licensed under CC BY 4.0';
    const { work } = await videoWork(s, `清晨的竹林，人少光也好。\n\n${credit}`);
    fake.script('openai', json({ work: { description: '清晨先去竹林，人少。' } }));
    const { job } = await s.client.ai.extract(work.id, {
      platform: 'douyin',
      targets: [],
      work_fields: ['description'],
      base_revision: work.current_revision_id,
      instruction: 'shorten',
      target_chars: 60,
      provider: 'openai',
    });
    await s.ai.drain();
    expect((await s.client.ai.job(job.id)).status).toBe('succeeded');
    expect((await s.client.works.get(work.id)).description).toBe(
      `清晨先去竹林，人少。\n\n${credit}`,
    );
    // 60 in all, the credit's own 46 and the blank line included.
    expect(prompt(fake)).toContain('上限 12 字');
    expect(prompt(fake).split('<素材>')[0]).not.toContain('Somebody');
  });

  it('goes on in the language of the text, whatever its picture captions are in', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({
      title: '介绍',
      markdown:
        '# 種番茄\n\n這個陽台種了番茄。\n\n![从左边数过来的四棵番茄，叶子还没长开，土刚浇过水](assets/a.jpg)\n',
    });
    fake.script('openai', ok('openai', '六月開始變紅。'));
    const { job } = await s.client.ai.rewrite(work.id, { mode: 'continue', provider: 'openai' });
    await rewritten(s, job.id);
    expect(job.task).toMatchObject({ language: 'zh-Hant' });
  });

  it('waits and asks again when the provider has no room, and then says so', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown: '種了四棵番茄。\n' });
    const busy = { status: 503, json: { error: { message: 'overloaded' } } };
    const ask = async () => {
      const { job } = await s.client.ai.extract(work.id, {
        platform: 'douyin',
        fields: ['title'],
        provider: 'openai',
      });
      await s.ai.drain();
      return (await s.client.ai.job(job.id)).result?.json;
    };
    fake.script('openai', busy, json({ douyin: { title: '四棵番茄過夏天' } }));
    expect(await ask()).toMatchObject({ fields: [{ status: 'written' }], calls: 1 });
    fake.script('openai', busy, busy, busy);
    expect(await ask()).toMatchObject({
      fields: [{ status: 'failed', error_code: 'provider_unavailable' }],
    });
    expect(fake.for('openai')).toHaveLength(5);
  });
});

describe('drafts and what they cost', () => {
  it('takes a length, and says the most it costs before anything is sent', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '陽台種番茄', markdown: '' });
    const body = { mode: 'draft' as const, provider: 'openai' as const, target_chars: 800 };
    const short = await s.client.ai.estimateRewrite(work.id, body);
    const long = await s.client.ai.estimateRewrite(work.id, { ...body, target_chars: 5000 });
    expect(short.estimate.max_cost_usd ?? 0).toBeGreaterThan(0);
    expect(long.estimate.max_cost_usd ?? 0).toBeGreaterThan(short.estimate.max_cost_usd ?? 0);
    expect(short.budget.month).toMatch(/^\d{4}-\d{2}$/);
    expect(fake.seen).toHaveLength(0);

    fake.script('openai', ok('openai', '今年在陽台種了番茄。'));
    const { job: queued } = await s.client.ai.rewrite(work.id, body);
    // The estimate is the job's own.
    expect(queued.estimate).toEqual(short.estimate);
    const { result } = await rewritten(s, queued.id);
    expect(result.draft?.status).toBe('written');
    expect(prompt(fake)).toContain('約 800 字');
    // The same checks as the run itself.
    await expect(s.client.ai.estimateRewrite(work.id, body)).rejects.toMatchObject({
      code: 'draft_needs_empty_work',
    });
  });

  it('a resend with the same key neither sends nor charges again', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown: '種了四棵番茄。\n' });
    fake.script(
      'openai',
      ok('openai', '六月開始變紅。'),
      // The check of what was written.
      json({ items: [] }),
      json({ work: { title: '四棵番茄' } }),
    );
    const go = () =>
      s.client.ai.rewrite(
        work.id,
        { mode: 'continue', provider: 'openai' },
        { idempotencyKey: 'create-page-continue-01' },
      );
    const first = await go();
    await s.ai.drain();
    expect((await go()).job.id).toBe(first.job.id);
    const title = () =>
      s.client.ai.extract(
        work.id,
        {
          platform: 'douyin',
          targets: [],
          work_fields: ['title'],
          base_revision: work.current_revision_id,
          instruction: 'optimize',
          provider: 'openai',
        },
        { idempotencyKey: 'create-page-title-0001' },
      );
    const wrote = await title();
    await s.ai.drain();
    // The title moved the work on; the resend is still the same job, not a conflict.
    expect((await title()).job.id).toBe(wrote.job.id);
    expect(fake.seen).toHaveLength(3);
  });
});

describe('the title of an article', () => {
  it('is optimized, shortened to a length or replaced, and restored', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({
      title: '我在陽台上種番茄的完整經過與心得',
      markdown: '種了四棵番茄。\n',
    });
    let base = work.current_revision_id;
    const ask = async (title: string, extra: object) => {
      fake.script('openai', json({ work: { title } }));
      const { job } = await s.client.ai.extract(work.id, {
        platform: 'wechat_mp',
        targets: [],
        work_fields: ['title'],
        base_revision: base,
        provider: 'openai',
        ...extra,
      });
      await s.ai.drain();
      const now = await s.client.works.get(work.id);
      base = now.current_revision_id;
      expect((await s.client.ai.job(job.id)).result?.json).toMatchObject({
        work_fields: [{ field: 'title', status: 'written', revision_id: base }],
        fields: [],
      });
      expect(now.markdown).toBe(work.markdown);
      return now.title;
    };
    expect(await ask('陽台四棵番茄的種植心得', { instruction: 'optimize' })).toBe(
      '陽台四棵番茄的種植心得',
    );
    expect(await ask('陽台種番茄', { instruction: 'shorten', target_chars: 8 })).toBe('陽台種番茄');
    expect(await ask('四棵番茄過夏天', { another: true })).toBe('四棵番茄過夏天');
    const back = await s.client.works.restore(work.id, work.current_revision_id, {
      base_revision: base,
    });
    expect(back.title).toBe(work.title);
  });
});

describe('AI 挑一格', () => {
  it('gives the moments of the analysis, free, and says when there is none', async () => {
    const { s, fake, video } = await start();
    const { work, asset } = await videoWork(s);
    expect(await s.client.ai.coverFrames(work.id)).toEqual({
      asset_id: asset.id,
      analyzed: false,
      items: [],
    });
    await s.client.ai.analyzeVideo(asset.id);
    await s.ai.drain();
    const sent = [fake.seen.length, video.generates.length];
    const frames = await s.client.ai.coverFrames(work.id);
    expect(frames.analyzed).toBe(true);
    expect(frames.items[0]?.time_seconds).toBeGreaterThanOrEqual(0);
    expect([fake.seen.length, video.generates.length]).toEqual(sent);
    expect((await s.client.works.get(work.id)).current_revision_id).toBe(work.current_revision_id);
    const text = await s.client.works.create({ title: '文章', markdown: '字\n' });
    expect((await s.client.ai.coverFrames(text.id)).asset_id).toBeNull();
  });
});

describe('several fields asked for in the conversation', () => {
  async function say(s: TestServer, workId: string, text: string) {
    const work = await s.client.works.get(workId);
    const sent = await s.client.conversation.send(workId, {
      text,
      target: { kind: 'body', scope: 'full' },
      base_revision: work.current_revision_id,
      idempotency_key: `create-page-${text.length.toString()}-chat`,
      provider: 'openai',
      interface_language: 'zh-Hant',
    });
    await s.ai.drain();
    const page = await s.client.conversation.list(workId);
    return page.items.find((m) => m.id === sent.assistant.id);
  }

  it('writes just those, on a video work too, and says which and which not', async () => {
    const { s, fake } = await start();
    const { work } = await videoWork(s);
    await s.client.variants.patch(work.id, 'douyin', { base_revision: 0, summary: '我自己寫的' });
    fake.script(
      'openai',
      json({ change_now: 'yes' }),
      streamed('openai', {
        chunks: [],
        toolName: 'fill_platforms',
        tool: {
          targets: [
            { platform: 'wechat_channels', fields: ['title'] },
            { platform: 'douyin', fields: ['summary', 'tags'] },
          ],
          work_fields: ['title'],
          only_empty: false,
          title_only: false,
        },
      }),
      json({ wechat_channels: { title: '清晨先看竹林' }, douyin: { tags: ['竹林'] } }),
    );
    const reply = await say(s, work.id, '視頻號標題、抖音描述和標籤、作品標題一起寫');
    expect(reply).toMatchObject({
      status: 'done',
      result: {
        kind: 'extract',
        restorable: true,
        platforms: ['wechat_channels', 'douyin'],
        work_fields: [{ field: 'title', status: 'skipped', reason: 'user_edited' }],
      },
    });
    expect(reply?.text).toBe('已填好視頻號標題、抖音標籤。你改過的作品標題、抖音描述沒有動');
    expect((await s.client.works.get(work.id)).title).toBe('竹林');
    expect(await s.client.variants.get(work.id, 'douyin')).toMatchObject({
      title_source: 'work',
      summary: '我自己寫的',
      tags: ['竹林'],
    });
    expect((await s.client.variants.get(work.id, 'wechat_channels')).summary).toBeNull();
  });

  it('writes text the author chose as it is, shortened only past the limit', async () => {
    const { s, fake } = await start();
    const { work } = await videoWork(s);
    await s.client.variants.patch(work.id, 'wechat_channels', { base_revision: 0, title: '我的' });
    const long = '清晨先去看竹林再去寺院這樣安排人會少很多';
    fake.script(
      'openai',
      streamed('openai', {
        chunks: [],
        toolName: 'fill_platforms',
        tool: {
          targets: [
            { platform: 'wechat_channels', fields: ['title'] },
            { platform: 'douyin', fields: ['title', 'summary'] },
          ],
          work_fields: [],
          given: [
            { platform: 'wechat_channels', field: 'title', text: long },
            { platform: 'douyin', field: 'title', text: '陽台外的竹林' },
          ],
          wish: '口氣輕鬆一點，提到早上六點',
          only_empty: false,
          title_only: false,
        },
      }),
      json({
        wechat_channels: { title: '清晨先看竹林人少' },
        douyin: { summary: '早上六點的竹林，沒什麼人，慢慢走。' },
      }),
    );
    const reply = await say(s, work.id, '用第 1 個當視頻號標題，第 2 個當抖音標題，描述輕鬆點');
    expect(reply?.text).toBe(
      '已填好視頻號標題、抖音標題、抖音描述。你給的文字超過上限，視頻號標題已縮短',
    );
    // Its own words, not another title; and no call spent on it.
    expect((await s.client.variants.get(work.id, 'douyin')).title).toBe('陽台外的竹林');
    expect((await s.client.variants.get(work.id, 'wechat_channels')).title).toBe(
      '清晨先看竹林人少',
    );
    expect(fake.for('openai')).toHaveLength(2);
    expect(prompt(fake, 1)).toContain('作者這次的要求：口氣輕鬆一點，提到早上六點');
    expect(prompt(fake, 1)).toContain(long);
    expect(prompt(fake, 1)).not.toContain('陽台外的竹林');
  });

  it('writes the work’s own description when that is what was named, restorably', async () => {
    const { s, fake } = await start();
    const { work } = await videoWork(s);
    fake.script(
      'openai',
      streamed('openai', {
        chunks: [],
        toolName: 'fill_platforms',
        tool: { targets: [], work_fields: ['description'], only_empty: false, title_only: false },
      }),
      json({ work: { description: '想拍竹林，清晨先去。' } }),
    );
    const reply = await say(s, work.id, '把作品描述重寫一次');
    expect(reply?.text).toBe('已填好作品描述');
    expect(reply?.result).toMatchObject({ before_work_revision: work.current_revision_id });
    const now = await s.client.works.get(work.id);
    expect(now).toMatchObject({ title: '竹林', description: '想拍竹林，清晨先去。' });
    const back = await s.client.works.restore(work.id, work.current_revision_id, {
      base_revision: now.current_revision_id,
    });
    expect(back.description).toBe('清晨的竹林，人少光也好。');
  });
});
