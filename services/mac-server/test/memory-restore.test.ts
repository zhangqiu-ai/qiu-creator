import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AI_NOTICE_VERSION, type BotTask } from '@qiu-creator/contracts';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { MemorySecretStore } from '../src/ai/secret-store.js';
import { openDatabase, type Db } from '../src/db/database.js';
import { Layout } from '../src/layout.js';
import { MemoryService, type Turn } from '../src/memory/service.js';
import { FakeAiServer, ok } from './fake-ai.js';
import { makeTempHome, startTestServer, type TestServer } from './helpers.js';

const clean: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of clean.splice(0).reverse()) await fn();
});

function fixture() {
  const home = makeTempHome();
  const layout = new Layout(home);
  layout.ensureBase();
  const file = layout.databaseFile;
  const ledger = path.join(home, 'memory-revocations.sqlite');
  const backup = path.join(home, 'old.sqlite');
  clean.push(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });
  const open = (restored = false) => {
    const db = openDatabase(file);
    const m = new MemoryService(db, home, restored);
    const close = () => {
      if (!db.open) return;
      m.close();
      db.close();
    };
    clean.push(close);
    const restore = () => {
      close();
      fs.copyFileSync(backup, file);
      return open(true);
    };
    return { db, m, close, restore, save: () => db.backup(backup) };
  };
  const editLedger = (sql: string) => {
    const external = new Database(ledger);
    external.exec(sql);
    external.close();
  };
  return { ledger, open, editLedger };
}
function chat(db: Db, m: MemoryService, text: string, status = 'succeeded'): Turn {
  const t: Turn = { ref: randomUUID(), text, channel: 'bot' };
  db.prepare(
    "INSERT INTO bot_tasks(id,actor,request_key,request,state,due_at) VALUES(?,'owner',?,?,?,?)",
  ).run(
    t.ref,
    t.ref,
    JSON.stringify({ text }),
    JSON.stringify({
      phase: status === 'succeeded' ? 'done' : 'confirm',
      claimed: false,
      pending: { kind: 'memory' },
      task: {
        text,
        reply: '完成的回覆',
        steps: [{ detail: '過程' }],
        results: [{}],
        confirmation: { summary: '摘要' },
        status,
      },
    }),
    status === 'succeeded' ? null : '2026-01-01T00:00:00.000Z',
  );
  m.recordSource(t);
  return t;
}
const removed = (db: Db, id: string) =>
  db
    .prepare<[string], Record<string, string | null>>(
      `SELECT text_recalled_at,reply_deleted_at,due_at,json_extract(request,'$.text') request,
         json_extract(state,'$.task.text') text,json_extract(state,'$.task.reply') reply,
         json_extract(state,'$.task.steps') steps,json_extract(state,'$.task.results') results,
         json_extract(state,'$.task.confirmation') confirmation,json_extract(state,'$.pending') pending,
         json_extract(state,'$.task.status') status,json_extract(state,'$.phase') phase
       FROM bot_tasks WHERE id=?`,
    )
    .get(id);
const AT = '2026-12-01T08:00:00.000Z';
const ledgerOf = (db: Db) =>
  db.prepare<[], { value: string }>("SELECT value FROM memory_config WHERE key='ledger'").get()
    ?.value;

