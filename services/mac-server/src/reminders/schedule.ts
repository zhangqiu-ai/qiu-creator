import type { ReminderRule, ReminderTrigger } from '@qiu-creator/contracts';

const minute = 60_000;
const day = 1440 * minute;

function dateKey(wall: number) {
  return new Date(wall).toISOString().slice(0, 10);
}

/** Wall times are represented on a UTC calendar solely for calendar arithmetic. */
export class LocalSchedule {
  private readonly format: Intl.DateTimeFormat;
  constructor(zone: string) {
    this.format = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }
  private wall(epoch: number) {
    const p = Object.fromEntries(
      this.format.formatToParts(epoch).map(({ type, value }) => [type, value]),
    );
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  }
  date(epoch: number) {
    return dateKey(this.wall(epoch));
  }
  /** First occurrence in an overlap, first available minute in a spring gap. */
  private resolve(wall: number) {
    const offsets = [wall - day, wall, wall + day].map((t) => this.wall(t) - t);
    const candidates = [...new Set(offsets)].map((offset) => wall - offset).sort((a, b) => a - b);
    for (const t of candidates) if (this.wall(t) === wall) return t;
    const before = candidates.findLast((t) => this.wall(t) < wall);
    const after = candidates.find((t) => this.wall(t) > wall);
    if (before === undefined || after === undefined) throw new Error('unresolvable wall time');
    let lo = before,
      hi = after;
    while (hi - lo > minute) {
      const mid = lo + Math.floor((hi - lo) / minute / 2) * minute;
      if (this.wall(mid) < wall) lo = mid;
      else hi = mid;
    }
    return hi;
  }
  dayStart(epoch: number) {
    return this.resolve(Date.parse(this.date(epoch) + 'T00:00:00Z'));
  }
  resolveWallTime(date: string, hhmm: string, seconds = 0) {
    return this.resolve(Date.parse(`${date}T${hhmm}:00Z`)) + seconds * 1000;
  }
  next(trigger: ReminderTrigger, from: number, inclusive = false): string | null {
    if (trigger.kind === 'event') return null;
    if (trigger.kind === 'once') return inclusive ? new Date(trigger.at).toISOString() : null;
    const today = Date.parse(this.date(from) + 'T' + trigger.time + ':00Z');
    for (let i = 0; i <= 8; i++) {
      const wall = today + i * day;
      if (trigger.kind === 'weekly' && !trigger.weekdays.includes(new Date(wall).getUTCDay()))
        continue;
      const t = this.resolve(wall);
      if (t > from || (inclusive && t === from)) return new Date(t).toISOString();
    }
    throw new Error('invalid weekly schedule');
  }
  quietUntil(quiet: ReminderRule['quiet'], now: number): string | null {
    if (!quiet) return null;
    const wall = this.wall(now);
    const time = new Date(wall).toISOString().slice(11, 16);
    const { start, end } = quiet;
    const overnight = start > end;
    if (!(overnight ? time >= start || time < end : time >= start && time < end)) return null;
    const endWall =
      Date.parse(dateKey(wall) + 'T' + end + ':00Z') + (overnight && time >= start ? day : 0);
    const resolved = this.resolve(endWall);
    // During the second pass through a repeated hour the first end may have elapsed.
    return new Date(
      resolved > now ? resolved : now - (now % minute) + endWall - wall,
    ).toISOString();
  }
}
