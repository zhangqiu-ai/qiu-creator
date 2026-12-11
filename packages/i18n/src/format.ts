import { format } from './catalog/format.js';
import { intlLocale, type Locale } from './locale.js';

const EN_SHORT_MONTHS: readonly string[] = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

type RelativeUnit = 'second' | 'minute' | 'hour' | 'day';

function justNow(locale: Locale): string {
  const m = format[locale].justNow;
  return typeof m === 'string' ? m : m.other;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function fallbackFormatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  if (!Number.isFinite(value)) return String(value);
  const maxFrac = Math.max(0, Math.min(20, options?.maximumFractionDigits ?? 3));
  const minFrac = Math.max(0, Math.min(maxFrac, options?.minimumFractionDigits ?? 0));
  const negative = value < 0;
  const fixed = Math.abs(value).toFixed(maxFrac);
  const [rawInt = '0', rawFrac = ''] = fixed.split('.');
  let frac = rawFrac;
  while (frac.length > minFrac && frac.endsWith('0')) {
    frac = frac.slice(0, -1);
  }
  const intPart =
    options?.useGrouping === false ? rawInt : rawInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const signedInt = negative && (intPart !== '0' || frac.length > 0) ? `-${intPart}` : intPart;
  return frac.length > 0 ? `${signedInt}.${frac}` : signedInt;
}

function fallbackFormatTime(locale: Locale, d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  const hours = d.getHours();
  const minutes = pad2(d.getMinutes());
  if (locale === 'en') {
    const period = hours >= 12 ? 'PM' : 'AM';
    const hour12 = hours % 12 || 12;
    return `${String(hour12)}:${minutes} ${period}`;
  }
  return `${pad2(hours)}:${minutes}`;
}

function fallbackFormatShortDate(locale: Locale, d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  const monthIdx = d.getMonth();
  const day = d.getDate();
  if (locale === 'en') {
    return `${EN_SHORT_MONTHS[monthIdx] ?? String(monthIdx + 1)} ${String(day)}`;
  }
  return `${String(monthIdx + 1)}/${String(day)}`;
}

function fallbackFormatDate(locale: Locale, d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  const year = d.getFullYear();
  const monthIdx = d.getMonth();
  const day = d.getDate();
  if (locale === 'en') {
    return `${EN_SHORT_MONTHS[monthIdx] ?? String(monthIdx + 1)} ${String(day)}, ${String(year)}`;
  }
  return `${String(year)}/${pad2(monthIdx + 1)}/${pad2(day)}`;
}

function fallbackRelativeUnit(locale: Locale, value: number, unit: RelativeUnit): string {
  const rounded = Math.round(value);
  const abs = Math.abs(rounded);
  if (rounded === 0 && unit === 'second') {
    return justNow(locale);
  }
  if (unit === 'day') {
    if (rounded === -1) return locale === 'en' ? 'yesterday' : '昨天';
    if (rounded === 1) return locale === 'en' ? 'tomorrow' : '明天';
    if (rounded === 0) return locale === 'en' ? 'today' : '今天';
  }
  if (rounded <= 0) {
    if (locale === 'zh-Hant') {
      if (unit === 'second') return `${String(abs)} 秒前`;
      if (unit === 'minute') return `${String(abs)} 分鐘前`;
      if (unit === 'hour') return `${String(abs)} 小時前`;
      return `${String(abs)} 天前`;
    }
    if (locale === 'zh-Hans') {
      if (unit === 'second') return `${String(abs)} 秒前`;
      if (unit === 'minute') return `${String(abs)} 分钟前`;
      if (unit === 'hour') return `${String(abs)} 小时前`;
      return `${String(abs)} 天前`;
    }
    const noun = abs === 1 ? unit : `${unit}s`;
    return `${String(abs)} ${noun} ago`;
  }
  if (locale === 'zh-Hant') {
    if (unit === 'second') return `${String(abs)} 秒後`;
    if (unit === 'minute') return `${String(abs)} 分鐘後`;
    if (unit === 'hour') return `${String(abs)} 小時後`;
    return `${String(abs)} 天後`;
  }
  if (locale === 'zh-Hans') {
    if (unit === 'second') return `${String(abs)} 秒后`;
    if (unit === 'minute') return `${String(abs)} 分钟后`;
    if (unit === 'hour') return `${String(abs)} 小时后`;
    return `${String(abs)} 天后`;
  }
  const noun = abs === 1 ? unit : `${unit}s`;
  return `in ${String(abs)} ${noun}`;
}

function formatRelativeUnit(locale: Locale, value: number, unit: RelativeUnit): string {
  if (typeof Intl !== 'undefined' && typeof Intl.RelativeTimeFormat === 'function') {
    try {
      return new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: 'auto' }).format(
        Math.round(value),
        unit,
      );
    } catch {
      // Hermes iOS lacks Intl.RelativeTimeFormat; fall through to pure-JS formatter.
    }
  }
  return fallbackRelativeUnit(locale, value, unit);
}

