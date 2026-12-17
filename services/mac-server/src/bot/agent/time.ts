/**
 * Calendar days in the author's time zone (QC-285). The model names a range
 * (「this_week」); the dates are worked out here, never by the model.
 */

export interface Range {
  start: string;
  /** Not included. */
  end: string;
}

interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}
const DAY = 86_400_000;

/** What a clock in `zone` shows at `ms`. */
export function wallAt(ms: number, zone: string): Wall {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(ms);
  const of = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: of('year'),
    month: of('month'),
    day: of('day'),
    hour: of('hour'),
    minute: of('minute'),
  };
}

const asUtc = (w: Wall): number => Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);

/** The moment a clock in `zone` shows `wall`; the later one of a time that a DST change skips. */
export function momentOf(wall: Wall, zone: string): number {
  const wanted = asUtc(wall);
  let at = wanted;
  for (let n = 0; n < 3; n += 1) {
    const off = asUtc(wallAt(at, zone)) - wanted;
    if (off === 0) break;
    at -= off;
  }
  return at;
}

/** Midnight that starts the day `add` days after `day` (year, month and day). */
function midnight(day: Pick<Wall, 'year' | 'month' | 'day'>, zone: string, add = 0): number {
  const d = new Date(Date.UTC(day.year, day.month - 1, day.day) + add * DAY);
  return momentOf(
    {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: 0,
      minute: 0,
    },
    zone,
  );
}

const two = (n: number): string => String(n).padStart(2, '0');
/** `2026-12-17` in `zone`. */
export function dayOf(ms: number, zone: string): string {
  const w = wallAt(ms, zone);
  return `${String(w.year)}-${two(w.month)}-${two(w.day)}`;
}
/** `2026-12-17 20:05` in `zone`. */
export function clockOf(ms: number, zone: string): string {
  const w = wallAt(ms, zone);
  return `${dayOf(ms, zone)} ${two(w.hour)}:${two(w.minute)}`;
}
/** 0 is Sunday. */
export function weekdayOf(ms: number, zone: string): number {
  const w = wallAt(ms, zone);
  return new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay();
}
/** Monday of the week, as a day. */
export function weekOf(ms: number, zone: string): string {
  return dayOf(midnight(wallAt(ms, zone), zone, -((weekdayOf(ms, zone) + 6) % 7)), zone);
}

export const RANGE_HELP =
  'today、yesterday、this_week、last_week（週一開始）、this_month、last_month、this_year、last_year、last_N_days（含今天，例如 last_7_days）、2026-12-16（一天）、2026-12（一個月）、2026-12-01..2026-12-15（含頭尾）、..2026-10-15（到那天為止）、2026-10-15..（那天起）';
const EVER = { start: '0001-01-01T00:00:00.000Z', end: '9999-12-31T00:00:00.000Z' };

function parseDay(text: string): Pick<Wall, 'year' | 'month' | 'day'> | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? { year, month, day } : null;
}

/** The range a name or dates stand for, or null when it is neither. */
export function rangeOf(name: string, zone: string, now: number): Range | null {
  const today = wallAt(now, zone);
  const span = (from: number, to: number): Range => ({
    start: new Date(from).toISOString(),
    end: new Date(to).toISOString(),
  });
  const month = (year: number, n: number): Range => {
    const first = (add: number): number => {
      const d = new Date(Date.UTC(year, n - 1 + add, 1));
      return midnight({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: 1 }, zone);
    };
    return span(first(0), first(1));
  };
  const days = (from: number, to: number): Range =>
    span(midnight(today, zone, from), midnight(today, zone, to));
  const monday = -((weekdayOf(now, zone) + 6) % 7);
  const year = (n: number): Range =>
    span(
      midnight({ year: n, month: 1, day: 1 }, zone),
      midnight({ year: n + 1, month: 1, day: 1 }, zone),
    );
  switch (name) {
    case 'today':
      return days(0, 1);
    case 'yesterday':
      return days(-1, 0);
    case 'this_week':
      return days(monday, monday + 7);
    case 'last_week':
      return days(monday - 7, monday);
    case 'this_month':
      return month(today.year, today.month);
    case 'last_month':
      return month(today.year, today.month - 1);
    case 'this_year':
      return year(today.year);
    case 'last_year':
      return year(today.year - 1);
  }
  const last = /^last_(\d{1,4})_days$/u.exec(name);
  if (last) {
    const n = Number(last[1]);
    return n > 0 ? days(1 - n, 1) : null;
  }
  const whole = /^(\d{4})-(0[1-9]|1[0-2])$/u.exec(name);
  if (whole) return month(Number(whole[1]), Number(whole[2]));
  const [from = '', to = from, more] = name.split('..');
  const a = parseDay(from);
  const b = parseDay(to);
  if (more !== undefined || (!a && !b) || (!a && from !== '') || (!b && to !== '')) return null;
  const range = {
    start: a ? new Date(midnight(a, zone)).toISOString() : EVER.start,
    end: b ? new Date(midnight(b, zone, 1)).toISOString() : EVER.end,
  };
  return range.start < range.end ? range : null;
}
