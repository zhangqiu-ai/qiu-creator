import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { Layout } from '../src/layout.js';
import { MemoryService, type Turn } from '../src/memory/service.js';
import { makeTempHome } from './helpers.js';

const clean: Array<() => void> = [];
afterEach(() => {
  for (const fn of clean.splice(0).reverse()) fn();
});
function create() {
  const home = makeTempHome();
  const layout = new Layout(home);
  layout.ensureBase();
  const db = openDatabase(layout.databaseFile);
  const m = new MemoryService(db, home, false);
  clean.push(() => {
    m.close();
    db.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  return { m, db };
}
function turn(text: string): Turn {
  return { channel: 'bot', ref: randomUUID(), text };
}
function ask(m: MemoryService, t: Turn) {
  m.recordSource(t);
  return m.rememberBot(t, 'personal', t.text);
}
function botRow(db: ReturnType<typeof openDatabase>, id: string, text: string) {
  db.prepare(
    `INSERT INTO bot_tasks (id, actor, request_key, request, state) VALUES (?, 'owner', ?, ?, ?)`,
  ).run(
    id,
    randomUUID(),
    JSON.stringify({ text }),
    JSON.stringify({ task: { text, reply: '回覆', steps: [] } }),
  );
}

it('retract withdraws memories drawn from that message, keeps other sources, the turn and reminders (mobile-bot-cleanup-api)', () => {
  const { m, db } = create();
  // Explicit confirmation with one source.
  const only = turn('記住我的標題偏好是短句');
  const id = ask(m, only);
  // Two independently confirmed sources for the same preference.
  const first = turn('我喜歡短句');
  const second = turn('我喜歡短句');
  ask(m, first);
  m.tick();
  ask(m, second);
  for (let i = 0; i < 4; i++) m.tick();

  const items = m.list().items;
  const explicit = items.find((i) => i.sources.some((s) => s.ref === only.ref));
  const shared = items.find((i) => i.sources.some((s) => s.ref === first.ref));
  if (!explicit || !shared) throw new Error('Expected both memories to be extracted');
  expect(shared.sources.map((s) => s.ref).sort()).toEqual([first.ref, second.ref].sort());
  expect(explicit.id).toBe(id);
  expect(
    m
      .eligible(turn('我偏好什麼標題'))
      .map((i) => i.id)
      .sort(),
  ).toEqual([explicit.id, shared.id].sort());

  // The Bot turns and a reminder tied to the memory, which retract must not touch.
  botRow(db, only.ref, only.text);
  botRow(db, first.ref, first.text);
  db.prepare(
    `INSERT INTO reminder_goals (id, title, memory_id, created_at) VALUES ('goal', '寫標題', ?, ?)`,
  ).run(explicit.id, new Date().toISOString());

  m.retract(only.ref);
  m.retract(first.ref);
  for (let i = 0; i < 4; i++) m.tick();

  // Both memories with evidence from a retracted message are withdrawn.
  expect(m.list().items).toEqual([]);
  expect(m.eligible(turn('我偏好什麼標題'))).toEqual([]);
  // A retracted message is never drawn again.
  expect(() => ask(m, only)).toThrow();
  for (let i = 0; i < 4; i++) m.tick();
  expect(m.list().items.map((i) => i.id)).not.toContain(explicit.id);
  expect(m.eligible(turn('我偏好什麼標題'))).toEqual([]);

  // The other message still supports a new confirmation.
  ask(m, second);
  ask(m, turn('我喜歡短句'));
  for (let i = 0; i < 4; i++) m.tick();
  const again = m.list().items.find((i) => i.sources.some((x) => x.ref === second.ref));
  if (!again) throw new Error('Expected the other message to infer the memory again');
  expect(again.sources.map((x) => x.ref)).not.toContain(first.ref);

  // Both rows and the independent reminder survive the author recall.
  const rows = db
    .prepare<[], { id: string; state: string }>('SELECT id, state FROM bot_tasks')
    .all()
    .map((r) => ({
      id: r.id,
      text: (JSON.parse(r.state) as { task: { text: string } }).task.text,
    }));
  expect(rows).toEqual(
    expect.arrayContaining([
      { id: only.ref, text: '' },
      { id: first.ref, text: '' },
    ]),
  );
  expect(db.prepare('SELECT id FROM reminder_goals').all()).toEqual([{ id: 'goal' }]);
});
