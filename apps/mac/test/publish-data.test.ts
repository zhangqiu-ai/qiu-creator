import { AI_NOTICE_VERSION, type VariantOverrideRevision } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fail, FakeAiServer, ok } from '../../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../../services/mac-server/test/fixtures.js';
import { startTestServer, type TestServer } from '../../../services/mac-server/test/helpers.js';
import { AiProviders } from '../src/renderer/ai-session.js';
import { asksFor, fillRows } from '../src/renderer/publish/fill-model.js';
import { ExtractSession } from '../src/renderer/publish/extract-session.js';
import {
  aiWriteOf,
  applyRows,
  completionOf,
  copyOf,
  frequentTags,
  gapsOf,
  moveCrop,
  overOf,
  resizeCrop,
  suggestionFits,
  type PublishValues,
} from '../src/renderer/publish/publish-model.js';

/**
 * QC-138 發布資料: completeness, the AI write a field's 撤銷 goes back from,
 * 套用到其他平台's rows, the crop helpers, and 「AI 從正文提取」 with 撤銷,
 * 重做 and 全部撤銷 against a real service. The AI is a local fake; nothing
 * leaves the machine; CREATORHUB_HOME is temporary.
 */

const values = (over: Partial<PublishValues> = {}): PublishValues => ({
  title: '京都秋天',
  summary: null,
  tags: [],
  cover: null,
  shown: null,
  coverUrl: null,
  ...over,
});

describe('複製發布欄位 (QC-283)', () => {
  it('copies the fields the platform shows, and only those', () => {
    const v = values({ summary: '賞楓路線', tags: ['京都'] });
    expect(copyOf('douyin', v).all).toBe('京都秋天\n\n賞楓路線\n\n#京都');
    // 小紅書 has no 描述 of its own…
    expect(copyOf('xiaohongshu', v)).toMatchObject({ summary: '', all: '京都秋天\n\n#京都' });
    // …but a 貼圖 shows the work's there.
    expect(copyOf('xiaohongshu', { ...v, description: '三天' }).summary).toBe('三天');
  });
});

describe('發布資料的完成度 (QC-138)', () => {
  it('counts the platform’s own fields; over a limit still counts as filled', () => {
    expect(completionOf('xiaohongshu', values())).toEqual({
      filled: 1,
      total: 3,
      missing: ['tags', 'cover'],
      over: false,
    });
    const full = values({
      summary: '摘要',
      tags: ['京都'],
      coverUrl: 'qc-asset://thumbnail/a',
      title: '標'.repeat(70),
    });
    expect(completionOf('wechat_mp', full)).toMatchObject({ filled: 4, total: 4, over: true });
    expect(overOf('wechat_mp', full)).toEqual({ title: true });
    expect(overOf('douyin', values({ tags: ['a', 'b', 'c', 'd', 'e', 'f'] }))).toEqual({
      tags: true,
    });
    // A blank 摘要 is not filled.
    expect(completionOf('douyin', values({ summary: '  ' })).missing).toContain('summary');
  });
});

describe('還差什麼 (QC-268)', () => {
  it('lists empty and over-limit fields in the form’s order, with how much is over', () => {
    expect(gapsOf('wechat_channels', values({ title: '字'.repeat(20), tags: ['京都'] }))).toEqual([
      { field: 'title', kind: 'over', by: 4 },
      { field: 'summary', kind: 'empty' },
      { field: 'cover', kind: 'empty' },
    ]);
    expect(gapsOf('douyin', values({ tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }))).toContainEqual({
      field: 'tags',
      kind: 'over',
      by: 2,
    });
  });
  it('has no 摘要 on 小紅書, and nothing at exactly the limit', () => {
    expect(
      gapsOf(
        'xiaohongshu',
        values({ title: '字'.repeat(20), tags: ['京都'], coverUrl: 'qc-asset://thumbnail/a' }),
      ),
    ).toEqual([]);
  });
  it('counts a video frame as a cover, like the service', () => {
    const frame = values({ shown: { time_seconds: 3 } });
    expect(completionOf('douyin', frame).missing).not.toContain('cover');
    expect(gapsOf('douyin', frame).map((g) => g.field)).toEqual(['summary', 'tags']);
  });
  it('measures one suggestion against every platform', () => {
    expect(suggestionFits('字'.repeat(21), 'title', ['douyin', 'wechat_channels'])).toEqual([
      { platform: 'douyin', count: 21, limit: 30, over: 0 },
      { platform: 'wechat_channels', count: 21, limit: 16, over: 5 },
    ]);
    expect(suggestionFits('字', 'summary', ['xiaohongshu'])[0]).toMatchObject({
      limit: null,
      over: 0,
    });
  });
});

