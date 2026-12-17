import { randomUUID } from 'node:crypto';
import { rewriteOf } from '@qiu-creator/api-client';
import {
  AI_NOTHING_SUPPORTED,
  AI_NOTICE_VERSION,
  type RewriteRequest,
} from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { fail, FakeAiServer, ok, streamed } from './fake-ai.js';
import { startTestServer, type TestServer } from './helpers.js';

/** 起草, 接著往下寫 and 補細節 write nothing the author never said. Fake AI; temp home. */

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

const check = (...items: [number, 'reader' | 'subject' | 'again', string, string, string][]) =>
  ok(
    'openai',
    JSON.stringify({
      items: items.map(([n, about, quote, extra, fix]) => ({ n, about, quote, extra, fix })),
    }),
  );
const bodyOf = (fake: FakeAiServer, n: number): string =>
  JSON.stringify(fake.for('openai')[n]?.body);

async function run(
  markdown: string,
  request: Omit<RewriteRequest, 'provider'>,
  ...replies: Parameters<FakeAiServer['script']>[1][]
) {
  const { s, fake } = await start();
  const work = await s.client.works.create({ title: '陽台種番茄', markdown });
  fake.script('openai', ...replies);
  const { job } = await s.client.ai.rewrite(work.id, { provider: 'openai', ...request });
  await s.ai.drain();
  const done = await s.client.ai.job(job.id);
  const now = (await s.client.works.get(work.id)).markdown;
  return { s, fake, job: done, result: rewriteOf(done), now };
}

