import { randomUUID } from 'node:crypto';
import { AI_NOTICE_VERSION, type BotTask } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeAiServer, ok, streamed } from './fake-ai.js';
import { startTestServer, type TestServer } from './helpers.js';

// QC-278: withdrawing a memory while the service is at work.

const servers: TestServer[] = [];
const fakes: FakeAiServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const f of fakes.splice(0)) await f.stop();
});

const CHANGED = '記憶或內容剛剛更新了，請重新送出。';

async function start() {
  const fake = new FakeAiServer();
  await fake.start();
  fakes.push(fake);
  const s = await startTestServer({
    ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10 },
  });
  servers.push(s);
  await s.client.ai.setKey('openai', 'fake-withdraw-key');
  await s.client.ai.consent('openai', AI_NOTICE_VERSION);
  const remember = async (content: string) => {
    const { items } = await s.client.memory.apply({ op: 'remember', scope: 'personal', content });
    const item = items.find((i) => i.content === content);
    if (!item) throw new Error('Missing memory');
    return item;
  };
  return { s, fake, client: s.client, remember };
}
const send = (text: string) => ({
  text,
  idempotency_key: randomUUID(),
  provider: 'openai' as const,
});
const answer = (reply: string) =>
  ok(
    'openai',
    JSON.stringify({
      action: 'answer',
      title: '',
      markdown: '',
      reply,
      prepare: false,
      watch: false,
      platforms: [],
    }),
  );
async function settled(s: TestServer, id: string): Promise<BotTask> {
  for (let n = 0; n < 200; n++) {
    const task = (await s.client.bot.list()).items.find((t) => t.id === id);
    if (task && task.status !== 'queued' && task.status !== 'running') return task;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Delegation did not progress');
}

describe('withdrawing a memory at work (QC-278)', () => {
  it('stops the reply that was given it, says why on a retry, and lets an unrelated one finish', async () => {
    const { s, fake, client, remember } = await start();
    const title = await remember('標題要用短句');
    const work = await client.works.create({ title: '稿', markdown: '紅葉很早。' });
    const other = await client.works.create({ title: '別的稿', markdown: '天氣很好。' });
    const ask = (id: string, base_revision: string, text: string) =>
      client.conversation.send(id, {
        text,
        target: { kind: 'body', scope: 'full' },
        base_revision,
        provider: 'openai',
        idempotency_key: randomUUID(),
      });
    const slow = (text: string) =>
      streamed('openai', { chunks: [text, '完'], pauseAfter: 1, pauseMs: 700 });
    fake.script('openai', slow('標題可以'), slow('天氣'));
    const cites = await ask(work.id, work.current_revision_id, '這篇的標題怎麼樣？');
    await expect.poll(() => fake.seen.length).toBe(1);
    const plain = await ask(other.id, other.current_revision_id, '天氣如何？');
    await expect.poll(() => fake.seen.length).toBe(2);
    expect(JSON.stringify(fake.seen[0]?.body)).toContain('標題要用短句');
    expect(JSON.stringify(fake.seen[1]?.body)).not.toContain('標題要用短句');

    await client.memory.apply({
      op: 'correct',
      id: title.id,
      revision: title.revision,
      content: '標題要有畫面',
    });
    await expect.poll(() => fake.aborted.length).toBe(1);
    await s.ai.drain();
    const reply = async (id: string, message: string) =>
      (await client.conversation.list(id)).items.find((m) => m.id === message);
    expect((await reply(work.id, cites.assistant.id))?.status).toBe('stopped');
    expect(await reply(other.id, plain.assistant.id)).toMatchObject({
      status: 'done',
      text: '天氣完',
    });
    expect((await client.works.get(work.id)).current_revision_id).toBe(work.current_revision_id);

    // The stored request no longer holds the words, so it is not sent again as it is.
    const job = cites.job?.id ?? '';
    await client.ai.retry(job);
    await s.ai.drain();
    expect(fake.seen).toHaveLength(2);
    expect((await client.ai.jobs()).items.find((j) => j.id === job)).toMatchObject({
      status: 'failed',
      // A code of its own would cost installed phones the whole list.
      error_code: 'bad_request',
      error: CHANGED,
    });
  });

  it('ends a Bot turn whose memory was forgotten while the model was answering', async () => {
    const { s, fake, client, remember } = await start();
    const title = await remember('標題要用短句');
    fake.script('openai', { ...answer('照短句寫'), delayMs: 600 });
    const turn = await client.bot.send(send('我的標題偏好是什麼？'));
    await expect.poll(() => fake.seen.length).toBe(1);
    await client.memory.apply({ op: 'forget', id: title.id, revision: title.revision });
    await expect.poll(() => fake.aborted.length).toBe(1);
    expect(await settled(s, turn.id)).toMatchObject({
      text: '我的標題偏好是什麼？',
      status: 'failed',
      reply: '內容或記憶已變更，請重新交辦。',
      memory_used: [],
    });
  });

  it('deleting one reply leaves what the other turns cite', async () => {
    const { s, fake, client, remember } = await start();
    const title = await remember('標題要用短句');
    const turns: BotTask[] = [];
    for (const text of ['我的標題偏好是什麼？', '再說一次標題偏好']) {
      fake.script('openai', answer('短句'));
      turns.push(await settled(s, (await client.bot.send(send(text))).id));
    }
    const [first, second] = turns;
    if (!first || !second) throw new Error('Missing turns');
    expect(second.memory_used?.map((u) => u.id)).toEqual([title.id]);
    await client.bot.deleteReply(first.id);
    expect((await client.bot.list()).items[1]).toEqual(second);
    fake.script('openai', answer('好'));
    await settled(s, (await client.bot.send(send('接著聊標題'))).id);
    const body = JSON.stringify(fake.seen.at(-1)?.body);
    expect(body).toContain('再說一次標題偏好');
  });

  it('keeps a turn that cites a work in the history after the work is saved', async () => {
    const { s, fake, client } = await start();
    const work = await client.works.create({ title: '紅樹林散步', markdown: '濕地的紅樹林。' });
    fake.script('openai', answer('那篇講紅樹林。'));
    const cited = await settled(s, (await client.bot.send(send('幫我找那篇談紅樹林的文章'))).id);
    expect(cited.memory_used).toMatchObject([{ kind: 'work', id: work.id }]);
    await client.works.patch(work.id, {
      base_revision: work.current_revision_id,
      markdown: '濕地的紅樹林，存檔後。',
    });
    fake.script('openai', answer('好'));
    await settled(s, (await client.bot.send(send('剛才說了什麼'))).id);
    expect(JSON.stringify(fake.seen.at(-1)?.body)).toContain('那篇講紅樹林。');
    expect((await client.bot.list()).items[0]?.memory_used).toEqual(cited.memory_used);
  });
});
