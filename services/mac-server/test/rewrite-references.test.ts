import { randomUUID } from 'node:crypto';
import { ApiError, rewriteOf } from '@qiu-creator/api-client';
import {
  AI_NOTICE_VERSION,
  ExtractPublishDataResultSchema,
  type BotTask,
  type ConversationMessage,
  type ExtractPublishDataRequest,
  type RewriteRequest,
  type SendConversationMessageRequest,
} from '@qiu-creator/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fail, FakeAiServer, ok, streamed, type StreamScript } from './fake-ai.js';
import { startTestServer, type TestServer } from './helpers.js';

/**
 * An AI rewrite never loses, swaps or makes up a picture, a file or a link,
 * whichever way it gets into the text. Fake AI; temp home.
 */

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

const TEXT = [
  '# 陽台種番茄',
  '',
  '四月買了四棵小苗，詳見[記錄表](assets/log.xlsx)。',
  '',
  '![小苗](assets/a.png)',
  '',
  '## 澆水',
  '',
  '每天早上澆一次，做法看 https://example.com/water 。',
  '',
  '![澆水](assets/b.png)',
  '',
  '<video src="assets/c.mp4" controls></video>',
  '',
].join('\n');
const SHORT = TEXT.replace('每天早上澆一次', '每早澆水');
const LOST = SHORT.replace('![澆水](assets/b.png)\n\n', '');
const KEPT_ALL = { missing: ['assets/b.png'], added: [] };

const sentTo = (fake: FakeAiServer, n: number): string =>
  JSON.stringify(fake.for('openai')[n]?.body);

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err: unknown = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

