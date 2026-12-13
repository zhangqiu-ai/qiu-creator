import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { ReminderAction, ReminderState } from '@qiu-creator/contracts';
import {
  consumePendingBotOpen,
  requestOpenBotScreen,
  subscribeOpenBotScreen,
} from '../src/lib/botNavigation.ts';
import {
  buildLocalReminderRequests,
  buildRule,
  deviceRegistration,
  ensureMobileReminderReady,
  FOREGROUND_NOTIFICATION_BEHAVIOR,
  inspectReminderNotification,
  IOS_NOTIFICATION_PERMISSIONS_REQUEST,
  jsWeekdayToIosWeekday,
  LOCAL_REMINDER_PREFIX,
  newRule,
  notificationId,
  resolvePushEnvironment,
  ruleSummary,
  syncLocalReminderNotifications,
  type LocalReminderRequest,
  type MobileReminderRuntimePort,
  type NotificationPermissionSnapshot,
} from '../src/lib/reminders.ts';

void test('only a granted permission and signed iOS environment can request an APNs token', async () => {
  let calls = 0;
  const native = {
    request: () => Promise.resolve({ granted: false }),
    environment: () => Promise.resolve('development' as const),
    token: () => {
      calls++;
      return Promise.resolve({ type: 'ios', data: 'ab'.repeat(32) });
    },
  };
  await assert.rejects(deviceRegistration(native), /未允許/u);
  const granted = { ...native, request: () => Promise.resolve({ granted: true }) };
  await assert.rejects(
    deviceRegistration({ ...granted, environment: () => Promise.resolve(null) }),
    /簽署/u,
  );
  assert.equal(calls, 0);
  assert.deepEqual(await deviceRegistration(granted), {
    type: 'register_device',
    environment: 'sandbox',
    token: 'ab'.repeat(32),
  });
  assert.equal(
    (await deviceRegistration({ ...granted, environment: () => Promise.resolve('production') }))
      .environment,
    'production',
  );
  await assert.rejects(
    deviceRegistration({
      ...granted,
      token: () => Promise.resolve({ type: 'ios', data: 'not-an-apns-token' }),
    }),
    /裝置權杖/u,
  );
  const id = randomUUID();
  assert.equal(notificationId({ notification_id: id }), id);
  for (const payload of [null, 'bad', { notification_id: 'other' }, { id }])
    assert.equal(notificationId(payload), undefined);
});

void test('only a non-debug store build may recover a missing APNs profile', async () => {
  let storeChecks = 0;
  const store = {
    debug: false,
    profile: () => Promise.resolve(null),
    isStoreBuild: () => {
      storeChecks++;
      return Promise.resolve(true);
    },
  };
  const development = () => Promise.resolve('development' as const);
  const production = () => Promise.resolve('production' as const);
  assert.equal(await resolvePushEnvironment({ ...store, profile: development }), 'development');
  assert.equal(await resolvePushEnvironment({ ...store, profile: production }), 'production');
  assert.equal(
    await resolvePushEnvironment({ ...store, debug: true, profile: development }),
    'development',
  );
  assert.equal(await resolvePushEnvironment({ ...store, debug: true, profile: production }), null);
  assert.equal(await resolvePushEnvironment({ ...store, debug: true }), null);
  assert.equal(storeChecks, 0);
  assert.equal(await resolvePushEnvironment(store), 'production');
  assert.equal(storeChecks, 1);
  assert.equal(
    await resolvePushEnvironment({ ...store, isStoreBuild: () => Promise.resolve(false) }),
    null,
  );
});

void test('native failures keep the failing stage and do not expose system details', async () => {
  const unavailable = () => Promise.reject(new Error('internal native detail'));
  const calls: string[] = [];
  const native = {
    request: () => Promise.resolve({ granted: true }),
    environment: () => {
      calls.push('environment');
      return Promise.resolve('production' as const);
    },
    token: () => {
      calls.push('token');
      return unavailable();
    },
  };
  await assert.rejects(deviceRegistration({ ...native, request: unavailable }), {
    message: '無法確認通知權限，請稍後再試。',
  });
  await assert.rejects(deviceRegistration({ ...native, environment: unavailable }), {
    message: '無法確認此版本的 APNs 簽署環境。',
  });
  assert.deepEqual(calls, []);
  await assert.rejects(deviceRegistration(native), { message: '無法取得 APNs 裝置權杖。' });
  assert.deepEqual(calls, ['environment', 'token']);
  await assert.rejects(
    deviceRegistration({
      ...native,
      token: () => Promise.resolve({ type: 'android', data: 'ab'.repeat(32) }),
    }),
    /裝置權杖/u,
  );
});

