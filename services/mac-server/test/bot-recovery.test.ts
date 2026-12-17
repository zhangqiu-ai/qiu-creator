import type { BotTask } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { ask, botLab, held, results, says, send, sent, settled, uses } from './bot-steps.js';
import { fail, ok, streamed } from './fake-ai.js';
import type { TestServer } from './helpers.js';

/** QC-285: stopped, failed or tried again, the Bot says what is true and counts what it cost. */

const PROVIDERS = ['openai', 'anthropic', 'gemini', 'new-api'] as const;
const { start } = botLab();
const read = (work_id: string) => uses(['work_read', { work_id }]);
const edit = (work_id: string, find: string, replace: string, author_words: string) =>
  uses(['article_edit', { work_id, edits: [{ find, replace }], author_words }]);
const steps = (t: BotTask) => t.cards?.flatMap((c) => (c.kind === 'done' ? c.steps : [])) ?? [];
const cost = (t: BotTask) => t.details?.cost_usd ?? 0;
/** What the jobs of the service say was spent. */
const booked = (s: TestServer) =>
  s.db
    .prepare<[], { usd: number | null; tokens: number | null }>(
      `SELECT SUM(cost_estimate) AS usd,
       SUM(usage ->> 'input_tokens') + SUM(usage ->> 'output_tokens') AS tokens FROM ai_jobs`,
    )
    .get() ?? { usd: 0, tokens: 0 };

describe('counting by month', () => {
  it('puts what has no publishing date in a group of its own, and says how many', async () => {
    const { s, fake } = await start();
    for (const title of ['甲', '乙', '丙'])
      await s.client.works.create({ title, status: title === '甲' ? 'published' : 'drafting' });
    fake.script(
      'openai',
      uses(['works_find', { group_by: 'month', sort_by: 'published' }]),
      says('這個月 1 件，另外 2 件沒有發布時間。', { cards: [{ from: 'r1', kind: 'count' }] }),
    );
    const t = await ask(s, '按月份統計我的作品');
    expect(t.status).toBe('succeeded');
    const [found] = results(fake.seen.at(-1));
    expect(found?.['error']).toBeUndefined();
    const groups = found?.['groups'] as { name: string; count: number }[];
    expect(groups).toHaveLength(2);
    expect(groups.at(-1)).toMatchObject({ name: '沒有發布時間', count: 2 });
    expect(found?.['date_note']).toContain('2 件沒有發布時間');
  });
});

describe('a change that met a newer text', () => {
  async function conflict() {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const words = '向東改成向西';
    fake.script(
      'openai',
      read(work.id),
      held(edit(work.id, '向東', '向西', words)),
      says('你剛改過，我沒有動。'),
    );
    const { id } = await s.client.bot.send({ ...send(words), work_id: work.id });
    await expect.poll(() => fake.seen.length).toBe(2);
    await s.client.works.patch(work.id, {
      markdown: '江水向東，船往北。',
      base_revision: work.current_revision_id,
    });
    const t = await settled(s, { id });
    const [card] = t.cards ?? [];
    const failed = card?.kind === 'edit' ? card.change : steps(t)[0];
    expect(failed).toMatchObject({ state: 'failed', can_retry: true });
    const retry = () =>
      s.client.bot
        .retry(id, { attempt: 1, change_id: failed?.id ?? '', use_latest: true })
        .then(() => settled(s, { id }));
    const text = async () => (await s.client.works.get(work.id)).markdown;
    return { s, fake, work, words, retry, text };
  }

  it('is made again from the latest text', async () => {
    const { fake, work, words, retry, text } = await conflict();
    fake.script('openai', read(work.id), edit(work.id, '向東', '向西', words), says('改好了。'));
    const t = await retry();
    expect(t).toMatchObject({ status: 'succeeded', attempt: 2, error: null });
    expect(await text()).toBe('江水向西，船往北。');
    expect(t.cards).toMatchObject([{ kind: 'edit', change: { state: 'done', can_undo: true } }]);
    expect(t.reply).toContain('改好了。');
    expect(sent(fake.seen.at(-1))).toContain('船往北');
  });

  it('is said to have failed when it fails again', async () => {
    const { fake, work, words, retry, text } = await conflict();
    fake.script(
      'openai',
      read(work.id),
      edit(work.id, '沒有這一句', '向西', words),
      says('處理過了。'),
    );
    const t = await retry();
    expect(t.status).toBe('failed');
    expect(t.reply).toContain('重試後還是沒有做成');
    expect(await text()).toBe('江水向東，船往北。');
  });
});

