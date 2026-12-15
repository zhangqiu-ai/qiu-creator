/*
 * Where the message menu puts the lifted bubble and its card (MessageMenu). Pure, so tests can
 * check the placement rules: the card hugs the bubble on its side, goes above when there is no
 * room below, and a long bubble is clipped so the card is always fully visible.
 */

export interface MenuRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MenuLayoutInput {
  /** The bubble where it sits on screen (window coordinates). */
  bubble: MenuRect;
  /** The side of the screen the author is on: their messages hug the right, Bot's the left. */
  side: 'left' | 'right';
  screen: { w: number; h: number };
  insets: { top: number; bottom: number };
  /** The keyboard's height while it is up, else 0. */
  keyboard: number;
  card: { w: number; h: number };
  /** Space between the bubble and the card. */
  gap?: number;
  /** Space kept to the screen edges. */
  margin?: number;
}

export interface MenuLayout {
  placement: 'below' | 'above';
  /** The lifted bubble: its top and (possibly clipped) height. */
  bubbleTop: number;
  bubbleHeight: number;
  clipped: boolean;
  cardTop: number;
  cardLeft: number;
  /** Where the card grows from, relative to the card itself. */
  origin: { x: number; y: number };
}

export const MENU_GAP = 14;
export const MENU_MARGIN = 12;

export function layoutMessageMenu({
  bubble,
  side,
  screen,
  insets,
  keyboard,
  card,
  gap = MENU_GAP,
  margin = MENU_MARGIN,
}: MenuLayoutInput): MenuLayout {
  const minTop = insets.top + margin;
  const maxBottom = screen.h - Math.max(insets.bottom, keyboard) - margin;
  const room = maxBottom - minTop - gap - card.h;
  // A bubble taller than what the card leaves is clipped (and fades out at its foot).
  const bubbleHeight = Math.max(1, Math.min(bubble.h, room));
  const clipped = bubbleHeight < bubble.h;
  const total = bubbleHeight + gap + card.h;

  let placement: MenuLayout['placement'] = 'below';
  let bubbleTop = bubble.y;
  if (bubble.y >= minTop && bubble.y + total <= maxBottom) {
    // Fits below where it is.
  } else if (bubble.y - gap - card.h >= minTop && bubble.y + bubbleHeight <= maxBottom) {
    placement = 'above';
  } else {
    // Neither side has room where the bubble is: lift it just far enough for the card below.
    bubbleTop = Math.min(Math.max(bubble.y, minTop), maxBottom - total);
  }

  const cardTop = placement === 'below' ? bubbleTop + bubbleHeight + gap : bubbleTop - gap - card.h;
  const wanted = side === 'right' ? bubble.x + bubble.w - card.w : bubble.x;
  const cardLeft = Math.max(margin, Math.min(screen.w - margin - card.w, wanted));
  const anchorX = side === 'right' ? bubble.x + bubble.w : bubble.x;
  return {
    placement,
    bubbleTop,
    bubbleHeight,
    clipped,
    cardTop,
    cardLeft,
    origin: {
      x: Math.max(0, Math.min(card.w, anchorX - cardLeft)),
      y: placement === 'below' ? 0 : card.h,
    },
  };
}

/**
 * The lifted bubble at `progress` (0 = closed, 1 = open). It travels from where the message
 * sits to where the layout puts it, in position and height, on the same progress as the card,
 * so a bubble that has to move never jumps on opening or closing. With Reduce Motion it stays
 * at its final place and fades instead.
 */
export function menuBubbleFrame(
  from: MenuRect,
  layout: Pick<MenuLayout, 'bubbleTop' | 'bubbleHeight'>,
  progress: number,
  reduced: boolean,
): { top: number; height: number; opacity: number } {
  'worklet';
  const p = Math.max(0, Math.min(1, progress));
  if (reduced) return { top: layout.bubbleTop, height: layout.bubbleHeight, opacity: p };
  return {
    top: from.y + (layout.bubbleTop - from.y) * p,
    height: Math.max(1, from.h + (layout.bubbleHeight - from.h) * p),
    opacity: 1,
  };
}

/**
 * When the message in the list is hidden behind the menu. Hiding it the moment the menu is
 * asked for leaves empty frames, since the overlay's content reaches the screen a frame or two
 * later; so it goes only once the overlay is really up (and in its starting place, so the
 * picture does not change), and comes back before the overlay leaves. With Reduce Motion the
 * overlay fades in over the message, which hides only when the fade is complete and shows
 * again as the fade out begins. `null` leaves things as they are.
 */
export type MenuHoldEvent = 'shown' | 'opened' | 'closing' | 'finished';

export function menuOriginalHeld(event: MenuHoldEvent, reduced: boolean): boolean | null {
  switch (event) {
    case 'shown':
      return reduced ? null : true;
    case 'opened':
      return reduced ? true : null;
    case 'closing':
      return reduced ? false : null;
    case 'finished':
      return false;
  }
}
