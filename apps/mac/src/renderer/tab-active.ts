import { createContext, useContext } from 'react';

/*
 * QC-273: every loaded tab stays mounted, so its window-level keys and the dialogs it opens by
 * itself must ask whether the person can see it.
 */

/** Whether this work's tab is in front, with the editor page showing. True outside the tabs. */
export const TabActiveContext = createContext(true);

export function useTabActive(): boolean {
  return useContext(TabActiveContext);
}

/** On screen: neither it nor anything around it (its tab, stage or side panel) is hidden. */
export function isShown(el: Element | null): boolean {
  return el !== null && el.checkVisibility();
}