describe('restoring an older backup (QC-278, 6.4)', () => {
  it('withdraws again what was withdrawn since, and only that', async () => {
    const f = fixture();
    const a = f.open();
    const kept = chat(a.db, a.m, '照舊的一輪');
    const told = chat(a.db, a.m, '請照這樣寫');
    const gone = a.m.rememberBot(told, 'personal', '標題用短句');
    const stays = chat(a.db, a.m, '另一條');
    const other = a.m.rememberBot(stays, 'personal', '語氣溫和');
    const user = chat(a.db, a.m, '用過短句的一輪');
    const cite = (id: string) => ({ kind: 'memory' as const, id, revision: '1', title: '' });
    a.m.track(user, [cite(gone)], 'used');
    const unrelated = chat(a.db, a.m, '用過語氣的一輪');
    a.m.track(unrelated, [cite(other)], 'unrelated');
    await a.save();
    a.m.apply({ op: 'forget', id: gone, revision: 1 });

    const b = a.restore();
    expect(b.m.list()).toMatchObject({ quarantined: false, backfill: false, views: [] });
    expect(b.m.list().items.map((i) => i.id)).toEqual([other]);
    expect(b.m.historyAllowed(user.ref, {})).toBe(false);
    expect(b.m.canSend('used')).toBe(false);
    expect(b.m.historyAllowed(told.ref, {})).toBe(false);
    expect(b.m.options(kept.ref)).toEqual({});
    // Not a blanket reset: the rest of the history is as good as before.
    expect(b.m.historyAllowed(kept.ref, {})).toBe(true);
    expect(b.m.historyAllowed(unrelated.ref, {})).toBe(true);
    expect(b.m.used(unrelated.ref).map((u) => u.title)).toEqual(['語氣溫和']);
    expect(removed(b.db, user.ref)).toMatchObject({ text: '用過短句的一輪', reply: '完成的回覆' });
    // The ledger holds no words.
    expect(fs.readFileSync(f.ledger).includes('短句')).toBe(false);
  });

  it.each(['text', 'reply'] as const)(
    'removes the %s of a Bot turn again, once, and leaves the other half',
    async (part) => {
      const f = fixture();
      const a = f.open();
      const t = chat(a.db, a.m, '要撤回的話');
      const next = chat(a.db, a.m, '別的一輪');
      const whole = removed(a.db, next.ref);
      await a.save();
      a.m.retract(part === 'text' ? t.ref : t.ref + ':result');
      a.m.messageRemoved(t.ref, part);
      const b = a.restore();
      const row = removed(b.db, t.ref);
      expect(row).toMatchObject(
        part === 'text'
          ? { request: '已撤回', text: '', reply: '完成的回覆', reply_deleted_at: null }
          : {
              text: '要撤回的話',
              text_recalled_at: null,
              reply: '',
              steps: '[]',
              results: null,
              confirmation: null,
              pending: null,
            },
      );
      expect(row?.[part === 'text' ? 'text_recalled_at' : 'reply_deleted_at']).toMatch(/^\d{4}-/);
      expect(b.m.historyAllowed(t.ref, {})).toBe(part === 'reply');
      expect(removed(b.db, next.ref)).toEqual(whole);
      b.close();
      // Nothing is left to replay, and a second replay keeps the time.
      const c = f.open();
      expect(removed(c.db, t.ref)).toEqual(row);
      c.db.prepare("UPDATE memory_config SET value='0' WHERE key='ledger'").run();
      c.close();
      expect(removed(f.open().db, t.ref)).toEqual(row);
    },
  );

  it('ends a turn that was still open in the backup instead of carrying it on', async () => {
    const f = fixture();
    const a = f.open();
    const t = chat(a.db, a.m, '進行中的話', 'waiting');
    await a.save();
    a.m.retract(t.ref);
    a.m.messageRemoved(t.ref, 'text');
    expect(removed(a.restore().db, t.ref)).toMatchObject({
      text: '',
      reply: '',
      pending: null,
      confirmation: null,
      status: 'cancelled',
      phase: 'done',
      due_at: null,
      reply_deleted_at: expect.stringMatching(/^\d{4}-/) as string,
    });
  });
});

