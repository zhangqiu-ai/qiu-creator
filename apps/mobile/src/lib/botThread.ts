import type { BotTask } from '@qiu-creator/contracts';

/**
 * Whether a turn shows anything: the author's words, or a reply that was not deleted. A turn
 * with nothing to show also shows no time above it.
 */
export function turnHasContent(task: Pick<BotTask, 'text' | 'reply_deleted_at'>): boolean {
  return task.text.trim() !== '' || !task.reply_deleted_at;
}

/**
 * The index of the turn before `index` that shows something, or -1; the time divider is judged
 * against that one, so a hidden turn neither gets a divider nor moves the next one's.
 */
export function previousVisibleIndex(
  tasks: readonly Pick<BotTask, 'text' | 'reply_deleted_at'>[],
  index: number,
): number {
  for (let i = index - 1; i >= 0; i -= 1) {
    const task = tasks[i];
    if (task !== undefined && turnHasContent(task)) return i;
  }
  return -1;
}
