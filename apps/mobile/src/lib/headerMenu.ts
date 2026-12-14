/**
 * The conversation pages' header menu (mobile-bot-parity feedback, 2026-12-14): the header's
 * left and right buttons are gone; the name pill under the Bot (「Bot」, Home: 「創作助手」)
 * opens a glass menu with what they did. The Bot itself is for play (tap, stroke), never the
 * menu. Pure parts here, so they can be tested without React Native.
 */

export type HeaderMenuAction = 'pickWork' | 'modelMemory' | 'chatSettings' | 'collapseCards';

export interface HeaderMenuItem {
  action: HeaderMenuAction;
  /** SF Symbol name. */
  icon: 'doc.text' | 'slider.horizontal.3' | 'text.bubble' | 'rectangle.compress.vertical';
}

/**
 * What the menu offers on each page: what the removed buttons did, in their order. On Home,
 * while its card wall is expanded, the first item folds it back (the old pill's 「×」).
 */
export function headerMenuItems(
  mode: 'shared' | 'assistant',
  options: { cardsExpanded?: boolean } = {},
): HeaderMenuItem[] {
  if (mode === 'shared') {
    return [
      { action: 'pickWork', icon: 'doc.text' },
      { action: 'modelMemory', icon: 'slider.horizontal.3' },
    ];
  }
  return [
    ...(options.cardsExpanded === true
      ? [{ action: 'collapseCards', icon: 'rectangle.compress.vertical' } as const]
      : []),
    { action: 'chatSettings', icon: 'text.bubble' },
    { action: 'modelMemory', icon: 'slider.horizontal.3' },
  ];
}

export type HeaderMenuEvent =
  { type: 'anchorPress' } | { type: 'pick'; action: HeaderMenuAction } | { type: 'dismiss' };

/**
 * Open or closed. A press on the anchor toggles it, choosing an item or dismissing (a tap
 * outside, VoiceOver's escape) closes it. `run` is the action to run after it closed.
 */
export function nextHeaderMenu(
  open: boolean,
  event: HeaderMenuEvent,
): { open: boolean; run: HeaderMenuAction | null } {
  switch (event.type) {
    case 'anchorPress':
      return { open: !open, run: null };
    case 'pick':
      return { open: false, run: open ? event.action : null };
    case 'dismiss':
      return { open: false, run: null };
  }
}

/** The anchor's accessibility: a button whose label says what it opens, and whether it is open. */
export function headerMenuAnchorA11y(
  label: string,
  open: boolean,
): { role: 'button'; label: string; expanded: boolean } {
  return { role: 'button', label, expanded: open };
}
