import assert from 'node:assert/strict';
import test from 'node:test';
import type { CreatorHubClient } from '@qiu-creator/api-client';
import type {
  BotBriefSettings,
  BotCardOf,
  BotResolve,
  BotSchedule,
  BotTask,
} from '@qiu-creator/contracts';
import { setLanguagePreference, t } from '../src/i18n/index.ts';
import { br } from '../src/i18n/botReply.ts';
import {
  applyBriefMasterOptimistic,
  applyBriefRuleOptimistic,
  briefRuleSubtitle,
  briefRuleTitle,
  briefSettingsSummary,
  buildScheduleConfirmRows,
  estimateScheduleUsd,
  formatScheduleUsd,
  formatScheduleWhen,
  isBriefRuleId,
  isValidWallTime,
  missedScheduleIdOf,
  scheduleCostLine,
  scheduleModelOptions,
  scheduleSubtitle,
  toggleWeekday,
} from '../src/lib/briefSchedules.ts';
import { SharedBotSession } from '../src/lib/sharedBot.ts';

function makeBrief(overrides: Partial<BotBriefSettings> = {}): BotBriefSettings {
  return {
    enabled: true,
    last_sent_date: null,
    rules: [
      { id: 'ready_to_publish', enabled: true, stopped_at: null, stopped_from: null },
      { id: 'missing_details', enabled: true, stopped_at: null, stopped_from: null },
      { id: 'quiet_projects', enabled: true, stopped_at: null, stopped_from: null },
    ],
    ...overrides,
  };
}

function makeSchedule(overrides: Partial<BotSchedule> = {}): BotSchedule {
  return {
    id: 'sched-1',
    name: '每週一整理上週發布的作品',
    prompt: '整理上週發布的作品',
    days: [1],
    time: '09:00',
    timezone: 'Asia/Taipei',
    provider: 'gemini',
    model: 'gemini-3.8-flash',
    data_scope: '上週已發布作品的標題與標籤',
    max_cost_usd: 0.02,
    paused: false,
    next_run_at: '2026-12-21T09:00:00+08:00',
    last_run_at: null,
    last_status: null,
    deleted_at: null,
    created_at: '2026-12-18T00:00:00.000Z',
    updated_at: '2026-12-18T00:00:00.000Z',
    ...overrides,
  };
}

function makeTask(overrides: Partial<BotTask> = {}): BotTask {
  return {
    id: 'task-1',
    seq: 1,
    text: '每週一 09:00 整理上週發布的作品',
    reply: '',
    status: 'waiting',
    work_id: null,
    work_title: null,
    steps: [],
    created_at: '2026-12-18T01:00:00.000Z',
    updated_at: '2026-12-18T01:00:00.000Z',
    next_run_at: null,
    engine: 'loopx',
    ...overrides,
  };
}

void test('3-locale copy for daily brief, chat mute status, and scheduled work', async () => {
  const mutedFromChat = {
    id: 'ready_to_publish' as const,
    enabled: false,
    stopped_at: '2026-12-18T01:00:00.000Z',
    stopped_from: 'chat' as const,
  };
  try {
    await setLanguagePreference('zh-Hant');
    assert.equal(t('botReply.briefTab'), '簡報與定期工作');
    assert.equal(t('botReply.briefMute'), '不再提這類');
    assert.equal(t('botReply.scheduleRunNow'), '現在做');
    assert.equal(briefRuleSubtitle(mutedFromChat), '已停掉 · 今天在對話裡');
    assert.equal(briefSettingsSummary(makeBrief(), 2), '每日簡報已開 · 2 項定期工作');
    assert.equal(briefSettingsSummary(makeBrief({ enabled: false }), 0), '每日簡報已關');
    assert.equal(briefRuleTitle('quiet_projects'), '很久沒更新的項目');

    await setLanguagePreference('zh-Hans');
    assert.equal(t('botReply.briefTab'), '简报与定期工作');
    assert.equal(t('botReply.briefMute'), '不再提这类');
    assert.equal(t('botReply.scheduleRunNow'), '现在做');
    assert.equal(briefRuleSubtitle(mutedFromChat), '已停掉 · 今天在对话里');
    assert.equal(briefSettingsSummary(makeBrief(), 2), '每日简报已开 · 2 项定期工作');

    await setLanguagePreference('en');
    assert.equal(t('botReply.briefTab'), 'Brief & schedules');
    assert.equal(t('botReply.briefMute'), 'Stop these');
    assert.equal(t('botReply.scheduleRunNow'), 'Do it now');
    assert.equal(briefRuleSubtitle(mutedFromChat), 'Stopped · today, in the chat');
    assert.equal(briefSettingsSummary(makeBrief(), 2), 'Daily brief on · 2 scheduled');
    assert.equal(br('scheduleInvalidTime'), 'Enter time as HH:mm (e.g. 09:00)');
  } finally {
    await setLanguagePreference('zh-Hant');
  }
});