describe('撤銷 finds the AI write of a field (QC-138)', () => {
  const rev = (
    revision: number,
    source: VariantOverrideRevision['source'],
    title: string | null,
    summary: string | null,
  ): VariantOverrideRevision => ({
    platform: 'wechat_mp',
    revision,
    source,
    ai_job_id: null,
    overrides: {
      title,
      cover: null,
      images: null,
      hidden_images: [],
      tags: null,
      body: null,
      layout_theme: null,
      summary,
      field_marks: {},
    },
    legacy: null,
    created_at: '2026-11-29T00:00:00.000Z',
  });

  it('is the newest revision that changed it, if AI made it', () => {
    // Newest first: r3 AI wrote the summary, r2 AI wrote the title, r1 the person typed a title.
    const history = [
      rev(3, 'ai', 'AI 標題', 'AI 摘要'),
      rev(2, 'ai', 'AI 標題', null),
      rev(1, 'override', '我的標題', null),
    ];
    expect(aiWriteOf(history, 'summary')).toBe(3);
    expect(aiWriteOf(history, 'title')).toBe(2);
    // Someone changed it after the AI did: nothing to undo.
    expect(aiWriteOf([rev(4, 'override', '又改了', 'AI 摘要'), ...history], 'title')).toBeNull();
    expect(aiWriteOf([rev(1, 'override', '我的', null)], 'title')).toBeNull();
  });
});

describe('套用到其他平台的預覽 (QC-138)', () => {
  const source = {
    title: '一人写作的周末流程：从选题到发布全记录',
    summary: '把周末写作拆成三段。',
    tags: ['写作', '公众号运营', '时间管理', '个人效率', '周末计划', '内容创作'],
    cover: { asset_id: 'a'.repeat(26), crop: { x: 0, y: 0, w: 0.3, h: 1 } },
    coverSize: { width: 1600, height: 900 },
  };
  it('ticks what fits, leaves out what does not, and points out the person’s own fields', () => {
    const rows = applyRows('title', source, [
      { platform: 'xiaohongshu', marks: { title: 'user' } },
      { platform: 'wechat_channels', marks: {} },
    ]);
    expect(rows.map((r) => [r.platform, r.checked, r.outcome.reason, r.replacesUser])).toEqual([
      ['xiaohongshu', true, null, true],
      ['wechat_channels', false, 'title_too_long', false],
    ]);
    const tags = applyRows('tags', source, [{ platform: 'douyin', marks: {} }]);
    expect(tags[0]).toMatchObject({
      checked: true,
      value: source.tags.slice(0, 5),
      outcome: { result: 'adjusted', reason: 'tags_trimmed' },
    });
    expect(applyRows('summary', source, [{ platform: 'xiaohongshu', marks: {} }])[0]).toMatchObject(
      { checked: false, outcome: { reason: 'no_summary' } },
    );
  });

  it('re-crops a cover around the source crop and says when it hits an edge', () => {
    const [xhs] = applyRows('cover', source, [{ platform: 'xiaohongshu', marks: {} }]);
    // 3:4 around a box at the left edge: it cannot stay centred there.
    expect(xhs?.outcome.reason).toBe('cover_recropped');
    expect(xhs?.edge).toBe(true);
    const centred = { ...source, cover: { asset_id: 'a'.repeat(26) } };
    const [mp] = applyRows('cover', centred, [{ platform: 'wechat_mp', marks: {} }]);
    expect(mp?.edge).toBe(false);
    expect(mp?.value).toHaveProperty('crop');
    expect(mp?.value).toHaveProperty('crop_square');
  });
});

