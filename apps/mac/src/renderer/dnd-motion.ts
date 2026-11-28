import { duration, easing, motionScale } from '@qiu-creator/design-tokens';
import { transformCss, type DropAnimation, type Transform } from './drag.js';
import type { MotionMode } from './motion-mode.js';

/**
 * The App's drag motion (DESIGN.md 動效 · 拖放, QC-065): every drag in the App
 * (project rows, works onto projects, editor tabs, image-post tiles, prompts)
 * uses these drop animations and sorting transitions, so none sets its own
 * timings. Since QC-124 the drag itself is UI SDK's (drag.tsx).
 */

/** How the floating copy leaves when the pointer is released (DESIGN.md 動效 · 拖放). */
export type Landing = 'into' | 'sort' | 'cancel';

/**
 * Into a project row (DESIGN.md 動效 · 拖放：放下): the copy flies toward the
 * row's centre (`toward`, from where it was let go) while it shrinks to 0.6
 * and fades, so it shows where the works went.
 */
export function dropIntoKeyframes(at: Transform, toward = { x: 0, y: 0 }): Keyframe[] {
  return [
    { opacity: 1, transform: transformCss(at) },
    {
      opacity: 0,
      transform: transformCss({
        x: at.x + toward.x,
        y: at.y + toward.y,
        scaleX: motionScale.dropInto,
        scaleY: motionScale.dropInto,
      }),
    },
  ];
}

/** A box on screen. */
interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** How far the copy's centre is from the target's centre. */
export function towardCentre(copy: Rect, target: Rect): { x: number; y: number } {
  return {
    x: target.left + target.width / 2 - (copy.left + copy.width / 2),
    y: target.top + target.height / 2 - (copy.top + copy.height / 2),
  };
}

export function dropAnimationFor(
  landing: Landing,
  mode: MotionMode,
  /** Where an 'into' drop lands (the target row), when known. */
  target: () => Rect | null = () => null,
): DropAnimation | null {
  // Reduced motion and test mode: straight to the end state.
  if (mode !== 'full') return null;
  const activeOpacity = '0.4';
  if (landing === 'into') {
    // Fly into the target row, shrinking and fading.
    return {
      duration: duration.base,
      easing: easing.out,
      activeOpacity,
      keyframes: ({ transform, copy }) => {
        const to = target();
        return dropIntoKeyframes(transform, to === null ? undefined : towardCentre(copy, to));
      },
    };
  }
  // A row settles into its new place; a cancelled drag flies back where it came from.
  return landing === 'sort'
    ? { duration: duration.base, easing: easing.out, activeOpacity }
    : { duration: duration.moderate, easing: easing.inOut, activeOpacity };
}

/** How sortable items move aside: `base` / ease-out, or not at all without full motion. */
export function sortTransition(mode: MotionMode): { duration: number; easing: string } | null {
  return mode === 'full' ? { duration: duration.base, easing: easing.out } : null;
}
