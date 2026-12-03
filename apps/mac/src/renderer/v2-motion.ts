import { duration, easing, motionDistance } from '@qiu-creator/design-tokens';
import { currentMotionMode, moves } from './motion-mode.js';

/*
 * v2's state changes drawn with transform and opacity only (QC-182,
 * docs/qc161/motion-v2.md): the element already has its final size and place,
 * and an animation runs from where it seemed to be. Each one picks up from the
 * element's current look when it is interrupted (rule 2), and nothing runs in
 * test mode. Reduced motion and lite keep a `fast` fade only.
 */

const running = new WeakMap<Element, Animation>();

type Curve = keyof typeof easing;

interface Play {
  /** Where it starts (the end is the element as it is: no transform, opacity 1). */
  from: { x?: number; opacity?: number };
  duration: keyof typeof duration;
  curve: Curve;
}

/** Its look right now, even mid-animation, so a new run starts from there. */
function current(el: Element): { x: number; opacity: number } {
  const style = getComputedStyle(el);
  const m = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform);
  return { x: m.m41, opacity: Number(style.opacity) };
}

/** Plays `from → as it is` on `el`, interrupting (and continuing from) any run it has. */
function play(el: Element, p: Play): Animation | null {
  const mode = currentMotionMode();
  const before = running.get(el);
  const now = before === undefined ? null : current(el);
  before?.cancel();
  running.delete(el);
  if (mode === 'off') return null;
  const move = moves(mode);
  const x = move ? (now?.x ?? p.from.x ?? 0) : 0;
  const opacity = now?.opacity ?? p.from.opacity ?? 1;
  if (x === 0 && opacity === 1) return null;
  const run = el.animate(
    [
      { transform: `translateX(${String(x)}px)`, opacity },
      { transform: 'translateX(0)', opacity: 1 },
    ],
    move
      ? { duration: duration[p.duration], easing: easing[p.curve] }
      : { duration: duration.fast, easing: easing.out },
  );
  running.set(el, run);
  run.onfinish = () => {
    if (running.get(el) === run) running.delete(el);
  };
  return run;
}

const ORDER = ['create', 'adapt', 'publish'] as const;
export type ModeName = (typeof ORDER)[number];

/**
 * A2, A3: the work's content after a mode change. The old content is gone at
 * once (the same editor moves between the modes' places, so there is no copy to
 * fade); the new one fades in and comes `rise` (8 px) from the side it lies on:
 * from the right going 創作 → 適配 → 發布, from the left going back. The platform
 * row and the status bar only fade.
 */
export function modeEntered(pane: HTMLElement, from: ModeName, to: ModeName): void {
  if (from === to) return;
  const dir = ORDER.indexOf(to) > ORDER.indexOf(from) ? 1 : -1;
  for (const el of pane.querySelectorAll<HTMLElement>(
    ':scope > main, :scope > .v2-stage, :scope > .v2-glance--checklist',
  )) {
    if (el.getClientRects().length === 0) continue;
    play(el, {
      from: { x: dir * motionDistance.rise, opacity: 0 },
      duration: 'base',
      curve: 'out',
    });
  }
  for (const el of pane.querySelectorAll<HTMLElement>(':scope > .v2-platbar:not(:empty)')) {
    play(el, { from: { opacity: 0 }, duration: 'base', curve: 'out' });
  }
}

/**
 * B1, B5: the inspector came out. Its panel fades in from `panel` (24 px) to
 * the right; docked, the work beside it (which already has its new width)
 * slides from its old centre to its new one, so the text is laid out once.
 */
export function inspectorOpened(
  panel: HTMLElement | null,
  work: HTMLElement | null,
  width: number,
): void {
  if (panel !== null)
    play(panel, {
      from: { x: motionDistance.panel, opacity: 0 },
      duration: 'moderate',
      curve: 'out',
    });
  if (work !== null && width > 0)
    play(work, { from: { x: width / 2 }, duration: 'moderate', curve: 'inOut' });
}

/** B2, B6: the inspector went in; the work slides back to its centre (the panel's copy leaves on its own). */
export function inspectorClosed(work: HTMLElement | null, width: number): void {
  if (work !== null && width > 0)
    play(work, { from: { x: -width / 2 }, duration: 'base', curve: 'inOut' });
}

/**
 * B8: the inspector back to its default width (a double-click on its edge). Both
 * have their new widths already; the panel slides from its old left edge and the
 * work from its old centre (`moderate`, inOut). Reduced motion: straight there.
 */
export function inspectorResized(
  panel: HTMLElement | null,
  work: HTMLElement | null,
  grewBy: number,
): void {
  if (grewBy === 0) return;
  if (panel !== null) play(panel, { from: { x: grewBy }, duration: 'moderate', curve: 'inOut' });
  if (work !== null) play(work, { from: { x: grewBy / 2 }, duration: 'moderate', curve: 'inOut' });
}

const closing = new WeakMap<Element, Animation>();

/**
 * QC-192: what lay below a block that went (the delivery's result in 發布, closed with ×) slides
 * up into its place: it already is there, and is drawn from `by` px lower (`moderate`, inOut,
 * transform only), from where it is now if it is interrupted. Reduced motion and test mode: straight there.
 */
export function gapClosed(below: Element, by: number): void {
  const mode = currentMotionMode();
  const before = closing.get(below);
  let from = by;
  if (before !== undefined) {
    const m = new DOMMatrixReadOnly(
      getComputedStyle(below).transform === 'none' ? undefined : getComputedStyle(below).transform,
    );
    from += m.m42;
    before.cancel();
    closing.delete(below);
  }
  if (!moves(mode) || from <= 0) return;
  const run = below.animate(
    [{ transform: `translateY(${String(from)}px)` }, { transform: 'translateY(0)' }],
    { duration: duration.moderate, easing: easing.inOut },
  );
  closing.set(below, run);
  run.onfinish = () => {
    if (closing.get(below) === run) closing.delete(below);
  };
}

/**
 * Calls {@link gapClosed} for the element after `block` each time `block` gets shorter
 * (a result closed, a progress list ended); stops with the returned function.
 */
export function followGap(block: HTMLElement): () => void {
  let height = block.getBoundingClientRect().height;
  const watch = new ResizeObserver(() => {
    const now = block.getBoundingClientRect().height;
    const by = height - now;
    height = now;
    const below = block.nextElementSibling;
    if (by > 0 && below !== null) gapClosed(below, by);
  });
  watch.observe(block);
  return () => {
    watch.disconnect();
  };
}
