import type { PrefStorage } from './sidebar-prefs.js';

/**
 * The work editor's full-height right sidebar (QC-085, PT-20261123-002 A):
 * which tab is in front, whether it is open, how wide, and whether the
 * window is too narrow so it opens as a drawer over the text. One store per
 * window, shared by every work tab; framework-free for tests.
 */

/**
 * The sidebar's tabs, in bar order. New content gets a new entry here.
 * 提案 (QC-091) is offered only while the work has pending agent proposals.
 */
export const SIDE_TABS = [
  'preview',
  'ai',
  'proposals',
  'history',
  'assets',
  // v2 (QC-161 M2-4) only: 屬性 and 發布快覽.
  'props',
  'glance',
] as const;
export type SideTab = (typeof SIDE_TABS)[number];

export const SIDE_DEFAULT = 520;
export const SIDE_MIN = 400;
export const SIDE_MAX = 760;
/** ←/→ on the focused resize handle. */
export const SIDE_STEP = 16;
/** Collapsed: a 44 px column of tab icons. */
export const SIDE_RAIL = 44;
/** Dragging the edge this far below the minimum snaps the sidebar shut. */
export const SIDE_SNAP_BELOW = SIDE_MIN - 80;
/**
 * The editor column never goes below this beside the sidebar: the sidebar
 * first shrinks towards SIDE_MIN, and only when even that leaves the column
 * narrower does it become a drawer over the text.
 */
export const EDITOR_MIN = 560;

/** v2 適配 and 發布: the work area is two columns (the workspace and the inspector) from this width. */
export const STAGE_DOCK_MIN = 960;

export const SIDE_KEY = 'qc.editorSide.v1';

/**
 * v2's inspector (QC-161 M2-4, board 06): 380 wide, 320–480 by dragging,
 * closed until asked for, AI first; kept under its own key so v1's sidebar
 * keeps its width and tab.
 */
export const V2_SIDE = {
  key: 'qc.v2.inspector',
  default: 380,
  min: 320,
  max: 480,
  editorMin: 480,
  initial: { open: false, tab: 'ai', width: 380 } as SidePrefs,
} as const;

interface Bounds {
  key: string;
  default: number;
  min: number;
  max: number;
  editorMin: number;
  initial: SidePrefs;
}

export interface SidePrefs {
  open: boolean;
  tab: SideTab;
  width: number;
}

export const DEFAULT_SIDE: SidePrefs = { open: true, tab: 'preview', width: SIDE_DEFAULT };

export function clampSide(width: number): number {
  if (!Number.isFinite(width)) return SIDE_DEFAULT;
  return Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(width)));
}

const isTab = (v: unknown): v is SideTab => SIDE_TABS.some((x) => x === v);

export function loadSidePrefs(storage: PrefStorage | null): SidePrefs {
  try {
    const raw = storage?.getItem(SIDE_KEY) ?? null;
    if (raw === null) return DEFAULT_SIDE;
    const v = JSON.parse(raw) as Partial<Record<keyof SidePrefs, unknown>>;
    return {
      open: typeof v.open === 'boolean' ? v.open : DEFAULT_SIDE.open,
      tab: isTab(v.tab) ? v.tab : DEFAULT_SIDE.tab,
      width: typeof v.width === 'number' ? clampSide(v.width) : DEFAULT_SIDE.width,
    };
  } catch {
    return DEFAULT_SIDE;
  }
}

export function saveSidePrefs(storage: PrefStorage | null, prefs: SidePrefs): void {
  try {
    storage?.setItem(SIDE_KEY, JSON.stringify(prefs));
  } catch {
    // A full or blocked storage only loses the remembered choice.
  }
}

/**
 * Too narrow for the text and even a 400 px sidebar side by side (an editor
 * area under 960): the sidebar becomes a drawer. 0 means not measured (or
 * hidden) and never counts as narrow.
 */
export function isDrawer(areaWidth: number): boolean {
  return areaWidth > 0 && areaWidth - SIDE_MIN < EDITOR_MIN;
}

/**
 * The width the docked sidebar is drawn at: the remembered width, shrunk
 * (never below 400) so the editor column keeps 560. The remembered width is
 * not changed, so it comes back when there is room again.
 */
