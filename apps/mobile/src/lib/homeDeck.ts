/*
 * The suggestion deck on the home page (HomeWelcome), as plain functions so tests can pin the
 * rules. Nothing here reads a layout that is animating: the stack is placed from the front card's
 * header height (one line, which never changes with the pull), and the expanded state is decided
 * from the release alone.
 *
 * Every function is a worklet: HomeWelcome calls them from animated styles and gesture handlers
 * on the UI thread.
 */

export const DRAG_DISTANCE = 160;
export const EXPAND_THRESHOLD = 0.35;
export const EXPAND_VELOCITY = 550;
export const EXPANDED_CARD_GAP = 12;
/** Card chrome, as in the card style: vertical padding and the hairline border. */
export const CARD_PADDING_VERTICAL = 14;
export const CARD_BORDER = 0.5;
/** The header's minimum height (icon badge row). */
export const MIN_HEADER_HEIGHT = 50;

/**
 * The front card's height when the deck is closed: its one-line header and the card chrome. The
 * button area under the header has no height then. An unmeasured (0, NaN) header falls back to
 * the minimum.
 */
export function collapsedCardHeight(headerHeight: number): number {
  'worklet';
  const header = Number.isFinite(headerHeight)
    ? Math.max(MIN_HEADER_HEIGHT, headerHeight)
    : MIN_HEADER_HEIGHT;
  return header + 2 * CARD_PADDING_VERTICAL + 2 * CARD_BORDER;
}

function clamp01(value: number): number {
  'worklet';
  return Math.min(1, Math.max(0, value));
}

function lerp(progress: number, from: number, to: number): number {
  'worklet';
  return from + (to - from) * clamp01(progress);
}

export interface DeckBackCardStyle {
  zIndex: number;
  opacity: number;
  marginTop: number;
  translateY: number;
  scale: number;
}

/**
 * Where card `index` (1 and up; the front card never moves) sits at `progress` (0 closed, 1
 * open): pulled up behind the front card when closed, below it with a gap when open.
 */
export function deckBackCard(
  index: number,
  total: number,
  progress: number,
  collapsedHeight: number,
): DeckBackCardStyle {
  'worklet';
  const p = clamp01(progress);
  const collapsedOffsetY = index === 1 ? 8 : 15;
  const collapsedScale = index === 1 ? 0.95 : index === 2 ? 0.9 : 0.86;
  const collapsedOpacity = index === 1 ? 0.92 : index === 2 ? 0.72 : 0;

  let opacity: number;
  if (index >= 3) {
    // Hidden when closed, fading in through the first part of the pull.
    opacity = p <= 0.25 ? lerp(p / 0.25, 0, 0.2) : lerp((p - 0.25) / 0.6, 0.2, 1);
  } else {
    opacity = lerp(p, collapsedOpacity, 1);
  }

  return {
    zIndex: total - index,
    opacity,
    marginTop: lerp(p, -collapsedHeight, EXPANDED_CARD_GAP),
    translateY: lerp(p, collapsedOffsetY, 0),
    scale: lerp(p, collapsedScale, 1),
  };
}

/**
 * The deck's progress while a finger drags it: from where the deck was when the drag took hold
 * (`startProgress`), up opens. `translationOrigin` is the finger's translation at that moment;
 * the travel before it (the distance a pan needs to activate) is not counted, so the deck does
 * not jump when the drag takes hold.
 */
export function dragProgress(
  startProgress: number,
  translationY: number,
  translationOrigin = 0,
): number {
  'worklet';
  return clamp01(startProgress - (translationY - translationOrigin) / DRAG_DISTANCE);
}

/**
 * Whether the deck ends open when the finger lifts (or the gesture is cancelled, velocity 0):
 * a flick decides first, else the side of the threshold nearest the way it was going. The deck
 * always lands fully open or fully closed.
 */
export function settleExpanded(input: {
  progress: number;
  velocityY: number;
  wasExpanded: boolean;
}): boolean {
  'worklet';
  const { progress, velocityY, wasExpanded } = input;
  if (velocityY < -EXPAND_VELOCITY) return true;
  if (velocityY > EXPAND_VELOCITY) return false;
  return wasExpanded ? progress > 1 - EXPAND_THRESHOLD : progress >= EXPAND_THRESHOLD;
}
