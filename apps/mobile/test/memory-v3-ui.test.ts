import assert from 'node:assert/strict';
import test from 'node:test';
import type { AiJobRecord, MemoryItem, MemoryState, MemoryUse } from '@qiu-creator/contracts';
import { setLanguagePreference, t } from '../src/i18n/index.ts';
import { mt } from '../src/i18n/memory.ts';
import {
  buildDescriptionRequest,
  buildDocRequest,
  buildDraftRequest,
  buildFieldRequest,
  buildPlanBatches,
  buildTitleRequest,
  slotStatesFromJob,
} from '../src/lib/aiFill.ts';
import {
  effectiveShortenTarget,
  findRuleConflicts,
  formatMemoryRule,
  formatMemoryRules,
  formatSourcesSummary,
  isUnmetResolved,
  memoryLimitFor,
  selectApplicableWorkMemories,
  unmetActionLabel,
  unmetMessage,
} from '../src/lib/memoryUi.ts';

function makeItem(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'mem-1',
    revision: 1,
    scope: 'personal',
    scope_id: null,
    content: '標題不超過 18 字',
    kind: 'preference',
    basis: 'explicit',
    status: 'active',
    valid_from: '2026-12-10T00:00:00.000Z',
    valid_until: null,
    sources: [],
    ...overrides,
  };
}

void test('3-locale S4 memory copy and updated consent notices render in zh-Hant, zh-Hans, and en', async () => {
  try {
    await setLanguagePreference('zh-Hant');
    assert.equal(mt('useMyMemory'), '參考我的記憶');
    assert.equal(mt('notThisTime'), '這次不用');
    assert.equal(mt('modelUntested'), '尚未驗證記憶效果');
    assert.equal(mt('forgetQuestion'), '忘記這條記憶？');
    assert.match(
      t('ai.noticeCloudProvider', { name: 'Claude', company: 'Anthropic' }),
      /適用的記憶/,
    );
    assert.match(t('ai.noticeRelay'), /適用的記憶/);

    await setLanguagePreference('zh-Hans');
    assert.equal(mt('useMyMemory'), '参考我的记忆');
    assert.equal(mt('notThisTime'), '这次不用');
    assert.equal(mt('modelUntested'), '尚未验证记忆效果');
    assert.match(
      t('ai.noticeCloudProvider', { name: 'Claude', company: 'Anthropic' }),
      /适用的记忆/,
    );

    await setLanguagePreference('en');
    assert.equal(mt('useMyMemory'), 'Use my memory');
    assert.equal(mt('notThisTime'), 'Not this time');
    assert.equal(mt('modelUntested'), 'Memory not verified yet');
    assert.match(
      t('ai.noticeCloudProvider', { name: 'Claude', company: 'Anthropic' }),
      /applicable memories/i,
    );
  } finally {
    await setLanguagePreference('zh-Hant');
  }
});

void test('selectApplicableWorkMemories enforces scope, isolation, basis, kind, status, and expiry', () => {
  const now = Date.parse('2026-12-18T00:00:00.000Z');
  const state: MemoryState = {
    items: [
      makeItem({ id: 'p-1', scope: 'personal', content: '個人偏好' }),
      makeItem({ id: 'proj-a', scope: 'project', scope_id: 'proj-1', content: '項目偏好' }),
      makeItem({ id: 'proj-b', scope: 'project', scope_id: 'proj-2', content: '別的項目' }),
      makeItem({ id: 'work-1', scope: 'work', scope_id: 'w-1', content: '作品偏好' }),
      makeItem({ id: 'exp', kind: 'experience', content: '已完成建立原稿' }),
      makeItem({ id: 'inf', basis: 'inferred', content: '推斷偏好' }),
      makeItem({ id: 'off', status: 'disabled', content: '已停用' }),
      makeItem({ id: 'old', valid_until: '2026-12-01T00:00:00.000Z', content: '已過期' }),
    ],
    views: [],
    policies: [{ project_id: 'proj-1', inherit: true }],
    pending: 0,
    background: true,
    backfill: false,
    quarantined: false,
    usage: { runs: 0, elapsed_ms: 0, cost: 0 },
  };

  const selected = selectApplicableWorkMemories(state, 'w-1', ['proj-1'], now);
  assert.deepEqual(
    selected.map((m) => m.id),
    ['work-1', 'proj-a', 'p-1'],
  );

  // When a project isolates personal memories, personal items are excluded.
  const isolated: MemoryState = {
    ...state,
    policies: [{ project_id: 'proj-1', inherit: false }],
  };
  assert.deepEqual(
    selectApplicableWorkMemories(isolated, 'w-1', ['proj-1'], now).map((m) => m.id),
    ['work-1', 'proj-a'],
  );
});

