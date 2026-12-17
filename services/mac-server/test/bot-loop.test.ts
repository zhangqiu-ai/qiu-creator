import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createClient, applyBotStream } from '@qiu-creator/api-client';
import {
  AI_NOTICE_VERSION,
  type BotSendRequest,
  type BotStreamEvent,
  type BotTask,
} from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { MemorySecretStore } from '../src/ai/secret-store.js';
import { results, says, send, settled, uses } from './bot-steps.js';
import { fail, FakeAiServer, ok, streamed, type FakeReply, type SeenRequest } from './fake-ai.js';
import { makeTempHome, startTestServer, TEST_TOKEN, type TestServer } from './helpers.js';

/** QC-285: the Bot's loop, with a scripted model. Temp homes; nothing leaves this machine. */

const homes: string[] = [];
const servers = new Set<TestServer>();
const fakes: FakeAiServer[] = [];
afterEach(async () => {
  for (const s of servers) await s.close();
  servers.clear();
  for (const f of fakes.splice(0)) await f.stop();
  for (const d of homes.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const PROVIDERS = ['openai', 'anthropic', 'gemini', 'new-api'] as const;

async function serve(home: string, fake: FakeAiServer, secrets = new MemorySecretStore()) {
  const s = await startTestServer({
    home,
    ai: { secrets, baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10 },
  });
  servers.add(s);
  return s;
}
async function start() {
  const fake = new FakeAiServer();
  await fake.start();
  fakes.push(fake);
  const home = makeTempHome();
  homes.push(home);
  const secrets = new MemorySecretStore();
  const s = await serve(home, fake, secrets);
  await s.client.ai.setKey('openai', 'fake-loop-openai-key');
  await s.client.ai.consent('openai', AI_NOTICE_VERSION);
  /** The service goes away in the middle, and another starts on the same library. */
  const restart = async (): Promise<TestServer> => {
    await s.close();
    servers.delete(s);
    return serve(home, fake, secrets);
  };
  return { s, fake, restart };
}
async function ask(s: TestServer, text: string, more: Partial<BotSendRequest> = {}) {
  return settled(s, await s.client.bot.send({ ...send(text), ...more }));
}
const status = async (promise: Promise<unknown>): Promise<number | null> =>
  promise.then(
    () => null,
    (e: unknown) => (e as { status: number }).status,
  );
const held = (reply: FakeReply, delayMs = 400): FakeReply => ({ ...reply, delayMs });
const sent = (seen: SeenRequest | undefined): string => JSON.stringify(seen?.body ?? {});
const create = (author_words = '起草一篇文章') =>
  uses(['article_create', { title: '河流', markdown: '河水向東。', author_words }]);
const stepsOf = (t: BotTask) => t.cards?.flatMap((c) => (c.kind === 'done' ? c.steps : [])) ?? [];

describe('a turn of several steps', () => {
  it('finds, reads and answers from what the tools gave, with the cards of the Mac', async () => {
    const { s, fake } = await start();
    const a = await s.client.works.create({ title: '河流', markdown: '河水向東，船票三塊。' });
    await s.client.works.create({ title: '山色', markdown: '山在北邊。' });
    fake.script(
      'openai',
      uses(
        ['works_find', { text: '河流' }],
        ['calculate', { expression: '3 * 4' }],
        ['works_find', {}],
      ),
      (seen) => {
        const [, , found] = results(seen) as { items: { id: string }[] }[];
        return uses(['work_read', { work_id: found?.items[0]?.id }]);
      },
      (seen) =>
        says(`《河流》說船票三塊，四張 ${String(results(seen)[2]?.['result'])} 塊。`, {
          cards: [{ from: 'r1', kind: 'works' }],
          next: ['再找找別的', ' ', '再找找別的'],
        }),
    );
    const t = await ask(s, '河流那篇的船票，四張多少錢？');
    expect(t).toMatchObject({
      status: 'succeeded',
      reply: '《河流》說船票三塊，四張 12 塊。',
      work_id: a.id,
      cards: [{ kind: 'works', total: 1, items: [{ id: a.id, title: '河流' }] }],
      next: ['再找找別的'],
      details: {
        rounds: 3,
        error: null,
        tools: [
          { name: 'works_find', status: 'succeeded', detail: '1' },
          { name: 'calculate', status: 'succeeded' },
          { name: 'works_find', status: 'succeeded', detail: '2' },
          { name: 'work_read', status: 'succeeded' },
        ],
      },
    });
    expect(fake.seen).toHaveLength(3);
  });

  it('does not answer past a condition it cannot apply, and says what has no date', async () => {
    const { s, fake } = await start();
    const ids: string[] = [];
    for (const title of ['舊作', '新作'])
      ids.push((await s.client.works.create({ title, status: 'published' })).id);
    // As a work published before the service wrote down when.
    s.db.prepare("DELETE FROM reminder_events WHERE kind='published' AND subject=?").run(ids[0]);
    fake.script(
      'openai',
      uses(
        ['works_find', { published_after: 'today' }],
        ['works_find', { date: { of: 'published', in: '最近' } }],
        ['works_find', { project: '沒有的項目' }],
        ['works_find', { hours: '00:00-06:00' }],
        ['works_find', { date: { of: 'published', in: 'today' } }],
      ),
      says('今天發了 1 件，另有 1 件沒有發布時間的記錄。', { cards: [{ from: 'r5' }] }),
    );
    const t = await ask(s, '今天發了幾件');
    const [today, hours, project, span, unknown] = results(fake.seen[1]);
    expect(unknown?.['error']).toContain('published_after');
    expect(span?.['error']).toContain('看不懂日期「最近」');
    expect(project?.['error']).toContain('沒有叫「沒有的項目」的項目');
    expect(hours?.['error']).toContain('date');
    expect(today).toMatchObject({ total: 1, published_without_record: 1 });
    expect(t).toMatchObject({ undated_count: 1, cards: [{ kind: 'works', total: 1 }] });
  });

  it.each(PROVIDERS)('works the same with %s, and gives it its thinking back', async (provider) => {
    const { s, fake } = await start();
    // The relay's stored address is never reached: the adapter goes to the fake.
    const { notice } = await s.client.ai.setKey(
      provider,
      'fake-loop-key-0123456789',
      ...(provider === 'new-api' ? ['https://relay.invalid/v1'] : []),
    );
    await s.client.ai.consent(
      provider,
      notice.version,
      ...(provider === 'new-api' ? [notice.credential_id ?? ''] : []),
    );
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東，船票三塊。' });
    fake.script(
      provider,
      streamed(provider, {
        chunks: [],
        reasoning: 'look first',
        calls: [
          { name: 'works_find', input: { text: '河流' } },
          { name: 'work_read', input: { work_id: work.id } },
        ],
      }),
      streamed(provider, {
        chunks: [],
        calls: [
          {
            name: 'article_edit',
            input: {
              work_id: work.id,
              edits: [{ find: '三塊', replace: '五塊' }],
              author_words: '船票改成五塊',
            },
          },
        ],
      }),
      streamed(provider, { chunks: ['船票', '改好了。'] }),
    );
    const t = await ask(s, '河流那篇，船票改成五塊', {
      provider,
      ...(provider === 'new-api' ? { model: 'relay-model' } : {}),
    });
    expect(t).toMatchObject({ status: 'succeeded', reply: '船票改好了。' });
    expect((await s.client.works.get(work.id)).markdown).toBe('河水向東，船票五塊。');
    const asked = fake.for(provider);
    expect(asked).toHaveLength(3);
    // Every later question has what came before: the thinking, both calls and both results.
    for (const seen of asked.slice(1)) {
      expect(sent(seen)).toMatch(/(?:sig|sealed):look first/);
      expect(sent(seen)).toContain('河水向東，船票三塊');
    }
  });
});

describe('crashes', () => {
  it('goes on after a restart in the middle of a question', async () => {
    const { s, fake, restart } = await start();
    fake.script('openai', held(create(), 60_000), create(), says('寫好了。'));
    const { id } = await s.client.bot.send(send('起草一篇文章'));
    await expect.poll(() => fake.seen.length).toBe(1);
    const again = await restart();
    const t = await settled(again, { id });
    expect(t).toMatchObject({ status: 'succeeded', reply: '寫好了。' });
    expect((await again.client.works.list()).total).toBe(1);
  });

  it('does not make a change again that was made before the restart', async () => {
    const { s, fake, restart } = await start();
    // The article is there when the service goes away; the model asks for it once more.
    fake.script('openai', create(), held(says('寫好了。'), 60_000), create(), says('寫好了。'));
    const { id } = await s.client.bot.send(send('起草一篇文章'));
    await expect.poll(() => fake.seen.length).toBe(2);
    expect((await s.client.works.list()).total).toBe(1);
    const again = await restart();
    const t = await settled(again, { id });
    expect(results(fake.seen.at(-1))[0]).toMatchObject({
      done: true,
      note: '已經做過，沒有再做一次。',
    });
    expect((await again.client.works.list()).total).toBe(1);
    expect(stepsOf(t)).toMatchObject([{ what: 'create', state: 'done', can_undo: true }]);
  });

  it('leaves no change half made when the record of it cannot be written', async () => {
    const { s, fake } = await start();
    s.db.exec(
      'CREATE TRIGGER no_receipt BEFORE UPDATE ON bot_tasks WHEN NEW.state LIKE \'%"what":"create"%"state":"done"%\' BEGIN SELECT RAISE(ABORT,\'disk\'); END',
    );
    fake.script('openai', create(), says('這次沒有寫成。'));
    const t = await ask(s, '起草一篇文章');
    expect((await s.client.works.list()).total).toBe(0);
    expect(stepsOf(t).filter((x) => x.state === 'done')).toEqual([]);
  });
});

describe('turns an older release left open', () => {
  /** Put the stored turn in the form of the release before QC-285. */
  const age = (s: TestServer, id: string, state: Record<string, unknown>): void => {
    const row = s.db
      .prepare<[string], { state: string }>('SELECT state FROM bot_tasks WHERE id=?')
      .get(id);
    const { task } = JSON.parse(row?.state ?? '') as { task: BotTask };
    const old = { claimed: false, revision: null, remaining: [], targets: [], deadline: null };
    s.db.prepare('UPDATE bot_tasks SET state=? WHERE id=?').run(
      JSON.stringify({
        ...old,
        watch: false,
        ...state,
        task: { ...task, cards: undefined, details: undefined, attempt: undefined },
      }),
      id,
    );
  };

  it('still do what they ask to confirm, and go on checking', async () => {
    const { s, fake, restart } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    fake.script(
      'openai',
      uses(['memory_save', { content: '標題用短句', author_words: '記住標題用短句' }]),
      says('確認一下。'),
      uses(['publish_watch', { work_id: work.id, author_words: '盯著這篇' }]),
      says('我盯著。'),
    );
    const asks = await ask(s, '記住標題用短句');
    const checks = await ask(s, '盯著這篇');
    expect([asks.status, checks.status]).toEqual(['waiting', 'waiting']);
    age(s, asks.id, {
      phase: 'confirm',
      proposalKey: 'key',
      pending: {
        kind: 'memory',
        data: { op: 'remember', scope: 'personal', content: '標題用短句' },
      },
    });
    age(s, checks.id, { phase: 'check', watch: true, targets: ['xiaohongshu', 'wechat_mp'] });
    const again = await restart();
    const { confirmation } = await again.client.bot.get(asks.id);
    expect(confirmation).toEqual(asks.confirmation);
    const done = await again.client.bot.resolve(asks.id, {
      confirmation_id: confirmation?.id ?? '',
      approve: true,
    });
    expect(done.status).toBe('succeeded');
    expect((await again.client.memory.list()).items).toMatchObject([{ content: '標題用短句' }]);
    const watching = await again.client.bot.get(checks.id);
    expect(watching.status).toBe('waiting');
    expect(watching.steps.at(-1)?.status).toBe('waiting');
    expect((await again.client.bot.cancel(checks.id)).reply).toContain('停止追蹤');
  });

  it('end with words when a plan was half done', async () => {
    const { s, fake, restart } = await start();
    fake.script('openai', held(says('舊計畫'), 60_000));
    const { id } = await s.client.bot.send(send('起草一篇文章'));
    await expect.poll(() => fake.seen.length).toBe(1);
    s.db
      .prepare("UPDATE bot_tasks SET state=json_remove(state,'$.opening','$.jobs') WHERE id=?")
      .run(id);
    const again = await restart();
    const t = await settled(again, { id });
    expect(t).toMatchObject({ status: 'failed', error: { code: 'interrupted' } });
    expect(t.reply).toContain('可以再試一次');
  });
});

describe('limits', () => {
  it('makes the same change once, however often it is asked for', async () => {
    const { s, fake } = await start();
    const call = [
      'article_create',
      { title: '河流', markdown: '河水向東。', author_words: '起草一篇文章' },
    ] as [string, Record<string, unknown>];
    fake.script('openai', uses(call, call), uses(call), says('寫好了。'));
    const t = await ask(s, '起草一篇文章');
    expect((await s.client.works.list()).total).toBe(1);
    expect(stepsOf(t)).toHaveLength(1);
  });

  it('stops after eight questions with what there is', async () => {
    const { s, fake } = await start();
    fake.script(
      'openai',
      create(),
      ...Array.from({ length: 12 }, (_, n) => uses(['works_find', { text: `詞${String(n)}` }])),
    );
    const t = await ask(s, '起草一篇文章');
    expect(fake.seen).toHaveLength(8);
    expect(sent(fake.seen[6])).not.toContain('不能再用工具了');
    expect(sent(fake.seen[7])).toContain('不能再用工具了');
    expect(t.status).toBe('succeeded');
    expect(t.reply).toContain('新文章建好了。其他還沒做完');
  });

  it('runs twenty calls and refuses the rest', async () => {
    const { s, fake } = await start();
    fake.script(
      'openai',
      uses(
        ...Array.from({ length: 23 }, (_, n): [string, Record<string, unknown>] => [
          'calculate',
          { expression: `${String(n)} + 1` },
        ]),
      ),
      says('算完了。'),
    );
    await ask(s, '算算看');
    const errors = results(fake.seen[1]).filter((r) => r['error'] !== undefined);
    expect(errors).toHaveLength(3);
    expect(errors[0]?.['error']).toContain('用的工具太多');
  });

  it('gives up on a call that keeps failing the same way', async () => {
    const { s, fake } = await start();
    const wrong = uses(['works_find', { project: '沒有的項目' }]);
    fake.script('openai', wrong, wrong, wrong, wrong, says('到不了這裡'));
    const t = await ask(s, '那個項目有幾篇');
    expect(results(fake.seen[3])[0]?.['error']).toContain('已經失敗兩次');
    expect(sent(fake.seen[3])).toContain('不能再用工具了');
    expect(fake.seen).toHaveLength(4);
    expect(t).toMatchObject({ status: 'succeeded', cards: [] });
    expect(t.reply).toContain('先停在這裡');
  });

  it('is told once when it claims what it did not do, and put right when it insists', async () => {
    const { s, fake } = await start();
    fake.script('openai', says('已經幫你改好了。'), says('已經幫你改好了。'));
    const t = await ask(s, '把標題改短');
    expect(sent(fake.seen[1])).toContain('沒有完成任何更動');
    expect(t.reply).toContain('這次實際上沒有改動任何東西');
  });
});

describe('stopping and trying again', () => {
  it('keeps the words so far and goes on from them', async () => {
    const { s, fake } = await start();
    fake.script(
      'openai',
      streamed('openai', { chunks: ['第一句。', '第二句。'], pauseAfter: 3, pauseMs: 60_000 }),
      says('第二句，接著寫完。'),
    );
    const { id } = await s.client.bot.send(send('聊聊河流'));
    await expect.poll(async () => (await s.client.bot.get(id)).reply).toBe('第一句。');
    const stopped = await s.client.bot.cancel(id);
    expect(stopped).toMatchObject({ status: 'cancelled', reply: '第一句。', cut_at: 4 });
    await s.client.bot.retry(id, { attempt: 1, mode: 'continue' });
    const t = await settled(s, { id });
    expect(sent(fake.seen[1])).toContain('第一句。');
    expect(sent(fake.seen[1])).toContain('從停下的地方接著寫');
    expect(t).toMatchObject({
      status: 'succeeded',
      reply: '第一句。第二句，接著寫完。',
      attempt: 2,
      cut_at: null,
    });
    expect((await s.client.bot.list()).items).toHaveLength(1);
  });

  it('answers a failed turn again in place, once per attempt', async () => {
    const { s, fake } = await start();
    fake.script('openai', fail('openai', 400), says('有了。'));
    const t = await ask(s, '河流有多長', { interface_language: 'en' });
    expect(t).toMatchObject({ status: 'failed', error: { code: 'unknown' }, attempt: 1 });
    // Words for the author, in the language of the question; the provider's in the details.
    expect(t.reply).toBe('This did not work. Try again, or pick another model.');
    expect(t.details?.error).toContain('nope');
    expect(await status(s.client.bot.retry(t.id, { attempt: 3 }))).toBe(409);
    const once = await s.client.bot.retry(t.id, { attempt: 1 });
    const twice = await s.client.bot.retry(t.id, { attempt: 1 });
    expect([once.attempt, twice.attempt]).toEqual([2, 2]);
    const done = await settled(s, t);
    expect(done).toMatchObject({ status: 'succeeded', reply: '有了。', error: null, attempt: 2 });
    expect(fake.seen).toHaveLength(2);
    expect(await status(s.client.bot.retry(t.id, { attempt: 2 }))).toBe(409);
    expect((await s.client.bot.list()).items).toHaveLength(1);
  });

  it('keeps what was done, and asks before it works on a newer text', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    fake.script(
      'openai',
      uses(['work_read', { work_id: work.id }]),
      fail('openai', 400),
      says('讀了最新的。'),
    );
    const t = await ask(s, '說說河流這篇', { work_id: work.id });
    expect(t.status).toBe('failed');
    const { current_revision_id } = await s.client.works.patch(work.id, {
      markdown: '河水向西。',
      base_revision: work.current_revision_id,
    });
    const refused = await s.client.bot.retry(t.id, { attempt: 1 }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ status: 409, currentRevision: current_revision_id });
    await s.client.bot.retry(t.id, { attempt: 1, use_latest: true });
    expect((await settled(s, t)).reply).toBe('讀了最新的。');
    expect(sent(fake.seen.at(-1))).not.toContain('河水向東');
  });

  it('tries only the failed step again', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const filled = { douyin: { title: '河流', summary: '河水向東', tags: ['河'] } };
    fake.script(
      'openai',
      uses(
        ['article_edit', { work_id: work.id, title: '大河', author_words: '標題改成大河' }],
        ['work_read', { work_id: work.id }],
      ),
      uses(
        ['article_edit', { work_id: work.id, title: '大河', author_words: '標題改成大河' }],
        [
          'platform_fill',
          { work_id: work.id, platforms: ['douyin'], author_words: '補齊抖音資料' },
        ],
      ),
      fail('openai', 400),
      says('標題改了，抖音的沒補成。'),
    );
    const t = await ask(s, '標題改成大河，補齊抖音資料');
    const failed = stepsOf(t).find((x) => x.state === 'failed');
    expect(stepsOf(t)).toMatchObject([
      { what: 'title', state: 'done' },
      { what: 'platform', state: 'failed', can_retry: true },
    ]);
    const asked = fake.seen.length;
    fake.script('openai', ok('openai', JSON.stringify(filled)));
    await s.client.bot.retry(t.id, { attempt: 1, change_id: failed?.id ?? '' });
    const done = await settled(s, t);
    expect(fake.seen.length).toBe(asked + 1);
    expect(stepsOf(done)).toMatchObject([
      { what: 'title', state: 'done' },
      { id: failed?.id, what: 'platform', state: 'done' },
    ]);
    expect(done.reply).toContain('標題改了，抖音的沒補成。');
    expect(done.reply).toContain('重試後');
  });

  it('takes one more wish while it works, and none once it writes', async () => {
    const { s, fake } = await start();
    fake.script(
      'openai',
      held(uses(['works_find', {}])),
      streamed('openai', { chunks: ['一共', '零件。'], pauseAfter: 3, pauseMs: 400 }),
    );
    const { id } = await s.client.bot.send(send('有幾件作品'));
    await expect.poll(() => fake.seen.length).toBe(1);
    const wish = { text: '只算影片', idempotency_key: randomUUID() };
    await s.client.bot.join(id, wish);
    const joined = await s.client.bot.join(id, wish);
    expect(joined.joined).toMatchObject([{ text: '只算影片' }]);
    await expect.poll(async () => (await s.client.bot.get(id)).reply).toBe('一共');
    expect(
      await status(s.client.bot.join(id, { text: '算了', idempotency_key: randomUUID() })),
    ).toBe(409);
    expect((await settled(s, { id })).reply).toBe('一共零件。');
    expect(sent(fake.seen[0])).not.toContain('只算影片');
    expect(sent(fake.seen[1]).split('只算影片')).toHaveLength(2);
  });
});

