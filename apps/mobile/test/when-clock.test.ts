import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { whenClock } from '../src/lib/whenClock.ts';

const now = new Date(2026, 11, 17, 16, 20);
const at = (y: number, m: number, d: number, h: number, min: number): string =>
  new Date(y, m - 1, d, h, min).toISOString();

void describe('whenClock', () => {
  void test('today and yesterday carry the time of day in every language', () => {
    assert.equal(whenClock(at(2026, 12, 17, 14, 30), 'zh-Hans', now), '今天 14:30');
    assert.equal(whenClock(at(2026, 12, 16, 22, 10), 'zh-Hant', now), '昨天 22:10');
    assert.equal(whenClock(at(2026, 12, 16, 22, 10), 'en', now), 'Yesterday 10:10 PM');
    assert.equal(whenClock(at(2026, 12, 17, 0, 5), 'en', now), 'Today 12:05 AM');
  });
  void test('older days carry the date, and the year only when it differs', () => {
    assert.equal(whenClock(at(2026, 12, 5, 9, 12), 'zh-Hans', now), '12/05 09:12');
    assert.equal(whenClock(at(2025, 12, 5, 9, 12), 'zh-Hans', now), '2025/12/05 09:12');
    assert.equal(whenClock(at(2026, 12, 5, 21, 3), 'en', now), 'Dec 5, 9:03 PM');
  });
  void test('an unreadable time is empty', () => {
    assert.equal(whenClock('not a time', 'en', now), '');
  });
});
