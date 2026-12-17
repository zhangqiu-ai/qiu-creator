import { isDeepStrictEqual } from 'node:util';
import {
  ReminderActionSchema,
  type BotTask,
  type ReminderGoal,
  type ReminderRule,
  type ReminderState,
} from '@qiu-creator/contracts';
import { sha256Hex } from '@qiu-creator/domain';
import { foldForSearch } from '@qiu-creator/domain/search';
import { z } from 'zod';
import type { Principal } from '../auth/token-service.js';
import { ServiceError } from '../errors.js';
import { LocalSchedule } from '../reminders/schedule.js';
import type { ReminderService } from '../reminders/service.js';

export type Lang = 'zh-Hant' | 'zh-Hans' | 'en';

const inputSchema = z.object({
  action: z.enum([
    'reminder_create',
    'reminder_list',
    'reminder_update',
    'reminder_cancel',
    'reminder_resume',
  ]),
  title: z.string().trim(),
  query: z.string().trim(),
  frequency: z.string().trim(),
  time: z.string().trim(),
  weekdays: z.array(z.number()),
  channels: z.array(z.string()),
  timezone: z.string().trim(),
  condition: z.string().trim(),
});
export type ReminderInput = z.infer<typeof inputSchema>;

export interface ReminderPending {
  input: ReminderInput;
  timezone: string;
  digest: string;
}

export interface ReminderTurnContext {
  rawText?: string;
  history?: ReadonlyArray<Pick<BotTask, 'text' | 'reply'>>;
  now?: number;
}

type Config = Pick<
  ReminderRule,
  'trigger' | 'timezone' | 'condition' | 'channels' | 'cooldown_minutes' | 'quiet'
>;
interface Target {
  goal: ReminderGoal;
  rule: ReminderRule;
}
interface Change {
  title: string;
  target?: Target;
  replacement?: Config;
}

function translate(lang: Lang) {
  return (hant: string, hans: string, en: string) =>
    lang === 'en' ? en : lang === 'zh-Hans' ? hans : hant;
}

function config({
  trigger,
  timezone,
  condition,
  channels,
  cooldown_minutes,
  quiet,
}: Config): Config {
  return { trigger, timezone, condition, channels, cooldown_minutes, quiet };
}

function isValidIanaZone(timezone: string): boolean {
  if (!/^(?:UTC|GMT|[A-Za-z_]+\/[\w+./-]+)$/u.test(timezone) || timezone.length > 100) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function localWallParts(epochMs: number, timezone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(epochMs)
      .map(({ type, value }) => [type, value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    month: parts.month ?? '01',
    day: parts.day ?? '01',
    hour: Number(parts.hour ?? '0'),
    minute: Number(parts.minute ?? '0'),
    second: parts.second ?? '00',
    hhmm: `${parts.hour}:${parts.minute}`,
  };
}

const SPOKEN_TIMEZONE_PATTERNS: ReadonlyArray<{ pattern: RegExp; zone: string }> = [
  { pattern: /北京[時时][間间]|中國標準[時时][間间]|中国标准[时時][间間]/u, zone: 'Asia/Shanghai' },
  { pattern: /上海[時时][間间]/u, zone: 'Asia/Shanghai' },
  { pattern: /臺北[時时][間间]|台北[時时][間间]/u, zone: 'Asia/Taipei' },
];

function detectSpokenTimezone(text: string): string | null {
  for (const entry of SPOKEN_TIMEZONE_PATTERNS) {
    if (entry.pattern.test(text)) return entry.zone;
  }
  return null;
}

function normalizeTimezoneAlias(tz: string): string {
  const trimmed = tz.trim();
  if (!trimmed) return '';
  if (isValidIanaZone(trimmed)) return trimmed;
  return detectSpokenTimezone(trimmed) ?? trimmed;
}

function hasExplicitOffsetOrForeignZone(text: string): boolean {
  if (!text) return false;
  return (
    /(?:\b(?:UTC|GMT|PST|PDT|EST|EDT|MST|MDT|CET|CEST|JST|KST|BST|IST)\b|[+-]\d{2}:\d{2}|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z\b)/iu.test(
      text,
    ) ||
    /(?:美西|美東|美东|太平洋[時时][間间]|東部[時时][間间]|东部[时時][间間]|紐約[時时][間间]|纽约[时時][间間]|洛杉磯[時时][間间]|洛杉矶[时時][间間]|東京[時时][間间]|东京[时時][间間]|倫敦[時时][間间]|伦敦[时時][间間])/u.test(
      text,
    )
  );
}

function hasExplicitCalendarDate(text: string): boolean {
  return (
    /\d{4}[-/年]\d{1,2}[-/月]\d{1,2}/u.test(text) ||
    /\d{1,2}\s*月\s*\d{1,2}\s*[日號号]?/u.test(text) ||
    /(?:^|[^\d])\d{1,2}\/\d{1,2}(?!\d)/u.test(text) ||
    // 「周五下午四點」, 「15 號」, 「大後天」: a day that the clock alone does not tell.
    /(?:周|週|星期|礼拜|禮拜)[一二三四五六日天末]/u.test(text) ||
    /(?:\d{1,2}|[一二三]?十[一二三四五六七八九]?|[一二三四五六七八九])\s*[號号]/u.test(text) ||
    /大[後后]天|月底|天之?[後后]/u.test(text) ||
    /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/iu.test(text) ||
    /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b/iu.test(text)
  );
}

const ISO_DATETIME_RE =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/u;

function zoneOffsetAt(epochMs: number, timezone: string): string | undefined {
  const offset = new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    timeZoneName: 'longOffset',
  })
    .formatToParts(epochMs)
    .find((p) => p.type === 'timeZoneName')?.value;
  return offset === 'GMT' ? '+00:00' : offset?.slice(3);
}

function reanchorWallTimeToZone(
  date: string,
  hhmm: string,
  seconds: string,
  zone: string,
): string | null {
  try {
    const schedule = new LocalSchedule(zone);
    const epochMs = schedule.resolveWallTime(date, hhmm, Number(seconds || '0'));
    return formatIsoWithZoneOffset(epochMs, zone);
  } catch {
    return null;
  }
}

function formatIsoWithZoneOffset(epochMs: number, timezone: string): string {
  const p = localWallParts(epochMs, timezone);
  const offset = zoneOffsetAt(epochMs, timezone) ?? 'Z';
  return `${p.date}T${p.hhmm}:${p.second}${offset}`;
}

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  兩: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function parseChineseNumber(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+$/u.test(s)) return Number(s);
  if (s === '十') return 10;
  if (s.includes('十')) {
    const [tensPart, onesPart] = s.split('十');
    const tens = tensPart ? (CN_DIGITS[tensPart] ?? -1) : 1;
    const ones = onesPart ? (CN_DIGITS[onesPart] ?? -1) : 0;
    if (tens < 0 || ones < 0) return null;
    return tens * 10 + ones;
  }
  if (s.length === 2 && (s.startsWith('零') || s.startsWith('〇')) && s[1] && s[1] in CN_DIGITS) {
    return CN_DIGITS[s[1]] ?? null;
  }
  if (s.length === 1 && s in CN_DIGITS) {
    return CN_DIGITS[s] ?? null;
  }
  return null;
}

