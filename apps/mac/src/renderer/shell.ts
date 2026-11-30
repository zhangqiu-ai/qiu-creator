import { useSyncExternalStore } from 'react';
import type { ShellChoice, ShellVersion } from '../shared/bridge.js';

/**
 * The app shell of this window (QC-161 M2). `v1` is the released interface,
 * unchanged; `v2` is the UI/UX overhaul (PT-20261130-003), on only in
 * development runs (`QC_SHELL=v2`, or the switch in 設定 › 關於). The
 * packaged app always answers `v1` with no switch (see main/shell.ts). The
 * choice is read once before the first render and marks <html> with
 * `data-shell="v2"`, which is all the v2 styles key on; v1 never gets the
 * attribute, so nothing about it changes.
 */

const V1: ShellChoice = { shell: 'v1', switchable: false };
let choice: ShellChoice = V1;

export function applyShell(root: { dataset: DOMStringMap }, next: ShellChoice): void {
  choice = next;
  if (next.shell === 'v2') root.dataset['shell'] = 'v2';
  else delete root.dataset['shell'];
}

/** Read the choice before the first render; a bridge failure keeps v1. */
export async function restoreShell(): Promise<void> {
  const bridge = window.creatorhub;
  if (bridge === undefined) return;
  try {
    applyShell(document.documentElement, await bridge.getShell());
  } catch {
    applyShell(document.documentElement, V1);
  }
}

export function currentShell(): ShellChoice {
  return choice;
}

export function isV2(): boolean {
  return choice.shell === 'v2';
}

/** The choice for components; it only changes by reloading the window. */
export function useShell(): ShellChoice {
  return useSyncExternalStore(
    () => () => undefined,
    () => choice,
  );
}

/** Development runs only: save the other shell; every window reloads into it. */
export function switchShell(next: ShellVersion): Promise<void> {
  const bridge = window.creatorhub;
  if (bridge === undefined || !choice.switchable) return Promise.resolve();
  return bridge.setShell(next);
}