describe('用 AI 起草', () => {
  const draft = '很多人怕種不活。\n\n花盆會自動排水。\n\n一個 50 元。有位鄰居說很好種。';

  it('takes out features by the check, and leaves gaps for what rules find', async () => {
    const { fake, job, now } = await run(
      '',
      { mode: 'draft', instruction: '寫上價格。' },
      ok('openai', draft),
      check(
        [1, 'reader', '', '', ''],
        [2, 'subject', '', '會自動排水', ''],
        [3, 'subject', '一個 50 元', '', ''],
      ),
    );
    expect(job.status).toBe('succeeded');
    expect(fake.for('openai')).toHaveLength(2);
    expect(now).toBe('很多人怕種不活。\n\n【待補充：價格】\n');
    expect(bodyOf(fake, 1)).toContain('花盆會自動排水');
  });

  it('asks once more for a draft far too short, and writes what comes', async () => {
    const long = '很多人怕種不活，其實先看土。'.repeat(12);
    const { fake, job, now } = await run(
      '',
      { mode: 'draft', target_chars: 300 },
      ok('openai', '很多人怕種不活。'),
      ok('openai', `## 先看土\n\n${long}`),
      check(),
    );
    expect(job.status).toBe('succeeded');
    expect(bodyOf(fake, 0)).toContain('至少 225 字');
    expect(bodyOf(fake, 1)).toContain('上一次只寫了約 8 字');
    expect(now).toContain(long);

    const still = await run(
      '',
      { mode: 'draft', target_chars: 300 },
      ok('openai', '很多人怕種不活。'),
      ok('openai', '很多人怕種不活，葉子垂了。'),
      check(),
    );
    expect(still.fake.for('openai')).toHaveLength(3);
    expect(still.now).toBe('很多人怕種不活，葉子垂了。\n');
  });

  it.each([
    ['shorter', '種番茄先看土。'],
    ['about something else', 'default reply '.repeat(30)],
    ['nothing', ''],
  ])('keeps the first draft when the second one is %s', async (_, second) => {
    const first = '陽台種番茄，很多人怕種不活。\n\n葉子垂了就是缺水，先看土再澆。';
    const { job, now } = await run(
      '',
      { mode: 'draft', target_chars: 300 },
      ok('openai', first),
      ok('openai', second),
      check(),
    );
    expect(job.status).toBe('succeeded');
    expect(now).toBe(`${first}\n`);
  });

  it('keeps the first draft when a longer one lost what the author told', async () => {
    const instruction = '我家的番茄種在朝南的陽台，盆底鑽了六個洞。';
    const first = '陽台種番茄不難。我家的番茄種在朝南的陽台，盆底鑽了六個洞。';
    const other = '陽台種番茄，先看土再澆水，葉子垂了就是缺水。'.repeat(8);
    const ask = async (second: string) =>
      (
        await run(
          '',
          { mode: 'draft', target_chars: 300, instruction },
          ok('openai', first),
          ok('openai', second),
          check(),
        )
      ).now;
    expect(await ask(other)).toBe(`${first}\n`);
    expect(await ask(`${first}${other}`)).toContain(other);
  });

  it('plans a text on a product without sections that would make things up, and says it is short', async () => {
    const { fake, result, job } = await run(
      '',
      { mode: 'draft', target_chars: 1500, instruction: '點餐助手，客人掃碼就能點餐。' },
      ok('openai', `## 以前怎麼點\n\n${'中午人一多，抄單就容易漏。'.repeat(60)}`),
      check(),
    );
    expect(job.status).toBe('succeeded');
    expect(bodyOf(fake, 0)).toContain('全文約 1040 字');
    expect(bodyOf(fake, 0)).toContain('不要寫取捨、疏漏');
    // Long enough for what it was asked: no second try.
    expect(fake.for('openai')).toHaveLength(2);
    expect(result?.short).toMatchObject({ wanted: 1500 });

    const enough = await run(
      '',
      { mode: 'draft', target_chars: 300 },
      ok('openai', '很多人怕種不活，其實先看土。'.repeat(22)),
      check(),
    );
    expect(enough.result?.short).toBeUndefined();
    expect(bodyOf(enough.fake, 0)).toContain('常見疏漏');
  });

  it('writes what anyone knows instead of asking the author for it', async () => {
    const gap = '## 先看土\n\n土乾了再澆。\n\n## 要準備什麼\n\n【待補充：需要準備的物品清單】';
    const full = '## 先看土\n\n土乾了再澆。\n\n## 要準備什麼\n\n先準備有洞的盆和一把小鏟子。';
    const again = await run('', { mode: 'draft' }, ok('openai', gap), ok('openai', full), check());
    expect(bodyOf(again.fake, 1)).toContain('一個【待補充】都不要留');
    expect(again.now.trim()).toBe(full);
    // Still asked: the section goes, heading and all.
    const still = await run('', { mode: 'draft' }, ok('openai', gap), ok('openai', gap), check());
    expect(still.now.trim()).toBe('## 先看土\n\n土乾了再澆。');
    // Named by the author: theirs to fill in, in one call less.
    const named = await run(
      '',
      { mode: 'draft', instruction: '寫上需要準備的物品清單。' },
      ok('openai', gap),
      check(),
    );
    expect(named.fake.for('openai')).toHaveLength(2);
    expect(named.now).toContain('【待補充：需要準備的物品清單】');
  });

  it('still holds to the rules when the check fails', async () => {
    const { job, now } = await run('', { mode: 'draft' }, ok('openai', draft), fail('openai', 500));
    expect(job.status).toBe('succeeded');
    expect(now).not.toContain('鄰居說');
    expect(now).not.toContain('50');
  });

  it('counts the check in the estimate and in what was used', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '陽台種番茄', markdown: '種了番茄。\n' });
    const cost = async (mode: 'polish' | 'expand') =>
      (await s.client.ai.estimateRewrite(work.id, { provider: 'openai', mode })).estimate;
    expect((await cost('expand')).input_tokens).toBeGreaterThan(
      (await cost('polish')).input_tokens,
    );
    fake.script('openai', ok('openai', '種了番茄。'), check());
    const one = await s.client.ai.rewrite(work.id, { provider: 'openai', mode: 'polish' });
    const two = await s.client.ai.rewrite(work.id, { provider: 'openai', mode: 'continue' });
    await s.ai.drain();
    expect(one.job.id).not.toBe(two.job.id);
  });
});