describe('項目常用與裁切框 (QC-138)', () => {
  it('lists the project’s tags by use, without the work’s own or chosen ones', () => {
    const works = [
      { id: 'self', tags: ['京都'] },
      { id: 'a', tags: ['京都', '紅葉'] },
      { id: 'b', tags: ['紅葉', '散步'] },
      { id: 'c', tags: ['散步', '紅葉'] },
    ];
    expect(frequentTags(works, ['散步'], 'self')).toEqual(['紅葉', '京都']);
  });

  it('moves and resizes a crop inside the picture, keeping its ratio', () => {
    const crop = { x: 0.6, y: 0.1, w: 0.3, h: 0.5 };
    expect(moveCrop(crop, 0.5, -0.5)).toEqual({ x: 0.7, y: 0, w: 0.3, h: 0.5 });
    // A 1600 × 900 picture, a 3:4 box: h = w × (16 / 9) / 0.75.
    const r = resizeCrop(
      { x: 0, y: 0, w: 0.2, h: 0.4741 },
      0.1,
      { width: 1600, height: 900 },
      0.75,
    );
    expect(r.w).toBeCloseTo(0.3, 4);
    expect(r.h).toBeCloseTo((0.3 * (16 / 9)) / 0.75, 3);
    // Never past the picture's bottom.
    expect(resizeCrop(r, 1, { width: 1600, height: 900 }, 0.75).h).toBeLessThanOrEqual(1);
  });
});

// ---- 「AI 從正文提取」 against a real service -------------------------------------------

const servers: TestServer[] = [];
const fakes: FakeAiServer[] = [];
const sessions: ExtractSession[] = [];
afterEach(async () => {
  for (const x of sessions.splice(0)) x.dispose();
  for (const s of servers.splice(0)) await s.close();
  for (const f of fakes.splice(0)) await f.stop();
});

const json = (value: unknown) => ok('openai', JSON.stringify(value), 'gpt-5.5');

async function start() {
  const fake = new FakeAiServer();
  await fake.start();
  fakes.push(fake);
  const s = await startTestServer({
    ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10, timeoutMs: 2000 },
  });
  servers.push(s);
  await s.client.ai.setKey('openai', 'sk-proj-fake-publish-0123456789');
  await s.client.ai.consent('openai', AI_NOTICE_VERSION);
  const work = await s.client.works.create({
    title: '京都秋天',
    markdown: '# 京都秋天\n\n紅葉提早。\n',
  });
  const big = (
    await s.client.assets.upload({ filename: 'b.png', data: await pngBytes(1200, 800, '#00aa00') })
  ).asset;
  const src = (await s.client.works.attachMedia(work.id, big.id)).src;
  const fresh = await s.client.works.get(work.id);
  await s.client.works.patch(work.id, {
    base_revision: fresh.current_revision_id,
    markdown: `# 京都秋天\n\n紅葉提早。\n\n![](${src})\n`,
  });
  const extract = new ExtractSession(s.client, work.id, new AiProviders(s.client), 10);
  sessions.push(extract);
  /** Run the queued job, then tell the session (as the SSE event would). */
  const run = async () => {
    await s.ai.drain();
    const id = extract.snapshot.jobId;
    if (id !== null) await extract.jobChanged(id);
  };
  const view = () => s.client.variants.get(work.id, 'wechat_mp');
  return { s, fake, work, extract, run, view };
}

