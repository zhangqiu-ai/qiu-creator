// When something happened, in the words a card uses: today and yesterday say so and carry the
// time of day, older days carry the date and the time. Kept free of the i18n runtime so a test
// can pass the language and the clock.
export type ClockLocale = 'zh-Hant' | 'zh-Hans' | 'en';

const pad = (n: number): string => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dayStart(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** 「今天 14:30」「昨天 22:10」「12 月 5 日」「Yesterday 10:10 PM」; empty for an unreadable time. */
export function whenClock(iso: string, locale: ClockLocale, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  const time =
    locale === 'en'
      ? `${String(h % 12 || 12)}:${pad(d.getMinutes())} ${h >= 12 ? 'PM' : 'AM'}`
      : `${pad(h)}:${pad(d.getMinutes())}`;
  const gap = Math.round((dayStart(now) - dayStart(d)) / 86_400_000);
  if (gap === 0) return (locale === 'en' ? 'Today' : '今天') + ' ' + time;
  if (gap === 1) return (locale === 'en' ? 'Yesterday' : '昨天') + ' ' + time;
  return dateOnly(d, locale, now);
}

/** 「12 月 14 日」「2025 年 12 月 14 日」「Dec 14」「Dec 14, 2025」. */
function dateOnly(d: Date, locale: ClockLocale, now: Date): string {
  const sameYear = d.getFullYear() === now.getFullYear();
  if (locale === 'en') {
    const date = `${MONTHS[d.getMonth()] ?? ''} ${String(d.getDate())}`;
    return sameYear ? date : `${date}, ${String(d.getFullYear())}`;
  }
  const date = `${String(d.getMonth() + 1)} 月 ${String(d.getDate())} 日`;
  return sameYear ? date : `${String(d.getFullYear())} 年 ${date}`;
}

/** A project's last change: 「今天」「昨天」「57 天前 · 10 月 21 日」. */
export function whenDays(iso: string, locale: ClockLocale, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const gap = Math.round((dayStart(now) - dayStart(d)) / 86_400_000);
  if (gap <= 0) return locale === 'en' ? 'Today' : '今天';
  if (gap === 1) return locale === 'en' ? 'Yesterday' : '昨天';
  const ago = locale === 'en' ? `${String(gap)} days ago` : `${String(gap)} 天前`;
  return ago + ' · ' + dateOnly(d, locale, now);
}