describe('the rewrite panel', () => {
  async function rewrite(
    replies: string[],
    request: Omit<RewriteRequest, 'provider'>,
    markdown = TEXT,
  ) {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown });
    fake.script('openai', ...replies.map((r) => ok('openai', r)));
    const { job } = await s.client.ai.rewrite(work.id, { provider: 'openai', ...request });
    await s.ai.drain();
    const done = await s.client.ai.job(job.id);
    return { s, fake, work, job: done, result: rewriteOf(done) };
  }

  it.each([
    { mode: 'polish' },
    { mode: 'shorten' },
    { mode: 'expand' },
    { mode: 'tone', tone: '輕鬆口語' },
    { mode: 'custom', instruction: '補充細節' },
  ] as const)('$mode: asks again when a picture is gone, and takes a good one', async (request) => {
    const { s, fake, work, job, result } = await rewrite([LOST, SHORT], request);
    expect(fake.for('openai')).toHaveLength(2);
    expect(sentTo(fake, 1)).toContain('assets/b.png');
    expect(sentTo(fake, 1)).toContain('不能使用');
    expect(result?.references).toBeUndefined();
    const saved = await s.client.ai.accept(work.id, job.id, {
      markdown: result?.full_markdown ?? '',
    });
    expect(saved.markdown).toBe(SHORT);
  });

  it('keeps one that still loses a picture as a candidate that cannot be written unseen', async () => {
    const { s, fake, work, job, result } = await rewrite([LOST, LOST], { mode: 'shorten' });
    expect(fake.for('openai')).toHaveLength(2);
    expect(job.status).toBe('succeeded');
    expect(result).toMatchObject({ full_markdown: LOST, references: KEPT_ALL });
    const refused = await apiError(s.client.ai.accept(work.id, job.id, { markdown: LOST }));
    expect(refused).toMatchObject({ status: 422, code: 'ai_job_not_acceptable' });
    expect(refused.body?.error.details).toEqual({ references: KEPT_ALL });
    expect(refused.message).toContain('assets/b.png');
    expect(await s.client.works.get(work.id)).toMatchObject({
      current_revision_id: work.current_revision_id,
      markdown: TEXT,
    });
    // The author put the picture back, or says it is fine without.
    const fixed = await s.client.ai.accept(work.id, job.id, { markdown: SHORT });
    expect(fixed.markdown).toBe(SHORT);
  });

  it('writes it when the author says it is fine without', async () => {
    const { s, work, job } = await rewrite([LOST, LOST], { mode: 'shorten' });
    const saved = await s.client.ai.accept(work.id, job.id, {
      markdown: LOST,
      allow_reference_changes: true,
    });
    expect(saved.markdown).toBe(LOST);
  });

  it('keeps the first answer when asking again fails', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown: TEXT });
    fake.script('openai', ok('openai', LOST), fail('openai', 400));
    const { job } = await s.client.ai.rewrite(work.id, { provider: 'openai', mode: 'shorten' });
    await s.ai.drain();
    expect(rewriteOf(await s.client.ai.job(job.id))).toMatchObject({
      full_markdown: LOST,
      references: KEPT_ALL,
    });
  });

  it.each([
    ['a changed path', SHORT.replace('assets/b.png', 'assets/B.png'), 'assets/b.png'],
    ['a lost attachment', SHORT.replace('[記錄表](assets/log.xlsx)', '記錄表'), 'assets/log.xlsx'],
    [
      'a changed link',
      SHORT.replace('example.com/water', 'example.com/watering'),
      'https://example.com/water',
    ],
    ['a lost video', SHORT.replace(/<video.*\n/, ''), 'assets/c.mp4'],
  ])('finds %s', async (_, reply, path) => {
    const { result } = await rewrite([reply, reply], { mode: 'polish' });
    expect(result?.references?.missing).toEqual([path]);
  });

  it('finds a picture and a link that were not in the text', async () => {
    const reply = `${SHORT}\n![收成](assets/harvest.png)\n\n[更多](https://example.org/more)\n`;
    const { result } = await rewrite([reply, reply], { mode: 'expand' });
    expect(result?.references).toEqual({
      missing: [],
      added: ['assets/harvest.png', 'https://example.org/more'],
    });
  });

  it('does what the author asks with a picture', async () => {
    const one = await rewrite([LOST], { mode: 'custom', instruction: '縮短，刪掉第二張圖' });
    expect(one.fake.for('openai')).toHaveLength(1);
    expect(one.result?.references).toBeUndefined();
    const swapped = SHORT.replace('assets/b.png', 'assets/new.png');
    const two = await rewrite([swapped], {
      mode: 'custom',
      instruction: '把第二張圖換成 assets/new.png',
    });
    expect(two.result?.references).toBeUndefined();
  });

  it('keeps the other pictures when only one was to go', async () => {
    const none = LOST.replace('![小苗](assets/a.png)\n\n', '');
    const { result } = await rewrite([none, none], {
      mode: 'custom',
      instruction: '刪掉第二張圖',
    });
    expect(result?.references).toEqual({ missing: ['assets/a.png'], added: [] });
  });

  it('checks a selection, and text written on', async () => {
    const from = TEXT.indexOf('## 澆水');
    const selection = { start: from, end: TEXT.length };
    const { result } = await rewrite(['## 澆水\n\n每早澆水。', '## 澆水\n\n每早澆水。'], {
      mode: 'shorten',
      selection,
    });
    expect(result?.references?.missing).toEqual([
      'assets/b.png',
      'assets/c.mp4',
      'https://example.com/water',
    ]);
    const more = '入夏開始結果。\n\n![果實](assets/fruit.png)';
    const { result: on } = await rewrite([more, more], { mode: 'continue' });
    expect(on?.references).toEqual({ missing: [], added: ['assets/fruit.png'] });
  });

  it('does not write a draft with a picture that is nowhere', async () => {
    const draft = '先選苗。\n\n![苗](assets/seedling.png)';
    const { s, fake, work, result } = await rewrite([draft, draft], { mode: 'draft' }, '');
    expect(fake.for('openai')).toHaveLength(2);
    expect(result).toMatchObject({
      text: `${draft}\n`,
      draft: { status: 'skipped', reason: null, revision_id: null },
      references: { missing: [], added: ['assets/seedling.png'] },
    });
    expect((await s.client.works.get(work.id)).markdown).toBe('');
  });
});