function parseRelativeOffsetMs(text: string): number | null {
  if (/(?:一個半|一个半)\s*(?:小時|小时)\s*(?:後|后|內|内|之後|之后)/u.test(text)) {
    return 90 * 60_000;
  }
  if (
    /(?:半\s*(?:個|个)?\s*(?:小時|小时)\s*(?:後|后|內|内|之後|之后)|(?:in\s+)?half\s+an\s+hour(?:\s+(?:later|from\s+now))?)/iu.test(
      text,
    )
  ) {
    return 30 * 60_000;
  }
  const zhMatch =
    /(\d+|[一二兩两三四五六七八九十]{1,3})\s*(?:個|个)?\s*(分鐘|分钟|小時|小时)\s*(?:後|后|內|内|之後|之后)/u.exec(
      text,
    );
  if (zhMatch) {
    const count = parseChineseNumber(zhMatch[1] ?? '');
    if (count && count > 0) {
      const unit = /小/u.test(zhMatch[2] ?? '') ? 3_600_000 : 60_000;
      return count * unit;
    }
  }
  const enMatch =
    /(?:\bin\s+(\d+)\s*(minutes?|mins?|hours?|hrs?)\b|(\d+)\s*(minutes?|mins?|hours?|hrs?)\s+(?:later|from\s+now)\b)/iu.exec(
      text,
    );
  if (enMatch) {
    const count = Number(enMatch[1] ?? enMatch[3] ?? '0');
    const unitWord = enMatch[2] ?? enMatch[4] ?? '';
    if (count > 0) {
      const unit = /h/iu.test(unitWord) ? 3_600_000 : 60_000;
      return count * unit;
    }
  }
  return null;
}

interface ParsedClock {
  hour: number;
  minute: number;
  period: 'morning' | 'noon' | 'evening' | 'none';
  zeroPaddedHour: boolean;
  dayOffset: number | null;
}

function detectDayOffset(text: string): {
  offset: number | null;
  impliedPeriod: ParsedClock['period'];
} {
  if (/後天|后天/u.test(text)) return { offset: 2, impliedPeriod: 'none' };
  if (/明早|明晨/u.test(text)) return { offset: 1, impliedPeriod: 'morning' };
  if (/明晚/u.test(text)) return { offset: 1, impliedPeriod: 'evening' };
  if (/明天|明日|\btomorrow\b/iu.test(text)) return { offset: 1, impliedPeriod: 'none' };
  if (/今晚|\btonight\b/iu.test(text)) return { offset: 0, impliedPeriod: 'evening' };
  if (/今天|今日|\btoday\b/iu.test(text)) return { offset: 0, impliedPeriod: 'none' };
  return { offset: null, impliedPeriod: 'none' };
}

function detectPeriod(text: string, fallback: ParsedClock['period']): ParsedClock['period'] {
  if (
    /凌晨|早上|上午|清晨|明早|明晨/u.test(text) ||
    /\b\d{1,2}(?::\d{2})?\s*a\.?m\.?\b/iu.test(text)
  ) {
    return 'morning';
  }
  if (
    /下午|傍晚|晚上|今晚|明晚|夜裡|夜里|夜間|夜间/u.test(text) ||
    /\b\d{1,2}(?::\d{2})?\s*p\.?m\.?\b/iu.test(text)
  ) {
    return 'evening';
  }
  if (/中午/u.test(text)) return 'noon';
  return fallback;
}

export function parseSpokenClock(text: string): ParsedClock | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  // Do not reinterpret full ISO timestamps or dates like 2027-01-03T17:00:00+08:00.
  if (/\d{4}-\d{2}-\d{2}/u.test(trimmed)) return null;

  const { offset: dayOffset, impliedPeriod } = detectDayOffset(trimmed);
  const period = detectPeriod(trimmed, impliedPeriod);

  // Match colon format: e.g. "7:23", "08:00", "晚上 8:30", "8:00 pm"
  const colon = /(?:^|[^\d:])(\d{1,2})[:：](\d{2})(?:\s*(?:a\.?m\.?|p\.?m\.?))?(?!\d)/iu.exec(
    trimmed,
  );
  if (colon) {
    const rawHour = colon[1] ?? '';
    const hour = Number(rawHour);
    const minute = Number(colon[2] ?? '0');
    if (hour > 23 || minute > 59) return null;
    return {
      hour,
      minute,
      period,
      zeroPaddedHour: rawHour.length === 2 && rawHour.startsWith('0'),
      dayOffset,
    };
  }

  // Match Chinese spoken format: e.g. "晚上8点", "9点半", "7点23分", "八點一刻"
  const zh =
    /([零〇一二兩两三四五六七八九十\d]{1,3})\s*[點点時时](?:\s*(半|一刻|三刻|[零〇一二兩两三四五六七八九十\d]{1,3})\s*分?)?/u.exec(
      trimmed,
    );
  if (zh) {
    const rawHour = zh[1] ?? '';
    const hour = parseChineseNumber(rawHour);
    if (hour === null || hour < 0 || hour > 23) return null;
    const minToken = zh[2] ?? '';
    let minute = 0;
    if (minToken === '半') minute = 30;
    else if (minToken === '一刻') minute = 15;
    else if (minToken === '三刻') minute = 45;
    else if (minToken) {
      const parsedMin = parseChineseNumber(minToken);
      if (parsedMin === null || parsedMin < 0 || parsedMin > 59) return null;
      minute = parsedMin;
    }
    return {
      hour,
      minute,
      period,
      zeroPaddedHour: /^\d{2}$/u.test(rawHour) && rawHour.startsWith('0'),
      dayOffset,
    };
  }

  // Match English hour with am/pm: e.g. "8 pm", "9am"
  const en = /\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(trimmed);
  if (en) {
    const hour = Number(en[1] ?? '0');
    if (hour < 0 || hour > 23) return null;
    const enPeriod = /p/iu.test(en[2] ?? '') ? 'evening' : 'morning';
    return {
      hour,
      minute: 0,
      period: enPeriod,
      zeroPaddedHour: false,
      dayOffset,
    };
  }

  return null;
}

export function parseMinuteOnlyClock(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/\d{4}-\d{2}-\d{2}/u.test(trimmed)) return null;
  if (parseRelativeOffsetMs(trimmed) !== null) return null;
  if (parseSpokenClock(trimmed) !== null) return null;

  const colonMinute = /^:(\d{2})$/u.exec(trimmed);
  if (colonMinute) {
    const minute = Number(colonMinute[1]);
    return minute >= 0 && minute <= 59 ? minute : null;
  }

  const zhMinute =
    /(?:^|[^\d:：點点時时])([零〇一二兩两三四五六七八九十\d]{1,3})\s*分(?!\s*(?:鐘|钟)?\s*(?:後|后|內|内|之後|之后))/u.exec(
      trimmed,
    );
  if (zhMinute?.[1]) {
    const minute = parseChineseNumber(zhMinute[1]);
    if (minute !== null && minute >= 0 && minute <= 59) return minute;
  }

  return null;
}