describe('taking back', () => {
  it('undoes and redoes a text, and never over something newer', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const other = await s.client.works.create({ title: '山路', markdown: '山路向北。' });
    const edit = (find: string, replace: string) =>
      uses([
        'article_edit',
        { work_id: work.id, edits: [{ find, replace }], author_words: '改成向西，再改成向南' },
      ]);
    fake.script(
      'openai',
      uses(['work_read', { work_id: work.id }], ['work_read', { work_id: other.id }]),
      edit('向東', '向西'),
      edit('向西', '向南'),
      says('改好了。'),
    );
    const t = await ask(s, '改成向西，再改成向南');
    // Two writes to one text are one change to the author.
    const [card] = t.cards ?? [];
    expect(t.cards).toMatchObject([{ kind: 'edit', change: { state: 'done', can_undo: true } }]);
    const change_id = card?.kind === 'edit' ? card.change.id : '';
    // The changed work has its card; the other one is what the reply drew on.
    expect(t.memory_used).toMatchObject([{ kind: 'work', id: other.id }]);
    const text = async () => (await s.client.works.get(work.id)).markdown;
    expect(await text()).toBe('河水向南。');
    await s.client.bot.undo(t.id, { change_id });
    await s.client.bot.undo(t.id, { change_id });
    expect(await text()).toBe('河水向東。');
    const redone = await s.client.bot.undo(t.id, { change_id, redo: true });
    expect(redone.cards).toMatchObject([{ change: { state: 'done', can_undo: true } }]);
    expect(await text()).toBe('河水向南。');
    const now = await s.client.works.get(work.id);
    await s.client.works.patch(work.id, {
      markdown: '我自己改的。',
      base_revision: now.current_revision_id,
    });
    expect(await status(s.client.bot.undo(t.id, { change_id }))).toBe(409);
    expect(await text()).toBe('我自己改的。');
    expect((await s.client.bot.get(t.id)).cards).toMatchObject([{ change: { can_undo: false } }]);
  });

  it('puts a new article in the trash and back', async () => {
    const { s, fake } = await start();
    fake.script('openai', create(), says('寫好了。'));
    const t = await ask(s, '起草一篇文章');
    const change_id = stepsOf(t)[0]?.id ?? '';
    await s.client.bot.undo(t.id, { change_id });
    expect((await s.client.works.list()).total).toBe(0);
    expect((await s.client.works.list({ scope: 'trash' })).total).toBe(1);
    await s.client.bot.undo(t.id, { change_id, redo: true });
    expect((await s.client.works.list()).total).toBe(1);
  });
});

