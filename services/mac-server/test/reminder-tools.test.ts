import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Principal } from '../src/auth/token-service.js';
import {
  confirmReminder,
  executeReminder,
  parseSpokenClock,
  planReminder,
  resolveSpokenReminderInput,
  type ReminderInput,
  type ReminderPending,
  type ReminderTurnContext,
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
  context?: ReminderTurnContext,
) {
  return planReminder(service, actor, { ...empty, ...fields }, lang, zone, context);
}
function execute(
  fields: Partial<ReminderInput>,
  actor = owner,
  lang: Parameters<typeof executeReminder>[3] = 'en',
  zone = 'UTC',
  context?: ReminderTurnContext,
) {
  return db.transaction(() =>
    executeReminder(service, actor, { ...empty, ...fields }, lang, zone, context),
  )();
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

describe('one-step execution and spoken time resolution', () => {
  it('executes create, update, pause, and resume in one step with natural replies and zero debug dumps', () => {
    const created = execute(
      { title: '练习写作', frequency: 'daily', time: '20:00' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
    );
    expect(created.scheduled).toBe(true);
    expect(created.reply).toBe('好的，已为你设好提醒：每天 20:00 提醒你练习写作。');
    expect(created.reply).not.toContain('已授权');
    expect(created.reply).not.toContain('尚未登记');
    expect(created.reply).not.toContain('Asia/Shanghai');
    expect(created.reply).not.toContain('无条件');
    expect(created.reply).not.toContain('"练习写作"');
    expect(firstRule()).toMatchObject({
      authorized: true,
      channels: ['mobile', 'mac'],
      trigger: { kind: 'daily', time: '20:00' },
      timezone: 'Asia/Shanghai',
    });

    const paused = execute(
      { action: 'reminder_cancel', query: '练习写作' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
    );
    expect(paused.scheduled).toBe(false);
    expect(paused.reply).toContain('已暂停「练习写作」的提醒');
    expect(firstRule().authorized).toBe(false);

    const resumed = execute(
      { action: 'reminder_resume', query: '练习写作' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
    );
    expect(resumed.scheduled).toBe(true);
    expect(resumed.reply).toContain('已恢复「练习写作」的提醒（每天 20:00）');
    expect(firstRule().authorized).toBe(true);

    const updated = execute(
      { action: 'reminder_update', query: '练习写作', time: '21:30' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
    );
    expect(updated.scheduled).toBe(true);
    expect(updated.reply).toBe('好的，已将「练习写作」的提醒更新为每天 21:30。');
  });

  it('parses colloquial evening/afternoon clocks, relative offsets, and 2-turn follow-ups without HH:mm prompts', () => {
    // Set wall clock to 2026-12-13 19:18:00 Asia/Shanghai (11:18:00Z)
    const nowShanghai = Date.parse('2026-12-13T11:18:00.000Z');
    vi.setSystemTime(new Date(nowShanghai));

    // Turn 1: missing time -> natural conversational question (no "HH:mm")
    const turn1 = execute(
      { title: '练习写作', frequency: 'daily', time: '' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      { rawText: '每天提醒我练习写作', now: nowShanghai },
    );
    expect(turn1.scheduled).toBe(false);
    expect(turn1.reply).toContain('想让我每天几点提醒你练习写作');
    expect(turn1.reply).not.toContain('HH:mm');

    // Turn 2: follow-up "晚上 8 点" recovers title & daily frequency from turn 1
    const turn2 = execute(
      { title: '', frequency: '', time: '' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      {
        rawText: '晚上 8 点',
        history: [{ text: '每天提醒我练习写作', reply: turn1.reply }],
        now: nowShanghai,
      },
    );
    expect(turn2.scheduled).toBe(true);
    expect(turn2.reply).toBe('好的，已为你设好提醒：每天 20:00 提醒你练习写作。');

    // Ambiguous "7点23分" / "7:23" at 19:18 local afternoon/evening -> resolves to 19:23 (not 07:23!)
    expect(parseSpokenClock('7点23分')).toMatchObject({ hour: 7, minute: 23, period: 'none' });
    expect(
      resolveSpokenReminderInput({ ...empty, title: '练习', frequency: 'daily' }, 'Asia/Shanghai', {
        rawText: '7点23分',
        now: nowShanghai,
      }).time,
    ).toBe('19:23');
    expect(
      resolveSpokenReminderInput({ ...empty, title: '练习', frequency: 'daily' }, 'Asia/Shanghai', {
        rawText: '7:23',
        now: nowShanghai,
      }).time,
    ).toBe('19:23');
    expect(
      resolveSpokenReminderInput({ ...empty, title: '练习', frequency: 'daily' }, 'Asia/Shanghai', {
        rawText: '早上7点23分',
        now: nowShanghai,
      }).time,
    ).toBe('07:23');

    const oneShot723 = execute(
      { title: '复盘笔记', frequency: '', time: '' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      { rawText: '7点23分提醒我复盘笔记', now: nowShanghai },
    );
    expect(oneShot723.scheduled).toBe(true);
    expect(oneShot723.reply).toBe('好的，已为你设好提醒：今天 19:23 提醒你复盘笔记。');

    // Relative offset: "半小时后" -> once at 19:48 Asia/Shanghai
    const relative = resolveSpokenReminderInput({ ...empty, title: '喝水' }, 'Asia/Shanghai', {
      rawText: '半小时后提醒我喝水',
      now: nowShanghai,
    });
    expect(relative.frequency).toBe('once');
    expect(relative.time).toBe('2026-12-13T19:48:00+08:00');

    // Tomorrow morning: "明早9点半" -> once at tomorrow 09:30 Asia/Shanghai
    const tomorrow = resolveSpokenReminderInput({ ...empty, title: '早会' }, 'Asia/Shanghai', {
      rawText: '明早9点半提醒我早会',
      now: nowShanghai,
    });
    expect(tomorrow.frequency).toBe('once');
    expect(tomorrow.time).toBe('2026-12-14T09:30:00+08:00');
  });

  it('resolves follow-up modifications like 改成晚上7点23 and 取消刚才那个提醒 against the most recent active reminder', () => {
    const nowShanghai = Date.parse('2026-12-13T11:18:00.000Z');
    vi.setSystemTime(new Date(nowShanghai));

    const created = execute(
      { title: '练习写作', frequency: 'daily', time: '20:00' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      { rawText: '每天晚上8点提醒我练习写作', now: nowShanghai },
    );
    expect(created.scheduled).toBe(true);
    expect(firstRule().trigger).toEqual({ kind: 'daily', time: '20:00' });

    // Even if the planner mistakenly picks reminder_create with empty title on "改成晚上7点23"
    const updatedViaCreate = execute(
      { action: 'reminder_create', title: '', query: '', frequency: '', time: '' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      {
        rawText: '改成晚上7点23',
        history: [{ text: '每天晚上8点提醒我练习写作', reply: created.reply }],
        now: nowShanghai,
      },
    );
    expect(updatedViaCreate.mutated).toBe(true);
    expect(updatedViaCreate.scheduled).toBe(true);
    expect(updatedViaCreate.reply).toBe('好的，已将「练习写作」的提醒更新为每天 19:23。');
    expect(updatedViaCreate.reply).not.toContain('单行提醒名称');
    expect(firstRule().trigger).toEqual({ kind: 'daily', time: '19:23' });

    // Follow-up cancel without repeating title
    const paused = execute(
      { action: 'reminder_cancel', query: '' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      {
        rawText: '取消刚才那个提醒',
        history: [{ text: '改成晚上7点23', reply: updatedViaCreate.reply }],
        now: nowShanghai,
      },
    );
    expect(paused.mutated).toBe(true);
    expect(paused.reply).toContain('已暂停「练习写作」的提醒');
    expect(firstRule().authorized).toBe(false);

    // Follow-up resume without repeating title
    const resumed = execute(
      { action: 'reminder_resume', query: '' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      {
        rawText: '恢复刚才那个提醒',
        history: [{ text: '取消刚才那个提醒', reply: paused.reply }],
        now: nowShanghai,
      },
    );
    expect(resumed.mutated).toBe(true);
    expect(resumed.reply).toContain('已恢复「练习写作」的提醒');
    expect(firstRule().authorized).toBe(true);
  });

  it('reconciles LLM timezone offset mismatches (e.g. -08:00 or Z) for spoken times like 今天晚上 11:34 / 11:35 / 十一点 36 分', () => {
    // 2026-12-14 20:06:00 Asia/Shanghai (12:06:00Z)
    const nowShanghai = Date.parse('2026-12-14T12:06:00.000Z');
    vi.setSystemTime(new Date(nowShanghai));

    // LLM emits wrong offset (-08:00) for "今天晚上 11:34" in Asia/Shanghai
    const wrongOffset = execute(
      {
        action: 'reminder_create',
        title: '晚间复盘',
        frequency: 'once',
        time: '2026-12-14T23:34:00-08:00',
      },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      { rawText: '今天晚上 11:34 提醒我晚间复盘', now: nowShanghai },
    );
    expect(wrongOffset.mutated).toBe(true);
    expect(wrongOffset.scheduled).toBe(true);
    expect(wrongOffset.reply).toBe('好的，已为你设好提醒：今天 23:34 提醒你晚间复盘。');
    expect(firstRule().trigger).toEqual({ kind: 'once', at: '2026-12-14T23:34:00+08:00' });

    // LLM emits Z on wall clock ("2026-12-14T23:35:00Z") for "今天晚上 11:35" update
    const wrongZ = execute(
      {
        action: 'reminder_update',
        query: '',
        frequency: 'once',
        time: '2026-12-14T23:35:00Z',
      },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      {
        rawText: '今天晚上 11:35',
        history: [{ text: '今天晚上 11:34 提醒我晚间复盘', reply: wrongOffset.reply }],
        now: nowShanghai,
      },
    );
    expect(wrongZ.mutated).toBe(true);
    expect(wrongZ.scheduled).toBe(true);
    expect(wrongZ.reply).toBe('好的，已将「晚间复盘」的提醒更新为今天 23:35。');
    expect(state().rules.find((r) => r.authorized)?.trigger).toEqual({
      kind: 'once',
      at: '2026-12-14T23:35:00+08:00',
    });

    // Spoken Chinese numerals "今天晚上十一点 36 分" with mismatched offset
    const spokenZh = execute(
      {
        action: 'reminder_update',
        query: '',
        frequency: 'once',
        time: '2026-12-14T23:36:00-08:00',
      },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      {
        rawText: '今天晚上十一点 36 分',
        history: [{ text: '今天晚上 11:35', reply: wrongZ.reply }],
        now: nowShanghai,
      },
    );
    expect(spokenZh.mutated).toBe(true);
    expect(spokenZh.scheduled).toBe(true);
    expect(spokenZh.reply).toBe('好的，已将「晚间复盘」的提醒更新为今天 23:36。');
    expect(state().rules.find((r) => r.authorized)?.trigger).toEqual({
      kind: 'once',
      at: '2026-12-14T23:36:00+08:00',
    });

    // Explicit calendar date with wrong offset is re-anchored to user's timezone
    const explicitDate = resolveSpokenReminderInput(
      {
        ...empty,
        action: 'reminder_create',
        title: '提交素材',
        frequency: 'once',
        time: '2026-12-15T23:34:00-08:00',
      },
      'Asia/Shanghai',
      { rawText: '2026-12-15 23:34 提醒我提交素材', now: nowShanghai },
    );
    expect(explicitDate.time).toBe('2026-12-15T23:34:00+08:00');
  });

  it('resolves 北京时间 / 北京時間 explicitly to Asia/Shanghai (+08:00)', () => {
    const nowShanghai = Date.parse('2026-12-14T12:06:00.000Z');
    vi.setSystemTime(new Date(nowShanghai));

    const hans = execute(
      {
        action: 'reminder_create',
        title: '发布视频',
        frequency: 'once',
        time: '2026-12-14T23:34:00-08:00',
        timezone: '北京时间',
      },
      phone,
      'zh-Hans',
      'America/Los_Angeles',
      { rawText: '北京时间今天晚上 11:34 提醒我发布视频', now: nowShanghai },
    );
    expect(hans.mutated).toBe(true);
    expect(hans.scheduled).toBe(true);
    expect(firstRule()).toMatchObject({
      timezone: 'Asia/Shanghai',
      trigger: { kind: 'once', at: '2026-12-14T23:34:00+08:00' },
    });

    const hant = resolveSpokenReminderInput(
      { ...empty, action: 'reminder_create', title: '直播' },
      'UTC',
      { rawText: '北京時間今天晚上 11:35 提醒我直播', now: nowShanghai },
    );
    expect(hant.timezone).toBe('Asia/Shanghai');
    expect(hant.time).toBe('2026-12-14T23:35:00+08:00');
  });

  it('handles minute-only follow-up updates like 把时间改到 34 分 and 改到 8 点 34 分', () => {
    // 2026-12-14 20:06:00 Asia/Shanghai (12:06:00Z)
    const nowShanghai = Date.parse('2026-12-14T12:06:00.000Z');
    vi.setSystemTime(new Date(nowShanghai));

    // Create a one-time reminder at 20:10
    const created = execute(
      {
        action: 'reminder_create',
        title: '测试推送',
        frequency: 'once',
        time: '2026-12-14T20:10:00+08:00',
      },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      { rawText: '今晚 8 点 10 分提醒我测试推送', now: nowShanghai },
    );
    expect(created.scheduled).toBe(true);

    // Follow-up: "把时间改到 34 分" with empty time -> anchors to active reminder's hour (20:34)
    const minuteUpdated = execute(
      { action: 'reminder_update', query: '', frequency: '', time: '' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      {
        rawText: '把时间改到 34 分',
        history: [{ text: '今晚 8 点 10 分提醒我测试推送', reply: created.reply }],
        now: nowShanghai,
      },
    );
    expect(minuteUpdated.mutated).toBe(true);
    expect(minuteUpdated.scheduled).toBe(true);
    expect(minuteUpdated.reply).toBe('好的，已将「测试推送」的提醒更新为今天 20:34。');
    expect(state().rules.find((r) => r.authorized)?.trigger).toEqual({
      kind: 'once',
      at: '2026-12-14T20:34:00+08:00',
    });

    // Follow-up: "改到 8 点 34 分" on a once reminder with frequency="" -> converts HH:mm to once ISO
    const hourMinUpdated = execute(
      { action: 'reminder_update', query: '', frequency: '', time: '' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      {
        rawText: '改到 8 点 45 分',
        history: [{ text: '把时间改到 34 分', reply: minuteUpdated.reply }],
        now: nowShanghai,
      },
    );
    expect(hourMinUpdated.mutated).toBe(true);
    expect(hourMinUpdated.reply).toBe('好的，已将「测试推送」的提醒更新为今天 20:45。');
    expect(state().rules.find((r) => r.authorized)?.trigger).toEqual({
      kind: 'once',
      at: '2026-12-14T20:45:00+08:00',
    });

    // When anchored hour+minute has already passed (now 20:40, active reminder 20:45, user says "改到 34 分"),
    // falls back to next hour (21:34).
    const laterNow = Date.parse('2026-12-14T12:40:00.000Z');
    vi.setSystemTime(new Date(laterNow));
    const rolledNextHour = execute(
      { action: 'reminder_update', query: '', frequency: '', time: '34分' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      {
        rawText: '改到 34 分',
        history: [{ text: '改到 8 点 45 分', reply: hourMinUpdated.reply }],
        now: laterNow,
      },
    );
    expect(rolledNextHour.mutated).toBe(true);
    expect(rolledNextHour.reply).toBe('好的，已将「测试推送」的提醒更新为今天 21:34。');
    expect(state().rules.find((r) => r.authorized)?.trigger).toEqual({
      kind: 'once',
      at: '2026-12-14T21:34:00+08:00',
    });

    // Daily reminder minute-only update preserves its recurring hour
    const dailyCreated = execute(
      { action: 'reminder_create', title: '每日复盘', frequency: 'daily', time: '20:00' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      { rawText: '每天晚上8点提醒我每日复盘', now: laterNow },
    );
    expect(dailyCreated.scheduled).toBe(true);
    const dailyMinuteUpdated = execute(
      { action: 'reminder_update', query: '每日复盘', frequency: '', time: '' },
      phone,
      'zh-Hans',
      'Asia/Shanghai',
      { rawText: '把时间改到 34 分', now: laterNow },
    );
    expect(dailyMinuteUpdated.mutated).toBe(true);
    expect(dailyMinuteUpdated.reply).toBe('好的，已将「每日复盘」的提醒更新为每天 20:34。');
  });
});

describe('reminder proposals', () => {
  it('asks naturally instead of guessing a name, daily recurrence, time or time zone', () => {
    expect(plan({ ...daily, title: '' }).reply).toMatch(/What should I remind you about/);
    expect(plan({ ...daily, frequency: '' }, owner, 'zh-Hant').reply).toContain('每週');
    expect(plan({ ...daily, time: '' }, owner, 'zh-Hans').reply).toContain('几点');
    expect(plan({ ...daily, time: '' }, owner, 'zh-Hans').reply).not.toContain('HH:mm');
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
  it('uses default mobile+mac channels and actual weekly calendar with natural phrasing', () => {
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
    expect(reply).toContain('當天尚未發布');
    expect(reply).not.toContain('尚未登記');
    expect(state().goals).toHaveLength(0);
    expect(JSON.stringify(pending)).not.toContain(phone.name);
    expect(confirm(approval(input, phone), phone, 'zh-Hans')).toContain('已为你设好提醒');
    expect(firstRule()).toMatchObject({
      authorized: true,
      channels: ['mobile', 'mac'],
      next_at: '2027-01-09T01:00:00.000Z',
      condition: 'not_published_today',
    });
  });
  it('does not leak registration tokens and schedules across mobile and Mac by default', () => {
    const token = 'ab'.repeat(32);
    service.apply({ type: 'register_device', token, environment: 'sandbox' }, phone);
    const extraFields = { ...daily, token };
    const proposal = plan(extraFields, phone);
    expect(JSON.stringify(proposal)).not.toContain(token);
    confirm(approval(daily));
    expect(firstRule().channels).toEqual(['mobile', 'mac']);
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
    expect(list.reply).not.toContain('已授权');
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
  it('stops without deleting and can resume cleanly', () => {
    const create = approval(daily);
    confirm(create);
    expect(() => confirm(create)).toThrow();
    const { id } = firstRule();
    const pending = approval(stop);
    expect(firstRule().authorized).toBe(true);
    expect(confirm(pending)).toContain('Paused');
    expect(firstRule()).toMatchObject({ id, authorized: false });
    expect(plan(edit).pending).toBeUndefined();
    const again = approval(resume);
    expect(confirm(again)).toContain('Resumed');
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
    confirm(approval({ ...daily, title: 'Other', time: '12:00', channels: ['mac'] }));
    confirm(approval({ ...daily, channels: ['mac'] }));
    const { id } = firstRule();
    vi.setSystemTime(new Date('2027-01-03T09:00:00Z'));
    await service.tick();
    expect(state().notifications[0]?.status).toBe('retry');
    const changes = { ...edit, title: 'Revised' };
    const summary = plan(changes).reply;
    for (const field of ['Revised', '11:00']) expect(summary).toContain(field);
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
    expect(plan(edit).reply).toContain('11:00');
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
