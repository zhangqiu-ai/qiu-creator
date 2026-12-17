import type { BotStreamEvent, BotTask } from '@qiu-creator/contracts';

/**
 * The turn after one `bot.stream` event, or `null` when the event does not fit
 * what is at hand (something was missed): read the turn with `bot.get(id)` and
 * go on from there. An event that is late or already applied changes nothing
 * and gives the same object back.
 */
export function applyBotStream(
  current: BotTask | undefined,
  event: BotStreamEvent,
): BotTask | null {
  if (event.type === 'task') {
    if (!current) return event.task;
    if (event.attempt !== attemptOf(current))
      return event.attempt > attemptOf(current) ? event.task : current;
    // A removal does not move updated_at; an event sent before it must not bring the words back.
    const stale =
      event.task.updated_at < current.updated_at ||
      (current.text_recalled_at != null && event.task.text_recalled_at == null) ||
      (current.reply_deleted_at != null && event.task.reply_deleted_at == null);
    return stale ? current : event.task;
  }
  if (!current || event.attempt > attemptOf(current)) return null;
  // Once it ended, only a newer whole turn changes it.
  const writing = current.status === 'queued' || current.status === 'running';
  if (!writing || event.attempt < attemptOf(current) || current.reply_deleted_at) return current;
  switch (event.type) {
    case 'delta': {
      const known = current.reply.length - event.offset;
      if (known < 0) return null;
      if (known >= event.text.length) return current;
      return { ...current, reply: current.reply + event.text.slice(known) };
    }
    case 'replace':
      return { ...current, reply: event.text };
    case 'card': {
      const cards = [...(current.cards ?? [])];
      if (event.index > cards.length) return null;
      cards[event.index] = event.card;
      return { ...current, cards };
    }
  }
}

/** Turns from before QC-285 have no `attempt`. */
function attemptOf(task: BotTask): number {
  return task.attempt ?? 1;
}
