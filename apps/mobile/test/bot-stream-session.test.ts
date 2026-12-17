import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { BotStreamEvent, BotTask } from '@qiu-creator/contracts';
import { applyBotStream } from '../../../packages/api-client/src/bot-stream.ts';
import { mergeTasks, SharedBotSession } from '../src/lib/sharedBot.ts';

type Api = CreatorHubClient['bot'];

function task(patch: Partial<BotTask> = {}): BotTask {
  return {
    id: 't1',
    seq: 1,
    text: 'Which are left',
    reply: '',
    status: 'running',
    work_id: null,
    work_title: null,
    steps: [],
    created_at: '2026-12-17T12:00:00Z',
    updated_at: '2026-12-17T12:00:00Z',
    next_run_at: null,
    engine: 'loopx',
    attempt: 1,
    ...patch,
  };
}

function session(api: Partial<Api>): SharedBotSession {
  return new SharedBotSession(api as Api, {
    events: {} as CreatorHubClient['events'],
    apply: applyBotStream,
  });
}

void describe('retry in place', () => {
  void it('a larger attempt wins over a failed older one, whatever the times say', () => {
    const failed = task({ status: 'failed', updated_at: '2026-12-17T12:05:00Z' });
    const retried = task({ attempt: 2, status: 'running', updated_at: '2026-12-17T12:04:00Z' });
    assert.equal(mergeTasks([failed], [retried])[0]?.attempt, 2);
    assert.equal(mergeTasks([retried], [failed])[0]?.attempt, 2);
  });

  void it('sends the attempt on screen and shows the same turn again, not a new one', async () => {
    const sent: unknown[] = [];
    const bot = session({
      list: () => Promise.resolve({ items: [], has_more: false, engine: 'loopx' }),
      retry: (_id, input) => {
        sent.push(input);
        return Promise.resolve(task({ attempt: 2, status: 'running' }));
      },
    });
    bot.applyStream({ type: 'task', task_id: 't1', attempt: 1, task: task({ status: 'failed' }) });
    await bot.retry(bot.snapshot().tasks[0] as BotTask);
    assert.deepEqual(sent, [{ attempt: 1, mode: 'retry' }]);
    assert.equal(bot.snapshot().tasks.length, 1);
    assert.equal(bot.snapshot().tasks[0]?.attempt, 2);
  });

  void it('does not retry a turn that is still working', async () => {
    let calls = 0;
    const bot = session({
      retry: () => {
        calls += 1;
        return Promise.resolve(task());
      },
    });
    bot.applyStream({ type: 'task', task_id: 't1', attempt: 1, task: task() });
    await bot.retry(task());
    assert.equal(calls, 0);
  });
});

void describe('reply stream', () => {
  const delta = (offset: number, text: string): BotStreamEvent => ({
    type: 'delta',
    task_id: 't1',
    attempt: 1,
    offset,
    text,
  });

  void it('adds words as they come and ignores a repeat', () => {
    const bot = session({});
    bot.applyStream({ type: 'task', task_id: 't1', attempt: 1, task: task() });
    bot.applyStream(delta(0, 'Three '));
    bot.applyStream(delta(0, 'Three '));
    bot.applyStream(delta(6, 'left.'));
    assert.equal(bot.snapshot().tasks[0]?.reply, 'Three left.');
  });

  void it('reads the turn again when a piece does not fit, and keeps what was seen', async () => {
    let reads = 0;
    const bot = session({
      get: () => {
        reads += 1;
        return Promise.resolve(task({ reply: 'Three left.', updated_at: '2026-12-17T12:01:00Z' }));
      },
    });
    bot.applyStream({ type: 'task', task_id: 't1', attempt: 1, task: task() });
    bot.applyStream(delta(40, 'late'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(reads, 1);
    assert.equal(bot.snapshot().tasks[0]?.reply, 'Three left.');
  });

  void it('reads a turn it has not seen before using its id', async () => {
    let id = '';
    const bot = session({
      get: (taskId) => {
        id = taskId;
        return Promise.resolve(task());
      },
    });
    bot.applyStream(delta(0, 'x'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(id, 't1');
    assert.equal(bot.snapshot().tasks.length, 1);
  });

  void it('puts a card at its place', () => {
    const bot = session({});
    bot.applyStream({ type: 'task', task_id: 't1', attempt: 1, task: task() });
    bot.applyStream({
      type: 'card',
      task_id: 't1',
      attempt: 1,
      index: 0,
      card: { kind: 'stats', rows: [{ name: 'Works', value: 3, text: '3' }] },
    });
    assert.equal(bot.snapshot().tasks[0]?.cards?.length, 1);
  });
});
