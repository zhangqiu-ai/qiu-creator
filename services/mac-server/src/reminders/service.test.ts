import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ReminderActionSchema,
  ReminderStateSchema,
  type ReminderAction,
} from '@qiu-creator/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from '../auth/token-service.js';
import { openDatabase, type Db } from '../db/database.js';
import type { Delivery, Result } from './delivery.js';
import { REMINDER_SQL } from './schema.js';
import { ReminderService } from './service.js';

const owner: Principal = { kind: 'owner', id: 'owner', scopes: ['read', 'write'] };
const start = '2026-12-12T18:00:00.000Z';
const memoryId = randomUUID();
const once = { kind: 'once', at: start } as const;
const registration = {
  type: 'register_device',
  token: 'ab'.repeat(32),
  environment: 'sandbox',
} as const;
let db: Db;
let dir: string;
let service: ReminderService;
let now: number;
let memory: string | null;
let result: Result;
let deliveries: Delivery[];
function open() {
  db = openDatabase(join(dir, 'test.sqlite'));
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='reminder_goals'").get())
    db.exec(REMINDER_SQL);
  service = new ReminderService(db, {
    now: () => now,
    memory: (id) => (id === memoryId ? memory : null),
    send: (delivery) => {
      deliveries.push(delivery);
      return Promise.resolve(result);
    },
  });
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-reminders-'));
  now = Date.parse(start);
  result = 'accepted';
  memory = '偏好短標題';
  deliveries = [];
  open();
});
afterEach(async () => {
  await service.stop();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
function apply(input: ReminderAction, actor = owner) {
  return ReminderStateSchema.parse(service.apply(input, actor));
}
const list = () => ReminderStateSchema.parse(service.list(owner));
function goal(fields: Partial<Extract<ReminderAction, { type: 'create_goal' }>> = {}) {
  const first = apply({ type: 'create_goal', title: '每日發文', ...fields }).goals[0];
  if (!first) throw new Error('missing goal');
  return first.id;
}
function rule(
  goal_id: string,
  fields: Partial<Extract<ReminderAction, { type: 'create_rule' }>> = {},
  actor = owner,
) {
  const first = apply(
    {
      type: 'create_rule',
      goal_id,
      authorized: true,
      trigger: once,
      timezone: 'UTC',
      channels: ['mac'],
      cooldown_minutes: 0,
      condition: 'always',
      ...fields,
    },
    actor,
  ).rules[0];
  if (!first) throw new Error('missing rule');
  return first.id;
}
function phone(): Principal {
  const id = randomUUID();
  db.prepare(
    "INSERT INTO paired_devices(id,name,platform,prefix,token_hash,created_at) VALUES (?,'test','ios','fake',?,?)",
  ).run(id, id, start);
  return { id, kind: 'device', platform: 'ios', name: 'test', scopes: ['read', 'write'] };
}
function draft(title = '草稿') {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO works(id,title,type,status,source,storage_mode,source_path,current_revision_id,created_at,updated_at)
    VALUES (?,?,'article','drafting','manual','managed',?,?,?,?)`,
  ).run(id, title, id, randomUUID(), start, start);
  return id;
}
function update(id: string, status = 'drafting') {
  db.prepare('UPDATE works SET status=?,updated_at=?,current_revision_id=? WHERE id=?').run(
    status,
    new Date(now).toISOString(),
    randomUUID(),
    id,
  );
}

describe('reminder policy and truth', () => {
  it('requires explicit authorization, a valid schedule and a human principal', async () => {
    const id = goal({ memory_id: memoryId });
    await service.tick();
    expect(list().rules).toEqual([]);
    expect(deliveries).toEqual([]);
    expect(() => goal({ memory_id: randomUUID() })).toThrow('memory not found');
    const input = {
      type: 'create_rule',
      goal_id: id,
      condition: 'always',
      channels: ['mac'],
      cooldown_minutes: 0,
      trigger: once,
      timezone: 'UTC',
    };
    for (const fields of [
      {},
      { authorized: false },
      { authorized: true, timezone: '+03:00' },
      { authorized: true, timezone: 'No/Zone' },
      { authorized: true, channels: [] },
      { authorized: true, trigger: { kind: 'weekly', weekdays: [7], time: '25:00' } },
      { authorized: true, quiet: { start: '01:00', end: '01:00' } },
    ])
      expect(ReminderActionSchema.safeParse({ ...input, ...fields }).success).toBe(false);
    expect(() => rule(id, { condition: 'work_unpublished' })).toThrow('work required');
    expect(() => rule(id, { condition: 'task_incomplete' })).toThrow('task required');
    const agent: Principal = {
      kind: 'agent',
      id: randomUUID(),
      name: 'test',
      scopes: ['read', 'write'],
      projectIds: null,
      allowDirectBodyEdit: false,
    };
    expect(() => service.list(agent)).toThrow('not permitted');
    expect(() => apply({ type: 'create_goal', title: 'test' }, agent)).toThrow('not permitted');
  });

  it('uses dated status transitions, local days and current work state, never a later edit', async () => {
    const work_id = draft();
    const id = goal({ work_id, memory_id: memoryId });
    rule(id, { condition: 'work_unpublished' });
    rule(goal(), { condition: 'not_published_today', timezone: 'Asia/Taipei' });
    update(work_id, 'published');
    await service.tick();
    expect(deliveries).toEqual([]);
    expect(list().decisions.map((d) => d.reason)).toEqual(
      expect.arrayContaining(['published_today', 'work_published']),
    );
    now += 23 * 3600_000;
    update(work_id, 'published');
    draft('可供修改');
    rule(goal({ memory_id: memoryId }), {
      trigger: { kind: 'once', at: new Date(now).toISOString() },
      condition: 'not_published_today',
      timezone: 'Asia/Taipei',
    });
    await service.tick();
    expect(deliveries).toHaveLength(1);
    const text = list().notifications[0]?.message;
    expect(text).toContain('未能確認');
    expect(text).toContain('可供修改');
    expect(text).toContain('偏好短標題');
    memory = '改用長標題';
    expect(list().notifications[0]?.message).toContain('改用長標題');
    expect(JSON.stringify(list())).not.toContain('偏好短標題');
    service.forgetMemory(memoryId);
    expect(list().notifications).toEqual([]);
    expect(list().goals).toHaveLength(1);
  });

  it('tracks the terminal task event and only treats successful results as completion', async () => {
    const task_id = randomUUID();
    const state = (status: string) => JSON.stringify({ task: { status, updated_at: start } });
    db.prepare(
      "INSERT INTO bot_tasks(id,actor,request_key,request,state) VALUES (?,'owner','key','{}',?)",
    ).run(task_id, state('waiting'));
    const id = goal({ task_id });
    rule(id, { condition: 'task_incomplete', trigger: { kind: 'event', event: 'task_finished' } });
    await service.tick();
    expect(deliveries).toEqual([]);
    db.prepare('UPDATE bot_tasks SET state=?').run(state('failed'));
    await service.tick();
    db.prepare('UPDATE bot_tasks SET state=?').run(state('succeeded'));
    await service.tick();
    expect(deliveries).toHaveLength(1);
    expect(list().decisions[0]?.reason).toBe('task_completed');
  });

  it('catches scoped events across restart and drops repeated events during cooldown', async () => {
    const work_id = draft();
    const id = goal({ work_id });
    rule(id, { trigger: { kind: 'event', event: 'work_updated' }, cooldown_minutes: 5 });
    rule(id, { trigger: { kind: 'event', event: 'published' } });
    update(draft(), 'published');
    update(work_id);
    update(work_id);
    db.close();
    open();
    await Promise.all([service.tick(), service.tick()]);
    await service.tick();
    expect(deliveries).toHaveLength(1);
    expect(list().decisions[0]?.reason).toBe('cooldown');
    now += 300_000;
    update(work_id, 'published');
    await service.tick();
    expect(deliveries).toHaveLength(3);
    apply({ type: 'complete_goal', goal_id: id });
    update(work_id);
    await service.tick();
    expect(list().rules.every((r) => !r.authorized)).toBe(true);
    expect(deliveries).toHaveLength(3);
  });

  it('defers quiet hours and rechecks truth and linked memory before sending', async () => {
    const work_id = draft();
    const quiet = { start: '22:00', end: '08:00' };
    const settings = { quiet, timezone: 'Asia/Taipei' };
    rule(goal({ work_id }), { ...settings, condition: 'work_unpublished' });
    rule(goal({ memory_id: memoryId }), settings);
    rule(goal(), settings);
    await service.tick();
    expect(deliveries).toEqual([]);
    expect(list().notifications.map((n) => n.next_attempt_at)).toEqual(
      Array<string>(3).fill('2026-12-13T00:00:00.000Z'),
    );
    memory = null;
    update(work_id, 'published');
    now += 6 * 3600_000;
    await service.tick();
    expect(deliveries).toHaveLength(1);
    expect(list().notifications.map((n) => n.error)).toEqual(
      expect.arrayContaining(['memory_unavailable', 'work_published']),
    );
  });
});

describe('durable outbox', () => {
  it('retains a single occurrence across restart, transient failure, retry and feedback', async () => {
    const id = goal();
    rule(id, { trigger: { kind: 'daily', time: '18:00' } });
    result = 'transient';
    await service.tick();
    const notice = list().notifications[0];
    if (!notice) throw new Error('missing notification');
    expect(notice).toMatchObject({ attempts: 1, status: 'retry' });
    db.close();
    open();
    await service.tick();
    expect(deliveries).toHaveLength(1);
    now += 60_000;
    result = 'accepted';
    await service.tick();
    expect(deliveries.map((d) => d.id)).toEqual([notice.id, notice.id]);
    expect(list().notifications[0]).toMatchObject({ attempts: 2, status: 'accepted' });
    apply({ type: 'feedback', notification_id: notice.id, feedback: 'done' });
    expect(list().notifications[0]?.feedback).toBe('done');
    expect(list().goals[0]?.status).toBe('active');
    now += 3 * 86400_000;
    await service.tick();
    expect(deliveries).toHaveLength(3);
    expect(list().rules[0]?.next_at).toBe('2026-12-16T18:00:00.000Z');
  });
  it('bounds transient attempts and sanitizes exceptions', async () => {
    service = new ReminderService(db, {
      now: () => now,
      send: () => {
        throw new Error('sensitive transport detail');
      },
    });
    rule(goal());
    for (const delay of [0, 60_000, 300_000, 600_000]) {
      now += delay;
      await service.tick();
    }
    expect(list().notifications[0]).toMatchObject({
      attempts: 3,
      status: 'failed',
      error: 'transient',
      next_attempt_at: null,
    });
    expect(JSON.stringify(list())).not.toContain('sensitive');
  });
  it('rejects a revoked in-flight handoff, cancels pending retries and requires authorization after restore', async () => {
    let release: (() => void) | undefined;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    service = new ReminderService(db, {
      now: () => now,
      send: async (d) => {
        await wait;
        if (!d.valid()) return 'cancelled';
        deliveries.push(d);
        return 'accepted';
      },
    });
    const id = goal();
    const rule_id = rule(id);
    const pending = service.tick();
    apply({ type: 'authorize', rule_id, authorized: false });
    release?.();
    await pending;
    expect(list().notifications[0]?.status).toBe('cancelled');
    const device = phone();
    apply(registration, device);
    rule(id, { channels: ['mobile'], trigger: { kind: 'daily', time: '18:00' } });
    service.afterRestore();
    expect(service.list(device).device_registered).toBe(false);
    expect(list().rules.every((r) => !r.authorized)).toBe(true);
    await service.tick();
    expect(deliveries).toEqual([]);
    apply({ type: 'delete_goal', goal_id: id });
    expect(list().rules).toEqual([]);
    expect(list().notifications).toEqual([]);
  });
  it('binds addresses and delivery receipts to the paired device and checks revocation', async () => {
    const a = phone(),
      b = phone();
    expect(() => apply(registration)).toThrow('not permitted');
    apply(registration, a);
    expect(() => apply(registration, b)).toThrow('not permitted');
    expect(service.list(b).device_registered).toBe(false);
    const id = goal();
    rule(id, { channels: ['mobile'] }, a);
    await service.tick();
    const notice = list().notifications[0];
    if (!notice) throw new Error('missing notification');
    expect(notice.status).toBe('accepted');
    expect(JSON.stringify(list())).not.toContain(registration.token);
    const ack = { type: 'ack', notification_id: notice.id } as const;
    expect(() => apply(ack, b)).toThrow('not permitted');
    expect(apply(ack, a).notifications[0]?.status).toBe('delivered');
    rule(id, { channels: ['mobile'] }, a);
    db.prepare('UPDATE paired_devices SET revoked_at=? WHERE id=?').run(start, a.id);
    expect(() => service.list(a)).toThrow('not permitted');
    await service.tick();
    expect(deliveries).toHaveLength(1);
    expect(list().rules.every((r) => !r.authorized)).toBe(true);
    rule(id, { channels: ['mobile'] });
    await service.tick();
    expect(list().notifications[0]?.error).toBe('no_registered_device');
  });
});

it('cancels an overnight reminder if the goal was met before local midnight', async () => {
  const work_id = draft();
  rule(goal(), {
    timezone: 'Asia/Taipei',
    condition: 'not_published_today',
    trigger: { kind: 'daily', time: '23:00' },
    quiet: { start: '22:00', end: '07:00' },
  });
  now = Date.parse('2026-12-13T15:00:00Z');
  await service.tick();
  expect(list().notifications[0]?.status).toBe('pending');
  now += 30 * 60_000;
  update(work_id, 'published');
  now = Date.parse('2026-12-13T23:00:00Z');
  await service.tick();
  expect(deliveries).toHaveLength(0);
  expect(list().notifications[0]?.status).toBe('cancelled');
});

it('keeps independent device outcomes and never promotes a rejected push to delivered', async () => {
  const a = phone(),
    b = phone();
  apply(registration, a);
  apply({ ...registration, token: 'bb'.repeat(32) }, b);
  service = new ReminderService(db, {
    now: () => now,
    send: (d) => {
      deliveries.push(d);
      return Promise.resolve(
        d.channel === 'mobile' && d.device.token === registration.token
          ? 'invalid_device'
          : 'accepted',
      );
    },
  });
  rule(goal(), { channels: ['mac', 'mobile'] });
  await service.tick();
  expect(deliveries).toHaveLength(3);
  expect(service.list(a).device_registered).toBe(false);
  expect(service.list(b).device_registered).toBe(true);
  const failed = list().notifications.find((n) => n.status === 'failed');
  if (!failed) throw new Error('expected failed delivery');
  expect(() => apply({ type: 'ack', notification_id: failed.id }, a)).toThrow('not sent');
  expect(list().notifications.filter((n) => n.status === 'accepted')).toHaveLength(2);
  // The fixtures have identical names. Only the paired identity distinguishes them.
  expect(failed).toMatchObject({ device_name: 'test', is_current_device: false });
  const current = (actor: Principal) =>
    service.list(actor).notifications.filter((n) => n.is_current_device);
  expect(current(a)).toMatchObject([{ id: failed.id, status: 'failed' }]);
  expect(current(b)).toMatchObject([{ device_name: 'test', status: 'accepted' }]);
  const mac = list().notifications.find((n) => n.channel === 'mac');
  expect(mac).toBeDefined();
  expect(mac).not.toHaveProperty('device_name');
  expect(mac).not.toHaveProperty('is_current_device');
});

it('resumes a paused event rule without replaying events from the pause', async () => {
  const id = goal();
  const work_id = draft();
  const rule_id = rule(id, { trigger: { kind: 'event', event: 'published' } });
  apply({ type: 'authorize', rule_id, authorized: false });
  update(work_id, 'published');
  apply({ type: 'authorize', rule_id, authorized: true });
  await service.tick();
  expect(deliveries).toEqual([]);
  update(draft(), 'published');
  await service.tick();
  expect(deliveries).toHaveLength(1);
});

it.each(['stop', 'restore'])('blocks a claimed push at handoff during %s', async (reason) => {
  let restoring = false;
  service = new ReminderService(db, {
    now: () => now,
    suspended: () => restoring,
    send: async (delivery) => {
      await Promise.resolve();
      if (!delivery.valid()) return 'cancelled';
      deliveries.push(delivery);
      return 'accepted';
    },
  });
  apply(registration, phone());
  rule(goal(), { channels: ['mobile'] });
  const tick = service.tick();
  expect(list().notifications[0]?.status).toBe('sending');
  if (reason === 'stop') await service.stop();
  else restoring = true;
  await tick;
  expect(deliveries).toEqual([]);
  expect(list().notifications[0]).toMatchObject({ status: 'cancelled', next_attempt_at: null });
});

it('rejects expired and consumed one-shot rules but allows a future one after restore', async () => {
  const id = goal();
  const consumed = rule(id);
  await service.tick();
  const expired = rule(id, { trigger: { kind: 'once', at: new Date(now + 1000).toISOString() } });
  const future = rule(id, { trigger: { kind: 'once', at: new Date(now + 2000).toISOString() } });
  service.afterRestore();
  now += 1500;
  for (const rule_id of [consumed, expired]) {
    expect(() => apply({ type: 'authorize', rule_id, authorized: true })).toThrow(
      'one-time reminder expired',
    );
    expect(list().rules.find((r) => r.id === rule_id)?.authorized).toBe(false);
  }
  apply({ type: 'authorize', rule_id: future, authorized: true });
  await service.tick();
  expect(deliveries).toHaveLength(1);
  now += 500;
  await service.tick();
  expect(deliveries).toHaveLength(2);
  expect(list().notifications[0]?.rule_id).toBe(future);
});

it('skips duplicate APNs pushes for locally synced unconditional clock rules while preserving unsynced and conditional pushes', async () => {
  const events: Array<{ entity: string; action: string }> = [];
  const feedStub = {
    record: (entity: string, _id: string, action: string) => {
      events.push({ entity, action });
    },
  };
  service = new ReminderService(db, {
    now: () => now,
    feed: feedStub as unknown as import('../events/change-feed.js').ChangeFeed,
    send: (delivery) => {
      deliveries.push(delivery);
      return Promise.resolve(result);
    },
  });

  const syncedPhone = phone();
  const unsyncedPhone = phone();
  apply(registration, syncedPhone);
  apply({ ...registration, token: 'cc'.repeat(32) }, unsyncedPhone);
  expect(events).toEqual([]);

  const goalId = goal({ title: '练习写作' });
  rule(goalId, {
    trigger: { kind: 'daily', time: '20:00' },
    timezone: 'Asia/Shanghai',
    channels: ['mobile', 'mac'],
    condition: 'always',
  });
  expect(events.map((e) => e.action)).toEqual(['reminders.changed', 'reminders.changed']);

  const snapshot = service.list(syncedPhone);
  expect(snapshot.synced_at).toBe(new Date(now).toISOString());
  if (!snapshot.synced_at) throw new Error('missing synced_at');
  apply({ type: 'sync_local', local_synced_at: snapshot.synced_at }, syncedPhone);
  expect(events).toHaveLength(2);

  // Advance to 20:00 Asia/Shanghai (12:00 UTC next day: 2026-12-13T12:00:00.000Z)
  now = Date.parse('2026-12-13T12:00:00.000Z');
  await service.tick();

  // Mac delivery + unsyncedPhone APNs delivery happen; syncedPhone is skipped because local iOS handles it!
  expect(deliveries).toHaveLength(2);
  expect(deliveries.some((d) => d.channel === 'mac')).toBe(true);
  const mobileDeliveries = deliveries.filter(
    (d): d is Extract<Delivery, { channel: 'mobile' }> => d.channel === 'mobile',
  );
  expect(mobileDeliveries).toHaveLength(1);
  expect(mobileDeliveries[0]?.device.token).toBe('cc'.repeat(32));
  expect(mobileDeliveries[0]?.title).toBe('练习写作');

  // Conditional rules (not_published_today) still push APNs to BOTH devices even when locally synced
  deliveries = [];
  now = Date.parse('2026-12-13T12:05:00.000Z');
  const condGoalId = goal({ title: '今日发文检查' });
  rule(condGoalId, {
    trigger: { kind: 'daily', time: '21:00' },
    timezone: 'Asia/Shanghai',
    channels: ['mobile'],
    condition: 'not_published_today',
  });
  const condSnapshot = service.list(syncedPhone);
  if (!condSnapshot.synced_at) throw new Error('missing synced_at');
  apply({ type: 'sync_local', local_synced_at: condSnapshot.synced_at }, syncedPhone);

  now = Date.parse('2026-12-13T13:00:00.000Z');
  await service.tick();
  expect(deliveries).toHaveLength(2);
});

it('inserts an idempotent proactive Bot chat message and emits bot.changed when a reminder fires (even on local_only)', async () => {
  const events: Array<{ entity: string; entityId: string; action: string }> = [];
  const feedStub = {
    record: (entity: string, entityId: string, action: string) => {
      events.push({ entity, entityId, action });
    },
  };
  service = new ReminderService(db, {
    now: () => now,
    feed: feedStub as unknown as import('../events/change-feed.js').ChangeFeed,
    send: (delivery) => {
      deliveries.push(delivery);
      return Promise.resolve('accepted' as const);
    },
  });

  // Record a prior zh-Hans user Bot turn so proactive wording matches the user's language
  db.prepare(
    `INSERT INTO bot_tasks(id,actor,request_key,request,state,due_at) VALUES (?,?,?,?,?,NULL)`,
  ).run(
    randomUUID(),
    'owner',
    randomUUID(),
    JSON.stringify({
      text: '每天晚上8点提醒我练习写作',
      idempotency_key: randomUUID(),
      interface_language: 'zh-Hans',
    }),
    JSON.stringify({
      task: {
        id: randomUUID(),
        seq: 0,
        text: '每天晚上8点提醒我练习写作',
        reply: '好的！',
        status: 'succeeded',
        work_id: null,
        work_title: null,
        steps: [],
        created_at: new Date(now).toISOString(),
        updated_at: new Date(now).toISOString(),
        next_run_at: null,
        engine: 'local',
      },
      phase: 'done',
      claimed: false,
      revision: null,
      remaining: [],
      targets: [],
      watch: false,
      deadline: null,
    }),
  );

  const syncedPhone = phone();
  apply(registration, syncedPhone);
  const goalId = goal({ title: '练习写作' });
  const ruleId = rule(goalId, {
    trigger: { kind: 'daily', time: '20:00' },
    timezone: 'Asia/Shanghai',
    channels: ['mobile'],
    condition: 'always',
  });
  const snapshot = service.list(syncedPhone);
  if (!snapshot.synced_at) throw new Error('missing synced_at');
  apply({ type: 'sync_local', local_synced_at: snapshot.synced_at }, syncedPhone);
  // Older sync_local must never regress local_synced_at
  apply({ type: 'sync_local', local_synced_at: '2020-01-01T00:00:00.000Z' }, syncedPhone);

  events.length = 0;
  now = Date.parse('2026-12-13T12:00:00.000Z');
  await service.tick();
  await service.tick();

  // Local iOS handled the alert so Mac sent zero duplicate APNs pushes
  expect(deliveries).toHaveLength(0);
  // Exactly one proactive Bot message was inserted in bot_tasks with empty text and origin='proactive_reminder'
  const proactiveRows = db
    .prepare<[], { state: string }>(
      "SELECT state FROM bot_tasks WHERE json_extract(state, '$.task.origin') = 'proactive_reminder'",
    )
    .all();
  expect(proactiveRows).toHaveLength(1);
  const parsed = JSON.parse(proactiveRows[0]?.state ?? '{}') as {
    task: { origin?: string; text: string; reply: string; status: string };
  };
  expect(parsed.task.origin).toBe('proactive_reminder');
  expect(parsed.task.text).toBe('');
  expect(parsed.task.status).toBe('succeeded');
  expect(parsed.task.reply).toContain('练习写作');
  expect(parsed.task.reply).toContain('到点啦');
  // Exactly one bot.changed SSE event emitted for this rule firing
  expect(events.filter((e) => e.action === 'bot.changed')).toEqual([
    { entity: 'system', entityId: 'bot', action: 'bot.changed' },
  ]);
  expect(ruleId).toBeTruthy();
});