describe('the conversation', () => {
  const full = { kind: 'body' as const, scope: 'full' as const };
  async function ask(
    replies: StreamScript[],
    over: Partial<SendConversationMessageRequest>,
    markdown = TEXT,
    type: 'article' | 'image' = 'article',
  ) {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown, type });
    fake.script('openai', ...replies.map((r) => streamed('openai', r)));
    const sent = await s.client.conversation.send(work.id, {
      text: '',
      target: full,
      base_revision: work.current_revision_id,
      idempotency_key: randomUUID(),
      provider: 'openai',
      ...over,
    });
    await s.ai.drain();
    const items = (await s.client.conversation.list(work.id)).items;
    const done = items.find((m) => m.id === sent.assistant.id) as ConversationMessage;
    return { s, fake, work, done, after: await s.client.works.get(work.id) };
  }
  const says = (text: string): StreamScript => ({ chunks: [text] });
  const writes = (text: string): StreamScript => ({ chunks: ['改好了。'], tool: { text } });

  it.each([
    { name: 'polish' },
    { name: 'shorten' },
    { name: 'expand' },
    { name: 'tone', tone: '輕鬆口語' },
  ] as const)('$name: asks again when a picture is gone', async (command) => {
    const { fake, done, after } = await ask([says(LOST), says(SHORT)], { command });
    expect(fake.for('openai')).toHaveLength(2);
    expect(sentTo(fake, 1)).toContain('不能使用');
    expect(done).toMatchObject({ status: 'done', conflict: null });
    expect(after.markdown).toBe(SHORT);
  });

  it('writes nothing when stopped while asking again', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown: TEXT });
    fake.script(
      'openai',
      streamed('openai', says(LOST)),
      streamed('openai', { chunks: [SHORT, '完'], pauseAfter: 2, pauseMs: 3000 }),
    );
    const sent = await s.client.conversation.send(work.id, {
      text: '',
      command: { name: 'shorten' },
      target: full,
      base_revision: work.current_revision_id,
      idempotency_key: randomUUID(),
      provider: 'openai',
    });
    await vi.waitFor(
      () => {
        expect(fake.for('openai')).toHaveLength(2);
      },
      { timeout: 5000, interval: 10 },
    );
    await s.client.ai.cancel(sent.job?.id ?? '');
    await s.ai.drain();
    const items = (await s.client.conversation.list(work.id)).items;
    expect(items.find((m) => m.id === sent.assistant.id)?.status).toBe('stopped');
    expect((await s.client.works.get(work.id)).markdown).toBe(TEXT);
  });

  it('writes nothing and keeps the text when the picture is still gone', async () => {
    const { work, done, after } = await ask([says(LOST), says(LOST)], {
      command: { name: 'shorten' },
    });
    expect(after.current_revision_id).toBe(work.current_revision_id);
    expect(done).toMatchObject({
      status: 'conflict',
      result: null,
      conflict: {
        candidate: LOST.trim(),
        current_revision: work.current_revision_id,
        references: KEPT_ALL,
      },
    });
    expect(done.text).toContain('少了 1 張圖片');
    expect(done.text).toContain('assets/b.png');
  });

  it('checks the rewrite asked for in words, whole and selected', async () => {
    const whole = await ask([writes(LOST), writes(SHORT)], { text: '寫短一點' });
    expect(whole.after.markdown).toBe(SHORT);
    expect(whole.done.text).toBe('改好了。');

    const start = TEXT.indexOf('## 澆水');
    const target = {
      kind: 'body' as const,
      scope: 'range' as const,
      range: { start, end: TEXT.length },
    };
    const cut = '## 澆水\n\n每早澆水，看 https://example.com/water 。';
    const part = await ask([writes(cut), writes(cut)], { text: '寫短一點', target });
    expect(part.after.markdown).toBe(TEXT);
    expect(part.done.conflict?.references?.missing).toEqual(['assets/b.png', 'assets/c.mp4']);
  });

  it.each([
    ['刪掉第二張圖', LOST],
    ['把澆水那張圖片拿掉', LOST],
    ['刪掉 assets/b.png', LOST],
    ['Remove the second image', LOST],
    ['圖片換成 assets/new.png', SHORT.replace('assets/b.png', 'assets/new.png')],
    ['刪掉澆水那一節', TEXT.slice(0, TEXT.indexOf('## 澆水'))],
    ['加上這個連結 https://example.org/more', `${SHORT}\n[更多](https://example.org/more)\n`],
  ])('does what was asked: %s', async (text, reply) => {
    const { fake, done, after } = await ask([writes(reply)], { text });
    expect(fake.for('openai')).toHaveLength(1);
    expect(done).toMatchObject({ status: 'done', conflict: null });
    expect(after.markdown.trim()).toBe(reply.trim());
  });

  it.each(['寫短一點，不要刪圖片', '縮短，圖片保留', '刪掉意圖不明的句子', '寫得精簡一點'])(
    'keeps the pictures: %s',
    async (text) => {
      const { done, after } = await ask([writes(LOST), writes(LOST)], { text });
      expect(after.markdown).toBe(TEXT);
      expect(done.conflict?.references).toEqual(KEPT_ALL);
    },
  );

  it('deletes a selection with its picture when asked to, not when asked to polish it', async () => {
    const start = TEXT.indexOf('![澆水]');
    const target = {
      kind: 'body' as const,
      scope: 'range' as const,
      range: { start, end: start + '![澆水](assets/b.png)'.length },
    };
    const gone = await ask([writes('')], { text: '刪除這段', target });
    expect(gone.done.status).toBe('done');
    expect(gone.after.markdown).not.toContain('assets/b.png');
    const kept = await ask([writes(''), writes('')], { text: '潤色這段', target });
    expect(kept.after.markdown).toBe(TEXT);
    expect(kept.done.conflict?.references).toEqual(KEPT_ALL);
  });

  it('keeps the pictures of an image work, and links in its description', async () => {
    const front = '---\ntype: image\nimages:\n  - assets/a.png\n---\n';
    const { after, done } = await ask(
      [says('番茄紅了。'), says('番茄紅了。')],
      { command: { name: 'shorten' } },
      `${front}\n番茄紅了很多，見 https://example.com/water 。\n`,
      'image',
    );
    expect(after.markdown).toContain('https://example.com/water');
    expect(done.conflict).toMatchObject({
      candidate: '番茄紅了。',
      references: { missing: ['https://example.com/water'], added: [] },
    });
  });
});

