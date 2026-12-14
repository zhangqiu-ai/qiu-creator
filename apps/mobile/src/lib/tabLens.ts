/**
 * The tab bar's liquid glass lens (mobile-bot-parity): pressing or dragging on the bar
 * lifts the selected pill into a clear lens (scale 1.15, a chromatic rim) that follows the
 * finger; letting go snaps it to the nearest tab on a slightly overshooting spring.
 */

/** Spec: damping about 18, stiffness about 220 (a slight overshoot). */
export const TAB_LENS_SPRING = { damping: 18, stiffness: 220, mass: 1 } as const;
export const TAB_LENS_SCALE = 1.15;
/** Icons under the lens grow by this much at its centre. */
export const TAB_LENS_MAGNIFY = 0.18;

/** The tab whose slot holds `x` (points from the track's left edge), clamped to the bar. */
export function tabIndexAt(x: number, step: number, count: number): number {
  'worklet';
  if (step <= 0 || count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, Math.floor(x / step)));
}

/** The lens centre while dragging: the finger, kept within the first and last tab centres. */
export function lensCentre(x: number, step: number, count: number): number {
  'worklet';
  const first = step / 2;
  const last = step * (count - 0.5);
  return Math.max(first, Math.min(last, x));
}

/** How much the icon of tab `index` is magnified for a lens at `centre` (0..1, at full press). */
export function lensMagnification(index: number, centre: number, step: number): number {
  'worklet';
  if (step <= 0) return 0;
  const distance = Math.abs(step * (index + 0.5) - centre) / step;
  return Math.max(0, 1 - distance);
}
