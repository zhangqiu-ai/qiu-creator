import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ApiError, createClient } from '@qiu-creator/api-client';
import { AI_NOTICE_VERSION, BotMessageRemovalSchema, type BotTask } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../src/db/database.js';
import { BOT_MESSAGE_REMOVAL_ROLLBACK_SQL, migrations } from '../src/db/migrations.js';
import { FakeAiServer, ok } from './fake-ai.js';
import { makeTempHome, startTestServer, TEST_TOKEN, type TestServer } from './helpers.js';

const homes: string[] = [];
const servers: TestServer[] = [];
const fakes: FakeAiServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const f of fakes.splice(0)) await f.stop();
  for (const d of homes.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const fake = new FakeAiServer();
  await fake.start();
  fakes.push(fake);
  const server = await startTestServer({
    ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10 },
  });
  servers.push(server);
  const { client } = server;
  await client.ai.setKey('openai', 'fake-bot-openai-key');
  await client.ai.consent('openai', AI_NOTICE_VERSION);
  const { code } = await client.devices.createPairCode();
  const paired = await createClient({ baseUrl: server.baseUrl, token: '' }).devices.pair({
    code,
    device_name: 'Test',
    platform: 'ios',
  });
  const phone = createClient({ baseUrl: server.baseUrl, token: paired.token });
  return { server, client, phone, fake };
}

const plan = {
  action: 'answer',
  title: '',
  markdown: '',
  reply: '',
  prepare: false,
  watch: false,
  platforms: [],
};
function decision(action: string, args: Record<string, unknown> = {}) {
  return ok('openai', JSON.stringify({ ...plan, action, ...args }));
}
function send(text: string) {
  return {
    text,
    idempotency_key: randomUUID(),
    provider: 'openai' as const,
    interface_language: 'zh-Hant' as const,
    timezone: 'Asia/Taipei',
  };
}
async function wait(s: TestServer, t: BotTask) {
  for (let n = 0; n < 200; n++) {
    const task = (await s.client.bot.list()).items.find((x) => x.id === t.id);
    if (task && task.status !== 'queued' && task.status !== 'running') return task;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Delegation did not progress');
}
async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err: unknown = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}
const sentText = (fake: FakeAiServer, index: number) => JSON.stringify(fake.seen[index]?.body);