describe('the Bot', () => {
  const json = (value: unknown) => ok('openai', JSON.stringify(value));
  const plan = (markdown: string, action = 'rewrite') => ({
    action,
    title: action === 'draft' ? '番茄' : '',
    markdown,
    reply: '',
    prepare: false,
    watch: false,
    platforms: [],
  });
  async function ask(text: string, replies: unknown[], withWork = true) {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown: TEXT });
    fake.script('openai', ...replies.map(json));
    const sent = await s.client.bot.send({
      text,
      idempotency_key: randomUUID(),
      provider: 'openai',
      ...(withWork ? { work_id: work.id } : {}),
    });
    const deadline = Date.now() + 5000;
    let task: BotTask | undefined;
    while (Date.now() < deadline) {
      task = (await s.client.bot.list()).items.find((t) => t.id === sent.id);
      if (task !== undefined && task.status !== 'queued' && task.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    return { s, fake, work, task, after: await s.client.works.get(work.id) };
  }

  it('asks again when a picture is gone, and writes the good one', async () => {
    const { fake, task, after } = await ask('改寫這篇', [plan(LOST), plan(SHORT)]);
    expect(fake.for('openai')).toHaveLength(2);
    expect(sentTo(fake, 1)).toContain('不能使用');
    expect(task?.status).toBe('succeeded');
    expect(after.markdown).toBe(SHORT);
  });

  it('writes nothing when it is still gone, says why and keeps the text', async () => {
    const { fake, work, task, after } = await ask('改寫這篇', [plan(LOST), plan(LOST)]);
    // What it may remember from the message is asked for on its own.
    const asked = fake.for('openai').filter((_, n) => sentTo(fake, n).includes('常駐創作助手'));
    expect(asked).toHaveLength(2);
    expect(after.current_revision_id).toBe(work.current_revision_id);
    expect(task?.status).toBe('failed');
    expect(task?.reply).toContain('assets/b.png');
    expect(task?.reply).toContain('每早澆水');
  });

  it('gives the reason and the first text when asking again fails', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown: TEXT });
    fake.script('openai', json(plan(LOST)), json('壞掉的回覆'));
    const { id } = await s.client.bot.send({
      text: '改寫這篇',
      idempotency_key: randomUUID(),
      provider: 'openai',
      work_id: work.id,
    });
    await vi.waitFor(
      async () => {
        const task = (await s.client.bot.list()).items.find((t) => t.id === id);
        expect(task?.status).toBe('failed');
        expect(task?.reply).toContain('assets/b.png');
        expect(task?.reply).toContain('每早澆水');
      },
      { timeout: 5000, interval: 25 },
    );
    expect((await s.client.works.get(work.id)).markdown).toBe(TEXT);
  });

  it('checks links and video too, and does what was asked with a picture', async () => {
    const video = SHORT.replace(/<video.*\n/, '');
    expect((await ask('改寫這篇', [plan(video), plan(video)])).after.markdown).toBe(TEXT);
    const { task, after } = await ask('修改這篇：刪掉第二張圖', [plan(LOST)]);
    expect(task?.status).toBe('succeeded');
    expect(after.markdown).toBe(LOST);
  });

  it('does not start a work with a picture that is nowhere', async () => {
    const made = plan('先選苗。\n\n![苗](assets/seedling.png)', 'draft');
    const { s, task } = await ask('起草一篇種番茄的文章', [made, made], false);
    expect(task?.status).toBe('failed');
    expect((await s.client.works.list()).total).toBe(1);
  });
});