describe('ExtractSession (QC-138)', () => {
  it('fills every field, then 撤銷 one, 重做 it, and 全部撤銷', async () => {
    const { fake, extract, run, view } = await start();
    fake.script(
      'openai',
      json({ title: '京都紅葉提早了' }),
      json({ summary: '今年京都的紅葉比往年早一週。' }),
      json({ tags: ['京都', '紅葉'] }),
    );
    await extract.load();
    expect(extract.snapshot.block).toBeNull();
    await extract.start('wechat_mp', null);
    expect(extract.snapshot.fields.map((f) => [f.field, f.status])).toEqual([
      ['title', 'pending'],
      ['summary', 'pending'],
      ['tags', 'pending'],
      ['cover', 'pending'],
    ]);
    await run();
    expect(extract.snapshot.phase).toBe('done');
    expect(extract.snapshot.fields.every((f) => f.status === 'written')).toBe(true);
    expect(extract.snapshot.beforeRevision).toBe(0);
    expect((await view()).field_marks).toEqual({
      title: 'ai',
      summary: 'ai',
      tags: 'ai',
      cover: 'ai',
    });

    expect(await extract.undoField('wechat_mp', 'summary', (await view()).revision)).toBe('done');
    expect((await view()).summary).toBeNull();
    expect(extract.snapshot.undone.wechat_mp?.summary).toBeTypeOf('number');
    expect(await extract.redoField('wechat_mp', 'summary', (await view()).revision)).toBe('done');
    expect((await view()).summary).toBe('今年京都的紅葉比往年早一週。');
    expect(extract.snapshot.undone.wechat_mp?.summary).toBeUndefined();

    // A stale base is never written over.
    expect(await extract.undoAll('wechat_mp', 1)).toBe('conflict');
    expect(await extract.undoAll('wechat_mp', (await view()).revision)).toBe('done');
    const after = await view();
    expect(after.field_marks).toEqual({});
    expect(after.title_source).toBe('work');
    expect(after.summary).toBeNull();
  });

  it('drops 重做 once the field is written again, also by an AI elsewhere (QC-268)', async () => {
    const { s, work, fake, extract, run, view } = await start();
    fake.script('openai', json({ summary: '今年京都的紅葉比往年早一週。' }));
    await extract.start('wechat_mp', null, ['summary']);
    await run();
    const undo = async () => extract.undoField('wechat_mp', 'summary', (await view()).revision);
    expect(await undo()).toBe('done');
    // Another field written meanwhile leaves it standing.
    await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: (await view()).revision,
      tags: ['京都'],
    });
    expect(await extract.checkUndone('wechat_mp')).toBe(true);
    expect(extract.snapshot.undone.wechat_mp?.summary).toBeTypeOf('number');

    // The conversation writes the same field, which this session does not follow.
    fake.script('openai', json({ summary: '京都紅葉提早一週。' }));
    await s.client.ai.extract(work.id, {
      platform: 'wechat_mp',
      fields: ['summary'],
      provider: 'openai',
    });
    await s.ai.drain();
    expect((await view()).summary).toBe('京都紅葉提早一週。');
    expect(await extract.redoField('wechat_mp', 'summary', (await view()).revision)).toBe('kept');
    expect((await view()).summary).toBe('京都紅葉提早一週。');
    expect(extract.snapshot.undone.wechat_mp?.summary).toBeUndefined();
    // 全部撤銷 has nothing of this run left, and the new text stays.
    expect(extract.snapshot.fields).toEqual([]);
    const now = (await view()).revision;
    await extract.undoRun(() => now);
    expect((await view()).summary).toBe('京都紅葉提早一週。');

    // A later run's own write is counted, though the field was undone before.
    expect(await undo()).toBe('done');
    fake.script('openai', json({ summary: '紅葉季提早。' }));
    await extract.start('wechat_mp', null, ['summary']);
    await run();
    await extract.checkUndone('wechat_mp');
    expect(extract.snapshot.fields).toMatchObject([{ field: 'summary', status: 'written' }]);
  });

  it('leaves a field the person changed alone, and a failed one can be tried again', async () => {
    const { s, work, fake, extract, run, view } = await start();
    await s.client.variants.patch(work.id, 'wechat_mp', { base_revision: 0, tags: ['我的'] });
    fake.script('openai', json({ title: '京都紅葉提早了' }), fail('openai', 400, 'bad'));
    await extract.start('wechat_mp', null);
    await run();
    const status = Object.fromEntries(extract.snapshot.fields.map((f) => [f.field, f.status]));
    expect(status).toEqual({
      title: 'written',
      summary: 'failed',
      tags: 'skipped',
      cover: 'written',
    });
    expect(extract.snapshot.fields.find((f) => f.field === 'tags')?.reason).toBe('user_edited');
    expect((await view()).tags).toEqual(['我的']);

    fake.script('openai', json({ summary: '今年京都的紅葉比往年早一週。' }));
    await extract.start('wechat_mp', null, ['summary']);
    await run();
    expect(extract.snapshot.fields).toMatchObject([{ field: 'summary', status: 'written' }]);
    expect((await view()).field_marks).toMatchObject({ title: 'ai', summary: 'ai', tags: 'user' });
    // A history lookup finds what to undo when the run on screen is another one.
    expect(await extract.undoField('wechat_mp', 'title', (await view()).revision)).toBe('done');
    expect((await view()).title_source).toBe('work');
  });

  it('keeps a field changed after the AI wrote it (QC-161 M4: variants/undo)', async () => {
    const { s, work, fake, extract, run, view } = await start();
    fake.script(
      'openai',
      json({ title: '京都紅葉提早了' }),
      json({ summary: '今年京都的紅葉比往年早一週。' }),
      json({ tags: ['京都', '紅葉'] }),
    );
    await extract.start('wechat_mp', null);
    await run();
    // The person rewrites 摘要 after the AI did.
    await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: (await view()).revision,
      summary: '我自己寫的摘要。',
    });
    expect(await extract.undoField('wechat_mp', 'summary', (await view()).revision)).toBe('kept');
    expect((await view()).summary).toBe('我自己寫的摘要。');
    // 全部撤銷 takes the others back and still keeps it.
    expect(await extract.undoAll('wechat_mp', (await view()).revision)).toBe('done');
    const after = await view();
    expect(after.summary).toBe('我自己寫的摘要。');
    expect(after.field_marks).toEqual({ summary: 'user' });
    expect(after.title_source).toBe('work');
    // Only what went back offers 重做: the kept 摘要 stays the person's, never 「已撤銷」.
    expect(extract.snapshot.undone.wechat_mp?.title).toBeTypeOf('number');
    expect(extract.snapshot.undone.wechat_mp?.summary).toBeUndefined();
    expect(await extract.redoField('wechat_mp', 'summary', after.revision)).toBe('failed');
    expect((await view()).summary).toBe('我自己寫的摘要。');
  });

  it('sends optimize, shorten and one-field AI as the service expects (QC-161 G4)', async () => {
    const { s, work, fake, extract, run, view } = await start();
    await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: 0,
      title: '我的標題',
      summary: '一段很長的摘要。'.repeat(20),
    });
    fake.script('openai', json({ title: '京都紅葉，比往年早一週' }));
    await extract.start('wechat_mp', null, ['title'], { instruction: 'optimize' });
    await run();
    expect((await view()).title).toBe('京都紅葉，比往年早一週');
    expect((await view()).field_marks.title).toBe('ai');
    fake.script('openai', json({ summary: '京都紅葉提早一週。' }));
    await extract.start('wechat_mp', null, ['summary'], { instruction: 'shorten' });
    await run();
    expect((await view()).summary).toBe('京都紅葉提早一週。');
    fake.script('openai', json({ tags: ['京都'] }));
    await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: (await view()).revision,
      tags: ['我的'],
    });
    await extract.start('wechat_mp', null, ['tags'], { explicit: true });
    await run();
    expect((await view()).tags).toEqual(['京都']);
    // Undone, the person's own title comes back.
    expect(await extract.undoField('wechat_mp', 'title', (await view()).revision)).toBe('done');
    expect((await view()).title).toBe('我的標題');
  });

  it('sees a job that was over before the session followed it, without waiting for the poll (QC-268)', async () => {
    const { s, fake, work } = await start();
    // The AI is done while the answer to the request is still on its way: its events came too early.
    const send = s.client.ai.extract.bind(s.client.ai);
    vi.spyOn(s.client.ai, 'extract').mockImplementation(async (id, input) => {
      const sent = await send(id, input);
      await s.ai.drain();
      return sent;
    });
    const extract = new ExtractSession(s.client, work.id, new AiProviders(s.client), 60_000);
    sessions.push(extract);
    fake.script('openai', json({ wechat_mp: { summary: '京都紅葉提早一週。' } }));
    await extract.start('wechat_mp', null, ['summary']);
    await vi.waitFor(() => {
      expect(extract.snapshot.phase).toBe('done');
    });
    expect(extract.snapshot.fields).toMatchObject([{ field: 'summary', status: 'written' }]);
  });

  /** A service that was agreed to, as 補齊 hands it over. */
  const agreed = async (extract: ExtractSession) => {
    const service = await extract.loadService(null, true);
    if (service === null) throw new Error('no service');
    return service;
  };
  const finish = (s: TestServer, extract: ExtractSession) =>
    vi.waitFor(
      async () => {
        await s.ai.drain();
        const id = extract.snapshot.jobId;
        if (id !== null) await extract.jobChanged(id);
        expect(extract.snapshot.phase).toBe('done');
      },
      { timeout: 4000 },
    );
  const LONG = '京都的紅葉今年提早了整整一個星期才開始慢慢變紅';

  it('an offered text keeps its own job, also after other fields were filled (QC-268)', async () => {
    const { s, fake, work, extract } = await start();
    const service = await agreed(extract);
    const title = { wechat_channels: { title: LONG } };
    fake.script(
      'openai',
      json(title),
      json(title),
      json(title),
      json({ douyin: { summary: '紅葉早了。' } }),
    );
    await extract.fill(
      [
        { targets: [{ platform: 'wechat_channels', fields: ['title'] }], explicit: true },
        { targets: [{ platform: 'douyin', fields: ['summary'] }], explicit: true },
      ],
      service,
    );
    await finish(s, extract);
    const offered = extract.snapshot.fields.find((f) => f.field === 'title');
    expect(offered).toMatchObject({ status: 'failed', error_code: 'over_limit', candidate: LONG });
    expect(offered?.job_id).toBeTypeOf('string');
    expect(offered?.job_id).not.toBe(extract.snapshot.jobId);

    fake.script('openai', json({ xiaohongshu: { tags: ['京都', '紅葉'] } }));
    await extract.fill([{ targets: [{ platform: 'xiaohongshu', fields: ['tags'] }] }], service);
    await finish(s, extract);
    expect(extract.snapshot.offers).toEqual([offered]);

    // 用這句 with that job, then 撤銷: only that field goes back.
    const { revision } = await s.client.variants.get(work.id, 'wechat_channels');
    const taken = await s.client.variants.patch(work.id, 'wechat_channels', {
      base_revision: revision,
      title: LONG,
      ai_job_id: offered?.job_id ?? '',
    });
    expect(taken.field_marks.title).toBe('ai');
    extract.settle('wechat_channels', 'title');
    expect(extract.snapshot.offers).toEqual([]);
    expect(await extract.undoField('wechat_channels', 'title', taken.revision)).toBe('done');
    expect((await s.client.variants.get(work.id, 'wechat_channels')).title_source).toBe('work');
    expect((await s.client.variants.get(work.id, 'douyin')).summary).toBe('紅葉早了。');
    expect((await s.client.variants.get(work.id, 'xiaohongshu')).tags).toEqual(['京都', '紅葉']);
  });

  it('two fields filled one after the other go back each on its own (QC-268)', async () => {
    const { s, fake, extract, view } = await start();
    const service = await agreed(extract);
    fake.script('openai', json({ summary: '第一份摘要。' }), json({ title: '紅葉提早' }));
    for (const field of ['summary', 'title'] as const) {
      await extract.fill(
        [{ targets: [{ platform: 'wechat_mp', fields: [field] }], explicit: true }],
        service,
      );
      await finish(s, extract);
    }
    expect(await extract.undoField('wechat_mp', 'summary', (await view()).revision)).toBe('done');
    expect(await view()).toMatchObject({ summary: null, title: '紅葉提早' });
  });

  it('補齊 shortens a title the person wrote too long, once it is ticked (QC-268)', async () => {
    const { s, fake, work, extract } = await start();
    const service = await agreed(extract);
    const mine = await s.client.variants.patch(work.id, 'wechat_channels', {
      base_revision: 0,
      title: LONG,
    });
    expect(mine.field_marks.title).toBe('user');
    const rows = fillRows(
      'wechat_channels',
      {
        title: LONG,
        summary: '寫好了',
        tags: ['京都'],
        cover: null,
        shown: null,
        coverUrl: null,
      },
      mine.field_marks,
      false,
    ).filter((r) => r.field === 'title');
    expect(rows).toMatchObject([{ need: 'over', mine: true }]);
    fake.script('openai', json({ wechat_channels: { title: '京都紅葉早了一週' } }));
    await extract.fill(asksFor(rows, null, null), service);
    await finish(s, extract);
    expect(extract.snapshot.fields).toMatchObject([{ field: 'title', status: 'written' }]);
    expect((await s.client.variants.get(work.id, 'wechat_channels')).title).toBe(
      '京都紅葉早了一週',
    );
  });

  it('撤銷 of the work’s description never takes later changes along (QC-268)', async () => {
    const { s, fake, extract: other } = await start();
    const service = await agreed(other);
    const post = await s.client.works.create({ title: '京都紅葉', type: 'image' });
    const extract = new ExtractSession(s.client, post.id, new AiProviders(s.client), 10);
    sessions.push(extract);
    const get = () => s.client.works.get(post.id);
    /** The post's description: what is under the front matter. */
    const text = async () => (await get()).markdown.split('---').at(-1)?.trim();
    const write = async (written: string) => {
      fake.script('openai', json({ work: { description: written } }));
      await extract.fill(
        [
          {
            targets: [],
            own: { base: (await get()).current_revision_id, fields: ['description'] },
            explicit: true,
            titleOnly: true,
          },
        ],
        service,
      );
      await finish(s, extract);
      expect(await text()).toBe(written);
    };
    await write('第一稿。');
    // Another fill in between does not take 撤銷 away.
    fake.script('openai', json({ xiaohongshu: { tags: ['京都'] } }));
    await extract.fill([{ targets: [{ platform: 'xiaohongshu', fields: ['tags'] }] }], service);
    await finish(s, extract);
    expect(extract.snapshot.ownWrites.description).toBeTypeOf('string');
    expect(await extract.undoOwn('description')).toBe('done');
    expect(await text()).toBe('');

    await write('第二稿。');
    await s.client.works.patch(post.id, {
      base_revision: (await get()).current_revision_id,
      title: '我後來改的標題',
      description: '第二稿，我加了一句。',
    });
    expect(await extract.undoOwn('description')).toBe('kept');
    expect(await get()).toMatchObject({
      title: '我後來改的標題',
      markdown: expect.stringContaining('第二稿，我加了一句。') as string,
    });
  });

  it('takes back the work’s own title alone: what was written elsewhere since stays', async () => {
    const { s, fake, work } = await start();
    const extract = new ExtractSession(s.client, work.id, new AiProviders(s.client), 10);
    sessions.push(extract);
    const service = await extract.loadService(null);
    if (service === null) throw new Error('no service');
    const before = await s.client.works.get(work.id);
    fake.script('openai', json({ work: { title: '京都三日慢行路线' } }));
    await extract.fill(
      [
        {
          targets: [],
          own: { base: before.current_revision_id, fields: ['title'] },
          instruction: 'optimize',
        },
      ],
      service,
    );
    await finish(s, extract);
    const written = await s.client.works.get(work.id);
    expect(written.title).toBe('京都三日慢行路线');
    await s.client.works.patch(work.id, {
      base_revision: written.current_revision_id,
      markdown: `${written.markdown}\n後來加的一段。\n`,
    });
    expect(await extract.undoOwn('title')).toBe('done');
    const after = await s.client.works.get(work.id);
    expect(after.title).toBe(before.title);
    expect(after.markdown).toContain('後來加的一段。');
  });

  it('says why nothing can be extracted without an AI service', async () => {
    const { s, work } = await start();
    await s.client.ai.deleteKey('openai');
    const extract = new ExtractSession(s.client, work.id, new AiProviders(s.client), 10);
    sessions.push(extract);
    await extract.load();
    expect(extract.snapshot.block).toBe('key');
  });
});
