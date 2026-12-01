import { v2Layout } from '@qiu-creator/design-tokens';
import type { PrefStorage, SidebarPrefs } from './sidebar-prefs.js';

/*
 * The v2 sidebar's width and collapsed state (QC-161 M2-3, PT-20261130-003
 * board 03): 208 px by default, 180–320 when dragged, a 52 px icon rail when
 * collapsed or the window is under 900 px. Saved under their own keys, so v1's
 * remembered width (200–320, default 232) is never touched. Framework-free for
 * tests.
 */

export const V2_SIDEBAR_DEFAULT = v2Layout.sidebar;
export const V2_SIDEBAR_MIN = 180;
export const V2_SIDEBAR_MAX = 320;
export const V2_SIDEBAR_RAIL = v2Layout.sidebarRail;

export const V2_WIDTH_KEY = 'qc.v2.sidebar.width';
export const V2_COLLAPSED_KEY = 'qc.v2.sidebar.collapsed';

export function clampV2Width(width: number): number {
  if (!Number.isFinite(width)) return V2_SIDEBAR_DEFAULT;
  return Math.min(V2_SIDEBAR_MAX, Math.max(V2_SIDEBAR_MIN, Math.round(width)));
}

export function loadV2Prefs(storage: PrefStorage | null): SidebarPrefs {
  try {
    const raw = storage?.getItem(V2_WIDTH_KEY) ?? null;
    const width = raw === null ? V2_SIDEBAR_DEFAULT : clampV2Width(Number(raw));
    return { width, collapsed: storage?.getItem(V2_COLLAPSED_KEY) === '1' };
  } catch {
    return { width: V2_SIDEBAR_DEFAULT, collapsed: false };
  }
}

export function saveV2Prefs(storage: PrefStorage | null, prefs: SidebarPrefs): void {
  try {
    storage?.setItem(V2_WIDTH_KEY, String(clampV2Width(prefs.width)));
    storage?.setItem(V2_COLLAPSED_KEY, prefs.collapsed ? '1' : '0');
  } catch {
    // A convenience only: the defaults apply next time.
  }
}

/** The sidebar's share of the frame in percent, for UI SDK's Resizable. */
export function percentOf(px: number, total: number): number {
  return total <= 0 ? 0 : Math.min(100, (px / total) * 100);
}

/** Back from a Resizable layout to pixels, held within the v2 bounds. */
export function pxOf(percent: number, total: number): number {
  return clampV2Width((percent / 100) * total);
}