describe('AI writing the description of an image work', () => {
  const OLD = '四月買了四棵小苗，每天早上澆一次水。\n做法看 https://example.com/water 。';
  async function run(replies: string[], extra: Partial<ExtractPublishDataRequest>) {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', type: 'image', description: OLD });
    fake.script(
      'openai',
      ...replies.map((description) => ok('openai', JSON.stringify({ work: { description } }))),
    );
    const { job } = await s.client.ai.extract(work.id, {
      platform: 'xiaohongshu',
      targets: [],
      work_fields: ['description'],
      base_revision: work.current_revision_id,
      provider: 'openai',
      ...extra,
    });
    await s.ai.drain();
    const done = ExtractPublishDataResultSchema.parse((await s.client.ai.job(job.id)).result?.json);
    return { fake, field: done.work_fields?.[0], after: await s.client.works.get(work.id) };
  }

  it.each([{ instruction: 'shorten' }, { instruction: 'optimize' }, { another: true }] as const)(
    'sends back %o without its link, then keeps it as a candidate',
    async (extra) => {
      const bare = '四棵小苗。\n每早澆水。';
      const { fake, field, after } = await run([bare, bare, bare], extra);
      expect(fake.for('openai')).toHaveLength(3);
      expect(sentTo(fake, 1)).toContain('https://example.com/water');
      expect(field).toMatchObject({
        status: 'failed',
        error_code: 'references_changed',
        candidate: bare,
        references: { missing: ['https://example.com/water'], added: [] },
      });
      expect(after.description).toBe(OLD);
    },
  );

  it('takes one that has the link', async () => {
    const good = '四棵小苗，每早澆水。\n看 https://example.com/water 。';
    const { field, after } = await run(['四棵小苗。\n每早澆水。', good], {
      instruction: 'shorten',
    });
    expect(field).toMatchObject({ status: 'written', rewrites: 1 });
    expect(after.description).toBe(good);
  });
});

