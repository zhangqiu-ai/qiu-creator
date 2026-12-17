import assert from 'node:assert/strict';
import test from 'node:test';
import { previousVisibleIndex, turnHasContent } from '../src/lib/botThread.ts';

const turn = (text: string, deleted: string | null = null) => ({
  text,
  reply_deleted_at: deleted,
});

void test('a turn shows something when it has words or a reply that was not deleted', () => {
  assert.equal(turnHasContent(turn('哪些還沒發')), true);
  assert.equal(turnHasContent(turn('', null)), true);
  assert.equal(turnHasContent(turn('哪些還沒發', '2026-12-17T00:00:00Z')), true);
  assert.equal(turnHasContent(turn('', '2026-12-17T00:00:00Z')), false);
  assert.equal(turnHasContent(turn('  ', '2026-12-17T00:00:00Z')), false);
});

void test('the time above a turn is judged against the turn before it that shows something', () => {
  const tasks = [turn('a'), turn('', 'x'), turn('', 'x'), turn('b')];
  assert.equal(previousVisibleIndex(tasks, 3), 0);
  assert.equal(previousVisibleIndex(tasks, 1), 0);
  assert.equal(previousVisibleIndex(tasks, 0), -1);
});