function to24Hour(
  clock: ParsedClock,
  localNow: { hour: number; minute: number },
  isOneOffToday: boolean,
): { hour: number; minute: number } {
  let { hour } = clock;
  const { minute, period, zeroPaddedHour } = clock;
  if (period === 'evening') {
    if (hour >= 1 && hour <= 11) hour += 12;
  } else if (period === 'morning') {
    if (hour === 12) hour = 0;
  } else if (period === 'noon') {
    if (hour >= 1 && hour <= 3) hour += 12;
  } else if (!zeroPaddedHour && hour >= 1 && hour <= 11) {
    const nowMinutes = localNow.hour * 60 + localNow.minute;
    const amMinutes = hour * 60 + minute;
    const pmMinutes = (hour + 12) * 60 + minute;
    if (localNow.hour >= 12) {
      hour += 12;
    } else if (isOneOffToday && amMinutes <= nowMinutes && pmMinutes > nowMinutes) {
      hour += 12;
    }
  }
  return { hour, minute };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function extractTitleFromReminderPrompt(text: string): string {
  const zh = /(?:提醒我|叫我|通知我)\s*(.+?)$/u.exec(text.trim());
  if (zh?.[1]) {
    return zh[1].replace(/[。！？.!?，,\s]+$/u, '').trim();
  }
  const en = /\bremind\s+me\s+to\s+(.+?)$/iu.exec(text.trim());
  if (en?.[1]) {
    return en[1].replace(/[.!?\s]+$/u, '').trim();
  }
  return '';
}

function detectSpokenFrequency(text: string): string {
  if (/每天|每日|\bevery\s+day\b|\bdaily\b/iu.test(text)) return 'daily';
  if (/每[週周]|\bevery\s+week\b|\bweekly\b/iu.test(text)) return 'weekly';
  return '';
}

export function isTimeFollowUpQuestion(reply: string): boolean {
  return /(?:幾點提醒|几点提醒|什麼時候提醒|什么时候提醒|提醒日期和[時时][間间]|What time.*remind|When should I remind|When would you like the one-time reminder)/iu.test(
    reply,
  );
}

export function isFollowUpModifyIntent(text: string): boolean {
  return /(?:改成|改到|改为|改為|换到|換到|换成|換成|调成|調成|调到|調到|改一下|改时间|改時間|\b(?:change|move|reschedule|update)\b(?:\s+it)?\s+(?:to|for)\b)/iu.test(
    text.trim(),
  );
}

export function resolveSpokenReminderInput(
  rawInput: ReminderInput,
  defaultTimezone: string,
  context?: ReminderTurnContext,
): ReminderInput {
  const input = {
    ...rawInput,
    weekdays: [...rawInput.weekdays],
    channels: [...rawInput.channels],
  };
  const nowMs = context?.now ?? Date.now();
  const rawText = context?.rawText?.trim() ?? '';

  if (input.timezone) {
    input.timezone = normalizeTimezoneAlias(input.timezone);
  }
  if (!input.timezone && rawText) {
    const spokenZone = detectSpokenTimezone(rawText);
    if (spokenZone) input.timezone = spokenZone;
  }

  // If the planner picked reminder_create without a title for a modification like "改成晚上7点23",
  // treat it as reminder_update against the most recent active reminder.
  if (
    input.action === 'reminder_create' &&
    !input.title &&
    rawText &&
    isFollowUpModifyIntent(rawText)
  ) {
    input.action = 'reminder_update';
  }

  // Recover title & frequency from the immediately preceding clarification turn if omitted.
  if (
    input.action === 'reminder_create' &&
    (!input.title || !input.frequency) &&
    context?.history?.length
  ) {
    for (let i = context.history.length - 1; i >= 0; i--) {
      const turn = context.history[i];
      if (!turn) continue;
      if (isTimeFollowUpQuestion(turn.reply)) {
        if (!input.frequency) {
          const prevFreq = detectSpokenFrequency(turn.text);
          if (prevFreq) input.frequency = prevFreq;
        }
        if (!input.title) {
          const prevTitle = extractTitleFromReminderPrompt(turn.text);
          if (prevTitle) input.title = prevTitle;
        }
        break;
      }
    }
  }

  if (input.action === 'reminder_create' && !input.frequency && rawText) {
    const detected = detectSpokenFrequency(rawText);
    if (detected) input.frequency = detected;
  }

  if (input.action !== 'reminder_create' && input.action !== 'reminder_update') {
    return input;
  }

  const zone = input.timezone || defaultTimezone;
  if (!isValidIanaZone(zone)) return input;

  // 1. Relative offset ("半小时后", "15分钟后", "in 30 minutes")
  const offsetMs =
    parseRelativeOffsetMs(input.time) ?? (rawText ? parseRelativeOffsetMs(rawText) : null);
  if (offsetMs !== null) {
    input.frequency = 'once';
    input.time = formatIsoWithZoneOffset(nowMs + offsetMs, zone);
    return input;
  }

  const rawClock = rawText ? parseSpokenClock(rawText) : null;

  // Handle ISO timestamps for `once`:
  // - Without rawText (direct/structured call) or with an explicit foreign offset/zone in rawText,
  //   keep input.time as-is so strict validation applies.
  // - With natural-language rawText and no explicit calendar date, fall through to spoken clock
  //   resolution so LLM offset mistakes (e.g. -08:00 or Z for Asia/Shanghai) are reconciled cleanly.
  // - With an explicit calendar date (or no spoken clock in rawText), re-anchor mismatched or
  //   missing wall-clock offsets into the user's target timezone.
  const isoMatch = input.frequency === 'once' ? ISO_DATETIME_RE.exec(input.time) : null;
  if (isoMatch) {
    if (!rawText || hasExplicitOffsetOrForeignZone(rawText)) {
      return input;
    }
    if (!rawClock || hasExplicitCalendarDate(rawText)) {
      const [, isoDate = '', isoHhmm = '', isoSec = '00', isoOffset] = isoMatch;
      const parsedMs = isoOffset ? Date.parse(input.time) : Number.NaN;
      if (!isoOffset) {
        const reanchored = reanchorWallTimeToZone(isoDate, isoHhmm, isoSec, zone);
        if (reanchored) input.time = reanchored;
      } else if (isoOffset === 'Z' && !Number.isNaN(parsedMs)) {
        const localNowForIso = localWallParts(nowMs, zone);
        const convertedHhmm = localWallParts(parsedMs, zone).hhmm;
        const expectedHhmm = rawClock
          ? (() => {
              const r = to24Hour(rawClock, localNowForIso, false);
              return `${pad2(r.hour)}:${pad2(r.minute)}`;
            })()
          : null;
        const wallClockMatchesUser =
          expectedHhmm !== null
            ? convertedHhmm !== expectedHhmm && isoHhmm === expectedHhmm
            : zoneOffsetAt(parsedMs, zone) !== '+00:00' && rawText.includes(isoHhmm);
        if (wallClockMatchesUser) {
          const reanchored = reanchorWallTimeToZone(isoDate, isoHhmm, isoSec, zone);
          if (reanchored) input.time = reanchored;
        }
      } else if (!Number.isNaN(parsedMs) && zoneOffsetAt(parsedMs, zone) !== isoOffset) {
        const reanchored = reanchorWallTimeToZone(isoDate, isoHhmm, isoSec, zone);
        if (reanchored) input.time = reanchored;
      }
      return input;
    }
  }

  // If input.time is an explicitly invalid HH:mm like "24:00" and there's no rawText override, keep it so validation rejects it.
  const inputClock = parseSpokenClock(input.time);
  const clock = rawClock ?? inputClock;
  if (!clock) return input;

  // Preserve period/padding cues from rawText even if the planner normalized input.time to "07:23".
  const mergedClock: ParsedClock =
    rawClock && inputClock
      ? {
          hour:
            inputClock.hour < 12 && rawClock.hour === inputClock.hour
              ? rawClock.hour
              : inputClock.hour,
          minute: inputClock.minute,
          period: rawClock.period !== 'none' ? rawClock.period : inputClock.period,
          zeroPaddedHour: rawClock.zeroPaddedHour,
          dayOffset: rawClock.dayOffset ?? inputClock.dayOffset,
        }
      : clock;

  const localNow = localWallParts(nowMs, zone);
  const isRecurring = input.frequency === 'daily' || input.frequency === 'weekly';
  const wantsOneOff =
    !isRecurring &&
    (input.frequency === 'once' ||
      mergedClock.dayOffset !== null ||
      (input.action === 'reminder_create' && input.frequency === '' && rawText !== ''));

  const resolved24 = to24Hour(
    mergedClock,
    localNow,
    wantsOneOff && (mergedClock.dayOffset === null || mergedClock.dayOffset === 0),
  );
  const hhmm = `${pad2(resolved24.hour)}:${pad2(resolved24.minute)}`;

  if (wantsOneOff) {
    const schedule = new LocalSchedule(zone);
    let targetIso: string | null;
    if (mergedClock.dayOffset !== null && mergedClock.dayOffset > 0) {
      let cursor = schedule.dayStart(nowMs);
      for (let d = 0; d < mergedClock.dayOffset; d++) {
        cursor = schedule.dayStart(cursor + 36 * 3_600_000);
      }
      targetIso = schedule.next({ kind: 'daily', time: hhmm }, cursor, true);
    } else if (mergedClock.dayOffset === 0) {
      targetIso = schedule.next({ kind: 'daily', time: hhmm }, schedule.dayStart(nowMs), true);
    } else {
      targetIso = schedule.next({ kind: 'daily', time: hhmm }, nowMs, false);
    }
    if (targetIso) {
      input.frequency = 'once';
      input.time = formatIsoWithZoneOffset(Date.parse(targetIso), zone);
    }
    return input;
  }

  input.time = hhmm;
  return input;
}

function naturalScheduleText(rule: Config, lang: Lang, nowMs = Date.now()): string {
  const t = translate(lang);
  const { trigger, timezone } = rule;
  const days = t(
    '週日 週一 週二 週三 週四 週五 週六',
    '周日 周一 周二 周三 周四 周五 周六',
    'Sun Mon Tue Wed Thu Fri Sat',
  ).split(' ');

  switch (trigger.kind) {
    case 'daily':
      return t(`每天 ${trigger.time}`, `每天 ${trigger.time}`, `every day at ${trigger.time}`);
    case 'weekly': {
      const sep = lang === 'en' ? ', ' : '、';
      const dayList = trigger.weekdays.map((d) => days[d]).join(sep);
      return t(
        `每${dayList} ${trigger.time}`,
        `每${dayList} ${trigger.time}`,
        `every ${dayList} at ${trigger.time}`,
      );
    }
    case 'once': {
      const targetMs = Date.parse(trigger.at);
      const target = localWallParts(targetMs, timezone);
      const today = localWallParts(nowMs, timezone).date;
      const schedule = new LocalSchedule(timezone);
      const tomorrow = localWallParts(
        schedule.dayStart(schedule.dayStart(nowMs) + 36 * 3_600_000),
        timezone,
      ).date;
      if (target.date === today) {
        return t(`今天 ${target.hhmm}`, `今天 ${target.hhmm}`, `today at ${target.hhmm}`);
      }
      if (target.date === tomorrow) {
        return t(`明天 ${target.hhmm}`, `明天 ${target.hhmm}`, `tomorrow at ${target.hhmm}`);
      }
      return t(
        `${target.month}月${target.day}日 ${target.hhmm}`,
        `${target.month}月${target.day}日 ${target.hhmm}`,
        `${target.date} at ${target.hhmm}`,
      );
    }
    case 'event':
      return {
        published: t('作品標記發布時', '作品标记发布时', 'when a work is marked published'),
        work_updated: t('作品更新時', '作品更新时', 'when a work is updated'),
        task_finished: t('任務結束時', '任务结束时', 'when a task finishes'),
      }[trigger.event];
  }
}

function conditionNote(condition: Config['condition'], lang: Lang): string {
  const t = translate(lang);
  if (condition === 'not_published_today') {
    return t(
      '（僅在當天尚未發布時提醒）',
      '（仅在当天尚未发布时提醒）',
      ' (only if nothing was published that day)',
    );
  }
  return '';
}

/** 「每天 20:00」, with its condition. */
export function describeReminder(rule: Config, lang: Lang, nowMs = Date.now()): string {
  return naturalScheduleText(rule, lang, nowMs) + conditionNote(rule.condition, lang);
}

function expired(rule: Config, nowMs = Date.now()) {
  return rule.trigger.kind === 'once' && Date.parse(rule.trigger.at) <= nowMs;
}

function resolveMinuteOnlyForTarget(
  minute: number,
  timezone: string,
  nowMs: number,
  kind: 'daily' | 'weekly' | 'once',
  old?: ReminderRule,
): string | null {
  const prev = old?.trigger;
  if (kind === 'daily' || kind === 'weekly') {
    const baseHour =
      prev && 'time' in prev
        ? Number(prev.time.slice(0, 2))
        : prev?.kind === 'once'
          ? localWallParts(Date.parse(prev.at), timezone).hour
          : localWallParts(nowMs, timezone).hour;
    return `${pad2(baseHour)}:${pad2(minute)}`;
  }

  const schedule = new LocalSchedule(timezone);
  const localNow = localWallParts(nowMs, timezone);

  // Anchor to the active reminder's hour first if still in the future.
  let anchorDate: string | null = null;
  let anchorHour: number | null = null;
  if (prev?.kind === 'once') {
    const prevParts = localWallParts(Date.parse(prev.at), timezone);
    anchorDate = prevParts.date;
    anchorHour = prevParts.hour;
  } else if (prev && 'time' in prev) {
    anchorDate = localNow.date;
    anchorHour = Number(prev.time.slice(0, 2));
  }

  if (anchorDate !== null && anchorHour !== null) {
    const anchoredMs = schedule.resolveWallTime(
      anchorDate,
      `${pad2(anchorHour)}:${pad2(minute)}`,
      0,
    );
    if (anchoredMs > nowMs) {
      return formatIsoWithZoneOffset(anchoredMs, timezone);
    }
  }

  // Fallback: current local hour if minute > nowMinute, otherwise next hour.
  if (minute > localNow.minute) {
    const sameHourMs = schedule.resolveWallTime(
      localNow.date,
      `${pad2(localNow.hour)}:${pad2(minute)}`,
      0,
    );
    if (sameHourMs > nowMs) {
      return formatIsoWithZoneOffset(sameHourMs, timezone);
    }
  }

  const nextHourParts = localWallParts(nowMs + 3_600_000, timezone);
  const nextHourMs = schedule.resolveWallTime(
    nextHourParts.date,
    `${pad2(nextHourParts.hour)}:${pad2(minute)}`,
    0,
  );
  return formatIsoWithZoneOffset(nextHourMs, timezone);
}

function resolveHhmmForOnceTarget(
  hhmm: string,
  timezone: string,
  nowMs: number,
  old?: ReminderRule,
): string | null {
  const schedule = new LocalSchedule(timezone);
  if (old?.trigger.kind === 'once') {
    const prevDate = localWallParts(Date.parse(old.trigger.at), timezone).date;
    const anchoredMs = schedule.resolveWallTime(prevDate, hhmm, 0);
    if (anchoredMs > nowMs) {
      return formatIsoWithZoneOffset(anchoredMs, timezone);
    }
  }
  const nextIso = schedule.next({ kind: 'daily', time: hhmm }, nowMs, false);
  return nextIso ? formatIsoWithZoneOffset(Date.parse(nextIso), timezone) : null;
}

function proposal(
  input: ReminderInput,
  lang: Lang,
  zone: string,
  nowMs: number,
  old?: ReminderRule,
  titleHint?: string,
  rawText?: string,
): Config | string {
  const t = translate(lang);
  const timezone = normalizeTimezoneAlias(input.timezone) || old?.timezone || zone;
  if (!isValidIanaZone(timezone)) {
    return t(
      '請告訴我你所在的時區（例如 Asia/Shanghai 或 Asia/Taipei）。',
      '请告诉我你所在的时区（例如 Asia/Shanghai 或 Asia/Taipei）。',
      'Please let me know your time zone (for example, Asia/Shanghai or America/Los_Angeles).',
    );
  }
  const prev = old?.trigger;
  const kind = input.frequency || prev?.kind;
  const displayName = titleHint ? `「${titleHint}」` : '';
  if (kind !== 'daily' && kind !== 'weekly' && kind !== 'once') {
    if (!kind && !input.time) {
      return t(
        `好呀，想讓我什麼時候提醒你${titleHint || ''}？（例如「每天晚上 8 點」或「今天 19:30」）`,
        `好呀，想让我什么时候提醒你${titleHint || ''}？（比如“每天晚上 8 点”或“今天 19:30”）`,
        `Sure! When would you like me to remind you${titleHint ? ` to ${titleHint}` : ''}? (For example, "every day at 8:00 PM" or "today at 7:30 PM")`,
      );
    }
    return t(
      `這項提醒${displayName}要設為一次、每天還是每週？`,
      `这项提醒${displayName}要设为一次、每天还是每周？`,
      'Should this reminder run once, daily, or weekly?',
    );
  }
  const weekdays = input.weekdays.length
    ? [...input.weekdays].sort((a, b) => a - b)
    : prev?.kind === 'weekly'
      ? prev.weekdays
      : [];
  if ((kind === 'weekly' && !weekdays.length) || (kind !== 'weekly' && input.weekdays.length)) {
    return t(
      '好呀，每週想在哪幾天提醒你？（例如「每週一、週四」）',
      '好呀，每周想在哪几天提醒你？（比如“每周一、周四”）',
      'Which days of the week should I remind you? (For example, "Monday and Thursday")',
    );
  }
  let time = input.time || (prev && 'time' in prev ? prev.time : '');
  let at = input.time || (prev?.kind === 'once' && timezone === old?.timezone ? prev.at : '');

  const trimmedRawText = rawText?.trim() ?? '';
  const minuteOnly =
    old !== undefined
      ? (parseMinuteOnlyClock(input.time) ??
        (trimmedRawText &&
        (!input.time || /^\d{1,2}$/u.test(input.time)) &&
        parseSpokenClock(trimmedRawText) === null
          ? parseMinuteOnlyClock(trimmedRawText)
          : null))
      : null;
  if (minuteOnly !== null) {
    const resolved = resolveMinuteOnlyForTarget(minuteOnly, timezone, nowMs, kind, old);
    if (resolved) {
      if (kind === 'once') at = resolved;
      else time = resolved;
    }
  }

  if (kind === 'once' && old?.trigger.kind === 'once' && /^\d{2}:\d{2}$/u.test(at)) {
    const resolved = resolveHhmmForOnceTarget(at, timezone, nowMs, old);
    if (resolved) at = resolved;
  }

  if (kind === 'once' && at && trimmedRawText && !hasExplicitOffsetOrForeignZone(trimmedRawText)) {
    const isoMatch = ISO_DATETIME_RE.exec(at);
    if (isoMatch) {
      const [, isoDate = '', isoHhmm = '', isoSec = '00', isoOffset] = isoMatch;
      const parsedMs = isoOffset ? Date.parse(at) : Number.NaN;
      if (
        !isoOffset ||
        (isoOffset !== 'Z' &&
          !Number.isNaN(parsedMs) &&
          zoneOffsetAt(parsedMs, timezone) !== isoOffset)
      ) {
        const reanchored = reanchorWallTimeToZone(isoDate, isoHhmm, isoSec, timezone);
        if (reanchored) at = reanchored;
      }
    }
  }

  const trigger =
    kind === 'once' ? { kind, at } : kind === 'weekly' ? { kind, time, weekdays } : { kind, time };
  const channels = input.channels.length ? input.channels : (old?.channels ?? ['mobile', 'mac']);
  const condition = input.condition || old?.condition || 'always';
  if (condition !== 'always' && condition !== 'not_published_today') {
    return t(
      '請選擇每次都提醒，或僅在當天無發布紀錄時提醒。',
      '请选择每次都提醒，或仅在当天无发布记录时提醒。',
      'Choose every time or only when no publication is recorded today.',
    );
  }
  const parsed = ReminderActionSchema.safeParse({
    type: 'create_rule',
    goal_id: old?.goal_id ?? '00000000-0000-4000-8000-000000000000',
    authorized: true,
    trigger,
    timezone,
    condition,
    channels,
    cooldown_minutes: old?.cooldown_minutes ?? 0,
    quiet: old?.quiet ?? null,
  });
  if (!parsed.success || parsed.data.type !== 'create_rule') {
    if (!parsed.success && parsed.error.issues.some((i) => i.path[0] === 'channels')) {
      return t(
        '請選擇提醒到手機、Mac 或兩端同時提醒。',
        '请选择提醒到手机、Mac 或两端同时提醒。',
        'Choose mobile, Mac, or both.',
      );
    }
    if (kind === 'daily' && !time) {
      return t(
        `好呀，想讓我每天幾點提醒你${titleHint || ''}？（例如「晚上 8 點」或「早上 9 點半」）`,
        `好呀，想让我每天几点提醒你${titleHint || ''}？（比如“晚上 8 点”或“早上 9 点半”）`,
        `Sure! What time each day should I remind you${titleHint ? ` to ${titleHint}` : ''}? (For example, "8:00 PM" or "9:30 AM")`,
      );
    }
    if (kind === 'weekly' && !time) {
      return t(
        `好呀，想在幾點提醒你${titleHint || ''}？（例如「晚上 8 點」或「早上 9 點半」）`,
        `好呀，想在几点提醒你${titleHint || ''}？（比如“晚上 8 点”或“早上 9 点半”）`,
        `Sure! What time should I remind you${titleHint ? ` to ${titleHint}` : ''}? (For example, "8:00 PM" or "9:30 AM")`,
      );
    }
    return kind === 'once'
      ? t(
          '請告訴我具體的提醒日期和時間（例如「今天晚上 8 點」或「明早 9 點半」）。',
          '请告诉我具体的提醒日期和时间（比如“今天晚上 8 点”或“明早 9 点半”）。',
          'When would you like the one-time reminder? (For example, "tonight at 8:00 PM" or "tomorrow at 9:30 AM")',
        )
      : t(
          '沒太聽清這個時間，可以換個說法告訴我幾點提醒嗎？（例如「晚上 8 點」或「09:30」）',
          '没太听清这个时间，可以换个说法告诉我几点提醒吗？（比如“晚上 8 点”或“09:30”）',
          'Could you clarify the reminder time? (For example, "8:00 PM" or "09:30")',
        );
  }
  const result = config({ ...parsed.data, quiet: parsed.data.quiet ?? null });
  if (expired(result, nowMs)) {
    return t(
      '這個時間已經過去了，請告訴我一個未來的時間。',
      '这个时间已经过去了，请告诉我一个未来的时间。',
      'That time has already passed. Please choose a future time.',
    );
  }
  if (kind === 'once' && input.time && !at.endsWith('Z')) {
    if (zoneOffsetAt(Date.parse(at), timezone) !== at.slice(-6)) {
      return t(
        '時間偏移量與目前時區不一致，請確認具體時間。',
        '时间偏移量与当前时区不一致，请确认具体时间。',
        'The time offset does not match the time zone. Please clarify the time.',
      );
    }
  }
  return result;
}

function sameConfig(left: Config, right: Config) {
  function normalize(rule: Config) {
    const { trigger, channels } = rule;
    return {
      ...config(rule),
      channels: [...channels].sort(),
      trigger:
        trigger.kind === 'weekly'
          ? { ...trigger, weekdays: [...trigger.weekdays].sort() }
          : trigger.kind === 'once'
            ? { ...trigger, at: Date.parse(trigger.at) }
            : trigger,
    };
  }
  return isDeepStrictEqual(normalize(left), normalize(right));
}

function inferContextualTarget(
  state: ReminderState,
  action: 'reminder_update' | 'reminder_cancel' | 'reminder_resume',
  context?: ReminderTurnContext,
): Target | undefined {
  if (!context) return undefined;
  const activeGoals = new Map(
    state.goals.filter((g) => g.status === 'active').map((g) => [g.id, g]),
  );
  const wantAuthorized = action !== 'reminder_resume';
  const eligibleRules = state.rules.filter(
    (r) => r.authorized === wantAuthorized && activeGoals.has(r.goal_id),
  );
  if (!eligibleRules.length) return undefined;

  if (context.history?.length) {
    for (let i = context.history.length - 1; i >= 0; i--) {
      const turn = context.history[i];
      if (!turn) continue;
      const haystack = foldForSearch(`${turn.reply}\n${turn.text}`);
      if (!haystack) continue;
      for (const rule of eligibleRules) {
        const goal = activeGoals.get(rule.goal_id);
        if (!goal) continue;
        const needle = foldForSearch(goal.title);
        if (needle && haystack.includes(needle)) {
          return { goal, rule };
        }
      }
    }
  }

  const latestRule = eligibleRules[0];
  if (!latestRule) return undefined;
  const latestGoal = activeGoals.get(latestRule.goal_id);
  return latestGoal ? { goal: latestGoal, rule: latestRule } : undefined;
}

function review(
  state: ReminderState,
  input: ReminderInput,
  lang: Lang,
  timezone: string,
  nowMs: number,
  context?: ReminderTurnContext,
): { reply: string; change?: Change } {
  const t = translate(lang);
  const { action } = input;
  const query = foldForSearch(input.query);
  const matches = state.goals.filter((g) => foldForSearch(g.title).includes(query));
  const rulesFor = (goal: ReminderGoal) => state.rules.filter((r) => r.goal_id === goal.id);
  const none = t(
    '還沒有找到這項提醒，請告訴我提醒的名稱。',
    '还没有找到这项提醒，请告诉我提醒的名称。',
    'No matching reminder found. Check the reminder name.',
  );
  const formatGoalLine = (goal: ReminderGoal) => {
    const rules = rulesFor(goal);
    if (!rules.length) {
      return `• ${goal.title} · ${t('尚未設定時間', '尚未设置时间', 'no schedule')}`;
    }
    return rules
      .map((rule) => {
        const schedule =
          naturalScheduleText(rule, lang, nowMs) + conditionNote(rule.condition, lang);
        const stateTag =
          goal.status === 'completed'
            ? t('（已完成）', '（已完成）', ' (completed)')
            : !rule.authorized
              ? t('（已暫停）', '（已暂停）', ' (paused)')
              : rule.trigger.kind === 'once' && !rule.next_at
                ? t('（已結束）', '（已结束）', ' (elapsed)')
                : '';
        return `• ${goal.title} · ${schedule}${stateTag}`;
      })
      .join('\n');
  };

  if (action === 'reminder_list') {
    if (!matches.length) {
      return {
        reply: query
          ? none
          : t('目前還沒有設定任何提醒。', '目前还没有设置任何提醒。', 'No reminders set yet.'),
      };
    }
    const header = t('目前的提醒：', '目前的提醒：', 'Your reminders:');
    return { reply: [header, ...matches.map(formatGoalLine)].join('\n') };
  }

  let target: Target | undefined;
  if (action !== 'reminder_create') {
    if (!query) {
      const inferred = !input.title ? inferContextualTarget(state, action, context) : undefined;
      if (!inferred) {
        return {
          reply: t(
            '你想調整哪一項提醒呀？可以告訴我它的名稱。',
            '你想调整哪一项提醒呀？可以告诉我它的名称。',
            'Which reminder would you like to adjust?',
          ),
        };
      }
      target = inferred;
    } else {
      const exact = matches.filter((g) => foldForSearch(g.title) === query);
      const goals = exact.length ? exact : matches;
      const [goal] = goals;
      if (!goal) return { reply: none };
      const rules = rulesFor(goal);
      const active = rules.filter((r) => r.authorized);
      const candidates = active.length ? active : rules;
      const [rule] = candidates;
      if (goals.length > 1 || candidates.length > 1) {
        return {
          reply: [
            t(
              '找到多項相近的提醒，請告訴我完整名稱：',
              '找到多项相近的提醒，请告诉我完整名称：',
              'Multiple reminders match. Please give the exact name:',
            ),
            ...goals.map(formatGoalLine),
          ].join('\n'),
        };
      }
      if (!rule || goal.status !== 'active') {
        return {
          reply: t(
            '這項提醒已完成或尚未設定時間。',
            '这项提醒已完成或尚未设置时间。',
            'This reminder is already completed or has no schedule.',
          ),
        };
      }
      target = { goal, rule };
    }
    if (action === 'reminder_resume') {
      if (target.rule.authorized) {
        return {
          reply: t(
            `「${target.goal.title}」的提醒目前已經是開啟狀態。`,
            `「${target.goal.title}」的提醒目前已经是开启状态。`,
            `"${target.goal.title}" is already active.`,
          ),
        };
      }
      if (expired(target.rule, nowMs)) {
        return {
          reply: t(
            '這筆單次提醒的時間已經過去了，請直接告訴我新的提醒時間。',
            '这笔单次提醒的时间已经过去了，请直接告诉我新的提醒时间。',
            'This one-time reminder has already passed. Tell me a new future time instead.',
          ),
        };
      }
    } else if (!target.rule.authorized) {
      return {
        reply: t(
          `「${target.goal.title}」的提醒目前已暫停，如需開啟請告訴我恢復提醒。`,
          `「${target.goal.title}」的提醒目前已暂停，如需开启请告诉我恢复提醒。`,
          `"${target.goal.title}" is currently paused. Ask me to resume it first.`,
        ),
      };
    }
  }

  const title = input.title || target?.goal.title || '';
  if (
    !ReminderActionSchema.safeParse({ type: 'create_goal', title }).success ||
    /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(title)
  ) {
    return {
      reply: t(
        '你想讓我提醒你做什麼事呀？',
        '你想让我提醒你做什么事呀？',
        'What should I remind you about?',
      ),
    };
  }

  let replacement: Config | undefined;
  if (action === 'reminder_create' || action === 'reminder_update') {
    if (
      target &&
      (target.goal.memory_id ||
        target.goal.work_id ||
        target.goal.task_id ||
        target.rule.trigger.kind === 'event')
    ) {
      return {
        reply: t(
          '這項提醒綁定了特定作品或事件，請先取消後再重新設定。',
          '这项提醒绑定了特定作品或事件，请先取消后再重新设置。',
          'This reminder is linked to a work or event. Cancel it and set a new one instead.',
        ),
      };
    }
    if (
      state.goals.some(
        (g) =>
          (g.id !== target?.goal.id || g.title !== title) &&
          foldForSearch(g.title) === foldForSearch(title),
      )
    ) {
      return {
        reply: t(
          `已經有一項「${title}」提醒了，如要修改時間請直接說「把${title}改到幾點」。`,
          `已经有一项「${title}」提醒了，如要修改时间请直接说“把${title}改到几点”。`,
          `A "${title}" reminder already exists. Ask me to update its time instead.`,
        ),
      };
    }
    const proposed = proposal(input, lang, timezone, nowMs, target?.rule, title, context?.rawText);
    if (typeof proposed === 'string') return { reply: proposed };
    if (target && title === target.goal.title && sameConfig(proposed, target.rule)) {
      return {
        reply: t(
          `「${title}」已經是這個提醒時間了，需要改成其他時間嗎？`,
          `「${title}」已经是这个提醒时间了，需要改成其他时间吗？`,
          `"${title}" is already set to that schedule. What would you like to change?`,
        ),
      };
    }
    replacement = proposed;
  } else if (target) {
    const hasSettings =
      input.time ||
      input.frequency ||
      input.weekdays.length ||
      input.channels.length ||
      input.condition ||
      input.timezone;
    const requested = hasSettings
      ? proposal(input, lang, timezone, nowMs, target.rule, title)
      : target.rule;
    if (
      title !== target.goal.title ||
      typeof requested === 'string' ||
      !sameConfig(requested, target.rule)
    ) {
      return {
        reply: t(
          '指定的時間或裝置與現有提醒不一致，請確認提醒名稱與時間。',
          '指定的时间或设备与现有提醒不一致，请确认提醒名称与时间。',
          'Those details do not match the existing reminder. Please check its name and time.',
        ),
      };
    }
  }

  const effectiveRule = replacement ?? target?.rule;
  const schedule = effectiveRule
    ? naturalScheduleText(effectiveRule, lang, nowMs) + conditionNote(effectiveRule.condition, lang)
    : '';
  const summary = {
    reminder_create: t(
      `好的，已為你設好提醒：${schedule} 提醒你${title}。`,
      `好的，已为你设好提醒：${schedule} 提醒你${title}。`,
      `Got it — I'll remind you ${schedule}: ${title}.`,
    ),
    reminder_update: t(
      `好的，已將「${title}」的提醒更新為${schedule}。`,
      `好的，已将「${title}」的提醒更新为${schedule}。`,
      `Got it — updated "${title}" to ${schedule}.`,
    ),
    reminder_cancel: t(
      `好的，已暫停「${title}」的提醒。需要時隨時告訴我恢復。`,
      `好的，已暂停「${title}」的提醒。需要时随时告诉我恢复。`,
      `Paused the "${title}" reminder. Let me know anytime if you'd like to resume it.`,
    ),
    reminder_resume: t(
      `好的，已恢復「${title}」的提醒（${schedule}）。`,
      `好的，已恢复「${title}」的提醒（${schedule}）。`,
      `Resumed the "${title}" reminder (${schedule}).`,
    ),
  }[action];

  return { reply: summary, change: { title, target, replacement } };
}

function digest(state: ReminderState, actor: Principal, input: ReminderInput, change: Change) {
  const decision = state.decisions.find((d) => d.rule_id === change.target?.rule.id);
  return sha256Hex(
    JSON.stringify([actor.kind, actor.id, input, change, decision?.id, state.device_registered]),
  );
}

function applyVerifiedChange(
  service: ReminderService,
  actor: Principal,
  before: ReminderState,
  action: Exclude<ReminderInput['action'], 'reminder_list'>,
  change: Change,
  lang: Lang,
  nowMs: number,
): { reply: string; rule: ReminderRule } {
  const t = translate(lang);
  const { title, target, replacement } = change;
  const resume = action === 'reminder_resume';
  function mismatch(): never {
    throw new ServiceError(
      409,
      'revision_conflict',
      t('無法核對提醒結果。', '无法核对提醒结果。', 'Could not verify the reminder.'),
    );
  }
  if (target) {
    service.apply({ type: 'authorize', rule_id: target.rule.id, authorized: resume }, actor);
  }
  let goalId = target?.goal.id;
  if (replacement) {
    if (!target || title !== target.goal.title) {
      const created = service.apply({ type: 'create_goal', title }, actor);
      goalId = created.goals.find(
        (g) => g.title === title && !before.goals.some((old) => old.id === g.id),
      )?.id;
    }
    if (!goalId) return mismatch();
    service.apply(
      { type: 'create_rule', goal_id: goalId, authorized: true, ...replacement },
      actor,
    );
  }
  const after = service.list(actor);
  const goal = after.goals.find((g) => g.id === goalId);
  if (!goal || goal.title !== title || goal.status !== 'active') return mismatch();
  const original = after.rules.find((r) => r.id === target?.rule.id);
  if (
    target &&
    (!original || original.goal_id !== target.goal.id || original.authorized !== resume)
  ) {
    return mismatch();
  }

  // At most the confirmed rule may remain live, even after a change of goal.
  const live = after.rules.filter(
    (r) => r.authorized && (r.goal_id === goal.id || r.goal_id === target?.goal.id),
  );
  const expected = replacement ?? target?.rule;
  const rule = replacement ? live[0] : original;
  if (
    !expected ||
    !rule ||
    rule.goal_id !== goal.id ||
    live.length !== (action === 'reminder_cancel' ? 0 : 1) ||
    (replacement && before.rules.some((r) => r.id === rule.id)) ||
    (rule.authorized && rule.trigger.kind !== 'event' && !rule.next_at) ||
    !sameConfig(rule, expected)
  ) {
    return mismatch();
  }

  const schedule = naturalScheduleText(rule, lang, nowMs) + conditionNote(rule.condition, lang);
  const reply = {
    reminder_create: t(
      `好的，已為你設好提醒：${schedule} 提醒你${goal.title}。`,
      `好的，已为你设好提醒：${schedule} 提醒你${goal.title}。`,
      `Got it — I'll remind you ${schedule}: ${goal.title}.`,
    ),
    reminder_update: t(
      `好的，已將「${goal.title}」的提醒更新為${schedule}。`,
      `好的，已将「${goal.title}」的提醒更新为${schedule}。`,
      `Got it — updated "${goal.title}" to ${schedule}.`,
    ),
    reminder_cancel: t(
      `好的，已暫停「${goal.title}」的提醒。需要時隨時告訴我恢復。`,
      `好的，已暂停「${goal.title}」的提醒。需要时随时告诉我恢复。`,
      `Paused the "${goal.title}" reminder. Let me know anytime if you'd like to resume it.`,
    ),
    reminder_resume: t(
      `好的，已恢復「${goal.title}」的提醒（${schedule}）。`,
      `好的，已恢复「${goal.title}」的提醒（${schedule}）。`,
      `Resumed the "${goal.title}" reminder (${schedule}).`,
    ),
  }[action];

  return { reply, rule };
}

/**
 * Execute a Bot reminder tool action directly in one step (no confirmation gate).
 * The caller should wrap mutations in a SQLite transaction so failed readback rolls back.
 */
export function executeReminder(
  service: ReminderService,
  actor: Principal,
  rawInput: ReminderInput,
  lang: Lang,
  timezone: string,
  context?: ReminderTurnContext,
): { reply: string; scheduled: boolean; mutated: boolean; action: ReminderInput['action'] } {
  const nowMs = context?.now ?? Date.now();
  const clean = resolveSpokenReminderInput(inputSchema.parse(rawInput), timezone, context);
  const before = service.list(actor);
  const { reply, change } = review(before, clean, lang, timezone, nowMs, context);
  if (!change || clean.action === 'reminder_list') {
    return { reply, scheduled: false, mutated: false, action: clean.action };
  }
  const applied = applyVerifiedChange(service, actor, before, clean.action, change, lang, nowMs);
  return {
    reply: applied.reply,
    scheduled: applied.rule.authorized && applied.rule.channels.includes('mobile'),
    mutated: true,
    action: clean.action,
  };
}

/** What a reminder action would do, for the author to confirm; or what is still missing (`reply`). */
export function planReminder(
  service: ReminderService,
  actor: Principal,
  input: ReminderInput,
  lang: Lang,
  timezone: string,
  context?: ReminderTurnContext,
): {
  reply: string;
  pending?: ReminderPending;
  /** What a new or changed reminder will be. */
  plan?: { title: string; rule: Config; next_at: string | null };
} {
  const nowMs = context?.now ?? Date.now();
  const state = service.list(actor);
  const clean = resolveSpokenReminderInput(inputSchema.parse(input), timezone, context);
  const { reply, change } = review(state, clean, lang, timezone, nowMs, context);
  if (!change) return { reply };
  const { title, replacement: rule } = change;
  return {
    reply,
    pending: { input: clean, timezone, digest: digest(state, actor, clean, change) },
    ...(rule === undefined
      ? {}
      : {
          plan: {
            title,
            rule,
            next_at: new LocalSchedule(rule.timezone).next(rule.trigger, nowMs, true),
          },
        }),
  };
}

/** The one time it was for has gone by while the card waited. */
export const isPast = ({ input }: ReminderPending, now = Date.now()): boolean =>
  input.frequency === 'once' && Date.parse(input.time) <= now;
export const tooLate = (t: ReturnType<typeof translate>): string =>
  t(
    '卡片上的時間已經過了，沒有設定。請再說一次要什麼時候',
    '卡片上的时间已经过了，没有设置。请再说一次要什么时候',
    'The time on the card is already past, so nothing was set. Say again when you want it',
  );

/** The author said yes to what `planReminder` proposed. */
export function confirmReminder(
  service: ReminderService,
  actor: Principal,
  pending: ReminderPending,
  lang: Lang,
): string {
  const t = translate(lang);
  const nowMs = Date.now();
  const before = service.list(actor);
  const input = inputSchema.parse(pending.input);
  const { change } = review(before, input, lang, pending.timezone, nowMs);
  if (
    input.action === 'reminder_list' ||
    !change ||
    pending.digest !== digest(before, actor, input, change)
  ) {
    throw new ServiceError(
      409,
      'revision_conflict',
      t(
        '提醒已變更或過期，請重新設定。',
        '提醒已变更或过期，请重新设置。',
        'The reminder changed or expired. Please set it again.',
      ),
    );
  }
  return applyVerifiedChange(service, actor, before, input.action, change, lang, nowMs).reply;
}