void test('formatMemoryRules and findRuleConflicts describe automatic rules and overrides', async () => {
  await setLanguagePreference('zh-Hant');
  const newerPersonal = makeItem({
    id: 'm-new',
    content: '標題不超過 18 字',
    rules: [
      {
        alias: 'M1',
        kind: 'max',
        platform: null,
        field: 'title',
        value: 18,
        scope: 'personal',
        date: '2026-12-15',
      },
    ],
  });
  const olderPersonal = makeItem({
    id: 'm-old',
    content: '標題控制在 20 字以內',
    rules: [
      {
        alias: 'M2',
        kind: 'max',
        platform: null,
        field: 'title',
        value: 20,
        scope: 'personal',
        date: '2026-12-01',
      },
    ],
  });
  const projectRule = makeItem({
    id: 'm-proj',
    scope: 'project',
    scope_id: 'p1',
    content: '標題不超過 24 字',
    rules: [
      {
        alias: 'M3',
        kind: 'max',
        platform: null,
        field: 'title',
        value: 24,
        scope: 'project',
        date: '2026-12-10',
      },
    ],
  });
  const forbidRule = makeItem({
    id: 'm-forbid',
    content: '不要用感嘆號',
    rules: [
      {
        alias: 'M4',
        kind: 'forbid',
        platform: null,
        field: 'body',
        terms: [],
        classes: ['exclamation'],
        scope: 'personal',
        date: '2026-12-10',
      },
    ],
  });

  assert.equal(formatMemoryRules(newerPersonal.rules), '會自動檢查：標題最多 18 字');
  const firstForbid = forbidRule.rules?.[0];
  assert.ok(firstForbid);
  assert.equal(formatMemoryRule(firstForbid), '不用感嘆號');
  assert.equal(
    memoryLimitFor([...(newerPersonal.rules ?? []), ...(projectRule.rules ?? [])], 'title'),
    24,
  );

  const conflicts = findRuleConflicts(
    [newerPersonal, olderPersonal, projectRule],
    (scope, id) => (scope === 'project' && id === 'p1' ? '陽台種菜' : '個人'),
    Date.parse('2026-12-18T00:00:00.000Z'),
  );
  assert.equal(conflicts.get('m-old'), '沒有採用：以較新的「標題不超過 18 字」為準');
  assert.equal(conflicts.get('m-new'), '「陽台種菜」裡的作品改用「標題不超過 24 字」');
  assert.equal(conflicts.has('m-proj'), false);
});

void test('unmet helpers format messages, merge limits with platform hard cap, and auto-resolve', async () => {
  await setLanguagePreference('zh-Hant');
  const titleUnmet = { content: '標題最多 18 字', actual: 22, limit: 18 };
  assert.equal(unmetMessage(titleUnmet, 'title'), '標題 22 字，超過你設定的 18 字');
  assert.equal(unmetActionLabel(titleUnmet, 'title'), '縮到 18 字');
  assert.equal(effectiveShortenTarget(18, 20), 18);
  assert.equal(effectiveShortenTarget(25, 20), 20);
  assert.equal(isUnmetResolved(titleUnmet, 'title', '六平米陽台，一百天種出紅番茄'), true);
  assert.equal(
    isUnmetResolved(titleUnmet, 'title', '六平米朝南陽台種番茄，一百天收到第一批紅果'),
    false,
  );

  const bangUnmet = { content: '不要用感嘆號' };
  assert.equal(isUnmetResolved(bangUnmet, 'body', '平實的句子。'), true);
  assert.equal(isUnmetResolved(bangUnmet, 'body', '太棒了！'), false);
});

