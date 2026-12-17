import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { BotMessageRemoval, BotPage, BotTask } from '@qiu-creator/contracts';
import { setSystemLocaleTagsForTesting } from '../src/i18n/index.ts';
import {
  activeTask,
  mergeTasks,
  removalNoticeText,
  removedMessage,
  SharedBotSession,
  type RemovedMessage,
} from '../src/lib/sharedBot.ts';

type Api = CreatorHubClient['bot'];
const AT = '2026-12-14T08:00:00Z';

function httpError(status: number) {
  return Object.assign(new Error('HTTP ' + String(status)), { status });
}

function task(seq: number, changes: Partial<BotTask> = {}): BotTask {
  return {
    id: 'task-' + String(seq),
    seq,
    text: 'Question ' + String(seq),
    reply: 'Answer ' + String(seq),
    status: 'succeeded',
    work_id: null,
    work_title: null,
    steps: [],
    created_at: '2026-12-12T00:00:00Z',
    updated_at: '2026-12-12T00:00:00Z',
    next_run_at: null,
    engine: 'loopx',
    ...changes,
  };
}

function page(items: BotTask[]): BotPage {
  return { items, has_more: false, engine: 'loopx' };
}

function removal(
  part: 'text' | 'reply',
  next: BotTask | null,
  changes: Partial<BotMessageRemoval> = {},
): BotMessageRemoval {
  return {
    task_id: 'task-1',
    part,
    kind: part === 'text' ? 'recalled' : 'deleted',
    removed_at: AT,
    already: false,
    cancelled: false,
    task: next,
    kept_side_effects: [],
    ...changes,
  };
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

/** A session already showing `tasks`, with the list answering `listed()` afterwards. */
async function showing(tasks: BotTask[], api: Partial<Api> = {}, listed = () => tasks) {
  let first = true;
  const bot = session({
    list: () => {
      const items = first ? tasks : listed();
      first = false;
      return Promise.resolve(page(items));
    },
    ...api,
  });
  await bot.refresh();
  return bot;
}

const shown = (bot: SharedBotSession, id = 'task-1') =>
  bot.snapshot().tasks.find((item) => item.id === id);

void describe('Recalling and deleting Bot messages (mobile-bot-cleanup)', () => {
  void it('recalls on the Mac first and keeps the bubble until the Bot has cleaned it up', async () => {
    const recalled = task(1, { text: '', text_recalled_at: AT });
    const calls: string[] = [];
    const bot = await showing([task(1), task(2)], {
      recall: (id) => {
        calls.push(id);
        return Promise.resolve(removal('text', recalled));
      },
    });
    const result = await bot.remove('task-1', 'text');
    assert.deepEqual(calls, ['task-1']);
    assert.equal(result?.kind, 'recalled');
    // Still on screen while the animation plays; a poll meanwhile does not empty it.
    assert.equal(bot.isRemoving('task-1', 'text'), true);
    await bot.refresh();
    assert.equal(shown(bot)?.text, 'Question 1');
    bot.release('task-1', 'text');
    assert.equal(shown(bot)?.text, '');
    assert.equal(shown(bot)?.text_recalled_at, AT);
    assert.equal(shown(bot)?.reply, 'Answer 1');
    assert.equal(bot.snapshot().removalNotice, null);
  });

  void it('deletes a reply and takes its cards with it', async () => {
    const deleted = task(1, { reply: '', reply_deleted_at: AT });
    const bot = await showing(
      [task(1, { results: [{ id: 'w1', title: 'Draft', type: 'article' }] })],
      { deleteReply: () => Promise.resolve(removal('reply', deleted)) },
    );
    assert.notEqual(await bot.remove('task-1', 'reply'), null);
    bot.release('task-1', 'reply');
    assert.equal(shown(bot)?.reply, '');
    assert.equal(shown(bot)?.results, undefined);
    assert.equal(shown(bot)?.reply_deleted_at, AT);
  });

  void it('says nothing when the message was already removed, and still removes it', async () => {
    const recalled = task(1, { text: '', text_recalled_at: AT });
    const bot = await showing([task(1)], {
      recall: () => Promise.resolve(removal('text', recalled, { already: true })),
    });
    const result = await bot.remove('task-1', 'text');
    assert.equal(result?.already, true);
    assert.equal(bot.snapshot().removalNotice, null);
    assert.equal(bot.snapshot().actionError, null);
    bot.release('task-1', 'text');
    assert.equal(shown(bot)?.text, '');
  });

  void it('ends the stream when deleting a reply stopped its turn', async () => {
    const stopped = task(1, { status: 'cancelled', reply: '', reply_deleted_at: AT });
    const bot = await showing([task(1, { status: 'running', reply: '' })], {
      deleteReply: () => Promise.resolve(removal('reply', stopped, { cancelled: true })),
    });
    const before = shown(bot);
    assert.ok(before && activeTask(before));
    await bot.remove('task-1', 'reply');
    bot.release('task-1', 'reply');
    const after = shown(bot);
    assert.ok(after);
    assert.equal(activeTask(after), false);
    assert.equal(after.status, 'cancelled');
  });

  void it('drops the whole row when nothing of the turn is left, and a later list cannot bring it back', async () => {
    const earlier = task(1, { reply: '', reply_deleted_at: AT });
    let listed = [earlier, task(2)];
    const bot = await showing(
      listed,
      { recall: () => Promise.resolve(removal('text', null)) },
      () => listed,
    );
    await bot.remove('task-1', 'text');
    bot.release('task-1', 'text');
    assert.deepEqual(
      bot.snapshot().tasks.map((item) => item.id),
      ['task-2'],
    );
    // A list read before the recall reached the Mac still has the turn.
    listed = [earlier, task(2)];
    await bot.refresh();
    assert.equal(shown(bot), undefined);
  });

  void it('names the changes a deleted reply leaves behind, in the light notice', async () => {
    setSystemLocaleTagsForTesting(['zh-Hant-TW']);
    const deleted = task(1, { reply: '', reply_deleted_at: AT });
    const bot = await showing([task(1)], {
      deleteReply: () =>
        Promise.resolve(removal('reply', deleted, { kept_side_effects: ['reminder', 'memory'] })),
    });
    await bot.remove('task-1', 'reply');
    const notice = bot.snapshot().removalNotice;
    assert.deepEqual(notice, { kind: 'kept', effects: ['reminder', 'memory'] });
    assert.equal(removalNoticeText(notice), '回覆已刪除。提醒仍保留、它記住的內容仍保留。');
    setSystemLocaleTagsForTesting(['en-US']);
    assert.equal(
      removalNoticeText({ kind: 'kept', effects: ['work'] }),
      'Reply deleted. Changes to the work stay.',
    );
    bot.dismissRemovalNotice();
    assert.equal(bot.snapshot().removalNotice, null);
    setSystemLocaleTagsForTesting(null);
  });

  void it('leaves the message in place and says so when the Mac refuses or conflicts', async () => {
    let status = 500;
    const bot = await showing([task(1)], {
      recall: () => Promise.reject(httpError(status)),
      deleteReply: () => Promise.reject(httpError(status)),
    });
    assert.equal(await bot.remove('task-1', 'text'), null);
    assert.equal(bot.isRemoving('task-1', 'text'), false);
    assert.equal(shown(bot)?.text, 'Question 1');
    assert.deepEqual(bot.snapshot().removalNotice, {
      kind: 'failed',
      part: 'text',
      conflict: false,
    });
    status = 409;
    assert.equal(await bot.remove('task-1', 'reply'), null);
    assert.equal(shown(bot)?.reply, 'Answer 1');
    assert.deepEqual(bot.snapshot().removalNotice, {
      kind: 'failed',
      part: 'reply',
      conflict: true,
    });
    setSystemLocaleTagsForTesting(['zh-Hans-CN']);
    assert.equal(
      removalNoticeText({ kind: 'failed', part: 'text', conflict: false }),
      '撤回失败，消息还在。',
    );
    assert.equal(
      removalNoticeText({ kind: 'failed', part: 'reply', conflict: true }),
      '对话刚有变动，消息还在，请再试一次。',
    );
    setSystemLocaleTagsForTesting(null);
  });

  void it('does not send the same removal twice while one is in flight', async () => {
    let calls = 0;
    let finish: (value: BotMessageRemoval) => void = () => undefined;
    const bot = await showing([task(1)], {
      recall: () => {
        calls += 1;
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    });
    const first = bot.remove('task-1', 'text');
    assert.equal(await bot.remove('task-1', 'text'), null);
    finish(removal('text', task(1, { text: '', text_recalled_at: AT })));
    await first;
    assert.equal(calls, 1);
  });
});

void describe('Messages removed on another device', () => {
  void it('reads the removed message from the bot.changed event', () => {
    assert.deepEqual(
      removedMessage({
        change: 'message_removed',
        task_id: 'task-1',
        part: 'reply',
        kind: 'deleted',
      }),
      { taskId: 'task-1', part: 'reply' },
    );
    assert.equal(removedMessage({ change: 'message_removed', task_id: 'task-1', part: 'x' }), null);
    assert.equal(removedMessage({ task_id: 'task-1', part: 'text' }), null);
    assert.equal(removedMessage({}), null);
  });

  void it('lets the screen fade the bubble out before the turn changes', async () => {
    const bot = await showing([task(1)]);
    const heard: RemovedMessage[] = [];
    const stop = bot.onRemoved((message) => heard.push(message));
    bot.removedElsewhere('task-1', 'text');
    assert.deepEqual(heard, [{ taskId: 'task-1', part: 'text' }]);
    assert.equal(shown(bot)?.text, 'Question 1');
    bot.release('task-1', 'text');
    assert.equal(shown(bot)?.text, '');
    assert.ok(shown(bot)?.text_recalled_at);
    // The same event again (or for this device's own removal) changes nothing.
    bot.removedElsewhere('task-1', 'text');
    assert.equal(heard.length, 1);
    stop();
  });

  void it('drops the row when the other device removed what was left of it', async () => {
    const bot = await showing([task(1, { reply: '', reply_deleted_at: AT }), task(2)]);
    bot.onRemoved(({ taskId, part }) => {
      bot.release(taskId, part);
    });
    bot.removedElsewhere('task-1', 'text');
    assert.deepEqual(
      bot.snapshot().tasks.map((item) => item.id),
      ['task-2'],
    );
  });

  void it('fades a removal that first shows up in a list', async () => {
    let listed = [task(1)];
    const bot = await showing(listed, {}, () => listed);
    const heard: RemovedMessage[] = [];
    bot.onRemoved((message) => heard.push(message));
    listed = [task(1, { reply: '', reply_deleted_at: AT })];
    await bot.refresh();
    assert.deepEqual(heard, [{ taskId: 'task-1', part: 'reply' }]);
    assert.equal(shown(bot)?.reply, 'Answer 1');
    bot.release('task-1', 'reply');
    assert.equal(shown(bot)?.reply, '');
  });

  void it('without a screen listening, the turn changes at once', async () => {
    const bot = await showing([task(1)]);
    bot.removedElsewhere('task-1', 'reply');
    assert.equal(shown(bot)?.reply, '');
  });
});

void describe('After a reload', () => {
  void it('trusts text_recalled_at and reply_deleted_at over an older copy of the words', () => {
    const recalled = task(1, { text: '', text_recalled_at: AT });
    const stale = task(1);
    assert.equal(mergeTasks([recalled], [stale])[0]?.text, '');
    const deleted = task(1, { reply: '', reply_deleted_at: AT });
    assert.equal(mergeTasks([deleted], [stale])[0]?.reply, '');
    // A fresh read that has the recall replaces the words it had before.
    assert.equal(mergeTasks([stale], [recalled])[0]?.text_recalled_at, AT);
  });

  void it('renders no bubble for a recalled message or a deleted reply', () => {
    const source = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/components/SharedBotConversation.tsx'),
      'utf8',
    );
    // A recalled turn has empty text, which hides the author bubble like a Bot-initiated turn.
    assert.match(
      source,
      /const isProactive = task\.origin === 'proactive_reminder' \|\| task\.text\.trim\(\) === ''/u,
    );
    assert.match(source, /const replyDeleted = Boolean\(task\.reply_deleted_at\)/u);
    assert.match(source, /\{!replyDeleted && \(\s*<View style=\{styles\.aiGroup\}>/u);
    // The author bubble is not selectable text, so iOS shows no Copy bubble over the menu.
    assert.doesNotMatch(source, /<Text selectable style=\{\[styles\.userBody/u);
  });
});

void describe('The Bot cleanup screen wiring', () => {
  const read = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, file), 'utf8');

  void it('performs only after the Mac confirms, fades already-removed messages, and hands the turn back', () => {
    const hook = read('../src/components/useBotCleanup.tsx');
    assert.match(
      hook,
      /void bot\.remove\(taskId, part\)\.then\(\(result\) => \{\s*if \(result === null\) \{\s*requested\.current\.delete\(key\);\s*return;\s*\}\s*if \(result\.already\) \{\s*announce\(kind\);\s*void fade\(taskId, part\);/u,
    );
    assert.match(
      hook,
      /await handle\.play\(performance\);\s*image\.dispose\(\);\s*bot\.release\(job\.taskId, job\.part\);/u,
    );
    // Reduce Motion: fade out and close the gap, no Bot.
    assert.match(
      hook,
      /if \(options\.current\.reducedMotion \|\| stage === null[\s\S]*?await fade\(job\.taskId, job\.part\);/u,
    );
    // Removed elsewhere: fade only.
    assert.match(
      hook,
      /bot\.onRemoved\(\(\{ taskId, part \}\) => \{[\s\S]*?void fade\(taskId, part\);/u,
    );
  });

  void it('skips to the end on a tap and keeps the stage away from screen readers', () => {
    const overlay = read('../src/components/BotCleanupOverlay.tsx');
    assert.match(overlay, /onStartShouldSetResponder=\{\(\) => playing\}/u);
    assert.match(overlay, /onResponderRelease=\{\(\) => \{\s*clock\.value = total\.value;/u);
    assert.match(overlay, /importantForAccessibility="no-hide-descendants"/u);
    const bubble = read('../src/components/CleanupBubble.tsx');
    assert.match(bubble, /accessibilityElementsHidden=\{state !== undefined\}/u);
  });

  void it('fades messages another device removed when bot.changed says so', () => {
    const screen = read('../src/screens/AiBotScreen.tsx');
    assert.match(
      screen,
      /const removed = removedMessage\(lastEvent\.data\);\s*if \(removed\) bot\.removedElsewhere\(removed\.taskId, removed\.part\);/u,
    );
    assert.match(screen, /Boolean\(feed\.removalNotice\)/u);
  });
});
