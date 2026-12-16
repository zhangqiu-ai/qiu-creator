import type { PublishCheckItem } from '@qiu-creator/contracts';

export interface ChecklistGaps {
  /** Rows still to fix: blocking ones and suggestions, except a body past the suggested length. */
  gaps: number;
  /** Rows that are only advice and never stop a publish: the body longer than suggested. */
  adviceOnly: number;
  blocking: number;
}

/**
 * What the publish check's header counts (QC-274). A body over the suggested length is advice:
 * it is not a thing left to fix, and publishing goes ahead as it is.
 */
export function checklistGaps(
  items: readonly Pick<PublishCheckItem, 'id' | 'code' | 'level'>[],
): ChecklistGaps {
  let gaps = 0;
  let adviceOnly = 0;
  let blocking = 0;
  for (const item of items) {
    if (item.level === 'ok') continue;
    if (item.level === 'blocking') blocking += 1;
    if (item.id === 'body' && item.code === 'too_long' && item.level !== 'blocking') {
      adviceOnly += 1;
      continue;
    }
    gaps += 1;
  }
  return { gaps, adviceOnly, blocking };
}