describe('接著往下寫 and 補細節', () => {
  const TEXT = '我種了 4 棵番茄，每天早上澆水。\n';

  it('checks only what is new', async () => {
    const { fake, result } = await run(
      TEXT,
      { mode: 'continue' },
      ok('openai', '澆水前先看土乾了沒。產量提高了三倍。'),
      check([1, 'reader', '', '', ''], [2, 'subject', '', '產量提高了三倍', '']),
    );
    expect(result?.text.trim()).toBe('澆水前先看土乾了沒。');
    expect(bodyOf(fake, 1).split('<文章>')[1]).not.toContain('4 棵');
  });

  it.each<[string, ReturnType<typeof ok>[]]>([
    ['an empty answer', [ok('openai', '')]],
    ['the author’s words again', [ok('openai', '陽台種番茄。每天早上澆水。'), check()]],
    // No sentence to check: one call.
    ['nothing but gaps', [ok('openai', '【待補充：收成的時間】')]],
  ])('has nothing to add: %s', async (_, replies) => {
    const { fake, job, now } = await run(TEXT, { mode: 'continue' }, ...replies);
    expect(job).toMatchObject({
      status: 'failed',
      error_code: 'nothing_to_add',
      error_detail: null,
      result: null,
    });
    expect(job.attempts).toBe(1);
    expect(job.usage?.input_tokens ?? 0).toBeGreaterThan(0);
    expect(fake.for('openai')).toHaveLength(replies.length);
    expect(now).toBe(TEXT);
  });

  it.each<[string, string, Parameters<typeof check>]>([
    [
      'put in another way',
      '說到澆水，早上是固定的時段。番茄一共就那麼四棵。',
      [
        [1, 'again', '每天早上澆水', '', ''],
        [2, 'again', '我種了 4 棵番茄', '', ''],
      ],
    ],
    ['in another order', '每天早上澆水，我種了 4 棵番茄。', []],
    [
      'once mended',
      '水壺放在門邊，每天早上澆水。',
      [[1, 'subject', '每天早上澆水', '水壺放在門邊', '每天早上澆水。']],
    ],
  ])('has nothing to add to its own words %s', async (_, text, items) => {
    const { job, now } = await run(TEXT, { mode: 'continue' }, ok('openai', text), check(...items));
    expect(job).toMatchObject({
      status: 'failed',
      error_code: 'nothing_to_add',
      error_detail: null,
    });
    expect(now).toBe(TEXT);
  });

  it('has nothing to add when all of it is copied from the text', async () => {
    const { job, now } = await run(
      TEXT,
      { mode: 'continue' },
      ok('openai', '我種了 4 棵番茄。\n\n每天早上澆水。'),
      check(),
    );
    expect(job).toMatchObject({ status: 'failed', error_code: 'nothing_to_add' });
    expect(now).toBe(TEXT);
  });

  it('does not take a few new words for the old ones', async () => {
    const { result } = await run(TEXT, { mode: 'continue' }, ok('openai', '再鬆土。'), check());
    expect(result?.text.trim()).toBe('再鬆土。');
  });

  it('goes on with what was said before when some of it is new', async () => {
    const { result } = await run(
      TEXT,
      { mode: 'continue' },
      ok('openai', '每天早上澆水。水要慢慢倒，等它滲下去再倒第二輪。'),
      check([1, 'reader', '', '', '']),
    );
    expect(result?.text).toContain('水要慢慢倒');
  });

  it('begins on its own after words of the author it gave again', async () => {
    const { result } = await run(
      TEXT,
      { mode: 'continue' },
      ok('openai', `${TEXT.trim()}而很多人種不活，是因為沒先看土。`),
      check([1, 'reader', '', '', '']),
    );
    expect(result?.text.trim()).toBe('很多人種不活，是因為沒先看土。');
  });

  it('says so when nothing the model wrote could be backed up', async () => {
    const { job, now } = await run(
      TEXT,
      { mode: 'continue' },
      ok('openai', '產量提高了三倍。'),
      check([1, 'subject', '', '產量提高了三倍', '']),
    );
    expect(job).toMatchObject({
      status: 'failed',
      error_code: 'nothing_to_add',
      error_detail: AI_NOTHING_SUPPORTED,
      result: null,
    });
    expect(job.error).not.toContain('寫完');
    expect(job.usage?.input_tokens ?? 0).toBeGreaterThan(0);
    expect(now).toBe(TEXT);
  });

  it.each(['draft', 'polish'] as const)('an empty %s is still no answer', async (mode) => {
    const { job } = await run(mode === 'draft' ? '' : TEXT, { mode }, ok('openai', ''));
    expect(job).toMatchObject({ status: 'failed', error_code: 'invalid_output' });
  });

  it('gives the author’s sentence back instead of what it grew into', async () => {
    const { result } = await run(
      TEXT,
      { mode: 'expand' },
      ok('openai', '我種了 4 棵番茄，每天早上澆水，產量提高了三倍。'),
      check([1, 'subject', '', '產量提高了三倍', '']),
    );
    expect(result?.full_markdown).toBe(TEXT);
  });

  it('does the same for 補細節 in the conversation', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '陽台種番茄', markdown: TEXT });
    fake.script(
      'openai',
      streamed('openai', { chunks: [`${TEXT}\n早上澆水，水才不會馬上曬乾。還能用手機遙控。`] }),
      check([1, 'reader', '', '', ''], [2, 'subject', '', '還能用手機遙控', '']),
    );
    await s.client.conversation.send(work.id, {
      text: '',
      command: { name: 'expand' },
      target: { kind: 'body', scope: 'full' },
      base_revision: work.current_revision_id,
      idempotency_key: randomUUID(),
      provider: 'openai',
    });
    await s.ai.drain();
    expect((await s.client.works.get(work.id)).markdown.trim()).toBe(
      `${TEXT}\n早上澆水，水才不會馬上曬乾。`,
    );
  });
});
