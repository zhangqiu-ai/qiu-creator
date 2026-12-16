import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checklistGaps } from '../src/lib/publishGaps.ts';

void test('a body past the suggested length is advice, not a gap', () => {
  const only = checklistGaps([
    { id: 'title', code: 'filled', level: 'ok' },
    { id: 'body', code: 'too_long', level: 'suggestion' },
  ]);
  assert.deepEqual(only, { gaps: 0, adviceOnly: 1, blocking: 0 });
  const unverified = checklistGaps([{ id: 'body', code: 'too_long', level: 'unverified' }]);
  assert.equal(unverified.gaps, 0);
  const more = checklistGaps([
    { id: 'body', code: 'too_long', level: 'suggestion' },
    { id: 'tags', code: 'missing', level: 'suggestion' },
    { id: 'cover', code: 'missing', level: 'blocking' },
  ]);
  assert.deepEqual(more, { gaps: 2, adviceOnly: 1, blocking: 1 });
});
