import assert from 'node:assert/strict';
import test from 'node:test';
import { charsOf, diffParts } from '../src/lib/textDiff.ts';

void test('a changed sentence shows what went and what came, the rest stays', () => {
  const { parts } = diffParts('第一句。第二句。第三句。', '第一句。改過的第二句。第三句。');
  assert.deepEqual(parts, [
    { op: 'same', text: '第一句。' },
    { op: 'removed', text: '第二句。' },
    { op: 'added', text: '改過的第二句。' },
    { op: 'same', text: '第三句。' },
  ]);
});

void test('an added or removed passage is one part', () => {
  assert.deepEqual(diffParts('甲。乙。', '甲。').parts, [
    { op: 'same', text: '甲。' },
    { op: 'removed', text: '乙。' },
  ]);
  assert.deepEqual(diffParts('甲。', '甲。乙。丙。').parts, [
    { op: 'same', text: '甲。' },
    { op: 'added', text: '乙。丙。' },
  ]);
});

void test('long unchanged stretches are cut around the change', () => {
  const long = '字'.repeat(300) + '。';
  const { parts } = diffParts(long + '舊。' + long, long + '新。' + long, 20);
  assert.equal(parts.at(0)?.op, 'same');
  assert.ok((parts.at(0)?.text.length ?? 0) <= 22);
  assert.equal(parts.at(-1)?.op, 'same');
  assert.ok((parts.at(-1)?.text.length ?? 0) <= 22);
});

void test('identical texts have no change', () => {
  assert.deepEqual(
    diffParts('同。', '同。').parts.filter((p) => p.op !== 'same'),
    [],
  );
});

void test('characters are counted as the author counts them', () => {
  assert.equal(charsOf('番茄ab'), 4);
});
