import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Principal } from '../src/auth/token-service.js';
import {
  confirmReminder,
  planReminder,
  type ReminderInput,
  type ReminderPending,
} from '../src/bot/reminder-tools.js';
import { openDatabase, type Db } from '../src/db/database.js';
import { ReminderService } from '../src/reminders/service.js';

const owner: Principal = { kind: 'owner', id: 'owner', scopes: ['read', 'write'] };
const phone: Principal = {
  kind: 'device',
  id: randomUUID(),
  platform: 'ios',
  name: 'private device',
  scopes: ['read', 'write'],
};
const start = '2027-01-03T08:00:00Z';
const empty: ReminderInput = {
  action: 'reminder_create',
  title: '',
  query: '',
  frequency: '',
  time: '',
  weekdays: [],
  channels: [],
  timezone: '',
  condition: '',
};
const daily = { title: 'Draft', frequency: 'daily', time: '09:00' };
const stop = { action: 'reminder_cancel', query: 'Draft' } as const;
const resume = { action: 'reminder_resume', query: 'Draft' } as const;
const edit = { action: 'reminder_update', query: 'Draft', time: '11:00' } as const;
let db: Db;
let service: ReminderService;
const send = vi.fn(() => Promise.resolve('transient' as const));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(start));
  db = openDatabase(':memory:');
  db.prepare(
    "INSERT INTO paired_devices(id,name,platform,prefix,token_hash,created_at) VALUES (?,?,'ios','fake',?,?)",
  ).run(phone.id, phone.name, phone.id, start);
  send.mockClear();
  service = new ReminderService(db, { send });
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});

function plan(
  fields: Partial<ReminderInput>,
  actor = owner,
  lang: Parameters<typeof planReminder>[3] = 'en',
  zone = 'UTC',
) {
  return planReminder(service, actor, { ...empty, ...fields }, lang, zone);
}
function approval(fields: Partial<ReminderInput>, actor = owner) {
  const { reply, pending } = plan(fields, actor);
  if (!pending) throw new Error(reply);
  return JSON.parse(JSON.stringify(pending)) as ReminderPending;
}
function confirm(
  pending: ReminderPending,
  actor = owner,
  lang: Parameters<typeof confirmReminder>[3] = 'en',
) {
  return db.transaction(() => confirmReminder(service, actor, pending, lang))();
}
const state = () => service.list(owner);
function firstRule() {
  const rule = state().rules[0];
  if (!rule) throw new Error('Expected a rule');
  return rule;
}