/**
 * Dates, numbers, sizes and relative times through `Intl` (QC-042) with pure-JS
 * fallbacks for engines without full `Intl` (such as Hermes on iOS): 14:32 / 昨天 / 11/14,
 * or 2:32 PM / Yesterday / Nov 14.
 */

export function formatNumber(
  locale: Locale,
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  if (typeof Intl !== 'undefined' && typeof Intl.NumberFormat === 'function') {
    try {
      return new Intl.NumberFormat(intlLocale(locale), options).format(value);
    } catch {
      // Fall back to deterministic pure-JS number formatting.
    }
  }
  return fallbackFormatNumber(value, options);
}

export function formatTime(locale: Locale, d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
    try {
      return new Intl.DateTimeFormat(intlLocale(locale), {
        hour: locale === 'en' ? 'numeric' : '2-digit',
        minute: '2-digit',
        hour12: locale === 'en' ? undefined : false,
      }).format(d);
    } catch {
      // Hermes CFDateFormatter may reject certain option combinations; use fallback.
    }
  }
  return fallbackFormatTime(locale, d);
}

export function formatShortDate(locale: Locale, d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
    try {
      return new Intl.DateTimeFormat(intlLocale(locale), {
        month: locale === 'en' ? 'short' : 'numeric',
        day: 'numeric',
      }).format(d);
    } catch {
      // Fall back to pure-JS short date.
    }
  }
  return fallbackFormatShortDate(locale, d);
}

/** Date and time: 2026/11/21 14:32 in Chinese, Nov 21, 2026, 2:32 PM in English. */
export function formatDateTime(locale: Locale, d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
    try {
      return new Intl.DateTimeFormat(intlLocale(locale), {
        ...dateParts(locale),
        hour: locale === 'en' ? 'numeric' : '2-digit',
        minute: '2-digit',
        hour12: locale === 'en' ? undefined : false,
      }).format(d);
    } catch {
      // Fall back to pure-JS date and time.
    }
  }
  return locale === 'en'
    ? `${fallbackFormatDate('en', d)}, ${fallbackFormatTime('en', d)}`
    : `${fallbackFormatDate(locale, d)} ${fallbackFormatTime(locale, d)}`;
}

/** 2026/11/21, or Nov 21, 2026. */
export function formatDate(locale: Locale, d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
    try {
      return new Intl.DateTimeFormat(intlLocale(locale), dateParts(locale)).format(d);
    } catch {
      // Fall back to pure-JS date.
    }
  }
  return fallbackFormatDate(locale, d);
}

function dateParts(locale: Locale): Intl.DateTimeFormatOptions {
  return locale === 'en'
    ? { year: 'numeric', month: 'short', day: 'numeric' }
    : { year: 'numeric', month: '2-digit', day: '2-digit' };
}

/** 剛剛 / Just now within a minute; today → time; yesterday → 昨天 / Yesterday; else the date. */
export function formatWhen(locale: Locale, iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diff = now.getTime() - d.getTime();
  if (diff >= 0 && diff < 60_000) return justNow(locale);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= startOfToday) return formatTime(locale, d);
  if (d.getTime() >= startOfToday - 86_400_000) {
    return capitalize(locale, formatRelativeUnit(locale, -1, 'day'));
  }
  return formatShortDate(locale, d);
}

/** 3 分鐘前 / in 2 days, from a signed number of seconds relative to now. */
export function formatRelative(locale: Locale, seconds: number): string {
  if (!Number.isFinite(seconds)) return justNow(locale);
  const abs = Math.abs(seconds);
  if (abs < 45 && seconds <= 0) return justNow(locale);
  if (abs < 60) return formatRelativeUnit(locale, seconds, 'second');
  if (abs < 3600) return formatRelativeUnit(locale, seconds / 60, 'minute');
  if (abs < 86_400) return formatRelativeUnit(locale, seconds / 3600, 'hour');
  return formatRelativeUnit(locale, seconds / 86_400, 'day');
}

function capitalize(locale: Locale, text: string): string {
  return locale === 'en' && text !== '' ? (text[0] ?? '').toUpperCase() + text.slice(1) : text;
}

/** 1 KB = 1000 bytes, as Finder shows sizes; the digits follow the locale. */
export function formatBytes(locale: Locale, bytes: number): string {
  const nf = (v: number, digits: number) =>
    formatNumber(locale, v, { maximumFractionDigits: digits });
  if (bytes < 1000) return `${nf(bytes, 0)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${nf(value, digits)} ${units[unit] ?? 'TB'}`;
}
