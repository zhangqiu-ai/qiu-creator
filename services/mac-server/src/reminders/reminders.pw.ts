import { test, expect } from '@playwright/test';
import { ReminderActionSchema, ReminderStateSchema } from '@qiu-creator/contracts';
import Fastify from 'fastify';
import { createReminderApi } from '../../../../packages/api-client/src/reminders.js';
import type { Principal } from '../auth/token-service.js';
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
