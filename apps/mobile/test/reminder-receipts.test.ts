import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { ReminderState } from '@qiu-creator/contracts';
import { receiptQueue, retireRegistration } from '../src/lib/reminderReceipts.ts';

function setup() {
  const cache: Record<string, string> = {};
  const store = {
    get: (key: string) => cache[key],
    set: (values: Record<string, string>) => {
      Object.assign(cache, values);
    },
  };
  const id = randomUUID();
  const state: ReminderState = {
    goals: [],
    rules: [],
    decisions: [],
    device_registered: false,
    notifications: [
      {
        id,
        rule_id: randomUUID(),
        goal_id: randomUUID(),
        channel: 'mobile',
        is_current_device: true,
        message: '提醒',
        status: 'accepted',
        attempts: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        next_attempt_at: null,
        error: null,
        feedback: null,
      },
    ],
  };
  const api = { list: () => Promise.resolve(state), apply: () => Promise.resolve(state) };
  return { id, state, api, queue: (pairing = 'A') => receiptQueue(pairing, store) };
}

void test('persist pending taps and retry deadlines across restarts, never across pairings', async () => {
  const { queue, api, id, state } = setup();
  const pending = queue();
  pending.enqueue(id, false);
  pending.enqueue(id, true);
  assert.equal(queue('B').next(), undefined);
  let now = 100;
  let attempts = 0;
  const send = () =>
    queue().send(
      {
        ...api,
        apply: () => {
          attempts++;
          if (attempts === 1) return Promise.reject(new Error('offline'));
          if (attempts === 2) return Promise.reject(Object.assign(new Error(), { status: 429 }));
          return Promise.resolve(state);
        },
      },
      () => true,
      () => now,
    );
  await send();
  assert.equal(queue().next()?.due, 2100);
  await send();
  assert.equal(attempts, 1);
  now = 2100;
  await send();
  assert.equal(queue().next()?.due, 6100);
  now = 6100;
  assert.equal(await send(), id);
  assert.equal(queue().next(), undefined);
  assert.equal(attempts, 3);
});

void test('refuse unknown, legacy and other-device notices and ignore stale work', async () => {
  const { queue, id, state, api } = setup();
  const notice = state.notifications[0];
  assert.ok(notice);
  let posts = 0;
  const guarded = {
    ...api,
    apply: () => {
      posts++;
      return Promise.resolve(state);
    },
  };
  for (const flag of [undefined, false]) {
    const q = queue(String(flag));
    q.enqueue(id, true);
    if (flag === undefined) delete notice.is_current_device;
    else notice.is_current_device = flag;
    assert.equal(await q.send(guarded, () => true), undefined);
    assert.equal(q.next(), undefined);
  }
  notice.is_current_device = true;
  const q = queue();
  q.enqueue(randomUUID(), false);
  q.enqueue(id, true);
  await q.send(guarded, () => true);
  let live = true;
  await q.send(
    {
      ...guarded,
      list: () => {
        live = false;
        return Promise.resolve(state);
      },
    },
    () => live,
  );
  assert.equal(posts, 0);
  assert.equal(queue().next()?.id, id);
});

void test('permanent rejection parks only the failed ID, including after restart', async () => {
  const { queue, id, api } = setup();
  const q = queue();
  const next = randomUUID();
  q.enqueue(id, false);
  q.enqueue(next, false);
  await q.send(
    { ...api, apply: () => Promise.reject(Object.assign(new Error(), { status: 403 })) },
    () => true,
  );
  const resumed = queue();
  resumed.enqueue(id, true);
  assert.equal(resumed.next()?.id, next);
});

void test('keep registration on reconnect; try only old endpoints on replacement or disconnect', async () => {
  const { api, state } = setup();
  const old = { token: 'old', urls: ['lan', 'lan', 'remote'] };
  const calls: string[] = [];
  const connect = (url: string, token: string) => ({
    ...api,
    apply: () => {
      calls.push(url + '-' + token);
      return url === 'lan' ? Promise.reject(new Error('unreachable')) : Promise.resolve(state);
    },
  });
  assert.equal(await retireRegistration(old, 'old', true, connect), true);
  assert.deepEqual(calls, []);
  assert.equal(await retireRegistration(old, 'new', true, connect), true);
  assert.deepEqual(calls, ['lan-old', 'remote-old']);
  assert.equal(await retireRegistration({ ...old, urls: ['lan'] }, '', true, connect), false);
  assert.equal(await retireRegistration({ ...old, urls: [] }, 'new', true, connect), false);
});