void test('optimistic brief toggles preserve individual rule states when master is turned off', () => {
  const initial = makeBrief({
    enabled: true,
    rules: [
      { id: 'ready_to_publish', enabled: true, stopped_at: null, stopped_from: null },
      {
        id: 'missing_details',
        enabled: false,
        stopped_at: '2026-12-18T00:00:00.000Z',
        stopped_from: 'chat',
      },
      { id: 'quiet_projects', enabled: true, stopped_at: null, stopped_from: null },
    ],
  });

  const masterOff = applyBriefMasterOptimistic(initial, false);
  assert.equal(masterOff.enabled, false);
  assert.deepEqual(
    masterOff.rules.map((r) => r.enabled),
    [true, false, true],
  );

  const ruleOff = applyBriefRuleOptimistic(
    initial,
    'quiet_projects',
    false,
    '2026-12-18T05:00:00.000Z',
  );
  const quiet = ruleOff.rules.find((r) => r.id === 'quiet_projects');
  assert.ok(quiet !== undefined);
  assert.equal(quiet.enabled, false);
  assert.equal(quiet.stopped_from, 'settings');
  assert.equal(quiet.stopped_at, '2026-12-18T05:00:00.000Z');
  assert.equal(isBriefRuleId('ready_to_publish'), true);
  assert.equal(isBriefRuleId('unknown_rule'), false);
});

void test('schedule formatting, weekday toggling, time validation, and dynamic model cost', async () => {
  await setLanguagePreference('zh-Hant');
  assert.deepEqual(toggleWeekday([1], 1), [1]);
  assert.deepEqual(toggleWeekday([1], 3), [1, 3]);
  assert.deepEqual(toggleWeekday([0, 1], 1), [0]);

  assert.equal(formatScheduleWhen([1, 2, 3, 4, 5, 6, 0], '08:30'), '每天 08:30');
  assert.equal(formatScheduleWhen([1, 4], '09:00'), '每週一、四 09:00');
  assert.equal(isValidWallTime('09:00'), true);
  assert.equal(isValidWallTime('23:59'), true);
  assert.equal(isValidWallTime('24:00'), false);
  assert.equal(isValidWallTime('9:00'), false);

  const flashCost = estimateScheduleUsd('gemini-3.8-flash');
  const opusCost = estimateScheduleUsd('claude-opus-5-5');
  assert.ok(flashCost >= 0.01);
  assert.ok(opusCost >= flashCost);
  assert.match(formatScheduleUsd(flashCost), /^\$\d+\.\d{2}$/);
  assert.equal(
    scheduleCostLine(makeSchedule({ model: 'gemini-3.8-flash', max_cost_usd: 0.02 })),
    'gemini-3.8-flash · 每次最多約 $0.02',
  );
  assert.ok(scheduleModelOptions('custom-model').includes('custom-model'));

  const pausedSub = scheduleSubtitle(makeSchedule({ paused: true }), 'zh-Hant');
  assert.equal(pausedSub, '已暫停 · 每週一 09:00');
  const activeSub = scheduleSubtitle(
    makeSchedule({ paused: false, next_run_at: '2026-12-21T09:00:00.000Z' }),
    'zh-Hant',
    new Date('2026-12-18T09:00:00.000Z'),
  );
  assert.match(activeSub, /每週一 09:00 · 下次 /);
});