void test('formatSourcesSummary handles memory_sent as both number and MemoryUse[]', async () => {
  await setLanguagePreference('zh-Hant');
  const u1: MemoryUse = { id: 'm1', revision: '1', kind: 'memory', title: '標題不超過 18 字' };
  const u2: MemoryUse = { id: 'm2', revision: '1', kind: 'memory', title: '不要用感嘆號' };
  const u3: MemoryUse = { id: 'm3', revision: '1', kind: 'memory', title: '語氣平實' };

  const bothArr = formatSourcesSummary({ uses: [u1], sent: [u1, u2, u3] });
  assert.ok(bothArr);
  assert.equal(bothArr.label, '用了 1 條記憶 · 另附 2 條供參考');
  assert.equal(bothArr.sentItems.length, 2);

  const bothNum = formatSourcesSummary({ uses: [u1, u2], sent: 5 });
  assert.ok(bothNum);
  assert.equal(bothNum.label, '用了 2 條記憶 · 另附 3 條供參考');

  const sentOnly = formatSourcesSummary({ uses: [], sent: [u2, u3] });
  assert.ok(sentOnly);
  assert.equal(sentOnly.label, '附上 2 條記憶供參考');

  assert.equal(formatSourcesSummary({ uses: [], sent: [] }), null);
});

void test('writing request builders pass memory_mode and slotStatesFromJob filters memory_unmet', () => {
  assert.equal(
    buildDraftRequest({
      provider: 'anthropic',
      baseRevision: 'rev-1',
      brief: 'test',
      length: 'mid',
      memoryMode: 'off',
    }).memory_mode,
    'off',
  );
  assert.equal(
    buildDocRequest({
      provider: 'anthropic',
      action: 'polish',
      memoryMode: 'off',
    }).memory_mode,
    'off',
  );
  assert.equal(
    buildFieldRequest({
      platform: 'xiaohongshu',
      field: 'title',
      kind: 'optimize',
      provider: 'anthropic',
      memoryMode: 'off',
    }).memory_mode,
    'off',
  );
  assert.equal(
    buildTitleRequest({
      platform: 'xiaohongshu',
      workRevision: 'rev-1',
      shorten: 18,
      provider: 'anthropic',
      memoryMode: 'normal',
    }).target_chars,
    18,
  );
  assert.equal(
    buildDescriptionRequest({
      platform: 'xiaohongshu',
      workRevision: 'rev-1',
      hasText: true,
      provider: 'anthropic',
      memoryMode: 'off',
    }).memory_mode,
    'off',
  );
  const batches = buildPlanBatches({
    picks: [{ platform: 'xiaohongshu', field: 'title', shorten: null }],
    provider: 'anthropic',
    memoryMode: 'off',
  });
  assert.equal(batches[0]?.request.memory_mode, 'off');

  const job = {
    id: 'job-1',
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    action: 'extract',
    work_id: 'w-1',
    source_revision: 'rev-1',
    status: 'succeeded',
    attempts: 1,
    max_attempts: 3,
    error_code: null,
    error: null,
    result: {
      text: '',
      json: {
        platform: 'xiaohongshu',
        fields: [{ field: 'title', status: 'written', over_target: true }],
        memory_unmet: [{ content: '標題最多 18 字', actual: 21, limit: 18 }],
      },
    },
    usage: null,
    cost_usd: null,
    estimate: {
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      input_tokens: 100,
      max_output_tokens: 100,
      max_cost_usd: 0.01,
      price: null,
      estimated: true,
    },
    created_at: '2026-12-18T00:00:00.000Z',
    updated_at: '2026-12-18T00:00:00.000Z',
    started_at: null,
    finished_at: null,
    task: {
      type: 'platform_extract',
      platform: 'xiaohongshu',
      fields: ['title'],
      memory_mode: 'normal',
    },
  } as unknown as AiJobRecord;

  const normalSlots = slotStatesFromJob(job, ['xiaohongshu:title']);
  assert.equal(normalSlots.next['xiaohongshu:title']?.memoryUnmet?.length, 1);

  const offJob = {
    ...job,
    task: { ...job.task, memory_mode: 'off' },
  } as unknown as AiJobRecord;
  const offSlots = slotStatesFromJob(offJob, ['xiaohongshu:title']);
  assert.equal(offSlots.next['xiaohongshu:title']?.memoryUnmet, undefined);
});