describe('the ledger (QC-278, 6.4)', () => {
  async function damaged(damage: string) {
    const f = fixture();
    const a = f.open();
    const t = chat(a.db, a.m, '要撤回的話');
    const id = a.m.rememberBot(chat(a.db, a.m, '記著'), 'personal', '標題用短句');
    a.m.apply({ op: 'disable', id, revision: 1 });
    a.m.apply({ op: 'enable', id, revision: 2 });
    await a.save();
    a.m.retract(t.ref);
    a.close();
    if (damage === 'missing') fs.renameSync(f.ledger, f.ledger + '.away');
    else f.editLedger(damage);
    return { f, a, t, id };
  }
  it.each([
    ['is missing', 'missing'],
    ['is another one', "UPDATE identity SET id='another'"],
    ['went back', 'DELETE FROM cuts'],
    [
      'has a reason this version does not know',
      "UPDATE cuts SET reason_code='future' WHERE sequence=2",
    ],
  ])('isolates the memories when it %s', async (_name, damage) => {
    const { a, f, id } = await damaged(damage);
    const b = a.restore();
    const isolated = (m: MemoryService) => {
      expect(m.list()).toMatchObject({ quarantined: true, items: [], views: [] });
      expect(m.eligible({ ref: '', text: '標題', channel: 'bot' })).toEqual([]);
      expect(() => m.apply({ op: 'remember', scope: 'personal', content: '新的' })).toThrow();
    };
    isolated(b.m);
    // Guessing would have deleted it.
    expect(b.db.prepare('SELECT content FROM memory_items WHERE id=?').get(id)).toEqual({
      content: '標題用短句',
    });
    // An ordinary answer needs no memory and goes out.
    const plain = chat(b.db, b.m, '今天天氣如何');
    b.m.track(plain, b.m.buildContext(plain).used, 'plain');
    expect(b.m.canSend('plain')).toBe(true);
    // Removing a message still works, and does not lift the isolation.
    const before = ledgerOf(b.db);
    b.m.retract(plain.ref);
    b.m.messageRemoved(plain.ref, 'reply');
    expect(removed(b.db, plain.ref)).toMatchObject({ reply: '' });
    expect(ledgerOf(b.db)).toBe(before);
    b.close();
    isolated(f.open().m);
  });

  it('goes on from an unknown entry once a version knows it', async () => {
    const { a, f, t } = await damaged("UPDATE cuts SET reason_code='future' WHERE sequence=2");
    const b = a.restore();
    const late = chat(b.db, b.m, '隔離時撤回的話');
    b.m.retract(late.ref);
    b.close();
    f.editLedger("UPDATE cuts SET reason_code='source' WHERE reason_code='future'");
    const c = f.open();
    expect(c.m.list()).toMatchObject({ quarantined: false, items: [{ content: '標題用短句' }] });
    expect(c.m.historyAllowed(t.ref, {})).toBe(false);
    // Recorded while isolated: no source was kept, the ledger alone keeps it out.
    expect(c.m.historyAllowed(late.ref, {})).toBe(false);
  });

  it('carries out after a restart what a failed transaction rolled back', () => {
    const f = fixture();
    const a = f.open();
    const kept = chat(a.db, a.m, '照舊的一輪');
    const t = chat(a.db, a.m, '請照這樣寫');
    const id = a.m.rememberBot(t, 'personal', '標題用短句');
    expect(() =>
      a.db.transaction(() => {
        a.m.apply({ op: 'forget', id, revision: 1 });
        a.db.prepare('UPDATE bot_tasks SET text_recalled_at=? WHERE id=?').run(AT, t.ref);
        a.m.messageRemoved(t.ref, 'text');
        throw new Error('rolled back');
      })(),
    ).toThrow('rolled back');
    expect(removed(a.db, t.ref)).toMatchObject({ text: '請照這樣寫', text_recalled_at: null });
    a.close();
    const b = f.open();
    expect(b.m.list()).toMatchObject({ quarantined: false, items: [] });
    expect(removed(b.db, t.ref)).toMatchObject({ text: '', reply: '完成的回覆' });
    expect(removed(b.db, t.ref)?.['text_recalled_at']).toMatch(/^\d{4}-/);
    expect(b.m.historyAllowed(kept.ref, {})).toBe(true);
  });

  it('does not skip a rolled back entry when the next withdrawal succeeds', () => {
    const f = fixture();
    const { db, m } = f.open();
    const first = m.rememberBot(chat(db, m, '一'), 'personal', '標題用短句');
    const second = m.rememberBot(chat(db, m, '二'), 'personal', '語氣溫和');
    const third = m.rememberBot(chat(db, m, '三'), 'personal', '段落留白');
    expect(() =>
      db.transaction(() => {
        m.apply({ op: 'forget', id: first, revision: 1 });
        throw new Error('rolled back');
      })(),
    ).toThrow();
    m.apply({ op: 'forget', id: second, revision: 1 });
    expect(m.list().items.map((i) => i.id)).toEqual([third]);
  });
});