void test('buildScheduleConfirmRows outputs the 4 required fields with old-time strikethrough', async () => {
  await setLanguagePreference('zh-Hant');
  const card: BotCardOf<'confirmation'> = {
    kind: 'confirmation',
    id: 'conf-sched-1',
    action: 'scheduled_work',
    question: '要改成這個時間嗎？',
    subject: '每週一整理上週發布的作品',
    works: [],
    works_total: 0,
    when: '每週二 10:00',
    next_run_at: null,
    effects: [],
    cost_max_usd: 0.05,
    schedule: {
      days: [2],
      time: '10:00',
      timezone: 'Asia/Taipei',
      provider: 'gemini',
      model: 'gemini-3.8-pro',
      data_scope: '上週已發布作品的標題與標籤',
      previous_when: '每週一 09:00',
    },
    undoable: true,
    confirm_label: '確認更改',
    expires_at: '2099-01-01T00:00:00.000Z',
    state: 'pending',
    outcome: null,
    change: null,
  };

  const rows = buildScheduleConfirmRows(card, 'zh-Hant');
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0], {
    label: '時間',
    value: '每週二 10:00',
    strikePrefix: '每週一 09:00',
  });
  assert.deepEqual(rows[1], {
    label: '會送出',
    value: '上週已發布作品的標題與標籤',
  });
  assert.deepEqual(rows[2], {
    label: '模型',
    value: 'gemini-3.8-pro',
  });
  assert.deepEqual(rows[3], {
    label: '費用',
    value: '每次最多約 $0.05',
  });
});

void test('missedScheduleIdOf detects failed proactive schedule notices only', () => {
  assert.equal(
    missedScheduleIdOf({
      status: 'failed',
      origin: 'proactive_reminder',
      schedule_id: 'sched-9',
    }),
    'sched-9',
  );
  assert.equal(
    missedScheduleIdOf({
      status: 'succeeded',
      origin: 'proactive_reminder',
      schedule_id: 'sched-9',
    }),
    undefined,
  );
  assert.equal(
    missedScheduleIdOf({
      status: 'failed',
      origin: 'user',
      schedule_id: 'sched-9',
    }),
    undefined,
  );
});

void test('SharedBotSession forwards schedule_override on resolveCard and triggers runSchedule', async () => {
  let resolvedInput: BotResolve | null = null;
  let ranScheduleId: string | null = null;
  const resolvedTask = makeTask({ id: 'task-1', seq: 2, status: 'succeeded', reply: '已排程' });
  const runTask = makeTask({ id: 'task-run', seq: 3, status: 'running', reply: '' });

  const api = {
    resolve: (_id: string, input: BotResolve) => {
      resolvedInput = input;
      return Promise.resolve(resolvedTask);
    },
    runSchedule: (scheduleId: string) => {
      ranScheduleId = scheduleId;
      return Promise.resolve(runTask);
    },
  } as unknown as CreatorHubClient['bot'];

  const session = new SharedBotSession(api);
  await session.resolveCard(makeTask(), 'conf-1', true, {
    days: [1, 3],
    time: '10:30',
    model: 'gemini-3.8-pro',
  });
  assert.deepEqual(resolvedInput, {
    confirmation_id: 'conf-1',
    approve: true,
    schedule_override: {
      days: [1, 3],
      time: '10:30',
      model: 'gemini-3.8-pro',
    },
  });
  assert.equal(
    session.snapshot().tasks.some((x) => x.id === 'task-1'),
    true,
  );

  const triggered = await session.runSchedule('sched-42');
  assert.equal(ranScheduleId, 'sched-42');
  assert.equal(triggered?.id, 'task-run');
  assert.equal(
    session.snapshot().tasks.some((x) => x.id === 'task-run'),
    true,
  );
});
