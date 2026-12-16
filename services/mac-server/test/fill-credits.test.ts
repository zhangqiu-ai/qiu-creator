import {
  AI_NOTICE_VERSION,
  ExtractPublishDataResultSchema,
  type ExtractPublishDataRequest,
} from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { splitCredits } from '../src/ai/language.js';
import { FakeAiServer, ok, streamed } from './fake-ai.js';
import { startTestServer, type TestServer } from './helpers.js';

/** The music's licence on 抖音 and 視頻號, and the gaps a draft leaves. Fake AI; temp home. */

const servers: TestServer[] = [];
const fakes: FakeAiServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const f of fakes.splice(0)) await f.stop();
});

async function start() {
  const fake = new FakeAiServer();
  await fake.start();
  fakes.push(fake);
  const s = await startTestServer({
    ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10, timeoutMs: 5000 },
  });
  servers.push(s);
  await s.client.ai.setKey('openai', 'fake-openai-0123456789abcdef');
  await s.client.ai.consent('openai', AI_NOTICE_VERSION);
  return { s, fake };
}

const json = (value: unknown) => ok('openai', JSON.stringify(value));
const CREDIT = '配樂："Song" by Somebody，Licensed under CC BY 4.0';

const video = (s: TestServer, credit = CREDIT) =>
  s.client.works.create({
    title: '竹林',
    type: 'video',
    description: `清晨的竹林，人少光也好。\n\n${credit}`,
  });

async function run(s: TestServer, id: string, req: Omit<ExtractPublishDataRequest, 'provider'>) {
  const { job } = await s.client.ai.extract(id, { ...req, provider: 'openai' });
  await s.ai.drain();
  return ExtractPublishDataResultSchema.parse((await s.client.ai.job(job.id)).result?.json);
}

describe('the credits of the music', () => {
  it('are found on lines of their own and at the end of a sentence', () => {
    const own = '清晨的竹林，人少光也好。';
    for (const gap of ['\n\n', '\n', ' ', '']) {
      expect(splitCredits(`${own}${gap}${CREDIT}`)).toEqual([own, CREDIT]);
    }
    const bare = '"Song" by Somebody, CC BY 4.0';
    expect(splitCredits(`第一段。\n\n${own}${bare}`)).toEqual([`第一段。\n\n${own}`, bare]);
    const two = `${CREDIT}\n素材來源：自己拍的`;
    expect(splitCredits(`${own}\n${two}`)).toEqual([own, two]);
    // Words about music are words; credits alone are the text.
    for (const text of ['先選音樂：慢的比較好。', CREDIT]) {
      expect(splitCredits(text)).toEqual([text, '']);
    }
  });

  it('follow the descriptions of 抖音 and 視頻號 word for word, not the 摘要 of 公眾號', async () => {
    const { s, fake } = await start();
    const work = await video(s);
    fake.script(
      'openai',
      json({
        wechat_mp: { summary: '清晨去竹林。' },
        // Written by the model all the same: not doubled.
        douyin: { summary: `清晨先去竹林。\n${CREDIT}` },
        wechat_channels: { summary: '想拍竹林就早點去。' },
      }),
    );
    const result = await run(s, work.id, {
      platform: 'douyin',
      platforms: ['wechat_mp', 'douyin', 'wechat_channels'],
      fields: ['summary'],
    });
    const of = async (p: 'wechat_mp' | 'douyin' | 'wechat_channels') => [
      (await s.client.variants.get(work.id, p)).summary,
      result.fields.find((f) => f.platform === p)?.credits,
    ];
    expect(await of('wechat_mp')).toEqual(['清晨去竹林。', undefined]);
    expect(await of('douyin')).toEqual([`清晨先去竹林。\n\n${CREDIT}`, 'added']);
    expect(await of('wechat_channels')).toEqual([`想拍竹林就早點去。\n\n${CREDIT}`, 'added']);
    const asked = String(fake.for('openai')[0]?.body['input']);
    // 1000 less the 46 of the credit and the blank line.
    expect(asked.match(/上限 952 字/g)).toHaveLength(2);
    expect(asked).toContain('上限 120 字');
  });

  it('stay once and as they are when the description is made shorter', async () => {
    const { s, fake } = await start();
    const work = await video(s);
    await s.client.variants.patch(work.id, 'douyin', {
      base_revision: 0,
      summary: `清晨先去竹林，人少，光線也好，慢慢走。\n\n${CREDIT}`,
    });
    fake.script('openai', json({ douyin: { summary: '清晨先去竹林。' } }));
    const result = await run(s, work.id, {
      platform: 'douyin',
      fields: ['summary'],
      instruction: 'shorten',
    });
    expect(result.fields).toMatchObject([{ status: 'written', credits: 'added' }]);
    expect((await s.client.variants.get(work.id, 'douyin')).summary).toBe(
      `清晨先去竹林。\n\n${CREDIT}`,
    );
  });

  it('are left out, and said to be, when the platform has no room for them', async () => {
    const { s, fake } = await start();
    const work = await video(s, `配樂：${'曲'.repeat(990)}`);
    fake.script('openai', json({ douyin: { summary: '清晨先去竹林。' } }));
    const result = await run(s, work.id, { platform: 'douyin', fields: ['summary'] });
    expect(result.fields).toMatchObject([{ status: 'written', credits: 'left_out' }]);
    expect((await s.client.variants.get(work.id, 'douyin')).summary).toBe('清晨先去竹林。');
  });

  it('are kept when the conversation rewrites the description', async () => {
    const { s, fake } = await start();
    const work = await video(s);
    const v = await s.client.variants.patch(work.id, 'douyin', {
      base_revision: 0,
      summary: `清晨先去竹林，人少。\n\n${CREDIT}`,
    });
    fake.script('openai', streamed('openai', { chunks: [], tool: { text: '早點去竹林，人少。' } }));
    await s.client.conversation.send(work.id, {
      text: '口語一點',
      target: { kind: 'variant', platform: 'douyin', field: 'summary' },
      base_revision: work.current_revision_id,
      variant_revision: v.revision,
      idempotency_key: 'credits-rewrite-chat-1',
      provider: 'openai',
      interface_language: 'zh-Hant',
    });
    await s.ai.drain();
    expect((await s.client.variants.get(work.id, 'douyin')).summary).toBe(
      `早點去竹林，人少。\n\n${CREDIT}`,
    );
  });
});