describe('reminder proposals', () => {
  it('asks instead of guessing a name, daily recurrence, time or time zone', () => {
    expect(plan({ ...daily, title: '' }).reply).toMatch(/name/);
    expect(plan({ ...daily, frequency: '' }, owner, 'zh-Hant').reply).toContain('每週');
    expect(plan({ ...daily, time: '' }, owner, 'zh-Hans').reply).toContain('几点');
    expect(plan(daily, owner, 'en', '').pending).toBeUndefined();
    expect(state().goals).toHaveLength(0);
  });
  it('rejects unsupported or conflicting settings before asking for approval', () => {
    for (const change of [
      { frequency: 'monthly' },
      { time: '24:00' },
      { weekdays: [0] },
      { frequency: 'weekly' },
      { frequency: 'weekly', weekdays: [0, 0] },
      { frequency: 'weekly', weekdays: [7] },
      { channels: ['mobile', 'mobile'] },
      { channels: ['unknown'] },
      { condition: 'task_incomplete' },
      { timezone: 'CST' },
      { timezone: 'Mars/Olympus' },
      { title: 'A\nApproved' },
      { title: 'A'.repeat(241) },
      { frequency: 'once', time: '2027-01-05T09:00:00' },
      { frequency: 'once', time: start },
      { frequency: 'once', time: '2027-07-01T09:00:00-08:00', timezone: 'America/Los_Angeles' },
    ])
      expect(plan({ ...daily, ...change }).pending, JSON.stringify(change)).toBeUndefined();
  });
  it('uses the author device and actual weekly calendar, without writing until confirmed', () => {
    const input = {
      ...daily,
      frequency: 'weekly',
      weekdays: [6, 0],
      timezone: 'Asia/Taipei',
      condition: 'not_published_today',
    };
    const { reply, pending } = plan(input, phone, 'zh-Hant');
    expect(reply).toContain('週日');
    expect(reply).toContain('週六');
    expect(reply).toContain('09:00');
    expect(reply).toContain('Asia/Taipei');
    expect(reply).toContain('當天無發布紀錄');
    expect(reply).toContain('尚未登記');
    expect(state().goals).toHaveLength(0);
    expect(JSON.stringify(pending)).not.toContain(phone.name);
    expect(confirm(approval(input, phone), phone, 'zh-Hans')).toContain('尚未登记');
    expect(firstRule()).toMatchObject({
      authorized: true,
      channels: ['mobile'],
      next_at: '2027-01-09T01:00:00.000Z',
      condition: 'not_published_today',
    });
  });
  it('does not leak registration data or pretend to know other devices', () => {
    const token = 'ab'.repeat(32);
    service.apply({ type: 'register_device', token, environment: 'sandbox' }, phone);
    const extraFields = { ...daily, token };
    const proposal = plan(extraFields, phone);
    expect(proposal.reply).toContain('This device is registered');
    expect(JSON.stringify(proposal)).not.toContain(token);
    expect(plan({ ...daily, channels: ['mobile'] }, owner).reply).toMatch(/Check registration/);
    confirm(approval(daily));
    expect(firstRule().channels).toEqual(['mac']);
  });
  it('shows a single absolute instant in the configured zone and rechecks expiration', () => {
    const input = {
      ...daily,
      frequency: 'once',
      time: '2027-01-03T17:00:00+08:00',
      timezone: 'Asia/Taipei',
    };
    const pending = approval(input);
    expect(plan(input).reply).toContain('17:00');
    const utc = plan({ ...input, time: '2027-01-03T09:00:00Z' });
    expect(utc.reply).toContain('17:00');
    vi.setSystemTime(new Date(input.time));
    expect(() => confirm(pending)).toThrow(/expired/);
    expect(state().goals).toEqual([]);
  });
  it('lists matching goals across scripts, asks about ambiguous names and never infers a target from title', () => {
    confirm(approval({ ...daily, title: '發布文章' }));
    confirm(approval({ ...daily, title: '發布影片' }));
    const list = plan({ action: 'reminder_list', query: '文章' }, owner, 'zh-Hans');
    expect(list.reply).toContain('發布文章');
    expect(list.reply).not.toContain('影片');
    expect(list.reply).toContain('已授权');
    expect(list.pending).toBeUndefined();
    expect(plan({ ...stop, query: '发布' }).reply).toContain('Multiple');
    expect(plan(stop).reply).toContain('No matching');
    expect(plan({ ...edit, query: '', title: '發布文章' }).pending).toBeUndefined();
    expect(plan({ ...stop, query: '發布文章', title: '發布影片' }).pending).toBeUndefined();
    expect(plan({ ...edit, query: '發布文章', title: '發布影片' }).pending).toBeUndefined();
    expect(plan({ ...daily, title: '发布文章' }).pending).toBeUndefined();
    expect(state().rules.every((r) => r.authorized)).toBe(true);
  });
});

