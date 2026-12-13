import { describe, it, expect } from 'vitest';
import { LocalSchedule } from './schedule.js';

describe('local calendar', () => {
  const la = new LocalSchedule('America/Los_Angeles');
  it('skips missing minutes and never repeats a fall-back occurrence', () => {
    expect(la.next({ kind: 'daily', time: '02:30' }, Date.parse('2026-03-08T08:00:00Z'))).toBe(
      '2026-03-08T10:00:00.000Z',
    );
    const daily = { kind: 'daily', time: '01:30' } as const;
    expect(la.next(daily, Date.parse('2026-11-01T07:00:00Z'))).toBe('2026-11-01T08:30:00.000Z');
    expect(la.next(daily, Date.parse('2026-11-01T08:30:00Z'))).toBe('2026-11-02T09:30:00.000Z');
    expect(
      la.quietUntil({ start: '22:00', end: '01:45' }, Date.parse('2026-11-01T09:15:00Z')),
    ).toBe('2026-11-01T09:45:00.000Z');
  });
  it('uses local weekdays even when the UTC date differs', () => {
    const zone = new LocalSchedule('Asia/Kathmandu');
    const monday = { kind: 'weekly' as const, time: '00:05', weekdays: [1] };
    expect(zone.next(monday, Date.parse('2026-12-13T18:00:00Z'))).toBe('2026-12-13T18:20:00.000Z');
    expect(zone.next(monday, Date.parse('2026-12-13T18:20:00Z'))).toBe('2026-12-20T18:20:00.000Z');
    expect(
      zone.quietUntil({ start: '00:00', end: '00:30' }, Date.parse('2026-12-13T18:45:00Z')),
    ).toBeNull();
  });
});