export function shownWidth(areaWidth: number, width: number): number {
  if (areaWidth <= 0) return width;
  return Math.max(SIDE_MIN, Math.min(width, areaWidth - EDITOR_MIN));
}

/** The tab shown for an editor that offers only some tabs (貼圖 has no AI). */
export function shownTab(wanted: SideTab, offered: readonly SideTab[]): SideTab {
  return offered.includes(wanted) ? wanted : (offered[0] ?? wanted);
}

export interface SideState {
  prefs: SidePrefs;
  /** The window is narrow: the sidebar is a drawer over the text. */
  drawer: boolean;
  /** The docked width on screen: `prefs.width`, shrunk to leave the editor 560 (QC-085). */
  shown: number;
  /** The drawer is out (narrow windows only; never remembered, so a work opens on its text). */
  drawerOpen: boolean;
  /** Works whose preview goes over a platform limit (the orange dot on 預覽). */
  over: ReadonlySet<string>;
  /** Bumped by ⌘⇧I so v2 switches the 素材 inspector to the asset picker (本篇素材). */
  assetPickerTick: number;
}

export class SideStore {
  private state: SideState;
  private readonly listeners = new Set<() => void>();
  private areaWidth = 0;

  private readonly bounds: Bounds | null;
  /** v2's adapt and publish modes always show the inspector as a drawer. */
  private forced = false;

