import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getLocale, LOCALES, setSystemLocaleTagsForTesting, translate } from '../src/i18n/index.ts';
import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { BotPage, BotSendRequest, BotTask } from '@qiu-creator/contracts';
import {
  activeTask,
  confirmationConflict,
  delivery,
  mergeTasks,
  readTarget,
  SharedBotSession,
} from '../src/lib/sharedBot.ts';

type Api = CreatorHubClient['bot'];
const work = { id: 'article', title: 'Travel', current_revision_id: 'rev2' };
function httpError(status: number) {
  return Object.assign(new Error('HTTP ' + String(status)), { status });
}

function task(seq: number, status: BotTask['status'] = 'succeeded'): BotTask {
  return {
    id: 'task-' + String(seq),
    seq,
    text: 'Question ' + String(seq),
    reply: '',
    status,
    work_id: null,
    work_title: null,
    steps: [],
    created_at: '2026-12-12T00:00:00Z',
    updated_at: '2026-12-12T00:00:00Z',
    next_run_at: null,
    engine: 'loopx',
  };
}

function page(items: BotTask[], has_more = false): BotPage {
  return { items, has_more, engine: 'loopx' };
}

function session(api: Partial<Api>) {
  return new SharedBotSession({
    list: () => Promise.reject(new Error('Unexpected list')),
    send: () => Promise.reject(new Error('Unexpected send')),
    get: () => Promise.reject(new Error('Unexpected get')),
    retry: () => Promise.reject(new Error('Unexpected retry')),
    join: () => Promise.reject(new Error('Unexpected join')),
    undo: () => Promise.reject(new Error('Unexpected undo')),
    cancel: () => Promise.reject(new Error('Unexpected cancel')),
    resolve: () => Promise.reject(new Error('Unexpected confirmation')),
    recall: () => Promise.reject(new Error('Unexpected recall')),
    deleteReply: () => Promise.reject(new Error('Unexpected delete')),
    ...api,
  });
}

