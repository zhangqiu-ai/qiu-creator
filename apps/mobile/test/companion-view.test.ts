import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationMessage } from '@qiu-creator/contracts';
import { commandWordsOf, isNearEnd, resultCardState } from '../src/lib/companionView.ts';
import { buildTitleRequest } from '../src/lib/aiFill.ts';

function author(over: Partial<ConversationMessage>): ConversationMessage {
  return {
    role: 'author',
    text: '',
    target: { kind: 'body', scope: 'full' },
    command: null,
    ...over,
  } as ConversationMessage;
}

void test('a button-sent message with no words is named by its command', () => {
  assert.deepEqual(commandWordsOf(author({ command: { name: 'shorten' } })), {
    kind: 'chip',
    command: 'shorten',
  });
  assert.equal(commandWordsOf(author({ text: '写短一点', command: { name: 'shorten' } })), null);
  assert.equal(commandWordsOf(author({})), null);
});

void test('the description is called 摘要 only on 公眾號', () => {
  const extract = (platform: 'wechat_mp' | 'douyin') =>
    commandWordsOf(
      author({
        target: { kind: 'variant', platform, field: 'summary' },
        command: { name: 'extract', fields: ['summary'], instruction: 'optimize' },
      }),
    );
  assert.deepEqual(extract('wechat_mp'), {
    kind: 'extract',
    fields: ['summary'],
    optimize: true,
    summaryIsMp: true,
  });
  assert.equal((extract('douyin') as { summaryIsMp: boolean }).summaryIsMp, false);
});

void test('the list follows a new reply only while it is at its end', () => {
  assert.equal(isNearEnd(900, 600, 1500), true);
  assert.equal(isNearEnd(100, 600, 1500), false);
});

void test('an empty or default title is filled, not optimized', () => {
  const base = { platform: 'xiaohongshu', workRevision: 'r1', provider: 'openai' } as const;
  assert.equal(buildTitleRequest({ ...base, hasText: true }).instruction, 'optimize');
  assert.equal(buildTitleRequest({ ...base }).instruction, 'optimize');
  assert.equal(buildTitleRequest({ ...base, hasText: false }).instruction, undefined);
});

void test('a result card says undone only for an undo made here, else not current', () => {
  assert.equal(resultCardState({ restorable: true }, false), 'live');
  assert.equal(resultCardState({ restorable: false }, true), 'undone');
  assert.equal(resultCardState({ restorable: false }, false), 'stale');
});

void test('only the author scrolling away stops the list following its end', async () => {
  const { followsEnd } = await import('../src/lib/companionView.ts');
  // content grew and the list reports "far from the end" by itself: still following
  assert.equal(followsEnd(true, false, false), true);
  // the author drags up
  assert.equal(followsEnd(true, true, false), false);
  // the author scrolls back to the end
  assert.equal(followsEnd(false, true, true), true);
  // an old position never pulls an author who scrolled up back down
  assert.equal(followsEnd(false, false, true), false);
});
