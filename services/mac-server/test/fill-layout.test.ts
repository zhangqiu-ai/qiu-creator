import {
  AI_NOTICE_VERSION,
  ExtractPublishDataResultSchema,
  type ExtractPublishDataRequest,
} from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeAiServer, ok } from './fake-ai.js';
import { startTestServer, type TestServer } from './helpers.js';

/** 縮短 a description written in several lines keeps its lines. Fake AI; temp home. */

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
const prompts = (fake: FakeAiServer) => fake.for('openai').map((r) => String(r.body['input']));

const LINES = [
  '陽台種番茄，第一年 🍅',
  '',
  '🌱 1. 選苗',
  '四月買了四棵小苗，挑葉子厚的，回家先放在陰涼的地方兩天。',
  '',
  '💧 2. 澆水',
  '每天早上澆一次，土摸起來乾了才澆，下雨天就不澆。',
  '',
  '#番茄 #陽台',
].join('\n');
const SHORT = LINES.replace('，回家先放在陰涼的地方兩天', '').replace('，下雨天就不澆', '');
const FLAT = '陽台種番茄，四月買四棵小苗，每天早上澆一次水。';

const shorten = async (
  s: TestServer,
  description: string,
  extra: Partial<ExtractPublishDataRequest> = {},
) => {
  const work = await s.client.works.create({ title: '番茄', type: 'image', description });
  const { job } = await s.client.ai.extract(work.id, {
    platform: 'xiaohongshu',
    targets: [],
    work_fields: ['description'],
    instruction: 'shorten',
    base_revision: work.current_revision_id,
    provider: 'openai',
    ...extra,
  });
  await s.ai.drain();
  const result = ExtractPublishDataResultSchema.parse((await s.client.ai.job(job.id)).result?.json);
  return { work, after: await s.client.works.get(work.id), field: result.work_fields?.[0], result };
};

describe('縮短 a description of several lines', () => {
  it('asks for the same layout, close to the length asked for', async () => {
    const { s, fake } = await start();
    fake.script('openai', json({ work: { description: SHORT } }));
    const { after, field } = await shorten(s, LINES, { target_chars: 90 });
    expect(field).toMatchObject({ status: 'written' });
    expect(after.description).toBe(SHORT);
    const [asked] = prompts(fake);
    expect(asked).toContain('版面照原樣');
    expect(asked).toContain(`目前約 ${String(Array.from(LINES).length)} 字`);
    expect(asked).toContain('刪完不超過 90 字');
    // Not the layout of a new description.
    expect(asked).not.toContain('分兩到四小段');
  });

  it('sends back one line, with the author’s own text to start from', async () => {
    const { s, fake } = await start();
    fake.script(
      'openai',
      json({ work: { description: FLAT } }),
      json({ work: { description: SHORT } }),
    );
    const { after, field, result } = await shorten(s, LINES, { target_chars: 90 });
    expect(field).toMatchObject({ status: 'written', rewrites: 1 });
    expect(result.calls).toBe(2);
    expect(after.description).toBe(SHORT);
    const again = prompts(fake)[1] ?? '';
    expect(again).toContain('接成了一行');
    expect(again).toContain(`<目前>\n${LINES}\n  </目前>`);
    expect(again).not.toContain(FLAT);
  });

  it('does not write one line after two rewrites: kept as the candidate', async () => {
    const { s, fake } = await start();
    const flat = json({ work: { description: FLAT } });
    fake.script('openai', flat, flat, flat);
    const { work, after, field, result } = await shorten(s, LINES, { target_chars: 90 });
    expect(field).toMatchObject({
      status: 'failed',
      error_code: 'layout_lost',
      candidate: FLAT,
      rewrites: 2,
    });
    expect(result.calls).toBe(3);
    expect(fake.for('openai')).toHaveLength(3);
    expect(after.current_revision_id).toBe(work.current_revision_id);
    expect(after.description).toBe(LINES);
  });

  it('does not offer an answer without words', async () => {
    const { s, fake } = await start();
    const dots = json({ work: { description: '...' } });
    fake.script('openai', dots, dots, dots);
    const { after, field } = await shorten(s, LINES, { target_chars: 90 });
    expect(field).toMatchObject({ status: 'failed', error_code: 'invalid_output' });
    expect(field?.candidate).toBeUndefined();
    expect(after.description).toBe(LINES);
  });

  it('takes a text in lines a little over the length asked for before one line within it', async () => {
    const { s, fake } = await start();
    fake.script(
      'openai',
      json({ work: { description: SHORT } }),
      json({ work: { description: FLAT } }),
      json({ work: { description: FLAT } }),
    );
    const { after, field } = await shorten(s, LINES, { target_chars: 60 });
    expect(field).toMatchObject({ status: 'written', over_target: true, limit: 60 });
    expect(after.description).toBe(SHORT);
  });

  it('leaves a description of one line, and the platforms’ own, as they were', async () => {
    const { s, fake } = await start();
    fake.script('openai', json({ work: { description: '四月種了番茄。' } }));
    const one = await shorten(s, FLAT);
    expect(one.field).toMatchObject({ status: 'written' });
    expect(prompts(fake)[0]).not.toContain('版面照原樣');

    await s.client.variants.patch(one.work.id, 'douyin', { base_revision: 0, summary: LINES });
    fake.script('openai', json({ douyin: { summary: FLAT } }));
    const { job } = await s.client.ai.extract(one.work.id, {
      platform: 'douyin',
      fields: ['summary'],
      instruction: 'shorten',
      provider: 'openai',
    });
    await s.ai.drain();
    expect((await s.client.ai.job(job.id)).status).toBe('succeeded');
    expect((await s.client.variants.get(one.work.id, 'douyin')).summary).toBe(FLAT);
    expect(prompts(fake)[1]).not.toContain('版面照原樣');
  });
});
