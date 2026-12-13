import { test, expect } from '@playwright/test';
import { ReminderActionSchema, ReminderStateSchema } from '@qiu-creator/contracts';
import Fastify from 'fastify';
import { createReminderApi } from '../../../../packages/api-client/src/reminders.js';
import { TokenService, type Principal } from '../auth/token-service.js';
import { openDatabase } from '../db/database.js';
import { REMINDER_SQL } from './schema.js';
import { ReminderService } from './service.js';

// Exercise the wire contract and client against an isolated, loopback-only route fixture.
test('creates, authorizes and resolves one reminder over HTTP', async ({ request }) => {
  const db = openDatabase(':memory:');
  const server = Fastify();
  const now = '2026-12-12T10:00:00Z';
  const sent: string[] = [];
  const service = new ReminderService(db, {
    now: () => Date.parse(now),
    send: (d) => {
      sent.push(d.id);
      return Promise.resolve('accepted');
    },
  });
  const actor: Principal = { kind: 'owner', id: 'owner', scopes: ['read', 'write'] };
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='reminder_goals'").get())
      db.exec(REMINDER_SQL);
    const path = '/api/v1/reminders';
    server.addHook('onRequest', async (req, reply) => {
      if (req.headers.authorization !== 'Bearer fixture') await reply.code(401).send();
    });
    server.get(path, () => service.list(actor));
    server.post(path, (req, reply) => {
      const action = ReminderActionSchema.safeParse(req.body);
      if (!action.success) return reply.code(400).send();
      return service.apply(action.data, actor);
    });
    const baseUrl = await server.listen({ host: '127.0.0.1', port: 0 });
    const client = createReminderApi({
      baseUrl,
      options: { baseUrl, token: 'fixture' },
      doFetch: fetch,
    });
    const endpoint = baseUrl + path;
    expect((await request.get(endpoint)).status()).toBe(401);
    const headers = { authorization: 'Bearer fixture' };
    const goal = (await client.apply({ type: 'create_goal', title: '檢查今日發布' })).goals[0];
    if (!goal) throw new Error('missing goal');
    const rule = {
      type: 'create_rule' as const,
      goal_id: goal.id,
      trigger: { kind: 'once' as const, at: now },
      timezone: 'Asia/Taipei',
      condition: 'not_published_today' as const,
      cooldown_minutes: 60,
    };
    expect(
      (await request.post(endpoint, { data: { ...rule, channels: ['mac'] }, headers })).status(),
    ).toBe(400);
    expect((await client.list()).rules).toHaveLength(0);
    await client.apply({ ...rule, authorized: true, channels: ['mac'] });
    await service.tick();
    const notification = (await client.list()).notifications[0];
    if (!notification) throw new Error('missing notification');
    expect(notification.status).toBe('accepted');
    expect(notification.message).toContain('未能確認');
    const feedback = await request.post(endpoint, {
      headers,
      data: { type: 'feedback', notification_id: notification.id, feedback: 'done' },
    });
    expect(ReminderStateSchema.parse(await feedback.json()).notifications[0]?.feedback).toBe(
      'done',
    );
    await service.tick();
    expect(sent).toEqual([notification.id]);
  } finally {
    await server.close();
    await service.stop();
    db.close();
  }
});

test('binds receipts to device labels and rejects stale handoffs and one-shot reactivation', async ({
  request,
}) => {
  const db = openDatabase(':memory:');
  const server = Fastify();
  let now = Date.parse('2026-12-12T10:00:00Z');
  let restoring = false;
  const sent: string[] = [];
  const service = new ReminderService(db, {
    now: () => now,
    suspended: () => restoring,
    send: async (delivery) => {
      await Promise.resolve();
      if (!delivery.valid()) return 'cancelled';
      sent.push(delivery.id);
      return 'accepted';
    },
  });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='reminder_goals'").get())
      db.exec(REMINDER_SQL);
    const tokens = new TokenService(db, 'fixture');
    const path = '/api/v1/reminders';
    server.get(path, (req) => {
      const actor = tokens.authenticate(req.headers.authorization);
      if (!actor) throw new Error('missing fixture actor');
      return service.list(actor);
    });
    server.post(path, (req) => {
      const actor = tokens.authenticate(req.headers.authorization);
      if (!actor) throw new Error('missing fixture actor');
      return service.apply(ReminderActionSchema.parse(req.body), actor);
    });
    const baseUrl = await server.listen({ host: '127.0.0.1', port: 0 });
    const client = (token: string) =>
      createReminderApi({ baseUrl, options: { baseUrl, token }, doFetch: fetch });
    const a = client(tokens.createDevice('Phone', 'ios').token);
    const b = client(tokens.createDevice('Tablet', 'ipados').token);
    const registration = { type: 'register_device', environment: 'sandbox' } as const;
    await a.apply({ ...registration, token: 'ab'.repeat(32) });
    await b.apply({ ...registration, token: 'cd'.repeat(32) });
    const goal = (await a.apply({ type: 'create_goal', title: '裝置提醒' })).goals[0];
    if (!goal) throw new Error('missing goal');
    const rule = {
      type: 'create_rule',
      goal_id: goal.id,
      trigger: { kind: 'once', at: new Date(now).toISOString() },
      authorized: true,
      timezone: 'UTC',
      condition: 'always',
      cooldown_minutes: 0,
    } as const;
    await a.apply({ ...rule, channels: ['mobile'] });
    await service.tick();
    const mine = (await a.list()).notifications.find((n) => n.is_current_device);
    if (!mine) throw new Error('missing phone notice');
    expect(mine.device_name).toBe('Phone');
    await a.apply({ type: 'ack', notification_id: mine.id });
    const notices = (await b.list()).notifications;
    expect(notices.find((n) => n.id === mine.id)).toMatchObject({
      device_name: 'Phone',
      is_current_device: false,
      status: 'delivered',
    });
    expect(notices.find((n) => n.is_current_device)).toMatchObject({
      device_name: 'Tablet',
      status: 'accepted',
    });
    const paused = (await a.apply({ ...rule, channels: ['mobile'] })).rules[0];
    if (!paused) throw new Error('missing rule');
    await a.apply({ type: 'authorize', rule_id: paused.id, authorized: false });
    now += 1000;
    const response = await request.post(baseUrl + path, {
      headers: { authorization: 'Bearer fixture' },
      data: { type: 'authorize', rule_id: paused.id, authorized: true },
    });
    expect(response.status()).toBe(400);
    expect((await a.list()).rules.find((r) => r.id === paused.id)?.authorized).toBe(false);
    await a.apply({
      ...rule,
      trigger: { kind: 'once', at: new Date(now).toISOString() },
      channels: ['mobile'],
    });
    const tick = service.tick();
    restoring = true;
    await tick;
    expect(sent).toHaveLength(2);
    expect((await b.list()).notifications.filter((n) => n.status === 'cancelled')).toHaveLength(1);
  } finally {
    await server.close();
    await service.stop();
    db.close();
  }
});
