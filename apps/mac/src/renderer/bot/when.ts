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

/** When a work was published or edited, as the phone says it: the time too for today and yesterday. */
export function clock(iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (at.toDateString() === now.toDateString())
    return t('botReply.today', { time: formatTime(at) });
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return at.toDateString() === yesterday.toDateString()
    ? dayAndTime(iso, now)
    : formatWhen(iso, now);
}

/**
 * The next time of a reminder that repeats. '' for one that rings once, whose `when` says that time
 * already, and for an older reply, which does not say which it is.
 */
export function nextRun(once: boolean | undefined, next: string | null): string {
  return once === false && next !== null ? t('botReply.nextRun', { time: dayAndTime(next) }) : '';
}