void test('daily, weekly, event and one-shot rules preserve local intent and explicit channels', () => {
  const id = randomUUID();
  const draft = newRule();
  const daily = buildRule(id, draft);
  assert.deepEqual(daily.trigger, { kind: 'daily', time: '18:00' });
  assert.deepEqual(daily.quiet, { start: '22:00', end: '08:00' });
  const weekly = buildRule(id, {
    ...draft,
    kind: 'weekly',
    weekdays: [0, 6],
    channels: ['mac', 'mobile'],
    condition: 'not_published_today',
    timezone: 'Asia/Taipei',
  });
  assert.deepEqual(weekly.trigger, { kind: 'weekly', weekdays: [0, 6], time: '18:00' });
  assert.match(
    ruleSummary({ ...weekly, quiet: weekly.quiet ?? null }),
    /每週日、六.*Asia\/Taipei\n今天未發布.*所有已登記/u,
  );
  const once = buildRule(id, {
    ...draft,
    kind: 'once',
    date: '2099-02-28',
    time: '13:45',
    start: '',
    end: '',
  });
  assert.deepEqual(once.trigger, { kind: 'once', at: new Date(2099, 1, 28, 13, 45).toISOString() });
  assert.equal(once.quiet, null);
  assert.deepEqual(buildRule(id, { ...draft, kind: 'event', event: 'task_finished' }).trigger, {
    kind: 'event',
    event: 'task_finished',
  });
  for (const patch of [
    { kind: 'once', date: '2099-02-30' },
    { kind: 'once', date: '2000-01-01' },
    { kind: 'weekly', weekdays: [] },
    { channels: [] },
    { time: '24:00' },
    { end: '' },
    { start: '08:00' },
    { timezone: 'not/a/zone' },
    { cooldown: '-1' },
    { cooldown: '525601' },
  ] as const) {
    assert.throws(() =>
      buildRule(id, {
        ...draft,
        ...patch,
        weekdays: 'weekdays' in patch ? [] : draft.weekdays,
        channels: 'channels' in patch ? [] : draft.channels,
      }),
    );
  }
});

void test('foreground notification handler and permission requests enable native iOS banner and sound', () => {
  assert.deepEqual(FOREGROUND_NOTIFICATION_BEHAVIOR, {
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  });
  assert.deepEqual(IOS_NOTIFICATION_PERMISSIONS_REQUEST, {
    ios: {
      allowAlert: true,
      allowSound: true,
      allowBadge: false,
    },
  });
});

