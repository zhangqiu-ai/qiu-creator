import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { BotTask } from '@qiu-creator/contracts';
import { homeRequest, runHomeRequest } from '../src/lib/homeChat.ts';
import { assistantIntent } from '../src/lib/assistant.ts';
import { getLocale } from '../src/i18n/index.ts';
import { delivery, mergeTasks } from '../src/lib/sharedBot.ts';

const model = { provider: 'anthropic', model: 'fixture' } as const;
const session_id = randomUUID();
const project_id = randomUUID();
const id = randomUUID();
const task: BotTask = {
  id,
  seq: 1,
  status: 'queued',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  work_id: null,
  work_title: null,
  engine: 'local',
  text: '再短一點',
  reply: '',
  next_run_at: null,
  steps: [],
};
const used = [{ kind: 'memory' as const, id: randomUUID(), title: '短句', revision: '2' }];

void test('home never forwards work bindings, local history or shared tasks in any mode', () => {
  for (const memory_mode of ['normal', 'read_only', 'off'] as const) {
    const memory = { memory_mode, session_id, project_id };
    const extra = {
      ...memory,
      work_id: randomUUID(),
      base_revision: randomUUID(),
      history: ['private'],
    };
    const request = homeRequest(task.text, extra, model, 'zh-Hant', 'home-key');
    assert.deepEqual(request.input, {
      channel: 'home',
      ...memory,
      text: task.text,
      idempotency_key: 'home-key',
      ...model,
      language: 'zh-Hant',
    });
    const shared = delivery(
      'Polish',
      { id: 'work', current_revision_id: 'rev2', title: 'Draft' },
      model,
      'follow',
      true,
      memory,
    );
    assert.deepEqual(shared.input, {
      ...model,
      ...memory,
      text: 'Polish',
      language: 'follow',
      interface_language: getLocale(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      work_id: 'work',
      base_revision: 'rev2',
      idempotency_key: shared.input.idempotency_key,
    });
  }
  assert.equal(assistantIntent('幫我寫一篇', false, false), 'chat');
  assert.equal(assistantIntent('幫我寫一篇', false, true), 'draft');
  assert.equal(assistantIntent('有幾篇文章', false, false), 'library');
});

void test('polls only this home session, resumes a lost response and matches the task and its sources', async () => {
  const request = homeRequest(
    task.text,
    { memory_mode: 'read_only', session_id },
    model,
    'en',
    'home-key',
  );
  let sends = 0;
  let polls = 0;
  const answer = { ...task, status: 'succeeded' as const, reply: 'answer', memory_used: used };
  const api = {
    resolve: () => assert.fail('Home must never resolve Bot tools'),
    recall: () => assert.fail('Home must never recall Bot messages'),
    deleteReply: () => assert.fail('Home must never delete Bot replies'),
    get: () => assert.fail('Unexpected get'),
    retry: () => assert.fail('Unexpected retry'),
    join: () => assert.fail('Unexpected join'),
    undo: () => assert.fail('Unexpected undo'),
    send: () => {
      sends++;
      return Promise.resolve(task);
    },
    list: (query: unknown) => {
      assert.deepEqual(query, { channel: 'home', session_id });
      polls++;
      if (polls === 1) return Promise.reject(new Error('offline'));
      return Promise.resolve({
        items: [
          { ...answer, id: randomUUID(), reply: 'wrong' },
          polls === 2 ? { ...task, status: 'running' as const } : answer,
        ],
        has_more: false,
        engine: 'local' as const,
      });
    },
    cancel: () => Promise.reject(new Error('unexpected')),
  };
  const run = () =>
    runHomeRequest(
      api,
      request,
      () => true,
      (started) => {
        assert.equal(started, id);
      },
      () => Promise.resolve(),
    );
  await assert.rejects(run(), /offline/u);
  assert.deepEqual(await run(), answer);
  assert.equal(sends, 1);
  assert.equal(polls, 3);
  assert.deepEqual(mergeTasks([answer], [{ ...answer, memory_used: [] }])[0]?.memory_used, []);
});

void test('a cancelled home task stops polling and unmounted screens do not resume polling', async () => {
  let cancelled = false;
  const api = {
    resolve: () => assert.fail('Home must never resolve Bot tools'),
    recall: () => assert.fail('Home must never recall Bot messages'),
    deleteReply: () => assert.fail('Home must never delete Bot replies'),
    get: () => assert.fail('Unexpected get'),
    retry: () => assert.fail('Unexpected retry'),
    join: () => assert.fail('Unexpected join'),
    undo: () => assert.fail('Unexpected undo'),
    send: () => Promise.resolve(task),
    cancel: (target: string) => {
      assert.equal(target, id);
      cancelled = true;
      return Promise.resolve({ ...task, status: 'cancelled' as const });
    },
    list: () =>
      Promise.resolve({
        items: [{ ...task, status: cancelled ? ('cancelled' as const) : ('running' as const) }],
        has_more: false,
        engine: 'local' as const,
      }),
  };
  const request = homeRequest(
    task.text,
    { memory_mode: 'off', session_id },
    model,
    'en',
    'home-key',
  );
  const result = await runHomeRequest(
    api,
    request,
    () => true,
    (target) => void api.cancel(target),
    () => Promise.resolve(),
  );
  assert.equal(result?.status, 'cancelled');
  assert.equal(
    await runHomeRequest(
      api,
      request,
      () => false,
      () => assert.fail(),
    ),
    undefined,
  );
});

import { citationLabel, sourceName, topicName, displayDetail } from '../src/lib/memoryLabels.ts';

void test('source labels preserve citation kinds without exposing database IDs or internal types', () => {
  assert.deepEqual(
    [
      'bot',
      'home',
      'conversation',
      'tool_result',
      'user_statement',
      'human_correction',
      'unsupported_source',
    ].map(sourceName),
    ['Bot 對話', '首頁討論', '作品助手', '工具執行結果', '使用者原話', '手動更正', '記憶來源'],
  );
  assert.equal(topicName('unknown_topic'), '整理摘要');
  assert.equal(citationLabel('memory', '12'), '記憶 · 版本 12');
  assert.equal(citationLabel('work', id), '作品 · 引用版本');
  assert.equal(displayDetail('來源 ' + id), '來源 （識別碼已隱藏）');
});