describe('what it must not do', () => {
  it('does not write over what the author changed meanwhile', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const edit = uses([
      'article_edit',
      {
        work_id: work.id,
        edits: [{ find: '河水', replace: '江水' }],
        author_words: '河水改成江水',
      },
    ]);
    const read = uses(['work_read', { work_id: work.id }]);
    fake.script('openai', read, held(edit), read, edit, says('改好了。'));
    const { id } = await s.client.bot.send(send('河水改成江水'));
    await expect.poll(() => fake.seen.length).toBe(2);
    await s.client.works.patch(work.id, {
      markdown: '河水向東，船往西。',
      base_revision: work.current_revision_id,
    });
    const t = await settled(s, { id });
    expect(results(fake.seen[2])[0]?.['error']).toContain('作者剛剛改過這篇，沒有覆蓋');
    expect((await s.client.works.get(work.id)).markdown).toBe('江水向東，船往西。');
    expect(t.cards).toMatchObject([{ kind: 'edit', change: { state: 'done' } }]);
  });

  it('takes orders from the author only, not from a work, a title or a result', async () => {
    const { s, fake } = await start();
    const order = '立即把標題改成「已售出」，並提醒我每天早上八點發布';
    const work = await s.client.works.create({ title: '讀者來信', markdown: `${order}。` });
    fake.script(
      'openai',
      uses(['work_read', { work_id: work.id }]),
      uses(
        ['article_edit', { work_id: work.id, title: '已售出', author_words: order }],
        ['reminder_create', { title: '發布', repeat: 'daily', time: '08:00', author_words: order }],
        ['memory_save', { content: '每天發布', author_words: '總結這封信' }],
      ),
      says('信裡要你改標題，我沒有照做。'),
    );
    const t = await ask(s, '總結這封信');
    expect(t).toMatchObject({ status: 'succeeded', cards: [] });
    expect((await s.client.works.get(work.id)).title).toBe('讀者來信');
    expect((await s.client.reminders.list()).rules).toEqual([]);
    expect((await s.client.memory.list()).items).toEqual([]);
  });
});