void test('local iOS scheduler maps DAILY, WEEKLY (JS 0..6 -> iOS 1..7), DATE, and cross-timezone CALENDAR triggers while filtering paused/conditional rules', async () => {
  assert.equal(jsWeekdayToIosWeekday(0), 1); // Sunday
  assert.equal(jsWeekdayToIosWeekday(1), 2); // Monday
  assert.equal(jsWeekdayToIosWeekday(6), 7); // Saturday
  assert.throws(() => jsWeekdayToIosWeekday(-1), RangeError);
  assert.throws(() => jsWeekdayToIosWeekday(7), RangeError);

  const now = Date.parse('2026-12-13T11:18:00.000Z');
  const futureIso = '2026-12-13T11:23:00.000Z';
  const pastIso = '2026-12-13T11:00:00.000Z';
  const goalActive = {
    id: randomUUID(),
    title: '练习写作',
    status: 'active' as const,
    memory_id: null,
    work_id: null,
    task_id: null,
    created_at: pastIso,
  };
  const goalCompleted = { ...goalActive, id: randomUUID(), status: 'completed' as const };

  const dailyId = randomUUID();
  const weeklyId = randomUUID();
  const onceFutureId = randomUUID();
  const crossZoneId = randomUUID();

  const state: ReminderState = {
    device_registered: true,
    synced_at: '2026-12-13T11:18:05.000Z',
    goals: [goalActive, goalCompleted],
    decisions: [],
    notifications: [],
    rules: [
      {
        id: dailyId,
        goal_id: goalActive.id,
        authorized: true,
        trigger: { kind: 'daily', time: '20:00' },
        timezone: 'Asia/Shanghai',
        condition: 'always',
        channels: ['mobile', 'mac'],
        cooldown_minutes: 0,
        quiet: null,
        next_at: '2026-12-13T12:00:00.000Z',
        created_at: pastIso,
      },
      {
        id: weeklyId,
        goal_id: goalActive.id,
        authorized: true,
        trigger: { kind: 'weekly', weekdays: [0, 4], time: '09:30' },
        timezone: 'Asia/Shanghai',
        condition: 'always',
        channels: ['mobile'],
        cooldown_minutes: 0,
        quiet: null,
        next_at: '2026-12-14T01:30:00.000Z',
        created_at: pastIso,
      },
      {
        id: onceFutureId,
        goal_id: goalActive.id,
        authorized: true,
        trigger: { kind: 'once', at: futureIso },
        timezone: 'Asia/Shanghai',
        condition: 'always',
        channels: ['mobile'],
        cooldown_minutes: 0,
        quiet: null,
        next_at: futureIso,
        created_at: pastIso,
      },
      {
        id: crossZoneId,
        goal_id: goalActive.id,
        authorized: true,
        trigger: { kind: 'daily', time: '08:15' },
        timezone: 'America/Los_Angeles',
        condition: 'always',
        channels: ['mobile'],
        cooldown_minutes: 0,
        quiet: null,
        next_at: '2026-12-13T16:15:00.000Z',
        created_at: pastIso,
      },
      // Excluded: paused, Mac-only, conditional, completed goal, past one-off
      {
        id: randomUUID(),
        goal_id: goalActive.id,
        authorized: false,
        trigger: { kind: 'daily', time: '10:00' },
        timezone: 'Asia/Shanghai',
        condition: 'always',
        channels: ['mobile'],
        cooldown_minutes: 0,
        quiet: null,
        next_at: null,
        created_at: pastIso,
      },
      {
        id: randomUUID(),
        goal_id: goalActive.id,
        authorized: true,
        trigger: { kind: 'daily', time: '10:00' },
        timezone: 'Asia/Shanghai',
        condition: 'not_published_today',
        channels: ['mobile'],
        cooldown_minutes: 0,
        quiet: null,
        next_at: futureIso,
        created_at: pastIso,
      },
      {
        id: randomUUID(),
        goal_id: goalCompleted.id,
        authorized: true,
        trigger: { kind: 'daily', time: '10:00' },
        timezone: 'Asia/Shanghai',
        condition: 'always',
        channels: ['mobile'],
        cooldown_minutes: 0,
        quiet: null,
        next_at: futureIso,
        created_at: pastIso,
      },
      {
        id: randomUUID(),
        goal_id: goalActive.id,
        authorized: true,
        trigger: { kind: 'once', at: pastIso },
        timezone: 'Asia/Shanghai',
        condition: 'always',
        channels: ['mobile'],
        cooldown_minutes: 0,
        quiet: null,
        next_at: pastIso,
        created_at: pastIso,
      },
    ],
  };

  const defaultRequests = buildLocalReminderRequests(state, {
    now,
    deviceTimezone: 'Asia/Shanghai',
  });
  assert.equal(defaultRequests.length, 5);
  assert.match(defaultRequests[0]?.content.body ?? '', /练习写作/u);

  const requests = buildLocalReminderRequests(state, {
    now,
    deviceTimezone: 'Asia/Shanghai',
    bodyText: '开始创作吧',
  });
  assert.equal(requests.length, 5);
  assert.deepEqual(requests[0], {
    identifier: `${LOCAL_REMINDER_PREFIX}${dailyId}`,
    content: {
      title: '练习写作',
      body: '开始创作吧',
      sound: 'default',
      data: { reminder_rule_id: dailyId, goal_id: goalActive.id, source: 'local_schedule' },
    },
    trigger: { type: 'daily', hour: 20, minute: 0 },
  });
  assert.deepEqual(requests[1]?.trigger, { type: 'weekly', weekday: 1, hour: 9, minute: 30 });
  assert.deepEqual(requests[2]?.trigger, { type: 'weekly', weekday: 5, hour: 9, minute: 30 });
  assert.deepEqual(requests[3]?.trigger, { type: 'date', date: new Date(futureIso) });
  assert.deepEqual(requests[4]?.trigger, {
    type: 'calendar',
    hour: 8,
    minute: 15,
    timezone: 'America/Los_Angeles',
    repeats: true,
  });

  // Verify syncLocalReminderNotifications clears stale qc-reminder-* IDs, leaves unrelated IDs intact, and reports sync_local
  const cancelled: string[] = [];
  const scheduled: LocalReminderRequest[] = [];
  const applied: ReminderAction[] = [];
  const res = await syncLocalReminderNotifications(
    {
      list: () => Promise.resolve(state),
      apply: (action) => {
        applied.push(action);
        return Promise.resolve(state);
      },
    },
    {
      getPermissionsAsync: () => Promise.resolve({ granted: true, ios: { status: 2 } }),
      getAllScheduledNotificationsAsync: () =>
        Promise.resolve([
          { identifier: `${LOCAL_REMINDER_PREFIX}stale-rule` },
          { identifier: 'other-feature-notification' },
        ]),
      cancelScheduledNotificationAsync: (id) => {
        cancelled.push(id);
        return Promise.resolve();
      },
      scheduleNotificationAsync: (req) => {
        scheduled.push(req);
        return Promise.resolve(req.identifier);
      },
    },
    { now, deviceTimezone: 'Asia/Shanghai' },
  );
  assert.deepEqual(cancelled, [`${LOCAL_REMINDER_PREFIX}stale-rule`]);
  assert.equal(scheduled.length, 5);
  assert.equal(res.scheduled, 5);
  assert.equal(res.syncedAt, '2026-12-13T11:18:05.000Z');
  assert.deepEqual(applied, [{ type: 'sync_local', local_synced_at: '2026-12-13T11:18:05.000Z' }]);
});

