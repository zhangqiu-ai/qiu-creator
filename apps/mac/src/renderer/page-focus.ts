/**
 * Focus for a new page's title (QC-140). A screen reader and the keyboard
 * start there, but someone who got there with the pointer sees no ring, not
 * even when a later key (scrolling, a screenshot shortcut) would make the
 * browser draw one. Chromium decides `:focus-visible` for a scripted focus by
 * its own history, so the last input is remembered here instead.
 */

let byPointer = true;
const MODIFIERS: ReadonlySet<string> = new Set(['Meta', 'Control', 'Alt', 'Shift']);

if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    () => {
      byPointer = true;
    },
    true,
  );
  window.addEventListener(
    'keydown',
    (event) => {
      if (!MODIFIERS.has(event.key)) byPointer = false;
    },
    true,
  );
}

/** Move focus to a page title; the ring stays off until focus leaves, if the pointer led there. */
export function focusHeading(heading: HTMLElement, options?: FocusOptions): void {
  if (byPointer) {
    heading.dataset['quietFocus'] = '';
    heading.addEventListener(
      'blur',
      () => {
        delete heading.dataset['quietFocus'];
      },
      { once: true },
    );
  } else {
    delete heading.dataset['quietFocus'];
  }
  heading.focus(options);
}
