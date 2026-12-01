import { describe, expect, it } from 'vitest';
import {
  clampV2Width,
  loadV2Prefs,
  percentOf,
  pxOf,
  saveV2Prefs,
  V2_COLLAPSED_KEY,
  V2_SIDEBAR_DEFAULT,
  V2_SIDEBAR_RAIL,
  V2_WIDTH_KEY,
} from '../src/renderer/shell-v2-prefs.js';
import { COLLAPSED_KEY, WIDTH_KEY } from '../src/renderer/sidebar-prefs.js';
import { tabsInView } from '../src/renderer/tabs.js';

/*
 * QC-161 M2-3: the v2 frame's sidebar width (208, 180–320, a 52 rail; kept
 * under its own keys so v1's width is never touched) and the top bar's work
 * tabs (as many as fit, the active one always in sight).
 */

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('v2 sidebar prefs', () => {
  it('starts at 208 open, with a 52 rail', () => {
    expect(V2_SIDEBAR_DEFAULT).toBe(208);
    expect(V2_SIDEBAR_RAIL).toBe(52);
    expect(loadV2Prefs(memory())).toEqual({ width: 208, collapsed: false });
    expect(loadV2Prefs(null)).toEqual({ width: 208, collapsed: false });
  });

  it('keeps the width between 180 and 320', () => {
    expect(clampV2Width(100)).toBe(180);
    expect(clampV2Width(500)).toBe(320);
    expect(clampV2Width(Number.NaN)).toBe(208);
    expect(clampV2Width(224.4)).toBe(224);
  });

  it('saves under its own keys and never writes v1 ones', () => {
    const store = memory();
    store.setItem(WIDTH_KEY, '260');
    store.setItem(COLLAPSED_KEY, '1');
    saveV2Prefs(store, { width: 224, collapsed: false });
    expect(store.map.get(V2_WIDTH_KEY)).toBe('224');
    expect(store.map.get(V2_COLLAPSED_KEY)).toBe('0');
    expect(store.map.get(WIDTH_KEY)).toBe('260');
    expect(store.map.get(COLLAPSED_KEY)).toBe('1');
    expect(loadV2Prefs(store)).toEqual({ width: 224, collapsed: false });
  });

  it('turns pixels into the Resizable layout and back', () => {
    expect(percentOf(208, 1040)).toBe(20);
    expect(pxOf(20, 1040)).toBe(208);
    expect(pxOf(80, 1040)).toBe(320);
    expect(percentOf(208, 0)).toBe(0);
  });
});

describe('tabsInView', () => {
  const tabs = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  const ids = (list: readonly { id: string }[]) => list.map((tab) => tab.id);

  it('shows every tab while they fit', () => {
    expect(ids(tabsInView(tabs, 'e', 5))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(ids(tabsInView(tabs, 'e', 7.5))).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('shows the first that fit, in order', () => {
    expect(ids(tabsInView(tabs, 'b', 3.9))).toEqual(['a', 'b', 'c']);
  });

  it('keeps the active tab in sight in the last place', () => {
    expect(ids(tabsInView(tabs, 'e', 3))).toEqual(['a', 'b', 'e']);
  });

  it('always shows at least one tab', () => {
    expect(ids(tabsInView(tabs, 'd', 0.4))).toEqual(['d']);
  });
});
