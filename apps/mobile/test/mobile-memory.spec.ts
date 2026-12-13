import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@qiu-creator/api-client';
import { BotSendRequestSchema, ReminderActionSchema } from '@qiu-creator/contracts';
import { randomUUID } from 'node:crypto';
import { receiptQueue, retireRegistration } from '../src/lib/reminderReceipts';
import { homeRequest, runHomeRequest } from '../src/lib/homeChat';
import {
  buildRule,
  deviceRegistration,
  newRule,
  notificationId,
  resolvePushEnvironment,
} from '../src/lib/reminders';

// Exercise the mobile client's portable transport through Chromium. All endpoints are intercepted.
async function fixture(page: Page, token = 'fixture') {
  const baseUrl = 'https://mobile.invalid';
  await page.route('**/*', (route) => route.abort());
  await page.route(baseUrl + '/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  );
  await page.goto(baseUrl);
  return createClient({
    baseUrl,
    token,
    fetch: async (url, init) => {
      const result = await page.evaluate(
        async ({ url, init }) => {
          const response = await fetch(url, init);
          return { text: await response.text(), status: response.status };
        },
        { url, init },
      );
      return new Response(result.text, { status: result.status });
    },
  });
}

test('home discussion stays in its UUID session through the real client and returns only its own evidence', async ({
  page,
}) => {
  const client = await fixture(page);
  const session_id = randomUUID();
  const project_id = randomUUID();
  const used = [{ kind: 'memory', id: randomUUID(), title: '使用短句', revision: '4' }];
  const request = homeRequest(
    '討論文風',
    { session_id, project_id, memory_mode: 'read_only' },
    { provider: 'anthropic', model: 'fixture' },
    'zh-Hant',
    'home-fixture',
  );
  const task = {
    id: randomUUID(),
    seq: 1,
    status: 'queued',
    text: request.text,
    reply: '',
    engine: 'local',
    work_id: null,
    work_title: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    next_run_at: null,
    steps: [],
  };
  const requests: string[] = [];
  await page.route('**/api/v1/bot/tasks*', async (route) => {
    const req = route.request();
    requests.push(req.method());
    if (req.method() === 'POST') {
      const body = BotSendRequestSchema.parse(req.postDataJSON());
      expect(body).toEqual(request.input);
      expect(body.work_id).toBeUndefined();
      expect(body.base_revision).toBeUndefined();
      await route.fulfill({ json: task });
      return;
    }
    expect(Object.fromEntries(new URL(req.url()).searchParams)).toEqual({
      channel: 'home',
      session_id,
    });
    await route.fulfill({
      json: {
        items: [{ ...task, status: 'succeeded', reply: '回答', memory_used: used }],
        has_more: false,
        engine: 'local',
      },
    });
  });
  const result = await runHomeRequest(
    client.bot,
    request,
    () => true,
    () => undefined,
    () => Promise.resolve(),
  );
  expect(result?.memory_used).toEqual(used);
  expect(requests).toEqual(['POST', 'GET']);
});

test('device consent, rule authorization, receipt and withdrawal use distinct Mac operations', async ({
  page,
}) => {
  const client = await fixture(page);
  const actions: string[] = [];
  const id = randomUUID();
  let registered = false;
  await page.route('**/api/v1/reminders', async (route) => {
    const action = ReminderActionSchema.parse(route.request().postDataJSON());
    actions.push(action.type);
    if (action.type === 'register_device') registered = true;
    if (action.type === 'unregister_device') registered = false;
    await route.fulfill({
      json: {
        goals: [],
        rules: [],
        notifications: [],
        decisions: [],
        device_registered: registered,
      },
    });
  });
  const native = {
    request: () => Promise.resolve({ granted: false }),
    environment: () => Promise.resolve('production' as const),
    token: () => Promise.resolve({ type: 'ios', data: 'ff'.repeat(32) }),
  };
  await expect(
    deviceRegistration(native).then((input) => client.reminders.apply(input)),
  ).rejects.toThrow(/未允許/u);
  expect(actions).toEqual([]);
  const registration = await deviceRegistration({
    ...native,
    request: () => Promise.resolve({ granted: true }),
  });
  expect((await client.reminders.apply(registration)).device_registered).toBe(true);
  await client.reminders.apply(buildRule(id, { ...newRule(), channels: ['mobile'] }));
  const received = notificationId({ notification_id: id });
  if (received) await client.reminders.apply({ type: 'ack', notification_id: received });
  expect((await client.reminders.apply({ type: 'unregister_device' })).device_registered).toBe(
    false,
  );
  expect(actions).toEqual(['register_device', 'create_rule', 'ack', 'unregister_device']);
});

test('register a TestFlight token without a profile and keep debug traffic out of production', async ({
  page,
}) => {
  const client = await fixture(page);
  const sent: unknown[] = [];
  await page.route('**/api/v1/reminders', async (route) => {
    sent.push(ReminderActionSchema.parse(route.request().postDataJSON()));
    await route.fulfill({
      json: { goals: [], rules: [], notifications: [], decisions: [], device_registered: true },
    });
  });
  const token = '1a'.repeat(32);
  let tokenCalls = 0;
  const register = async (ios: Parameters<typeof resolvePushEnvironment>[0]) => {
    const input = await deviceRegistration({
      request: () => Promise.resolve({ granted: true }),
      environment: () => resolvePushEnvironment(ios),
      token: () => {
        tokenCalls++;
        return Promise.resolve({ type: 'ios', data: token });
      },
    });
    return client.reminders.apply(input);
  };
  const store = {
    debug: false,
    profile: () => Promise.resolve(null),
    isStoreBuild: () => Promise.resolve(true),
  };
  await expect(register({ ...store, debug: true })).rejects.toThrow(/簽署/u);
  await expect(register({ ...store, isStoreBuild: () => Promise.resolve(false) })).rejects.toThrow(
    /簽署/u,
  );
  await expect(
    register({ ...store, isStoreBuild: () => Promise.reject(new Error('unknown')) }),
  ).rejects.toThrow(/簽署/u);
  expect(tokenCalls).toBe(0);
  expect(sent).toEqual([]);
  expect((await register(store)).device_registered).toBe(true);
  await register({ ...store, debug: true, profile: () => Promise.resolve('development') });
  expect(sent).toEqual([
    { type: 'register_device', token, environment: 'production' },
    { type: 'register_device', token, environment: 'sandbox' },
  ]);
});

test('Mac memory returns source versions and rejects stale corrections without a retry', async ({
  page,
}) => {
  const client = await fixture(page);
  const id = randomUUID();
  const source = {
    id: randomUUID(),
    type: 'manual',
    ref: randomUUID(),
    text: '維持短標題',
    event_at: new Date().toISOString(),
  };
  const item = {
    id,
    revision: 3,
    scope: 'personal',
    scope_id: null,
    content: source.text,
    kind: 'preference',
    basis: 'explicit',
    status: 'active',
    valid_from: source.event_at,
    valid_until: null,
    sources: [source],
  };
  let mutations = 0;
  await page.route('**/api/v1/memory', async (route) => {
    if (route.request().method() === 'POST') {
      mutations++;
      expect(route.request().postDataJSON()).toEqual({
        op: 'correct',
        id,
        revision: 3,
        content: '標題具體',
      });
      await route.fulfill({ status: 409, json: {} });
      return;
    }
    await route.fulfill({
      json: {
        items: [item],
        views: [],
        policies: [],
        pending: 1,
        background: true,
        backfill: false,
        quarantined: false,
        usage: { runs: 1, elapsed_ms: 1, cost: 0 },
      },
    });
  });
  const { items } = await client.memory.list();
  const current = items[0];
  if (!current) throw new Error('Missing memory item');
  expect(current.sources).toEqual([source]);
  await expect(
    client.memory.apply({
      op: 'correct',
      id: current.id,
      revision: current.revision,
      content: '標題具體',
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(mutations).toBe(1);
});

test('retry a paired receipt after restart, fail closed for legacy and foreign notifications', async ({
  page,
}) => {
  const client = await fixture(page);
  const cache = new Map<string, string>();
  const store = {
    get: (key: string) => cache.get(key),
    set: (values: Record<string, string>) => {
      for (const [k, v] of Object.entries(values)) cache.set(k, v);
    },
  };
  const current = randomUUID(),
    legacy = randomUUID(),
    foreign = randomUUID();
  const now = new Date().toISOString();
  const state = {
    goals: [],
    rules: [],
    decisions: [],
    device_registered: true,
    notifications: [current, legacy, foreign].map((id) => ({
      id,
      rule_id: randomUUID(),
      goal_id: randomUUID(),
      channel: 'mobile',
      message: '提醒',
      status: 'accepted',
      attempts: 1,
      created_at: now,
      updated_at: now,
      next_attempt_at: null,
      error: null,
      feedback: null,
      ...(id === legacy ? {} : { is_current_device: id === current }),
    })),
  };
  const posted: string[] = [];
  await page.route('**/api/v1/reminders', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const action = ReminderActionSchema.parse(req.postDataJSON());
      if (action.type !== 'ack') throw new Error('Unexpected action');
      posted.push(action.notification_id);
      if (posted.length === 1) return route.fulfill({ status: 503, json: {} });
    }
    return route.fulfill({ json: state });
  });
  const q = receiptQueue('first', store);
  for (const id of [legacy, foreign, current]) q.enqueue(id, true);
  for (let i = 0; i < 3; i++)
    await q.send(
      client.reminders,
      () => true,
      () => 1000,
    );
  expect(posted).toEqual([current]);
  expect(receiptQueue('other', store).next()).toBeUndefined();
  const restored = receiptQueue('first', store);
  await restored.send(
    client.reminders,
    () => true,
    () => 2999,
  );
  expect(posted).toEqual([current]);
  expect(
    await restored.send(
      client.reminders,
      () => true,
      () => 3000,
    ),
  ).toBe(current);
  expect(receiptQueue('first', store).next()).toBeUndefined();
  expect(posted).toEqual([current, current]);
});

test('retire APNs with the previous identity only, report unavailable Mac for manual revocation', async ({
  page,
}) => {
  const old = await fixture(page, 'old-fixture');
  let calls = 0;
  await page.route('**/api/v1/reminders', async (route) => {
    const req = route.request();
    expect(req.headers().authorization).toBe('Bearer old-fixture');
    expect(req.postDataJSON()).toEqual({ type: 'unregister_device' });
    calls++;
    if (calls === 2) return route.fulfill({ status: 401, json: {} });
    return route.fulfill({
      json: { goals: [], rules: [], notifications: [], decisions: [], device_registered: false },
    });
  });
  const previous = { token: 'old-fixture', urls: ['https://mobile.invalid'] };
  const connect = (url: string, token: string) => {
    expect(token).toBe(previous.token);
    expect(url).toBe(previous.urls[0]);
    return old.reminders;
  };
  expect(await retireRegistration(previous, previous.token, true, connect)).toBe(true);
  expect(calls).toBe(0);
  expect(await retireRegistration(previous, 'new-fixture', true, connect)).toBe(true);
  expect(await retireRegistration(previous, '', true, connect)).toBe(false);
  expect(calls).toBe(2);
});