describe('trying again', () => {
  it('may use tools again, with a number of its own for every call', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    // Eight questions: the last one is told that there are no more tools, and fails.
    fake.script(
      'openai',
      ...Array.from({ length: 7 }, (_, n) => uses(['works_find', { text: `查詢${String(n)}` }])),
      fail('openai', 400),
    );
    const t = await ask(s, '找河流');
    expect(t.status).toBe('failed');
    expect(sent(fake.seen.at(-1))).toContain('不能再用工具了');
    fake.script(
      'openai',
      uses(['works_find', { text: '河流' }]),
      says('在這裡。', { cards: [{ from: 'r8', kind: 'works' }] }),
    );
    await s.client.bot.retry(t.id, { attempt: 1 });
    const done = await settled(s, t);
    expect(sent(fake.seen.at(-2))).not.toContain('不能再用工具了');
    expect(sent(fake.seen.at(-1))).not.toContain('不能再用工具了');
    // r1 was the first look-up of the failed attempt: the card is not about that.
    expect(done).toMatchObject({
      status: 'succeeded',
      cards: [{ kind: 'works', items: [{ id: work.id }] }],
    });
  });
});

describe('what a turn cost', () => {
  it.each(PROVIDERS)('is booked with %s when the answer was cut off in a tool call', async (p) => {
    const { s, fake } = await start();
    await setUp(s, p);
    fake.script(
      p,
      streamed(p, {
        chunks: [],
        calls: [{ name: 'works_find', input: { text: '河流' } }],
        cut: true,
      }),
      streamed(p, { chunks: ['沒有找到。'] }),
    );
    const t = await ask(s, '找河流', { provider: p, ...modelOf(p) });
    const calls = fake.for(p).length;
    expect(calls).toBe(2);
    expect(t.status).toBe('succeeded');
    const one = 1500;
    expect(booked(s).tokens).toBeGreaterThanOrEqual(calls * one);
    expect(t.details?.usage?.input_tokens).toBeGreaterThanOrEqual(2400);
  });

  it('is the worst case when it was stopped before the provider said', async () => {
    const { s, fake } = await start();
    fake.script('openai', held(says('說不完。'), 60_000));
    const { id } = await s.client.bot.send(send('說說河流'));
    await expect.poll(() => fake.seen.length).toBe(1);
    const t = await s.client.bot.cancel(id);
    expect(t.status).toBe('cancelled');
    const done = await settled(s, { id });
    expect(cost(done)).toBeGreaterThan(0);
    await expect.poll(() => booked(s).usd).toBe(cost(done));
  });

  it('is nothing for a question that was turned away, and the worst case for no answer', async () => {
    const { s, fake } = await start();
    fake.script('openai', fail('openai', 400));
    expect(cost(await ask(s, '說說河流'))).toBe(0);
    fake.script('openai', ...Array.from({ length: 10 }, () => fail('openai', 504)));
    const t = await ask(s, '說說山路');
    expect(t.status).toBe('failed');
    expect(cost(t)).toBeGreaterThan(0);
  });

  it('includes what its tools had done', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const words = '補齊抖音資料';
    fake.script(
      'openai',
      uses(['platform_fill', { work_id: work.id, platforms: ['douyin'], author_words: words }]),
      ok('openai', JSON.stringify({ douyin: { title: '河', summary: '水', tags: ['河'] } })),
      says('補好了。'),
    );
    const t = await ask(s, words, { work_id: work.id });
    expect(steps(t)).toMatchObject([{ what: 'platform', state: 'done' }]);
    expect(t.details?.usage).toEqual({ input_tokens: 3600, output_tokens: 900 });
    expect(cost(t)).toBe(booked(s).usd);
  });

  it('stops at the limit of one reply, says so, and can go on when asked to', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const model = 'relay-model';
    await setUp(s, 'new-api');
    // Each question is booked at 1500 tokens: US$1.2, and the next could cost more than is left.
    await s.client.ai.patchSettings({
      price_overrides: { [model]: { input_per_mtok: 800, output_per_mtok: 800 } },
    });
    const call = (name: string, input: unknown) =>
      streamed('new-api', { chunks: [], calls: [{ name, input }] });
    fake.script('new-api', call('work_read', { work_id: work.id }), call('works_find', {}));
    const t = await ask(s, '說說河流', { provider: 'new-api', model, work_id: work.id });
    expect(fake.for('new-api').length).toBeLessThanOrEqual(2);
    expect(t.status).toBe('failed');
    expect(t.error).toMatchObject({ code: 'budget' });
    expect(t.reply).toContain('單次回覆的費用上限');
    expect(cost(t)).toBeLessThanOrEqual(3);
  });

  it('is limited by tokens where nobody knows the price', async () => {
    const { s, fake } = await start();
    const model = 'relay-model';
    await setUp(s, 'new-api');
    const huge = streamed('new-api', {
      chunks: [],
      calls: [{ name: 'works_find', input: {} }],
    });
    const sse = (huge.sse ?? []).map((f) =>
      f.replaceAll('"prompt_tokens":1200', '"prompt_tokens":599000'),
    );
    fake.script('new-api', { ...huge, sse }, streamed('new-api', { chunks: ['不該問到這裡。'] }));
    const t = await ask(s, '有幾件作品', { provider: 'new-api', model });
    expect(fake.for('new-api')).toHaveLength(1);
    expect(t).toMatchObject({ status: 'failed', error: { code: 'budget' } });
    expect(t.details?.cost_usd).toBeNull();
  });
});

