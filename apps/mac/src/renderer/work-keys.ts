/*
 * The keys of a work's stage (創作／適配／發布) and of its right sidebar's tabs
 * (QC-191). One place, so the menu-free key handler, the tooltips and the
 * aria-keyshortcuts never disagree. Keys are read from `e.code`: on macOS ⌥
 * turns `e.key` into symbols such as 「¡」.
 */

/** The sidebar's tabs in the order of their keys: n = 1 … 6. */
export const SIDE_KEY_TABS = ['ai', 'assets', 'history', 'props', 'glance', 'proposals'] as const;
export type SideKeyTab = (typeof SIDE_KEY_TABS)[number];

interface Keys {
  meta: boolean;
  alt: boolean;
  ctrl: boolean;
  shift: boolean;
  code: string;
}

const keysOf = (e: KeyboardEvent): Keys => ({
  meta: e.metaKey,
  alt: e.altKey,
  ctrl: e.ctrlKey,
  shift: e.shiftKey,
  code: e.code,
});

const digit = (code: string): number | null => {
  const m = /^Digit([0-9])$/.exec(code);
  return m === null ? null : Number(m[1]);
};

/** ⌥⌘1–3: the stage, 0-based. */
export function stageKey(e: KeyboardEvent): number | null {
  const k = keysOf(e);
  if (!k.meta || !k.alt || k.ctrl || k.shift) return null;
  const n = digit(k.code);
  return n !== null && n >= 1 && n <= 3 ? n - 1 : null;
}

/** ⌃⌘0 is not used: ⌥⌘0 opens and closes the sidebar (as before). ⌃⌘1–6: a tab. */
export function sideTabKey(e: KeyboardEvent): SideKeyTab | null {
  const k = keysOf(e);
  if (!k.meta || !k.ctrl || k.alt || k.shift) return null;
  const n = digit(k.code);
  return n === null || n < 1 ? null : (SIDE_KEY_TABS[n - 1] ?? null);
}

export const STAGE_KEY_LABEL = (n: number): string => `⌥⌘${String(n)}`;
export const STAGE_KEY_ARIA = (n: number): string => `Alt+Meta+${String(n)}`;
export const SIDE_TOGGLE_LABEL = '⌥⌘0';
export const SIDE_TOGGLE_ARIA = 'Alt+Meta+0';

export function sideTabKeyLabel(tab: SideKeyTab): string {
  return `⌃⌘${String(SIDE_KEY_TABS.indexOf(tab) + 1)}`;
}
export function sideTabKeyAria(tab: SideKeyTab): string {
  return `Control+Meta+${String(SIDE_KEY_TABS.indexOf(tab) + 1)}`;
}
