/**
 * Where UI SDK 0.1.0-beta.19 differs from what the App did before QC-124, and
 * what keeps the App's behaviour. Each fix is small and named, so it can go
 * once UI SDK covers the case (check them when upgrading; docs/dependencies.md).
 */
import { useEffect, useRef, type RefObject } from 'react';

const ENABLED_ITEM =
  ':scope > [role^="menuitem"]:not([aria-disabled="true"]), :scope > [role="group"] > [role^="menuitem"]:not([aria-disabled="true"])';

/**
 * A menu opened by the App (a right-click it handles, ⌘N) rather than by its
 * trigger takes no focus in UI SDK; ours start on their first item. Call it a
 * frame after opening, once UI SDK has shown the popup.
 */
export function focusFirstItem(menu: HTMLElement | null): void {
  // On an item already (UI SDK put it there, and the person may have pressed ↓
  // since): taking it back to the first would change what ↩ picks (QC-154).
  if (menu === null || menu.querySelector('[role^="menuitem"]:focus') !== null) return;
  menu.querySelector<HTMLElement>(ENABLED_ITEM)?.focus();
}

/**
 * Runs `focusFirstItem` a frame after `open` turns on, for menus the App opens itself.
 * Returns a cleanup for an effect.
 */
export function focusFirstItemSoon(menu: { current: HTMLElement | null }): () => void {
  const id = requestAnimationFrame(() => {
    focusFirstItem(menu.current);
  });
  return () => {
    cancelAnimationFrame(id);
  };
}

/**
 * A ref for the content of a menu of choices: it opens on the one in use, not on
 * the first. UI SDK focuses the first item (keys) or the popup (pointer) as it
 * opens; move on from there in the same turn, before a key press can arrive.
 * Moving a frame later took back a ↓ already pressed, and ↩ then picked the old
 * choice (QC-154).
 */
export function startOnChecked(menu: HTMLElement | null): void {
  menu?.addEventListener(
    'focusin',
    () => {
      queueMicrotask(() => {
        menu.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
      });
    },
    { once: true },
  );
}

/**
 * A ref for a part whose name is its own, not the element UI SDK labels it by:
 * a menu by its trigger (「新建作品」, not 「新建」), a suggestion list by its
 * field's label (「中轉站提供的模型」). Runs on every render, so it outlasts
 * UI SDK writing the attribute again.
 */
export function ownName(label: string): (el: HTMLElement | null) => void {
  return (el) => {
    if (el === null) return;
    el.removeAttribute('aria-labelledby');
    el.setAttribute('aria-label', label);
  };
}

/**
 * A menu checkbox for a set where only some of the chosen works have the option
 * (QC-062): UI SDK's checkbox item knows only on and off and writes
 * `aria-checked` itself. A ref that runs on every render.
 */
export function mixedCheckbox(el: HTMLElement | null): void {
  el?.setAttribute('aria-checked', 'mixed');
}

/**
 * A menu the App's own state opens (a press on 新建 or 插入, ⌘N): UI SDK moves
 * focus into it only for some ways of opening; ours always start on the first
 * item. Put the returned ref on the menu's content.
 */
export function useFirstItemFocus(open: boolean): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => (open ? focusFirstItemSoon(ref) : undefined), [open]);
  return ref;
}

/**
 * ⌘W over a dialog or a menu closes that layer, as esc does, instead of the window
 * (QC-134: the menu bar's ⌘W reached `window.close()` and the whole window went). The
 * esc goes through UI SDK's own handling, so a dialog that may not be dismissed yet
 * (`closable={false}`) stays, and the page's own esc handlers see it as spent.
 */
export function closeTopLayer(): void {
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    }),
  );
}
