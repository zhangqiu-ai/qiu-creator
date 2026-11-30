/*
 * The adaptive toolbar's collapse order (DESIGN.md 「自適應收合」, QC-161 M2-2),
 * judged by the width of the toolbar's own container, never the window:
 *   1. below `tightBelow` the gaps shrink to their minimum;
 *   2. below an item's `iconOnlyBelow` it keeps only its icon (its name moves
 *      to the tip);
 *   3. below an item's `moreBelow` it moves into the 「更多」 menu;
 *   4. whatever still does not fit wraps a whole group at a time (CSS).
 * Thresholds are the toolbar's own, read off its prototype board (04 收合).
 */

export interface CollapseItem {
  id: string;
  /** Has an icon to fall back to; items without one skip step 2. */
  hasIcon: boolean;
  iconOnlyBelow?: number;
  moreBelow?: number;
}

export interface CollapseSpec {
  tightBelow?: number;
  items: readonly CollapseItem[];
}

export interface CollapseState {
  tight: boolean;
  iconOnly: ReadonlySet<string>;
  /** In toolbar order, the order the 「更多」 menu lists them. */
  inMore: readonly string[];
}

export function collapseAt(width: number, spec: CollapseSpec): CollapseState {
  const iconOnly = new Set<string>();
  const inMore: string[] = [];
  for (const item of spec.items) {
    if (item.moreBelow !== undefined && width < item.moreBelow) inMore.push(item.id);
    else if (item.hasIcon && item.iconOnlyBelow !== undefined && width < item.iconOnlyBelow)
      iconOnly.add(item.id);
  }
  return { tight: spec.tightBelow !== undefined && width < spec.tightBelow, iconOnly, inMore };
}

/**
 * Where a toolbar's thresholds break the order: spacing has to go first, and
 * an item shows as an icon before it moves into 「更多」. Empty when it holds.
 */
export function collapseOrderProblems(spec: CollapseSpec): string[] {
  const problems: string[] = [];
  const tight = spec.tightBelow ?? 0;
  for (const item of spec.items) {
    for (const [step, value] of [
      ['iconOnlyBelow', item.iconOnlyBelow],
      ['moreBelow', item.moreBelow],
    ] as const) {
      if (value !== undefined && value > tight)
        problems.push(
          `${item.id}: ${step} ${String(value)} comes before spacing (${String(tight)})`,
        );
    }
    if (
      item.hasIcon &&
      item.moreBelow !== undefined &&
      item.iconOnlyBelow !== undefined &&
      item.moreBelow > item.iconOnlyBelow
    )
      problems.push(`${item.id}: moves into More before it shows as an icon`);
  }
  return problems;
}
