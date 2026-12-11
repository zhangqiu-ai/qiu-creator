import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatDate,
  formatDateTime,
  formatMessage,
  formatNumber,
  formatRelative,
  formatShortDate,
  formatTime,
  formatWhen,
  translate,
} from '../src/index.js';

describe('Intl formatting (QC-042)', () => {
  const now = new Date(2026, 10, 21, 15, 0);
  it('relative day words in each language', () => {
    const justNow = new Date(2026, 10, 21, 14, 59, 30).toISOString();
    const yesterday = new Date(2026, 10, 20, 9, 0).toISOString();
    expect(formatWhen('zh-Hant', justNow, now)).toBe('剛剛');
    expect(formatWhen('en', justNow, now)).toBe('Just now');
    expect(formatWhen('zh-Hant', yesterday, now)).toBe('昨天');
    expect(formatWhen('zh-Hans', yesterday, now)).toBe('昨天');
    expect(formatWhen('en', yesterday, now)).toBe('Yesterday');
  });

  it('times and dates', () => {
    const today = new Date(2026, 10, 21, 14, 32).toISOString();
    expect(formatWhen('zh-Hant', today, now)).toBe('14:32');
    expect(formatWhen('en', today, now)).toBe('2:32 PM');
    const older = new Date(2026, 10, 14, 9, 0).toISOString();
    expect(formatWhen('zh-Hant', older, now)).toBe('11/14');
    expect(formatWhen('en', older, now)).toBe('Nov 14');
  });

  it('dates with times keep the numeric form in Chinese', () => {
    const d = new Date(2026, 10, 19, 8, 0);
    // zh-TW separates date and time with a thin space (U+2009).
    expect(formatDateTime('zh-Hant', d)).toBe('2026/11/19\u200908:00');
    expect(formatDateTime('zh-Hans', d)).toBe('2026/11/19 08:00');
    expect(formatDateTime('en', d)).toBe('Nov 19, 2026, 8:00 AM');
    expect(formatDate('zh-Hant', d)).toBe('2026/11/19');
  });

  it('numbers and sizes', () => {
    expect(formatNumber('en', 12345)).toBe('12,345');
    expect(formatBytes('en', 999)).toBe('999 B');
    expect(formatBytes('zh-Hans', 1_530_000)).toBe('1.53 MB');
    expect(formatBytes('en', 152_000_000)).toBe('152 MB');
  });

  it('falls back cleanly when Hermes iOS lacks Intl.RelativeTimeFormat and Intl.PluralRules', () => {
    const origRTF = Intl.RelativeTimeFormat;
    const origPR = Intl.PluralRules;
    Reflect.set(Intl, 'RelativeTimeFormat', undefined);
    Reflect.set(Intl, 'PluralRules', undefined);

    try {
      const justNow = new Date(2026, 10, 21, 14, 59, 30).toISOString();
      const today = new Date(2026, 10, 21, 14, 32).toISOString();
      const yesterday = new Date(2026, 10, 20, 9, 0).toISOString();
      const older = new Date(2026, 10, 14, 9, 0).toISOString();

      expect(formatWhen('zh-Hant', justNow, now)).toBe('剛剛');
      expect(formatWhen('zh-Hans', justNow, now)).toBe('刚刚');
      expect(formatWhen('en', justNow, now)).toBe('Just now');

      expect(formatWhen('zh-Hant', today, now)).toBe('14:32');
      expect(formatWhen('en', today, now)).toBe('2:32 PM');

      expect(formatWhen('zh-Hant', yesterday, now)).toBe('昨天');
      expect(formatWhen('zh-Hans', yesterday, now)).toBe('昨天');
      expect(formatWhen('en', yesterday, now)).toBe('Yesterday');

      expect(formatWhen('zh-Hant', older, now)).toBe('11/14');
      expect(formatWhen('en', older, now)).toBe('Nov 14');

      expect(formatRelative('zh-Hant', -10)).toBe('剛剛');
      expect(formatRelative('zh-Hans', -10)).toBe('刚刚');
      expect(formatRelative('en', -10)).toBe('Just now');
      expect(formatRelative('zh-Hant', -180)).toBe('3 分鐘前');
      expect(formatRelative('zh-Hans', -180)).toBe('3 分钟前');
      expect(formatRelative('en', -180)).toBe('3 minutes ago');
      expect(formatRelative('zh-Hant', -86_400)).toBe('昨天');
      expect(formatRelative('en', -86_400)).toBe('yesterday');
      expect(formatRelative('zh-Hant', -259_200)).toBe('3 天前');
      expect(formatRelative('en', -259_200)).toBe('3 days ago');
      expect(formatRelative('zh-Hant', 7200)).toBe('2 小時後');
      expect(formatRelative('zh-Hans', 7200)).toBe('2 小时后');
      expect(formatRelative('en', 7200)).toBe('in 2 hours');

      const pluralMsg = { one: '{count} snapshot', other: '{count} snapshots' };
      expect(formatMessage('en', pluralMsg, { count: 1 })).toBe('1 snapshot');
      expect(formatMessage('en', pluralMsg, { count: 3 })).toBe('3 snapshots');
      expect(
        formatMessage('zh-Hant', { one: '{count} 個', other: '共 {count} 個' }, { count: 1 }),
      ).toBe('共 1 個');
      expect(translate('en', 'mobile.studioGenerateCoversBtn', { count: 1 })).toBe(
        'Generate 1 Cover',
      );
      expect(translate('en', 'mobile.studioGenerateCoversBtn', { count: 2 })).toBe(
        'Generate 2 Covers',
      );
      expect(translate('zh-Hant', 'mobile.revCount', { count: 5 })).toBe('共 5 個快照');
      expect(translate('zh-Hans', 'mobile.revCount', { count: 5 })).toBe('共 5 个快照');
    } finally {
      Reflect.set(Intl, 'RelativeTimeFormat', origRTF);
      Reflect.set(Intl, 'PluralRules', origPR);
    }
  });

  it('falls back cleanly when Intl.DateTimeFormat or Intl.NumberFormat throws', () => {
    const origDTF = Intl.DateTimeFormat;
    const origNF = Intl.NumberFormat;
    const throwingCtor = function (): never {
      throw new RangeError('Simulated Hermes CFDateFormatter RangeError');
    };
    Reflect.set(Intl, 'DateTimeFormat', throwingCtor);
    Reflect.set(Intl, 'NumberFormat', throwingCtor);

    try {
      const d = new Date(2026, 10, 19, 14, 5);
      expect(formatTime('zh-Hant', d)).toBe('14:05');
      expect(formatTime('en', d)).toBe('2:05 PM');
      expect(formatShortDate('zh-Hant', d)).toBe('11/19');
      expect(formatShortDate('en', d)).toBe('Nov 19');
      expect(formatDate('zh-Hant', d)).toBe('2026/11/19');
      expect(formatDate('zh-Hans', d)).toBe('2026/11/19');
      expect(formatDate('en', d)).toBe('Nov 19, 2026');
      expect(formatDateTime('zh-Hant', d)).toBe('2026/11/19 14:05');
      expect(formatDateTime('zh-Hans', d)).toBe('2026/11/19 14:05');
      expect(formatDateTime('en', d)).toBe('Nov 19, 2026, 2:05 PM');

      expect(formatNumber('en', 12345)).toBe('12,345');
      expect(formatBytes('zh-Hans', 1_530_000)).toBe('1.53 MB');
      expect(formatBytes('en', 1_500_000)).toBe('1.5 MB');
      expect(formatWhen('zh-Hant', 'not-a-date', now)).toBe('');
    } finally {
      Reflect.set(Intl, 'DateTimeFormat', origDTF);
      Reflect.set(Intl, 'NumberFormat', origNF);
    }
  });
});