  constructor(
    private readonly storage: PrefStorage | null,
    v2 = false,
  ) {
    this.bounds = v2 ? V2_SIDE : null;
    const prefs = this.bounds === null ? loadSidePrefs(storage) : loadBounded(storage, this.bounds);
    this.state = {
      prefs,
      drawer: false,
      shown: prefs.width,
      drawerOpen: false,
      over: new Set(),
      assetPickerTick: 0,
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): SideState => this.state;

  /** Is the sidebar showing its content (docked open, or the drawer out)? */
  get expanded(): boolean {
    return this.state.drawer ? this.state.drawerOpen : this.state.prefs.open;
  }

  private set(next: Partial<SideState>): void {
    this.state = { ...this.state, ...next };
    for (const l of this.listeners) l();
  }

  private setPrefs(change: Partial<SidePrefs>): void {
    const prefs = { ...this.state.prefs, ...change };
    if (this.bounds === null) saveSidePrefs(this.storage, prefs);
    else saveBounded(this.storage, this.bounds, prefs);
    this.set({ prefs });
  }

  private clamp(width: number): number {
    const b = this.bounds;
    if (b === null) return clampSide(width);
    if (!Number.isFinite(width)) return b.default;
    return Math.min(b.max, Math.max(b.min, Math.round(width)));
  }

  private drawerAt(areaWidth: number): boolean {
    const b = this.bounds;
    if (b === null) return isDrawer(areaWidth);
    // 適配 and 發布 (QC-215): docked from STAGE_DOCK_MIN up, so no field is covered; a drawer below.
    if (this.forced) return areaWidth > 0 && areaWidth < STAGE_DOCK_MIN;
    return areaWidth > 0 && areaWidth - b.min < b.editorMin;
  }

  private shownAt(areaWidth: number, width: number): number {
    const b = this.bounds;
    if (b === null) return shownWidth(areaWidth, width);
    if (areaWidth <= 0) return width;
    return Math.max(b.min, Math.min(width, areaWidth - b.editorMin));
  }

  /** v2: in 適配 and 發布 the inspector docks only from STAGE_DOCK_MIN wide (QC-215); in 創作 as the text needs. */
  setForcedDrawer(on: boolean): void {
    if (this.forced === on) return;
    this.forced = on;
    const drawer = this.drawerAt(this.areaWidth);
    if (drawer !== this.state.drawer) this.set({ drawer, drawerOpen: false });
  }

  /**
   * Called just before the inspector opens or closes (QC-182 B2, B6), while it still looks as it
   * did: the window's one editor in front sets it to leave a copy of its panel fading out.
   */
  beforeExpand: ((on: boolean) => void) | null = null;

  private setExpanded(on: boolean): void {
    this.beforeExpand?.(on);
    if (this.state.drawer) this.set({ drawerOpen: on });
    else this.setPrefs({ open: on });
  }

  /** Temporarily vacate the inspector without persisting a different preference. */
  yieldToBrowser(closeBrowser: () => void): () => void {
    const { prefs, drawerOpen } = this.state;
    this.set({ prefs: { ...prefs, open: false }, drawerOpen: false });
    const off = this.subscribe(() => {
      if (this.expanded) closeBrowser();
    });
    return () => {
      off();
      if (!this.expanded)
        this.set({
          prefs: { ...this.state.prefs, open: prefs.open },
          drawerOpen: this.state.drawer && drawerOpen,
        });
    };
  }

  /** ⌥⌘0 and the collapse button: show or hide, keeping the last tab. */
  toggle(): void {
    this.setExpanded(!this.expanded);
  }

  collapse(): void {
    if (this.expanded) this.setExpanded(false);
  }

  /** Bring a tab forward and make sure the sidebar is open. */
  show(tab: SideTab): void {
    if (this.state.prefs.tab !== tab) this.setPrefs({ tab });
    if (!this.expanded) this.setExpanded(true);
  }

  /** ⌘⇧P, ⌘⇧I: open on that tab, or close when it is already in front. */
  toggleTab(tab: SideTab): void {
    if (this.expanded && this.state.prefs.tab === tab) this.setExpanded(false);
    else this.show(tab);
  }

  /** ⌘⇧I: open the asset picker (in v2, switches 素材 to 本篇素材), or close when already in front. */
  toggleAssetPicker(): void {
    if (this.expanded && this.state.prefs.tab === 'assets') this.setExpanded(false);
    else {
      this.set({ assetPickerTick: this.state.assetPickerTick + 1 });
      this.show('assets');
    }
  }

  /**
   * Dragging the left edge; far enough below the minimum snaps shut, keeping
   * `from` (the width when the drag began) for the next time it opens.
   */
  resize(raw: number, from?: number): void {
    if (raw < (this.bounds === null ? SIDE_SNAP_BELOW : this.bounds.min - 80)) {
      if (from !== undefined && from !== this.state.prefs.width) this.setPrefs({ width: from });
      this.set({ shown: this.shownAt(this.areaWidth, this.state.prefs.width) });
      this.collapse();
      return;
    }
    const width = this.clamp(raw);
    if (width !== this.state.prefs.width) this.setPrefs({ width });
    this.set({ shown: this.shownAt(this.areaWidth, width) });
  }

  /**
   * The editor area's width changed: shrink, dock or float the sidebar. A
   * hidden editor area (設定, 作品庫) measures 0; that keeps the last layout, so
   * coming back neither flashes a docked sidebar nor closes an open drawer.
   */
  measure(areaWidth: number): void {
    if (areaWidth <= 0) return;
    this.areaWidth = areaWidth;
    const drawer = this.drawerAt(areaWidth);
    const shown = this.shownAt(areaWidth, this.state.prefs.width);
    if (drawer !== this.state.drawer) this.set({ drawer, drawerOpen: false, shown });
    else if (shown !== this.state.shown) this.set({ shown });
  }

  setOver(workId: string, over: boolean): void {
    if (this.state.over.has(workId) === over) return;
    const next = new Set(this.state.over);
    if (over) next.add(workId);
    else next.delete(workId);
    this.set({ over: next });
  }
}

function loadBounded(storage: PrefStorage | null, b: Bounds): SidePrefs {
  try {
    const raw = storage?.getItem(b.key) ?? null;
    if (raw === null) return b.initial;
    const v = JSON.parse(raw) as Partial<Record<keyof SidePrefs, unknown>>;
    const width =
      typeof v.width === 'number' && Number.isFinite(v.width)
        ? Math.min(b.max, Math.max(b.min, Math.round(v.width)))
        : b.default;
    return {
      open: typeof v.open === 'boolean' ? v.open : b.initial.open,
      tab: isTab(v.tab) ? v.tab : b.initial.tab,
      width,
    };
  } catch {
    return b.initial;
  }
}

function saveBounded(storage: PrefStorage | null, b: Bounds, prefs: SidePrefs): void {
  try {
    storage?.setItem(b.key, JSON.stringify(prefs));
  } catch {
    // A convenience only: the defaults apply next time.
  }
}
