/*
 * The adaptive toolbar's collapse order (DESIGN.md 「自適應收合」, QC-161 M2-2).
 * Nothing collapses while the toolbar's content fits its container. When it
 * does not, the steps apply in this order, one at a time, until it fits:
 *   1. the gaps between groups shrink to their minimum;
 *   2. labelled items keep only their icon (their name moves to the tip), in
 *      the toolbar's `iconRank` order;
 *   3. items move into the 「更多」 menu, in `moreRank` order;
 *   4. if even that does not fit, whole groups wrap (CSS).
 * Widths come from measuring each item once, full and icon-only, so the
 * state that is chosen is the least collapsed one whose content fits.
 */

export interface FitItem {
  id: string;
  /** Measured width with its label. */
  full: number;
  /** Measured width as an icon only; undefined when it has no icon or is icon-only already. */
  icon?: number;
  /** Lower ranks give up their label first; undefined keeps the label. */
  iconRank?: number;
  /** Lower ranks move into 「更多」 first; undefined never moves. */
  moreRank?: number;
}

export interface FitGroup {
  id: string;
  items: readonly FitItem[];
}

export interface FitMetrics {
  /** Between items inside a group. */
  itemGap: number;
  /** Between a group and its separator, each side: normal and tight. */
  groupGap: number;
  tightGroupGap: number;
  separator: number;
  /** The 「更多」 button. */
  more: number;
}

export interface CollapseState {
  /** How many steps were taken; 0 is nothing collapsed. */
  step: number;
  tight: boolean;
  iconOnly: ReadonlySet<string>;
  /** In toolbar order, the order the 「更多」 menu lists them. */
  inMore: readonly string[];
  /** Content width of this state (the toolbar's own estimate). */
  width: number;
  /** Width the previous step needed: more than the container, or it would have been chosen. */
  previousWidth: number | null;
  /** Even the last step does not fit: whole groups wrap. */
  wraps: boolean;
}

export type CollapseStep =
  { kind: 'tight' } | { kind: 'icon'; id: string } | { kind: 'more'; id: string };

/** The steps in the order they apply. */
export function collapseSteps(groups: readonly FitGroup[]): CollapseStep[] {
  const items = groups.flatMap((g) => g.items);
  const ranked = (key: 'iconRank' | 'moreRank') =>
    items
      .map((item, index) => ({ item, index }))
      .filter(
        ({ item }) => item[key] !== undefined && (key === 'moreRank' || item.icon !== undefined),
      )
      .sort((a, b) => (a.item[key] ?? 0) - (b.item[key] ?? 0) || a.index - b.index)
      .map(({ item }) => item.id);
  return [
    { kind: 'tight' },
    ...ranked('iconRank').map((id) => ({ kind: 'icon' as const, id })),
    ...ranked('moreRank').map((id) => ({ kind: 'more' as const, id })),
  ];
}

export function contentWidth(
  groups: readonly FitGroup[],
  metrics: FitMetrics,
  state: { tight: boolean; iconOnly: ReadonlySet<string>; inMore: ReadonlySet<string> },
): number {
  const visible = groups
    .map((g) => g.items.filter((i) => !state.inMore.has(i.id)))
    .filter((items) => items.length > 0);
  if (visible.length === 0) return state.inMore.size > 0 ? metrics.more : 0;
  const gap = state.tight ? metrics.tightGroupGap : metrics.groupGap;
  let width = (visible.length - 1) * (metrics.separator + 2 * gap);
  for (const items of visible) {
    width += (items.length - 1) * metrics.itemGap;
    for (const item of items)
      width += state.iconOnly.has(item.id) && item.icon !== undefined ? item.icon : item.full;
  }
  if (state.inMore.size > 0) width += metrics.itemGap + metrics.more;
  return width;
}

/**
 * Content fits with a pixel to spare: measured widths are rounded, and a
 * flex line wraps when the real, fractional total is a hair over.
 */
export function fits(width: number, available: number): boolean {
  return width <= available - 1;
}

export function collapseAt(
  available: number,
  groups: readonly FitGroup[],
  metrics: FitMetrics,
): CollapseState {
  const order = new Map(groups.flatMap((g) => g.items).map((item, i) => [item.id, i]));
  const steps = collapseSteps(groups);
  let tight = false;
  const iconOnly = new Set<string>();
  const inMore = new Set<string>();
  let width = contentWidth(groups, metrics, { tight, iconOnly, inMore });
  let previousWidth: number | null = null;
  let step = 0;
  while (!fits(width, available) && step < steps.length) {
    const next = steps[step];
    step += 1;
    if (next === undefined) break;
    if (next.kind === 'tight') tight = true;
    else if (next.kind === 'icon') iconOnly.add(next.id);
    else inMore.add(next.id);
    previousWidth = width;
    width = contentWidth(groups, metrics, { tight, iconOnly, inMore });
  }
  return {
    step,
    tight,
    iconOnly,
    inMore: [...inMore].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)),
    width,
    previousWidth,
    wraps: !fits(width, available),
  };
}