describe('a restored service (QC-278)', () => {
  async function ai() {
    const fake = new FakeAiServer();
    await fake.start();
    clean.push(() => fake.stop());
    const secrets = new MemorySecretStore();
    const home = makeTempHome();
    clean.push(() => {
      fs.rmSync(home, { recursive: true, force: true });
    });
    const start = async (running = true) => {
      const s = await startTestServer({
        home,
        ai: { secrets, baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10, start: running },
      });
      let open = true;
      const close = async () => {
        if (open) await s.close();
        open = false;
      };
      clean.push(close);
      return { s, close };
    };
    return { fake, start };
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
  const settled = async (s: TestServer, id: string): Promise<BotTask> => {
    for (let n = 0; n < 200; n++) {
      const task = (await s.client.bot.list()).items.find((t) => t.id === id);
      if (task && task.status !== 'queued' && task.status !== 'running') return task;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Delegation did not progress');
  };

  it('keeps removed messages removed and unrelated history in use', async () => {
    const { fake, start } = await ai();
    const one = await start();
    const { client } = one.s;
    await client.ai.setKey('openai', 'fake-restore-key');
    await client.ai.consent('openai', AI_NOTICE_VERSION);
    const ask = async (text: string, reply: string) => {
      fake.script('openai', answer(reply));
      return settled(one.s, (await client.bot.send(send(text))).id);
    };
    const kept = await ask('聊聊紅樹林', '紅樹林的回覆');
    const recalled = await ask('聊聊藍鯨', '藍鯨的回覆');
    const deleted = await ask('聊聊白鷺', '白鷺的回覆');
    const backup = await client.backups.create();
    await client.bot.recall(recalled.id);
    await client.bot.deleteReply(deleted.id);
    await client.backups.restore(backup.id);
    await one.close();

    const two = await start();
    const items = (await two.s.client.bot.list()).items;
    expect(items.map((t) => [t.id, t.text, t.reply])).toEqual([
      [kept.id, '聊聊紅樹林', '紅樹林的回覆'],
      [recalled.id, '', '藍鯨的回覆'],
      [deleted.id, '聊聊白鷺', ''],
    ]);
    fake.script('openai', answer('好'));
    await settled(two.s, (await two.s.client.bot.send(send('接著說'))).id);
    const sent = JSON.stringify(fake.seen.at(-1)?.body);
    expect(sent).toContain('紅樹林的回覆');
    expect(sent).not.toContain('藍鯨');
    expect(sent).not.toContain('白鷺的回覆');
  });

  it('sends nothing the backup was still waiting to send', async () => {
    const { fake, start } = await ai();
    // The runner is off, so the jobs are still queued when the backup is taken.
    const one = await start(false);
    const { client } = one.s;
    await client.ai.setKey('openai', 'fake-restore-key');
    await client.ai.consent('openai', AI_NOTICE_VERSION);
    const work = await client.works.create({ title: '稿', markdown: '正文' });
    const reply = await client.conversation.send(work.id, {
      text: '這段在說什麼？',
      target: { kind: 'body', scope: 'full' },
      base_revision: work.current_revision_id,
      provider: 'openai',
      idempotency_key: randomUUID(),
    });
    await client.bot.send(send('聊聊紅樹林'));
    const queued = () =>
      one.s.db
        .prepare<[], { n: number }>("SELECT count(*) n FROM ai_jobs WHERE status='queued'")
        .get()?.n;
    await expect.poll(queued).toBe(2);
    const backup = await client.backups.create();
    await client.backups.restore(backup.id);
    await one.close();

    const { s } = await start();
    await s.ai.drain();
    expect(s.db.prepare('SELECT DISTINCT status FROM ai_jobs').all()).toEqual([
      { status: 'cancelled' },
    ]);
    expect(fake.seen).toEqual([]);
    // The reply it was for ends too, instead of waiting for ever.
    await expect
      .poll(
        async () =>
          (await s.client.conversation.list(work.id)).items.find((i) => i.id === reply.assistant.id)
            ?.status,
      )
      .toBe('stopped');
    expect((await s.client.bot.list()).items[0]).toMatchObject({
      status: 'failed',
      reply: '備份已還原，請核對後重新交辦。',
    });
  });
});
