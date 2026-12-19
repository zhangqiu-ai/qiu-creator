import type { PublishCheckItem } from '@qiu-creator/contracts';

/** A video has no text of its own: its publish check lists no 正文 row (the Mac's check-model does the same). */
export function checklistRows<T extends { id: string }>(
  items: readonly T[],
  workType: string,
  separateRelayAccount = false,
): T[] {
  // The relay card owns its account status when browser delivery is available.
  return items.filter(
    (i) =>
      !(workType === 'video' && i.id === 'body') && !(separateRelayAccount && i.id === 'account'),
  );
}

/** 抖音 and 視頻號 call their summary 「描述」. */
export function summaryIsDescription(platform: string): boolean {
  return platform === 'douyin' || platform === 'wechat_channels';
}

export interface ChecklistGaps {
  /** Rows still to fix: blocking ones and suggestions, except a body past the suggested length. */
  gaps: number;
  /** Rows that are only advice and never stop a publish: the body longer than suggested. */
  adviceOnly: number;
  blocking: number;
}

/**
 * What the publish check's header counts (QC-274). An article's body over the suggested length is
 * advice: not a thing left to fix, publishing goes ahead as it is. An image post's description is
 * the same item (id body) but its limit is one to meet, so it stays a gap.
 */
export function checklistGaps(
  items: readonly Pick<PublishCheckItem, 'id' | 'code' | 'level'>[],
  workType: string,
): ChecklistGaps {
  let gaps = 0;
  let adviceOnly = 0;
  let blocking = 0;
  for (const item of items) {
    if (item.level === 'ok') continue;
    if (item.level === 'blocking') blocking += 1;
    if (
      workType === 'article' &&
      item.id === 'body' &&
      item.code === 'too_long' &&
      item.level !== 'blocking'
    ) {
      adviceOnly += 1;
      continue;
    }
    gaps += 1;
  }
  return { gaps, adviceOnly, blocking };
}

/**
 * The badge a suggestion row wears. An image post's description (id body) past its limit is
 * counted in 「還差」, so it says so; it is not the 「建議」 an article's long body is.
 */
export function suggestionBadge(
  item: Pick<PublishCheckItem, 'id' | 'code' | 'level'>,
  workType: string,
): 'gap' | 'advice' | null {
  if (item.level !== 'suggestion') return null;
  return workType === 'image' && item.id === 'body' && item.code === 'too_long' ? 'gap' : 'advice';
}
