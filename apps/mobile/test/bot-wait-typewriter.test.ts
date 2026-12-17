import assert from 'node:assert/strict';
import test from 'node:test';
import { nextWaitChangeMs, waitLine, WAIT_LONG_MS, WAIT_STILL_MS } from '../src/lib/botWait.ts';
import {
  nextWordCount,
  revealed,
  typewriterDelayMs,
  typewriterStep,
  typewriterWords,
} from '../src/lib/typewriter.ts';

void test('the first eight seconds say nothing, then one line at 8 s and another at 20 s', () => {
  const at = (elapsedMs: number) => waitLine({ elapsedMs, reducedMotion: false });
  assert.equal(at(0), null);
  assert.equal(at(WAIT_STILL_MS - 1), null);
  assert.equal(at(WAIT_STILL_MS), 'still');
  assert.equal(at(WAIT_LONG_MS - 1), 'still');
  assert.equal(at(WAIT_LONG_MS), 'long');
});

void test('with Reduce Motion the face holds still and says it is thinking', () => {
  assert.equal(waitLine({ elapsedMs: 0, reducedMotion: true }), 'thinking');
  assert.equal(waitLine({ elapsedMs: 9000, reducedMotion: true }), 'still');
});

void test('several things at once keep to the one line for being busy', () => {
  assert.equal(waitLine({ elapsedMs: 9000, reducedMotion: false, many: true }), 'many');
  assert.equal(waitLine({ elapsedMs: 21000, reducedMotion: false, many: true }), 'many');
  assert.equal(waitLine({ elapsedMs: 1000, reducedMotion: false, many: true }), null);
});

void test('the line changes at 8 s and 20 s and then stays', () => {
  assert.equal(nextWaitChangeMs(0), WAIT_STILL_MS);
  assert.equal(nextWaitChangeMs(3000), WAIT_STILL_MS - 3000);
  assert.equal(nextWaitChangeMs(WAIT_STILL_MS), WAIT_LONG_MS - WAIT_STILL_MS);
  assert.equal(nextWaitChangeMs(WAIT_LONG_MS), null);
});

void test('words keep figures and Latin words whole and split Chinese by character', () => {
  assert.deepEqual(typewriterWords('有 12 篇 Notion 的稿'), [
    '有',
    ' ',
    '12',
    ' ',
    '篇',
    ' ',
    'Notion',
    ' ',
    '的',
    '稿',
  ]);
  assert.equal(typewriterWords('').length, 0);
  assert.equal(typewriterWords('ab, cd').join(''), 'ab, cd');
});

void test('what has appeared is always a prefix of what will', () => {
  const text = '先講結論。再說細節';
  const words = typewriterWords(text);
  for (let n = 0; n <= words.length; n += 1) {
    assert.ok(text.startsWith(revealed(words, n)));
  }
  assert.equal(revealed(words, 0), '');
  assert.equal(revealed(words, 999), text);
});

void test('a full stop takes a breath', () => {
  assert.equal(typewriterDelayMs('字'), 46);
  assert.equal(typewriterDelayMs('。'), 46 * 4);
  assert.equal(typewriterDelayMs('\n'), 46 * 4);
});

void test('a word is added one at a time, never taken back, and Reduce Motion shows all', () => {
  assert.equal(nextWordCount({ shown: 3, total: 10, reducedMotion: false }), 4);
  assert.equal(nextWordCount({ shown: 10, total: 10, reducedMotion: false }), 10);
  assert.equal(nextWordCount({ shown: 3, total: 10, reducedMotion: true }), 10);
});

void test('a long backlog is out within about a second, and a short one keeps the pace', () => {
  const total = 400;
  let shown = 1;
  let elapsed = 0;
  while (shown < total) {
    const step = typewriterStep({ backlog: total - shown, last: '好' });
    elapsed += step.delay;
    shown += step.count;
  }
  assert.ok(elapsed <= 1500, 'took ' + String(elapsed) + ' ms');
  assert.deepEqual(typewriterStep({ backlog: 5, last: '好' }), { count: 1, delay: 46 });
  assert.deepEqual(typewriterStep({ backlog: 5, last: '。' }), { count: 1, delay: 184 });
  assert.equal(typewriterStep({ backlog: 400, last: '。' }).delay >= 16, true);
});

void test('text that keeps arriving never trails by more than about a second', () => {
  // 20 words arrive each second while the reader runs at the normal pace.
  let shown = 1;
  let worst = 0;
  for (let ms = 0; ms < 10000; ms += 16) {
    const arrived = Math.floor((ms / 1000) * 20) + 1;
    const backlog = arrived - shown;
    if (backlog > 0 && ms % 46 < 16) shown += typewriterStep({ backlog, last: 'a' }).count;
    shown = Math.min(shown, arrived);
    worst = Math.max(worst, arrived - shown);
  }
  assert.ok(worst <= 21, 'trailed ' + String(worst));
});