void test('ensureMobileReminderReady handles first-time JIT prompt, silent startup registration, and denied settings prompt', async () => {
  const goalId = randomUUID();
  const ruleId = randomUUID();
  const state: ReminderState = {
    device_registered: false,
    synced_at: '2026-12-13T12:00:00.000Z',
    goals: [
      {
        id: goalId,
        title: '练习写作',
        status: 'active',
        memory_id: null,
        work_id: null,
        task_id: null,
        created_at: '2026-12-13T11:00:00.000Z',
      },
    ],
    rules: [
      {
        id: ruleId,
        goal_id: goalId,
        authorized: true,
        trigger: { kind: 'daily', time: '20:00' },
        timezone: 'Asia/Shanghai',
        condition: 'always',
        channels: ['mobile', 'mac'],
        cooldown_minutes: 0,
        quiet: null,
        next_at: '2026-12-14T12:00:00.000Z',
        created_at: '2026-12-13T11:00:00.000Z',
      },
    ],
    decisions: [],
    notifications: [],
  };

  let permission: NotificationPermissionSnapshot = {
    granted: false,
    status: 'undetermined',
    ios: { status: 0 },
  };
  let jitPrompts = 0;
  let deniedPrompts = 0;
  let openedSettings = 0;
  const scheduled: LocalReminderRequest[] = [];
  const applied: ReminderAction[] = [];

  const api = {
    list: () => Promise.resolve(state),
    apply: (action: ReminderAction) => {
      applied.push(action);
      return Promise.resolve(state);
    },
  };
  const runtime: MobileReminderRuntimePort = {
    scheduler: {
      getPermissionsAsync: () => Promise.resolve(permission),
      getAllScheduledNotificationsAsync: () => Promise.resolve([]),
      cancelScheduledNotificationAsync: () => Promise.resolve(),
      scheduleNotificationAsync: (req) => {
        scheduled.push(req);
        return Promise.resolve(req.identifier);
      },
    },
    requestPermissions: () => {
      permission = { granted: true, ios: { status: 2, allowsSound: true } };
      return Promise.resolve(permission);
    },
    environment: () => Promise.resolve('production'),
    token: () => Promise.resolve({ type: 'ios', data: 'cd'.repeat(32) }),
    confirmEnablePrompt: () => {
      jitPrompts++;
      return Promise.resolve(true);
    },
    confirmDeniedPrompt: () => {
      deniedPrompts++;
      return Promise.resolve(true);
    },
    openSettings: () => {
      openedSettings++;
      return Promise.resolve();
    },
  };

  // 1. Non-interactive startup check when undetermined -> zero prompts!
  assert.equal(
    await ensureMobileReminderReady(api, runtime, {
      interactive: false,
      deviceTimezone: 'Asia/Shanghai',
    }),
    'undetermined',
  );
  assert.equal(jitPrompts, 0);

  // 2. First-time interactive reminder creation -> shows one JIT prompt, schedules locally, registers APNs silently!
  assert.equal(
    await ensureMobileReminderReady(api, runtime, {
      interactive: true,
      deviceTimezone: 'Asia/Shanghai',
    }),
    'ready',
  );
  assert.equal(jitPrompts, 1);
  assert.equal(scheduled.length, 1);
  assert.deepEqual(applied, [
    { type: 'sync_local', local_synced_at: '2026-12-13T12:00:00.000Z' },
    {
      type: 'register_device',
      environment: 'production',
      token: 'cd'.repeat(32),
      local_synced_at: '2026-12-13T12:00:00.000Z',
    },
  ]);

  // 3. Subsequent interactive reminder creation -> already authorized, ZERO prompts!
  assert.equal(
    await ensureMobileReminderReady(api, runtime, {
      interactive: true,
      deviceTimezone: 'Asia/Shanghai',
    }),
    'ready',
  );
  assert.equal(jitPrompts, 1);

  // 4. Denied system permission -> offers to open iOS Settings when interactive
  permission = { granted: false, status: 'denied', ios: { status: 1 } };
  assert.equal(
    await ensureMobileReminderReady(api, runtime, {
      interactive: true,
      deviceTimezone: 'Asia/Shanghai',
    }),
    'denied',
  );
  assert.equal(deniedPrompts, 1);
  assert.equal(openedSettings, 1);
});

