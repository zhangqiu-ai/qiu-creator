import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  buildRule,
  deviceRegistration,
  newRule,
  notificationId,
  ruleSummary,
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
