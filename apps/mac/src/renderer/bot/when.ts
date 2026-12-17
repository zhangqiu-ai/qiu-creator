import { formatDateTime, formatTime, formatWhen, t } from '../i18n.js';

/** The day and the time, the day left out when it is today. */
export function dayAndTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const time = formatTime(at);
  if (at.toDateString() === now.toDateString()) return time;
  // `formatWhen` is for what has been.
  if (at > now) return formatDateTime(at);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return at.toDateString() === yesterday.toDateString()
    ? t('botReply.yesterday', { time })
    : `${formatWhen(iso, now)} ${time}`;
}