void test('tapping push or local reminder notifications routes to Bot screen and Settings hides ReminderSettings plumbing', () => {
  const pushId = randomUUID();
  assert.deepEqual(
    inspectReminderNotification({
      triggerType: 'push',
      payload: { notification_id: pushId },
    }),
    { isReminder: true, ackId: pushId },
  );
  assert.deepEqual(
    inspectReminderNotification({
      identifier: `${LOCAL_REMINDER_PREFIX}${randomUUID()}`,
      triggerType: 'calendar',
      data: { source: 'local_schedule' },
    }),
    { isReminder: true },
  );
  assert.deepEqual(
    inspectReminderNotification({
      identifier: 'unrelated',
      triggerType: 'calendar',
      data: {},
    }),
    { isReminder: false },
  );

  // Bot navigation pub-sub works both with active subscribers and queued cold-open taps
  consumePendingBotOpen();
  requestOpenBotScreen();
  assert.equal(consumePendingBotOpen(), true);
  assert.equal(consumePendingBotOpen(), false);
  let notified = 0;
  const unsub = subscribeOpenBotScreen(() => {
    notified++;
  });
  requestOpenBotScreen();
  unsub();
  assert.equal(notified, 1);
  assert.equal(consumePendingBotOpen(), false);

  // SettingsScreen must not expose the internal ReminderSettings plumbing row/modal
  const settingsSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'screens', 'SettingsScreen.tsx'),
    'utf8',
  );
  assert.equal(settingsSource.includes('ReminderSettings'), false);
  assert.equal(settingsSource.includes("mt('reminders')"), false);
});