describe('shortening a whole article takes no section away unseen', () => {
  const ARTICLE = [
    '# 陽台種番茄',
    '',
    '四月買了四棵小苗，放在陰涼的地方兩天。',
    '',
    '## 澆水',
    '',
    '每天早上澆一次，土摸起來乾了才澆。',
    '',
    '![澆水](assets/b.png)',
    '',
    '## 收成',
    '',
    '七月開始採收，紅透再摘，吃不完的做成醬。',
    '',
    '最後把盆土曬兩天，明年再種一輪。',
    '',
  ].join('\n');
  const GOOD = ARTICLE.replace('，放在陰涼的地方兩天', '').replace('，吃不完的做成醬', '');
  const CUT = GOOD.slice(0, GOOD.indexOf('## 收成'));
  const NO_PICTURE = GOOD.replace('![澆水](assets/b.png)\n\n', '');

  async function panel(replies: string[], request: Omit<RewriteRequest, 'provider'>) {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown: ARTICLE });
    fake.script('openai', ...replies.map((r) => ok('openai', r)));
    const { job } = await s.client.ai.rewrite(work.id, { provider: 'openai', ...request });
    await s.ai.drain();
    return { fake, result: rewriteOf(await s.client.ai.job(job.id)) };
  }

  async function chat(replies: string[], text: string) {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '番茄', markdown: ARTICLE });
    fake.script('openai', ...replies.map((r) => streamed('openai', { chunks: [r] })));
    await s.client.conversation.send(work.id, {
      text,
      command: { name: 'shorten' },
      target: { kind: 'body', scope: 'full' },
      base_revision: work.current_revision_id,
      idempotency_key: randomUUID(),
      provider: 'openai',
    });
    await s.ai.drain();
    return { fake, after: (await s.client.works.get(work.id)).markdown.trim() };
  }

  it('asks again once, naming the section, on the panel and in the conversation', async () => {
    const a = await panel([CUT, GOOD], { mode: 'shorten' });
    expect(sentTo(a.fake, 1)).toContain('「## 收成」');
    expect(a.result?.full_markdown.trim()).toBe(GOOD.trim());
    const b = await chat([CUT, GOOD], '');
    expect(sentTo(b.fake, 1)).toContain('「## 收成」');
    expect(b.after).toBe(GOOD.trim());
  });

  it('still takes it when the second one is the same', async () => {
    const a = await panel([CUT, CUT], { mode: 'shorten' });
    expect(a.fake.for('openai')).toHaveLength(2);
    expect(a.result?.full_markdown.trim()).toBe(CUT.trim());
    expect((await chat([CUT, CUT], '')).after).toBe(CUT.trim());
  });

  it('does not swap it for one that lost a picture', async () => {
    const a = await panel([CUT, NO_PICTURE], { mode: 'shorten' });
    expect(a.result?.references).toBeUndefined();
    expect(a.result?.full_markdown.trim()).toBe(CUT.trim());
    expect((await chat([CUT, NO_PICTURE], '')).after).toBe(CUT.trim());
  });

  it('leaves it to the author when they ask for a part to go or name a length', async () => {
    for (const instruction of ['刪掉收成那一節，其他縮短', '縮短成 100 字', '縮短，只留前半']) {
      const { fake } = await panel([CUT], { mode: 'custom', instruction });
      expect(fake.for('openai')).toHaveLength(1);
    }
    const asked = await panel([CUT, GOOD], { mode: 'custom', instruction: '整篇縮短一點' });
    expect(asked.fake.for('openai')).toHaveLength(2);
    expect((await chat([CUT], '收成那節刪掉')).fake.for('openai')).toHaveLength(1);
  });
});