describe('the gaps a draft leaves (【待補充：…】)', () => {
  it('block publishing wherever they are, in both scripts, with how many', async () => {
    const { s } = await start();
    const work = await s.client.works.create({
      title: '番茄',
      markdown: '# 番茄\n\n種在【待補充：哪個陽台】。\n\n【待补充：品种】\n',
    });
    const gaps = async (p: 'wechat_mp' | 'douyin' | 'xiaohongshu') =>
      (await s.client.variants.checklist(work.id, p)).items
        .filter((i) => i.placeholders !== undefined)
        .map((i) => [i.id, i.field, i.level, i.code, i.placeholders, i.blocks]);
    expect(await gaps('wechat_mp')).toEqual([
      ['body', 'body', 'blocking', 'missing', 2, ['wechat_draft']],
    ]);
    expect(await gaps('xiaohongshu')).toEqual([['body', 'body', 'blocking', 'missing', 2, []]]);
    await s.client.variants.patch(work.id, 'douyin', {
      base_revision: 0,
      title: '番茄【待补充：几棵】',
      summary: '【待補充：收成】',
    });
    const dy = await s.client.variants.checklist(work.id, 'douyin');
    expect((await gaps('douyin')).map((g) => [g[0], g[4]])).toEqual([
      ['title', 1],
      ['summary', 1],
      ['body', 2],
    ]);
    expect(dy.counts.blocking).toBe(3);
    const filled = await s.client.works.create({ title: '番茄', markdown: '【補充】種在陽台。\n' });
    const done = await s.client.variants.checklist(filled.id, 'douyin');
    expect(done.counts.blocking).toBe(0);
  });

  it('are the author’s to fill in: 補齊 (only_empty) does not take them for empty', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({
      title: '番茄',
      type: 'image',
      description: '種在【待補充：哪個陽台】。',
    });
    await s.client.variants.patch(work.id, 'douyin', {
      base_revision: 0,
      title: '番茄【待補充：幾棵】',
      summary: '【待补充：收成】',
    });
    const result = await run(s, work.id, {
      platform: 'douyin',
      fields: ['title', 'summary'],
      work_fields: ['description'],
      base_revision: work.current_revision_id,
      only_empty: true,
    });
    const statuses = [...result.fields, ...(result.work_fields ?? [])].map((f) => f.status);
    expect(statuses).toEqual(['skipped', 'skipped', 'skipped']);
    expect(fake.for('openai')).toHaveLength(0);
    const now = await s.client.variants.get(work.id, 'douyin');
    expect([now.title, now.summary]).toEqual(['番茄【待補充：幾棵】', '【待补充：收成】']);
    expect((await s.client.works.get(work.id)).description).toBe('種在【待補充：哪個陽台】。');
  });

  it('leave a gap the AI wrote itself alone too', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown: '種了番茄。\n' });
    fake.script('openai', json({ douyin: { summary: '番茄【待補充：收成】' } }));
    const ask = { platform: 'douyin' as const, fields: ['summary' as const] };
    expect((await run(s, work.id, ask)).fields).toMatchObject([{ status: 'written' }]);
    const again = await run(s, work.id, { ...ask, only_empty: true });
    expect(again.fields).toMatchObject([{ status: 'unchanged', reason: 'same' }]);
    expect(fake.for('openai')).toHaveLength(1);
  });
});
