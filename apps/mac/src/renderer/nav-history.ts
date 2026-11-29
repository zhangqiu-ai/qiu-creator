/**
 * 前進／後退 (QC-141, PT-20261129-004): one history per window, like a
 * browser's or Finder's. It records where the person went (a page, a work,
 * the asset viewer), not what they did there; filters, sort, search, scroll,
 * the editor's right sidebar, dialogs and menus are never steps. At most 50
 * entries; nothing is saved to disk, so a relaunch starts with none.
 *
 * Pure (no DOM, no React), so the rules are unit-tested; the App decides what
 * a place is and how to show it again.
 */

/** Most entries one window keeps; the oldest go first. */
export const HISTORY_MAX = 50;
/** Most entries the ‹ › history menu lists. */
export const HISTORY_MENU_MAX = 10;

/** A page's scroll when it was left: its scrolling box (first class name) and offset. */
export interface ScrollMark {
  box: string;
  top: number;
}

export interface HistoryEntry<P> {
  place: P;
  /** Where the page was scrolled when it was left, to restore on the way back. */
  scroll: ScrollMark | null;
  /** The work it points at was deleted for good: skipped, and greyed in the menu. */
  gone: boolean;
}

export interface HistorySnapshot<P> {
  entries: readonly HistoryEntry<P>[];
  index: number;
  /** The entry ‹ goes to, or -1. */
  back: number;
  /** The entry › goes to, or -1. */
  forward: number;
}

export class NavHistory<P> {
  private entries: HistoryEntry<P>[] = [];
  private index = -1;
  private snapshot: HistorySnapshot<P> = { entries: [], index: -1, back: -1, forward: -1 };
  private readonly listeners = new Set<() => void>();

  constructor(
    /** Two places with the same key are the same step (switching to the same tab twice). */
    private readonly keyOf: (place: P) => string,
    private readonly max = HISTORY_MAX,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): HistorySnapshot<P> => this.snapshot;

  get current(): HistoryEntry<P> | null {
    return this.entries[this.index] ?? null;
  }

  at(index: number): HistoryEntry<P> | null {
    return this.entries[index] ?? null;
  }

  /**
   * The window now shows `place`. The same place as the current entry only
   * refreshes it (a new title, the asset now in the viewer); anything else is a
   * new step, and the steps ahead of the current one are dropped.
   */
  visit(place: P): void {
    const current = this.current;
    if (current !== null && this.keyOf(current.place) === this.keyOf(place)) {
      if (current.place === place && !current.gone) return;
      this.entries[this.index] = { ...current, place, gone: false };
      this.emit();
      return;
    }
    this.entries = [...this.entries.slice(0, this.index + 1), { place, scroll: null, gone: false }];
    if (this.entries.length > this.max) this.entries = this.entries.slice(-this.max);
    this.index = this.entries.length - 1;
    this.emit();
  }

  /** Remember where the current page is scrolled (not a step, nothing re-renders). */
  setScroll(scroll: ScrollMark): void {
    const current = this.current;
    if (current !== null) current.scroll = scroll;
  }

  /** Make entry `index` the current one; the App then shows its place. */
  go(index: number): HistoryEntry<P> | null {
    const entry = this.entries[index];
    if (entry === undefined || index === this.index) return entry ?? null;
    this.index = index;
    this.emit();
    return entry;
  }

  /** Mark every entry of a place that no longer exists (a work deleted for good). */
  markGone(match: (place: P) => boolean): void {
    const hits = this.entries.filter((e) => !e.gone && match(e.place));
    if (hits.length === 0) return;
    this.entries = this.entries.map((e) => (hits.includes(e) ? { ...e, gone: true } : e));
    this.emit();
  }

  /**
   * Entries for the history menu, nearest first, at most `HISTORY_MENU_MAX`;
   * entries that are gone are listed (greyed) but never stepped onto.
   */
  list(direction: 'back' | 'forward'): { index: number; entry: HistoryEntry<P> }[] {
    const out: { index: number; entry: HistoryEntry<P> }[] = [];
    const step = direction === 'back' ? -1 : 1;
    for (let i = this.index + step; i >= 0 && i < this.entries.length; i += step) {
      out.push({ index: i, entry: this.entries[i] as HistoryEntry<P> });
      if (out.length >= HISTORY_MENU_MAX) break;
    }
    return out;
  }

  /** The nearest entry in `direction` that is not gone, or -1. */
  target(direction: 'back' | 'forward', from = this.index): number {
    const step = direction === 'back' ? -1 : 1;
    for (let i = from + step; i >= 0 && i < this.entries.length; i += step) {
      if (this.entries[i]?.gone === false) return i;
    }
    return -1;
  }

  private emit(): void {
    this.snapshot = {
      entries: this.entries,
      index: this.index,
      back: this.target('back'),
      forward: this.target('forward'),
    };
    for (const l of this.listeners) l();
  }
}
