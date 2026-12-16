import type {
  PublishCheckItem,
  PublishChecklist,
  PublishField,
  WorkType,
} from '@qiu-creator/contracts';
import { fieldsShown, type PublishValues } from './publish-model.js';

/** 發布檢查's rows (QC-268). Pure; PublishCheck.tsx renders them. */

export interface CheckRow {
  id: PublishCheckItem['id'];
  field: PublishField | null;
  level: PublishCheckItem['level'];
  item: PublishCheckItem | null;
  /** An article longer than the platform suggests: nothing is missing, it can go out as it is. */
  advice: boolean;
}

/**
 * The rows of the list: the fields in 適配's order, then what else the platform checks. A video has
 * no text of its own. A 貼圖's description on 小紅書 is the post's text, checked as one item.
 */
export function checkRows(
  check: PublishChecklist,
  values: PublishValues,
  workType: WorkType,
): CheckRow[] {
  const shared = values.description !== undefined;
  const fields = fieldsShown(check.platform, values).map((field): CheckRow => {
    const item =
      check.items.find((i) => i.id === (field === 'summary' && shared ? 'body' : field)) ?? null;
    return { id: field, field, level: item?.level ?? 'ok', item, advice: false };
  });
  const rest = check.items
    .filter(
      (i) =>
        (i.id === 'body' && workType !== 'video' && !shared) ||
        i.id === 'images' ||
        i.id === 'account',
    )
    .map((item): CheckRow => ({
      id: item.id,
      field: null,
      level: item.level,
      item,
      advice:
        workType === 'article' &&
        item.id === 'body' &&
        item.code === 'too_long' &&
        item.level !== 'blocking',
    }));
  return [...fields, ...rest];
}

/** How many are not fine yet, how many of those stop 傳到草稿箱, and what is only advice. */
export function checkLeft(rows: readonly CheckRow[]): {
  left: number;
  blocking: number;
  account: boolean;
  advice: number;
} {
  return {
    left: rows.filter((r) => r.level !== 'ok' && !r.advice).length,
    blocking: rows.filter((r) => r.level === 'blocking').length,
    account: rows.some((r) => r.id === 'account' && r.level === 'blocking'),
    advice: rows.filter((r) => r.advice).length,
  };
}