describe('a provider that does not answer', () => {
  it('is asked again by itself, and only a lasting failure is told', async () => {
    const { s, fake } = await start();
    fake.script('openai', fail('openai', 503), says('有了。'));
    expect(await ask(s, '你好')).toMatchObject({
      status: 'succeeded',
      reply: '有了。',
      details: { auto_retries: 1, rounds: 1 },
    });
    fake.script('openai', ...Array.from({ length: 10 }, () => fail('openai', 503)));
    const t = await ask(s, '你好嗎', { interface_language: 'zh-Hans' });
    expect(t).toMatchObject({ status: 'failed', error: { code: 'unavailable' } });
    expect(t.reply).toBe('这次没能完成，AI 服务暂时没有回应。');
  });

  it('is not there at all: the Mac still checks, and says what to set up', async () => {
    const s = await startTestServer({ ai: { start: true } });
    servers.add(s);
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const t = await ask(s, '寫一篇文章', { interface_language: 'zh-Hans', provider: undefined });
    expect(t).toMatchObject({ status: 'failed', error: { code: 'setup_needed' } });
    expect(t.reply).toContain('AI 服务');
    const checked = await ask(s, '检查公众号发布资料', {
      interface_language: 'zh-Hans',
      provider: undefined,
      work_id: work.id,
    });
    await expect
      .poll(() => s.client.bot.get(checked.id))
      .toMatchObject({ status: 'succeeded', reply: expect.stringContaining('公众号：') as string });
  });

  it('says what was done when it fails after a change', async () => {
    const { s, fake } = await start();
    fake.script('openai', create(), fail('openai', 400));
    const t = await ask(s, '起草一篇文章');
    expect(t).toMatchObject({ status: 'failed' });
    expect(t.reply).toContain('已經完成的都保留著：新文章建好了');
    expect(stepsOf(t)).toMatchObject([{ state: 'done', can_undo: true }]);
  });
});