describe('Bot message recall and delete (mobile-bot-cleanup-api)', () => {
  it('recalls a turn still in progress: stops it and removes the unfinished reply', async () => {
    const { server, client, phone, fake } = await start();
    fake.script('openai', {
      ...decision('draft', { title: '河', markdown: '河水。' }),
      delayMs: 600,
    });
    const t = await phone.bot.send(send('起草一篇關於河流的文章'));
    await expect.poll(() => fake.seen.length).toBe(1);

    const removed = await phone.bot.recall(t.id);
    expect(removed).toMatchObject({
      task_id: t.id,
      part: 'text',
      kind: 'recalled',
      already: false,
      cancelled: true,
      task: null,
    });
    await expect.poll(() => fake.aborted.length).toBe(1);
    expect((await client.bot.list()).items.map((x) => x.id)).not.toContain(t.id);
    // The late model answer never writes a work.
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect((await client.works.list({})).total).toBe(0);
    const row = server.db
      .prepare<[string], { text_recalled_at: string | null; reply_deleted_at: string | null }>(
        'SELECT text_recalled_at, reply_deleted_at FROM bot_tasks WHERE id = ?',
      )
      .get(t.id);
    expect(row?.text_recalled_at).toBe(removed.removed_at);
    expect(row?.reply_deleted_at).toBe(removed.removed_at);
  });

  it('keeps a finished reply on screen after a recall; the turn leaves later context', async () => {
    const { server, phone, fake } = await start();
    fake.script(
      'openai',
      decision('answer', { reply: '藍色的回覆保留下來' }),
      decision('answer', { reply: '第二輪' }),
    );
    const first = await wait(server, await phone.bot.send(send('秘密暗號是紫色貓頭鷹')));
    expect(first.reply).toBe('藍色的回覆保留下來');

    const removed = await phone.bot.recall(first.id);
    expect(removed).toMatchObject({ already: false, cancelled: false, kept_side_effects: [] });
    expect(removed.task).toMatchObject({
      id: first.id,
      text: '',
      text_recalled_at: removed.removed_at,
      reply: '藍色的回覆保留下來',
    });
    const listed = (await phone.bot.list()).items.find((x) => x.id === first.id);
    expect(listed).toMatchObject({ text: '', reply: '藍色的回覆保留下來' });

    await wait(server, await phone.bot.send(send('剛才說了什麼')));
    expect(sentText(fake, 0)).toContain('紫色貓頭鷹');
    expect(sentText(fake, 1)).not.toContain('紫色貓頭鷹');
    // The reply may quote the recalled words, so the whole turn leaves the context.
    expect(sentText(fake, 1)).not.toContain('藍色的回覆保留下來');
  });

  it('deletes a reply that set a reminder: the reminder stays and is reported', async () => {
    const { server, phone, fake } = await start();
    fake.script(
      'openai',
      decision('reminder_create', { title: '練習寫作', frequency: 'daily', time: '20:00' }),
      ok('openai', '好的，每天晚上 8 點提醒你練習寫作。'),
      decision('answer', { reply: '下一輪' }),
    );
    const t = await wait(server, await phone.bot.send(send('每天晚上 8 點提醒我練習寫作')));
    expect(t.reminder_scheduled).toBe(true);
    expect((await phone.reminders.list()).rules.filter((r) => r.authorized)).toHaveLength(1);

    const removed = await phone.bot.deleteReply(t.id);
    expect(removed).toMatchObject({
      part: 'reply',
      kind: 'deleted',
      already: false,
      cancelled: false,
      kept_side_effects: ['reminder'],
    });
    expect(removed.task).toMatchObject({
      text: '每天晚上 8 點提醒我練習寫作',
      reply: '',
      reply_deleted_at: removed.removed_at,
    });
    expect((await phone.reminders.list()).rules.filter((r) => r.authorized)).toHaveLength(1);

    await wait(server, await phone.bot.send(send('好')));
    expect(sentText(fake, 2)).not.toContain('每天晚上 8 點提醒你練習寫作');
  });

  it('removes the whole row once both parts are gone, and repeats change nothing', async () => {
    const { server, client, phone, fake } = await start();
    fake.script('openai', decision('answer', { reply: '回覆' }));
    const t = await wait(server, await phone.bot.send(send('你好')));

    const reply = await client.bot.deleteReply(t.id);
    expect(reply.task?.text).toBe('你好');
    const again = await client.bot.deleteReply(t.id);
    expect(again).toMatchObject({ already: true, removed_at: reply.removed_at, cancelled: false });

    const text = await phone.bot.recall(t.id);
    expect(text).toMatchObject({ already: false, task: null, kept_side_effects: [] });
    const twice = await phone.bot.recall(t.id);
    expect(twice).toMatchObject({ already: true, task: null, removed_at: text.removed_at });
    expect((await phone.bot.list()).items).toEqual([]);

    // Replaying the original send shows the emptied turn, never the removed words.
    const res = await fetch(`${server.baseUrl}/api/v1/bot/tasks/${t.id}/text`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(res.status).toBe(200);
    expect(BotMessageRemovalSchema.parse(await res.json()).already).toBe(true);
    expect((await apiError(phone.bot.recall(randomUUID()))).status).toBe(404);
  });

  it('is for the owner and paired devices only', async () => {
    const { server, phone, fake } = await start();
    fake.script('openai', decision('answer', { reply: '回覆' }));
    const t = await wait(server, await phone.bot.send(send('你好')));
    const agentToken = server.tokens.create({ name: 'agent', scopes: ['read', 'write'] });
    const agent = createClient({ baseUrl: server.baseUrl, token: agentToken.secret });
    expect((await apiError(agent.bot.recall(t.id))).status).toBe(403);
    expect((await apiError(agent.bot.deleteReply(t.id))).status).toBe(403);
  });

  it('sends a bot.changed event over SSE so another device removes the message', async () => {
    const { server, phone, fake } = await start();
    fake.script('openai', decision('answer', { reply: '回覆' }));
    const t = await wait(server, await phone.bot.send(send('你好')));

    const controller = new AbortController();
    const res = await fetch(`${server.baseUrl}/api/v1/events`, {
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      signal: controller.signal,
    });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    const until = async (match: (t: string) => boolean) => {
      while (!match(text)) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
    };
    await until((s) => s.includes(': connected'));
    await phone.bot.deleteReply(t.id);
    await until((s) => s.includes('message_removed'));
    controller.abort();
    const block = text.split('\n\n').find((b) => b.includes('message_removed')) ?? '';
    expect(block).toMatch(/^event: bot\.changed$/m);
    const event = JSON.parse(block.slice(block.indexOf('data: ') + 6)) as {
      entity: string;
      entity_id: string;
      data: Record<string, unknown>;
    };
    expect(event).toMatchObject({
      entity: 'system',
      entity_id: 'bot',
      data: { change: 'message_removed', task_id: t.id, part: 'reply', kind: 'deleted' },
    });
  });
});

describe('migration 0036 rollback (mobile-bot-cleanup-api)', () => {
  it('makes removals permanent, drops the columns and re-applies', () => {
    const home = makeTempHome();
    homes.push(home);
    const upTo = migrations.filter((m) => m.id <= '0036');
    const db = openDatabase(path.join(home, 'db.sqlite'), upTo);
    try {
      const state = (text: string, reply: string) =>
        JSON.stringify({ task: { text, reply, confirmation: { id: 'c' }, results: [] } });
      const insert = db.prepare(
        `INSERT INTO bot_tasks (id, actor, request_key, request, state, text_recalled_at, reply_deleted_at)
         VALUES (?, 'owner', ?, '{}', ?, ?, ?)`,
      );
      insert.run('both', 'k1', state('a', 'b'), 't', 't');
      insert.run('text', 'k2', state('秘密', '回覆'), 't', null);
      insert.run('reply', 'k3', state('問題', '答案'), null, 't');
      insert.run('kept', 'k4', state('留著', '也留著'), null, null);
      db.exec(BOT_MESSAGE_REMOVAL_ROLLBACK_SQL);
      const rows = db
        .prepare<[], { id: string; state: string }>('SELECT id, state FROM bot_tasks ORDER BY id')
        .all()
        .map((r) => ({ id: r.id, task: (JSON.parse(r.state) as { task: unknown }).task }));
      expect(rows).toEqual([
        {
          id: 'kept',
          task: { text: '留著', reply: '也留著', confirmation: { id: 'c' }, results: [] },
        },
        { id: 'reply', task: { text: '問題', reply: '' } },
        { id: 'text', task: { text: '', reply: '回覆', confirmation: { id: 'c' }, results: [] } },
      ]);
      const columns = db
        .prepare<[], { name: string }>("SELECT name FROM pragma_table_info('bot_tasks')")
        .all()
        .map((c) => c.name);
      expect(columns).not.toContain('text_recalled_at');
      expect(runMigrations(db, upTo)).toEqual(['0036']);
    } finally {
      db.close();
    }
  });
});