void describe('Shared creator bot on mobile', () => {
  void it('passes unrestricted text to the Mac without inventing a target or a local intent', async () => {
    const sent: BotSendRequest[] = [];
    const bot = session({
      send: (input) => {
        sent.push(input);
        return Promise.resolve(task(sent.length, 'queued'));
      },
    });
    for (const text of ['有幾篇文章', '幫我寫一篇旅行日記']) {
      bot.setDraft(text);
      await bot.send(delivery(text, null, null, 'follow', true));
      assert.equal(bot.snapshot().draft, '');
      assert.deepEqual(sent.at(-1), {
        text,
        idempotency_key: sent.at(-1)?.idempotency_key,
        language: 'follow',
        interface_language: getLocale(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
    }
    assert.notEqual(sent[0]?.idempotency_key, sent[1]?.idempotency_key);
  });

  void it('resends the exact original request after lost acknowledgement without clearing a newer draft', async () => {
    const sent: BotSendRequest[] = [];
    const bot = session({
      send: (input) => {
        sent.push(input);
        return sent.length === 1
          ? Promise.reject(new Error('Network timeout'))
          : Promise.resolve(task(1));
      },
    });
    bot.setDraft('Polish');
    bot.setTarget(work);
    const request = delivery(
      bot.snapshot().draft,
      work,
      { provider: 'gemini', model: 'fixture' },
      'zh-Hant',
      true,
    );
    await bot.send(request);
    const pending = bot.snapshot().unconfirmed;
    assert.ok(pending);
    assert.equal(bot.snapshot().draft, 'Polish');
    bot.setDraft('Another task');
    bot.setTarget(null);
    await bot.send(delivery('Another task', null, null, 'en', true));
    assert.equal(sent.length, 1);
    await bot.send(pending);
    assert.deepEqual(sent, [request.input, request.input]);
    assert.deepEqual(sent[1], {
      text: 'Polish',
      work_id: work.id,
      base_revision: work.current_revision_id,
      provider: 'gemini',
      model: 'fixture',
      language: 'zh-Hant',
      interface_language: getLocale(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      idempotency_key: request.input.idempotency_key,
    });
    assert.equal(bot.snapshot().unconfirmed, null);
    assert.equal(bot.snapshot().draft, 'Another task');
  });

  void it('checks the original work, rejects missing targets and uses a new key for a failed task', async () => {
    const failed = { ...task(1, 'failed'), work_id: work.id };
    const bot = session({ send: () => Promise.resolve(failed) });
    const original = delivery(
      failed.text,
      { ...work, current_revision_id: 'rev1' },
      null,
      'follow',
      true,
    );
    await bot.send(original);
    bot.setTarget({ ...work, id: 'another' });
    bot.setDraft('Unrelated draft');
    const current = await readTarget(
      (id) => Promise.resolve({ ...work, id, deleted_at: null }),
      failed.work_id,
    );
    assert.deepEqual(current, work);
    assert.equal(
      await readTarget(() => Promise.resolve({ ...work, deleted_at: 'deleted' }), work.id),
      null,
    );
    assert.equal(
      await readTarget(() => Promise.resolve({ ...work, deleted_at: null }), 'missing'),
      null,
    );
    const retry = delivery(failed.text, current, null, 'follow', false);
    assert.notEqual(original.input.idempotency_key, retry.input.idempotency_key);
    assert.equal(retry.input.work_id, work.id);
    assert.equal(retry.input.base_revision, 'rev2');
    await bot.send(retry);
    assert.equal(bot.snapshot().draft, 'Unrelated draft');
    assert.equal(bot.snapshot().target?.id, 'another');
    assert.equal(bot.snapshot().unconfirmed, null);
  });

  void it('keeps revision conflicts visible without automatic replay', async () => {
    const bot = session({ send: () => Promise.reject(httpError(409)) });
    bot.setDraft('Polish');
    await bot.send(delivery('Polish', work, null, 'en', true));
    assert.equal(bot.snapshot().draft, 'Polish');
    assert.deepEqual(bot.snapshot().actionError, httpError(409));
    assert.equal(bot.snapshot().unconfirmed, null);
  });

  void it('accepts more work while waiting and never resurrects stopped tasks from a delayed poll', async () => {
    const waiting = task(1, 'waiting');
    const late = Promise.withResolvers<BotPage>();
    let calls = 0;
    const bot = session({
      list: () => (++calls === 1 ? Promise.resolve(page([waiting])) : late.promise),
      send: () => Promise.resolve(task(2, 'queued')),
      cancel: (id) => {
        assert.equal(id, waiting.id);
        return Promise.resolve(task(1, 'cancelled'));
      },
    });
    await bot.refresh();
    const poll = bot.refresh();
    await bot.refresh();
    assert.equal(calls, 2);
    await bot.send(delivery('More', null, null, 'en', true));
    await bot.cancel(waiting);
    late.resolve(page([waiting]));
    await poll;
    assert.deepEqual(
      bot.snapshot().tasks.map((item) => item.status),
      ['cancelled', 'queued'],
    );
    assert.equal(activeTask(task(1, 'running')), true);
    assert.equal(activeTask(task(1, 'failed')), false);
    assert.equal(bot.snapshot().sending, false);
  });

  void it('paginates backwards, keeps history and polls older active tasks without duplicating rows', async () => {
    const queries: Parameters<Api['list']>[0][] = [];
    const bot = session({
      list: (query) => {
        queries.push(query);
        if (query?.before === 3) return Promise.resolve(page([task(1), task(2, 'waiting')]));
        return Promise.resolve(page([task(3), task(4)], true));
      },
    });
    await bot.refresh();
    await bot.older();
    assert.equal(bot.snapshot().hasMore, false);
    await bot.refresh();
    assert.deepEqual(
      queries.map((q) => q?.before),
      [undefined, 3, undefined, 3],
    );
    assert.deepEqual(
      bot.snapshot().tasks.map((item) => item.seq),
      [1, 2, 3, 4],
    );
    assert.equal(bot.snapshot().hasMore, false);
    const rows = bot.snapshot().tasks;
    assert.equal(mergeTasks(rows, [task(3)]), rows);
    assert.equal(
      mergeTasks(rows, [{ ...task(2, 'running'), updated_at: '2026-12-11T23:59:00Z' }]),
      rows,
    );
  });

  void it('fills a gap after waking and notices an old waiting task finishing on the Mac', async () => {
    let head = 0;
    const bot = session({
      list: (q) => {
        if (q?.before === 5) return Promise.resolve(page([task(2), task(3), task(4)], true));
        if (q?.before === 2) return Promise.resolve(page([task(1)]));
        return Promise.resolve(
          ++head === 1 ? page([task(1, 'waiting'), task(2)]) : page([task(5)], true),
        );
      },
    });
    await bot.refresh();
    await bot.refresh();
    assert.deepEqual(
      bot.snapshot().tasks,
      [1, 2, 3, 4, 5].map((seq) => task(seq)),
    );
  });

  void it('distinguishes old servers from temporary outages and permission errors, retaining history', async () => {
    const outcomes = [200, 503, 403, 404, 200];
    const bot = session({
      list: () => {
        const status = outcomes.shift();
        return status === 200
          ? Promise.resolve({ ...page([task(1)]), engine: 'local' })
          : Promise.reject(httpError(status ?? 500));
      },
    });
    await bot.refresh();
    assert.equal(bot.snapshot().engine, 'local');
    for (const status of [503, 403]) {
      await bot.refresh();
      assert.equal(bot.snapshot().unsupported, false);
      assert.deepEqual(bot.snapshot().syncError, httpError(status));
    }
    await bot.refresh();
    assert.equal(bot.snapshot().unsupported, true);
    assert.equal(bot.snapshot().tasks.length, 1);
    await bot.refresh();
    assert.equal(bot.snapshot().unsupported, false);
    assert.equal(bot.snapshot().syncError, null);
  });
  void it('stops foreground polling and reads immediately on wake without accepting stale results', async (context) => {
    context.mock.timers.enable({ apis: ['setInterval'] });
    const delayed = Promise.withResolvers<BotPage>();
    let calls = 0;
    const bot = session({
      list: () => {
        calls++;
        return calls === 2 ? delayed.promise : Promise.resolve(page([task(calls)]));
      },
    });
    const stop = bot.startPolling();
    await Promise.resolve();
    assert.equal(calls, 1);
    context.mock.timers.tick(2999);
    assert.equal(calls, 1);
    context.mock.timers.tick(1);
    assert.equal(calls, 2);
    stop();
    context.mock.timers.tick(9000);
    assert.equal(calls, 2);
    const stopAgain = bot.startPolling();
    await Promise.resolve();
    assert.equal(calls, 3);
    delayed.resolve(page([task(2)]));
    await Promise.resolve();
    assert.deepEqual(
      bot.snapshot().tasks.map((item) => item.seq),
      [1, 3],
    );
    stopAgain();
  });

  void it('resolves shared status, schedule and revision text in each mobile locale', () => {
    for (const locale of LOCALES) {
      for (const status of [
        'queued',
        'running',
        'waiting',
        'succeeded',
        'failed',
        'cancelled',
      ] as const) {
        const key = `bot.${status}` as const;
        assert.notEqual(translate(locale, key), key);
      }
      assert.match(translate(locale, 'bot.next', { time: '12:03' }), /12:03/u);
      assert.match(translate(locale, 'bot.version', { revision: 'abc' }), /abc/u);
    }
  });
});

void describe('Mobile Bot tools', () => {
  const confirmation = {
    id: 'confirm-1',
    kind: 'reminder' as const,
    summary: '每天 08:00 · Mac',
    expires_at: new Date(Date.now() + 600_000).toISOString(),
  };
  const waiting = { ...task(1, 'waiting'), reply: '請確認', confirmation };

  void it('uses the current interface language independently of the output language', () => {
    try {
      for (const locale of LOCALES) {
        setSystemLocaleTagsForTesting([locale]);
        const { input } = delivery('提醒我', null, null, 'en', true);
        assert.equal(input.interface_language, locale);
        assert.equal(input.language, 'en');
        assert.equal(input.channel, undefined);
      }
    } finally {
      setSystemLocaleTagsForTesting(null);
    }
  });

  void it('submits a decision only once and ignores a delayed waiting snapshot', async () => {
    const result = Promise.withResolvers<BotTask>();
    const poll = Promise.withResolvers<BotPage>();
    const calls: Parameters<Api['resolve']>[] = [];
    let stops = 0;
    const bot = session({
      send: () => Promise.resolve(waiting),
      list: () => poll.promise,
      resolve: (...args) => {
        calls.push(args);
        return result.promise;
      },
      cancel: () => {
        stops++;
        return Promise.resolve(task(1, 'cancelled'));
      },
    });
    await bot.send(delivery(waiting.text, null, null, 'follow', true));
    const refresh = bot.refresh();
    await bot.cancel(waiting);
    const decision = bot.resolve(waiting, true);
    assert.equal(bot.snapshot().resolving, waiting.id);
    await bot.resolve(waiting, false);
    result.resolve(task(1));
    await decision;
    poll.resolve(page([waiting]));
    await refresh;
    await bot.resolve(waiting, true);
    assert.equal(stops, 0);
    assert.deepEqual(calls, [[waiting.id, { confirmation_id: confirmation.id, approve: true }]]);
    assert.deepEqual(bot.snapshot().tasks, [task(1)]);
    assert.equal(bot.snapshot().resolving, null);
  });

  void it('never approves an expired or replaced preview and observes results-only updates', async () => {
    let current = waiting;
    let decisions = 0;
    const bot = session({
      list: () => Promise.resolve(page([current])),
      resolve: () => {
        decisions++;
        return Promise.resolve(task(1));
      },
    });
    for (const change of [
      { id: 'replacement' },
      { summary: '每天 09:00' },
      { expires_at: '2000-01-01T00:00:00Z' },
    ]) {
      current = { ...waiting, confirmation: { ...confirmation, ...change } };
      await bot.refresh();
      assert.deepEqual(bot.snapshot().tasks, [current]);
      await bot.resolve('expires_at' in change ? current : waiting, true);
    }
    assert.equal(decisions, 0);
    const found: BotTask = {
      ...task(2),
      results: [{ id: work.id, type: 'article', title: work.title }],
    };
    assert.deepEqual(mergeTasks([task(2)], [found]), [found]);
    assert.deepEqual(mergeTasks([found], [task(2)]), [task(2)]);
  });

  void it('reads back another device’s cancellation after conflict without retrying', async () => {
    const stale = Promise.withResolvers<BotPage>();
    let polls = 0;
    let decisions = 0;
    const cancelled = task(1, 'cancelled');
    const bot = session({
      send: () => Promise.resolve(waiting),
      list: () => (++polls === 1 ? stale.promise : Promise.resolve(page([cancelled]))),
      resolve: () => {
        decisions++;
        return Promise.reject(httpError(409));
      },
    });
    await bot.send(delivery(waiting.text, null, null, 'follow', true));
    const refresh = bot.refresh();
    await bot.resolve(waiting, true);
    stale.resolve(page([waiting]));
    await refresh;
    assert.equal(decisions, 1);
    assert.equal(bot.snapshot().actionError, confirmationConflict);
    assert.deepEqual(bot.snapshot().tasks, [cancelled]);
  });

  void it('emits one-shot scheduled/mutated completions only for tasks submitted by this session', async () => {
    let latest: BotTask = task(1, 'queued');
    let nextSend: BotTask = latest;
    const bot = session({
      send: () => Promise.resolve(nextSend),
      list: () => Promise.resolve(page([latest])),
    });
    // Passive poll from another device must not trigger JIT reminder prompt
    latest = { ...task(1, 'succeeded'), reminder_scheduled: true };
    await bot.refresh();
    assert.equal(bot.consumeReminderCompletion(), null);

    // Locally submitted task settling to reminder_scheduled: true triggers 'scheduled' once
    nextSend = task(2, 'queued');
    await bot.send(delivery('每天晚上8点提醒我练习写作', null, null, 'follow', true));
    assert.equal(bot.consumeReminderCompletion(), null);
    latest = {
      ...task(2, 'succeeded'),
      reminder_scheduled: true,
      steps: [{ label: '设置提醒', detail: '', status: 'succeeded' }],
    };
    await bot.refresh();
    assert.equal(bot.consumeReminderCompletion(), 'scheduled');
    assert.equal(bot.consumeReminderCompletion(), null);

    // Locally submitted pause/cancel reminder triggers 'mutated' once
    nextSend = {
      ...task(3, 'succeeded'),
      steps: [{ label: '设置提醒', detail: '', status: 'succeeded' }],
    };
    await bot.send(delivery('暂停练习写作提醒', null, null, 'follow', true));
    assert.equal(bot.consumeReminderCompletion(), 'mutated');
    assert.equal(bot.consumeReminderCompletion(), null);
  });

  void describe('a wish sent while a reply is being worked on', () => {
    const speaking = { ...task(1, 'running'), reply: 'Already saying' };
    const silent = task(1, 'running');
    async function started(running: BotTask, api: Partial<Api>) {
      const bot = session({ list: () => Promise.resolve(page([running])), ...api });
      await bot.refresh();
      return bot;
    }

    void it('keeps the same key when the same wish is sent again after a lost answer', async () => {
      const keys: string[] = [];
      let first = true;
      const bot = await started(silent, {
        join: (_id, input) => {
          keys.push(input.idempotency_key);
          if (first) {
            first = false;
            return Promise.reject(new Error('Network timeout'));
          }
          return Promise.resolve(silent);
        },
      });
      await bot.joinOrSend(silent, delivery('Add tomato', null, null, 'follow', false));
      await bot.joinOrSend(silent, delivery('Add tomato', null, null, 'follow', false));
      await bot.joinOrSend(silent, delivery('Add tomato', null, null, 'follow', false));
      await bot.joinOrSend(silent, delivery('Something else', null, null, 'follow', false));
      assert.equal(keys[0], keys[1]);
      assert.notEqual(keys[1], keys[2]);
      assert.notEqual(keys[2], keys[3]);
    });

    void it('joins the same reply while it has not started to speak', async () => {
      const calls: string[] = [];
      const bot = await started(silent, {
        join: () => {
          calls.push('join');
          return Promise.resolve(silent);
        },
        cancel: () => {
          calls.push('cancel');
          return Promise.resolve(silent);
        },
      });
      await bot.joinOrSend(silent, delivery('More', null, null, 'follow', false));
      assert.deepEqual(calls, ['join']);
    });

    void it('stops a reply that is speaking, then sends the wish; what was said stays', async () => {
      const calls: string[] = [];
      const stopped: BotTask = { ...speaking, status: 'cancelled' };
      const bot = await started(speaking, {
        cancel: () => {
          calls.push('cancel');
          return Promise.resolve(stopped);
        },
        send: () => {
          calls.push('send');
          return Promise.resolve(task(2, 'queued'));
        },
      });
      bot.setDraft('Next');
      await bot.joinOrSend(speaking, delivery('Next', null, null, 'follow', true));
      assert.deepEqual(calls, ['cancel', 'send']);
      assert.equal(bot.snapshot().draft, '');
      assert.equal(
        bot.snapshot().tasks.find((item) => item.id === 'task-1')?.reply,
        'Already saying',
      );
      assert.equal(bot.snapshot().tasks.find((item) => item.id === 'task-1')?.status, 'cancelled');
    });

    void it('stops and sends when the join is refused because it began to speak meanwhile', async () => {
      const calls: string[] = [];
      const bot = await started(silent, {
        join: () => Promise.reject(httpError(409)),
        cancel: () => {
          calls.push('cancel');
          return Promise.resolve({ ...silent, status: 'cancelled' as const });
        },
        send: () => {
          calls.push('send');
          return Promise.resolve(task(2, 'queued'));
        },
      });
      await bot.joinOrSend(silent, delivery('Next', null, null, 'follow', false));
      assert.deepEqual(calls, ['cancel', 'send']);
    });

    void it('sends nothing and keeps the words when stopping fails', async () => {
      let sends = 0;
      const bot = await started(speaking, {
        cancel: () => Promise.reject(httpError(500)),
        send: () => {
          sends += 1;
          return Promise.resolve(task(2, 'queued'));
        },
      });
      bot.setDraft('Next');
      await bot.joinOrSend(speaking, delivery('Next', null, null, 'follow', true));
      assert.equal(sends, 0);
      assert.equal(bot.snapshot().draft, 'Next');
      assert.ok(bot.snapshot().actionError);
    });

    void it('sends anyway when the reply had already finished', async () => {
      let sends = 0;
      const bot = await started(speaking, {
        cancel: () => Promise.reject(httpError(409)),
        send: () => {
          sends += 1;
          return Promise.resolve(task(2, 'queued'));
        },
      });
      await bot.joinOrSend(speaking, delivery('Next', null, null, 'follow', false));
      assert.equal(sends, 1);
    });
  });
});