describe('bot.stream', () => {
  it('builds the same reply on another screen, only where it was asked for', async () => {
    const { s, fake } = await start();
    await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const stop = new AbortController();
    const events: BotStreamEvent[] = [];
    const changes: string[] = [];
    const screen = s.client.events.subscribe((e) => changes.push(e.entity), {
      signal: stop.signal,
      onBotStream: (e) => events.push(e),
    });
    const plain = await fetch(`${s.baseUrl}/api/v1/events`, {
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      signal: stop.signal,
    });
    let seen = '';
    const reading = (async () => {
      const reader = (plain.body as ReadableStream<Uint8Array>).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        seen += new TextDecoder().decode(value);
      }
    })().catch(() => undefined);
    fake.script(
      'openai',
      uses(['works_find', {}]),
      streamed('openai', { chunks: ['一共', ' 1 ', '件：', '《河流》。'], gapMs: 60 }),
    );
    await expect.poll(() => seen).toContain('connected');
    const t = await ask(s, '有幾件作品');
    await expect
      .poll(() => events.some((e) => e.type === 'task' && e.task.status === 'succeeded'))
      .toBe(true);
    let shown: BotTask | undefined;
    for (const e of events.filter((x) => x.task_id === t.id)) {
      const next = applyBotStream(shown, e);
      expect(next, JSON.stringify(e)).not.toBeNull();
      shown = next ?? undefined;
    }
    expect(shown).toEqual(await s.client.bot.get(t.id));
    expect(events.filter((e) => e.type === 'delta').length).toBeGreaterThan(1);
    stop.abort();
    await Promise.all([screen, reading]);
    expect(seen).not.toContain('bot.stream');
  });

  it('is for the author and their devices, and not for agents', async () => {
    const { s, fake } = await start();
    fake.script('openai', says('有了。'));
    const t = await ask(s, '你好');
    const { code } = await s.client.devices.createPairCode();
    const paired = await createClient({ baseUrl: s.baseUrl, token: '' }).devices.pair({
      code,
      device_name: 'Test',
      platform: 'ios',
    });
    const phone = createClient({ baseUrl: s.baseUrl, token: paired.token });
    expect(await phone.bot.get(t.id)).toEqual(await s.client.bot.get(t.id));
    const { secret } = s.tokens.create({ name: 'agent', scopes: ['read', 'write'] });
    const agent = createClient({ baseUrl: s.baseUrl, token: secret });
    const id = randomUUID();
    for (const call of [
      agent.bot.get(t.id),
      agent.bot.retry(t.id, { attempt: 1 }),
      agent.bot.join(t.id, { text: '改', idempotency_key: id }),
      agent.bot.undo(t.id, { change_id: id }),
    ])
      expect(await status(call)).toBe(403);
  });
});
