import type { WorkType } from '@qiu-creator/contracts';

/** The types the library header can filter by; mixed works only show under "All". */
export const FILTER_TYPES = ['article', 'image', 'video'] as const satisfies readonly WorkType[];
export type FilterType = (typeof FILTER_TYPES)[number];

// The last type picked since the app opened: tapping the type segment from "All" returns to it.
let remembered: FilterType = 'article';

export function rememberedType(): FilterType {
  return remembered;
}

export function rememberType(type: FilterType): void {
  remembered = type;
}

/** Back to the first choice, for tests. */
export function resetRememberedType(): void {
  remembered = 'article';
}

/**
 * What a tap on the type segment does: from "All" it switches to the remembered type, and on the
 * type that is already chosen it opens the menu of types.
 */
export function typeSegmentTap(current: FilterType | null): 'select' | 'menu' {
  return current === null ? 'select' : 'menu';
}

/** The search menu's entry for a type: choosing the type that is on clears it. */
export function toggleType(current: FilterType | null, picked: FilterType): FilterType | null {
  return current === picked ? null : picked;
}
