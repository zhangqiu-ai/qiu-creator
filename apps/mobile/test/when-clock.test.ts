import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { whenClock, whenDays } from '../src/lib/whenClock.ts';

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
  void test('older days carry the date alone, and the year only when it differs', () => {
    assert.equal(whenClock(at(2026, 12, 5, 9, 12), 'zh-Hans', now), '12 月 5 日');
    assert.equal(whenClock(at(2025, 12, 5, 9, 12), 'zh-Hans', now), '2025 年 12 月 5 日');
    assert.equal(whenClock(at(2026, 12, 5, 21, 3), 'en', now), 'Dec 5');
  });
  void test('a project says how long ago, then the date', () => {
    assert.equal(whenDays(at(2026, 10, 21, 4, 0), 'zh-Hans', now), '57 天前 · 10 月 21 日');
    assert.equal(whenDays(at(2026, 12, 16, 9, 0), 'zh-Hant', now), '昨天');
    assert.equal(whenDays(at(2026, 12, 17, 9, 0), 'en', now), 'Today');
    assert.equal(whenDays(at(2026, 10, 21, 4, 0), 'en', now), '57 days ago · Oct 21');
  });
  void test('an unreadable time is empty', () => {
    assert.equal(whenClock('not a time', 'en', now), '');
  });
});