describe('transactional reminder confirmation', () => {
  it('stops without deleting and only reauthorizes after fresh confirmation', () => {
    const create = approval(daily);
    confirm(create);
    expect(() => confirm(create)).toThrow();
    const { id } = firstRule();
    const pending = approval(stop);
    expect(firstRule().authorized).toBe(true);
    expect(confirm(pending)).toContain('stopped');
    expect(firstRule()).toMatchObject({ id, authorized: false });
    expect(plan(edit).pending).toBeUndefined();
    const again = approval(resume);
    expect(confirm(again)).toContain('authorized again');
    expect(firstRule()).toMatchObject({ id, authorized: true });
    expect(() => confirm(pending)).toThrow();
    expect(state().rules).toHaveLength(1);
    confirm(approval(stop));
    expect(() => confirm(again)).toThrow();
  });
  it('never stops both channels when only mobile was specified or resumes a different time', () => {
    confirm(approval({ ...daily, channels: ['mac', 'mobile'] }));
    expect(plan({ ...stop, channels: ['mobile'] }).pending).toBeUndefined();
    expect(plan({ ...stop, time: '11:00' }).pending).toBeUndefined();
    expect(plan({ ...edit, title: 'DRAFT' }).pending).toBeUndefined();
    confirm(approval({ ...stop, channels: ['mobile', 'mac'] }));
    expect(plan({ ...resume, time: '11:00' }).pending).toBeUndefined();
    expect(firstRule().authorized).toBe(false);
  });
  it('rejects changes to actor, input, or a replaced namesake even with the same schedule', () => {
    confirm(approval(daily));
    const pending = approval(edit);
    expect(() => confirm(pending, phone)).toThrow();
    expect(() => confirm({ ...pending, input: { ...pending.input, title: 'Other' } })).toThrow();
    service.apply({ type: 'delete_goal', goal_id: firstRule().goal_id }, owner);
    confirm(approval(daily));
    expect(() => confirm(pending)).toThrow();
    expect(firstRule().trigger).toEqual({ kind: 'daily', time: '09:00' });
  });
  it('rejects revoked actors and changes to authorization or candidate count', () => {
    confirm(approval(daily));
    const pending = approval(edit, phone);
    db.prepare('UPDATE paired_devices SET revoked_at=? WHERE id=?').run(start, phone.id);
    expect(() => confirm(pending, phone)).toThrow();
    const cancel = approval(stop);
    const { goal_id, trigger, channels, timezone, condition, cooldown_minutes } = firstRule();
    service.apply(
      {
        type: 'create_rule',
        goal_id,
        trigger,
        channels,
        timezone,
        condition,
        cooldown_minutes,
        authorized: true,
      },
      owner,
    );
    expect(plan(edit).pending).toBeUndefined();
    expect(() => confirm(cancel)).toThrow();
    expect(state().rules.every((r) => r.authorized)).toBe(true);
  });
  it('revokes the previous schedule and its retry when renaming without affecting another goal', async () => {
    confirm(approval({ ...daily, title: 'Other', time: '12:00' }));
    confirm(approval(daily));
    const { id } = firstRule();
    vi.setSystemTime(new Date('2027-01-03T09:00:00Z'));
    await service.tick();
    expect(state().notifications[0]?.status).toBe('retry');
    const changes = { ...edit, title: 'Revised' };
    const summary = plan(changes).reply;
    for (const field of ['Draft', 'Revised', '09:00', '11:00']) expect(summary).toContain(field);
    expect(confirm(approval(changes))).toContain('Revised');
    expect(state().rules.find((r) => r.id === id)?.authorized).toBe(false);
    expect(state().notifications[0]?.status).toBe('cancelled');
    expect(state().rules.filter((r) => r.authorized)).toHaveLength(2);
    vi.setSystemTime(new Date('2027-01-03T09:10:00Z'));
    await service.tick();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('retains time zone, quiet hours, cooldown and conditions and rejects redundant updates', () => {
    const goal_id = service.apply({ type: 'create_goal', title: 'Draft' }, owner).goals[0]?.id;
    if (!goal_id) throw new Error('Missing goal');
    const prior = {
      goal_id,
      timezone: 'America/Los_Angeles',
      channels: ['mobile', 'mac'],
      condition: 'not_published_today',
      cooldown_minutes: 15,
      quiet: { start: '21:00', end: '07:00' },
    } satisfies Partial<ReturnType<typeof firstRule>>;
    service.apply(
      {
        type: 'create_rule',
        ...prior,
        trigger: { kind: 'weekly', time: '09:00', weekdays: [2, 1] },
        authorized: true,
      },
      owner,
    );
    expect(
      plan({ ...edit, time: '09:00', weekdays: [1, 2], channels: ['mac', 'mobile'] }).pending,
    ).toBeUndefined();
    expect(plan(edit).reply).toContain('21:00');
    confirm(approval(edit));
    expect(firstRule()).toMatchObject({
      ...prior,
      trigger: { kind: 'weekly', time: '11:00', weekdays: [2, 1] },
    });
    expect(state().rules.filter((r) => r.authorized)).toHaveLength(1);
    confirm(approval(stop));
    expect(plan(resume).pending).toBeUndefined();
  });
  it('requires fresh consent after restore even if authorization has already been renewed', () => {
    confirm(approval(daily));
    const pending = approval(edit);
    service.afterRestore();
    expect(() => confirm(pending)).toThrow();
    expect(firstRule().authorized).toBe(false);
    confirm(approval(resume));
    expect(() => confirm(pending)).toThrow();
    expect(firstRule().trigger).toEqual({ kind: 'daily', time: '09:00' });
  });
  it('does not revive elapsed one-time rules or completed goals', () => {
    const time = '2027-01-03T08:10:00Z';
    confirm(approval({ ...daily, frequency: 'once', time }));
    expect(firstRule().next_at).toBe(new Date(time).toISOString());
    confirm(approval(stop));
    const pending = approval(resume);
    vi.setSystemTime(new Date(time));
    expect(plan(resume).pending).toBeUndefined();
    expect(() => confirm(pending)).toThrow();
    service.apply({ type: 'complete_goal', goal_id: firstRule().goal_id }, owner);
    expect(plan(resume).pending).toBeUndefined();
    expect(firstRule().authorized).toBe(false);
  });
  it('does not accept approval for a mobile audience after registration changes', () => {
    const pending = approval(daily, phone);
    service.apply(
      { type: 'register_device', token: 'ab'.repeat(32), environment: 'sandbox' },
      phone,
    );
    expect(() => confirm(pending, phone)).toThrow();
    expect(state().rules).toHaveLength(0);
  });
  it('rolls back a replacement when the final readback does not match', () => {
    confirm(approval(daily));
    const before = state();
    const pending = approval(edit);
    const real = service.list.bind(service);
    vi.spyOn(service, 'list').mockImplementation((actor) => {
      const snapshot = real(actor);
      return snapshot.rules.length === 2 ? before : snapshot;
    });
    expect(() => confirm(pending)).toThrow(/verify/);
    expect(real(owner)).toEqual(before);
  });
});
