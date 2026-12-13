import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getLocale,
  t,
  setLanguagePreference,
  setSystemLocaleTagsForTesting,
} from '../src/i18n/index.ts';
import { mt, validationLabel, registrationErrorLabel } from '../src/i18n/memory.ts';
import { citationLabel, sourceName, topicName, displayDetail } from '../src/lib/memoryLabels.ts';
import { buildRule, deviceRegistration, newRule, ruleSummary } from '../src/lib/reminders.ts';

void test('switching languages recomputes summary, source names and validation without changing the rule', async () => {
  const draft = { ...newRule(), timezone: 'Asia/Shanghai' };
  const weekly = buildRule('fixture', {
    ...draft,
    kind: 'weekly',
    weekdays: [1, 5],
    channels: ['mac', 'mobile'],
    condition: 'not_published_today',
    cooldown: '1',
  });
  const original = structuredClone(weekly);
  const summary = () => ruleSummary({ ...weekly, quiet: weekly.quiet ?? null });
  const denied = () =>
    deviceRegistration({
      request: () => Promise.resolve({ granted: false }),
      environment: () => Promise.resolve(null),
      token: () => {
        throw new Error('Unexpected token request');
      },
    });
  try {
    await setLanguagePreference('zh-Hans');
    assert.equal(t('bot.placeholder'), '想交办什么？');
    assert.equal(mt('chatMemory'), '对话记忆');
    assert.equal(mt('reminders'), '主动提醒');
    assert.equal(
      summary(),
      '每周一、五 18:00 · Asia/Shanghai\n今天未发布 · Mac、所有已注册的移动设备\n间隔 1 分钟 · 静音 22:00–08:00',
    );
    assert.equal(sourceName('human_correction'), '手动更正');
    assert.equal(citationLabel('asset', '7'), '素材 · 版本 7');
    assert.equal(topicName('decision'), '决策');
    assert.equal(validationLabel('one-time reminder expired'), '单次提醒的时间已过，请另设时间。');
    assert.throws(
      () => buildRule('fixture', { ...draft, kind: 'weekly', weekdays: [] }),
      /请选择星期/u,
    );
    await assert.rejects(
      denied,
      (error: unknown) => registrationErrorLabel(error) === '未允许通知，请在系统设置中开启。',
    );

    await setLanguagePreference('en');
    assert.equal(t('bot.placeholder'), 'What would you like me to do?');
    assert.equal(mt('chatMemory'), 'Chat memory');
    assert.equal(mt('reminders'), 'Proactive reminders');
    assert.equal(
      summary(),
      'Weekly on Mon, Fri at 18:00 · Asia/Shanghai\nNothing published today · Mac, All registered mobile devices\nInterval 1 min · Quiet hours 22:00–08:00',
    );
    assert.equal(citationLabel('work', 'private-key'), 'Work · Cited version');
    assert.equal(sourceName('unknown'), 'Memory source');
    assert.equal(topicName('unknown'), 'Summary');
    assert.equal(displayDetail('中文 00000000-0000-0000-0000-000000000000'), '中文 (ID hidden)');
    assert.equal(
      validationLabel('無法保存這項內容或範圍'),
      'Could not save. Check the content and scope.',
    );
    assert.equal(validationLabel('untrusted text'), undefined);
    assert.throws(
      () => buildRule('fixture', { ...draft, timezone: 'bad' }),
      /valid IANA time zone/u,
    );
    await assert.rejects(
      denied,
      (error: unknown) =>
        registrationErrorLabel(error) === 'Allow notifications in system settings.',
    );
    assert.equal(
      registrationErrorLabel(new Error('無法確認此版本的 APNs 簽署環境。')),
      'Could not verify the APNs signing environment for this build.',
    );
    assert.equal(registrationErrorLabel(new Error('unexpected payload')), undefined);
    assert.match(
      ruleSummary({ ...weekly, trigger: { kind: 'event', event: 'task_finished' }, quiet: null }),
      /^Task finished/u,
    );
    assert.match(
      ruleSummary({ ...weekly, trigger: { kind: 'daily', time: '19:00' }, quiet: null }),
      /^Daily at 19:00/u,
    );
    const at = '2099-01-01T23:30:00Z';
    assert.ok(
      ruleSummary({ ...weekly, trigger: { kind: 'once', at }, quiet: null }).startsWith(
        new Date(at).toLocaleString('en-US', { timeZone: draft.timezone }),
      ),
    );

    await setLanguagePreference('zh-Hant');
    assert.equal(t('bot.placeholder'), '想交辦什麼？');
    assert.equal(mt('chatMemory'), '對話記憶');
    assert.equal(mt('reminders'), '主動提醒');
    assert.match(summary(), /^每週一、五 18:00/u);
    assert.equal(mt('manyMemories', { count: 2 }), '參考了 2 條記憶');
    assert.equal(sourceName('human_correction'), '手動更正');
    assert.deepEqual(weekly, original);
    setSystemLocaleTagsForTesting(['zh-CN']);
    await setLanguagePreference('system');
    assert.equal(getLocale(), 'zh-Hans');
    assert.match(summary(), /^每周一、五/u);
  } finally {
    setSystemLocaleTagsForTesting(null);
    await setLanguagePreference('system');
  }
});