describe('what it says it did', () => {
  it('does not deny a watch it has started', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    fake.script(
      'openai',
      uses(['publish_watch', { work_id: work.id, author_words: '盯著這篇' }]),
      says('已經幫你設定好，我會盯著這篇。'),
    );
    const t = await ask(s, '盯著這篇', { work_id: work.id });
    expect(t.status).toBe('waiting');
    expect(t.reply).toContain('我會盯著這篇');
    expect(t.reply).not.toContain('沒有改動任何東西');
    expect(fake.seen).toHaveLength(2);
  });

  it('records what a platform job had written when it is stopped, and can undo it', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const words = '補齊抖音資料';
    const long = '很長的標題'.repeat(20);
    fake.script(
      'openai',
      uses(['platform_fill', { work_id: work.id, platforms: ['douyin'], author_words: words }]),
      ok('openai', JSON.stringify({ douyin: { title: long, summary: '河水向東', tags: ['河'] } })),
      // The title is sent back to be shortened; the rest is there already.
      held(ok('openai', '{}'), 60_000),
    );
    const { id } = await s.client.bot.send({ ...send(words), work_id: work.id });
    await expect.poll(() => fake.seen.length).toBe(3);
    const summary = async () => (await s.client.variants.get(work.id, 'douyin')).summary;
    await expect.poll(summary).toBe('河水向東');
    await s.client.bot.cancel(id);
    const t = await settled(s, { id });
    expect(t.status).toBe('cancelled');
    expect(t.reply).not.toContain('沒有改動');
    expect(steps(t)).toMatchObject([{ what: 'platform', state: 'done', can_undo: true }]);
    await s.client.bot.undo(id, { change_id: steps(t)[0]?.id ?? '' });
    expect(await summary()).not.toBe('河水向東');
  });
});

describe('an empty answer', () => {
  it.each(PROVIDERS)('is not sent back to %s', async (p) => {
    const { s, fake } = await start();
    await setUp(s, p);
    fake.script(p, streamed(p, { chunks: [] }), streamed(p, { chunks: ['在。'] }));
    const t = await ask(s, '你好嗎', { provider: p, ...modelOf(p) });
    expect(t).toMatchObject({ status: 'succeeded', reply: '在。' });
    const again = sent(fake.for(p).at(-1));
    expect(again).not.toMatch(/"(?:content|parts)":(?:\[\]|""|null)/);
    expect(again).not.toMatch(/"text":""/);
  });
});

const modelOf = (provider: (typeof PROVIDERS)[number]): { model?: string } =>
  provider === 'new-api' ? { model: 'relay-model' } : {};
async function setUp(s: TestServer, provider: (typeof PROVIDERS)[number]): Promise<void> {
  const relay = provider === 'new-api';
  // The relay's stored address is never reached: the adapter goes to the fake.
  const { notice } = await s.client.ai.setKey(
    provider,
    'fake-loop-key-0123456789',
    ...(relay ? ['https://relay.invalid/v1'] : []),
  );
  await s.client.ai.consent(
    provider,
    notice.version,
    ...(relay ? [notice.credential_id ?? ''] : []),
  );
}
