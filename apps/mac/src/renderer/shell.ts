import { useSyncExternalStore } from 'react';
import type { ShellChoice, ShellVersion } from '../shared/bridge.js';

/**
 * The app shell of this window. `v2` (PT-20261130-003) is the default since
 * QC-161 M7; `v1`, the interface before it, is the fallback 設定 › 關於
 * 「使用舊版介面」 keeps for one release (see main/shell.ts). The choice is
 * read once before the first render and marks <html> with `data-shell="v2"`,
 * which is all the v2 styles key on; v1 never gets the attribute.
 */

/** Before the choice is read, and when the bridge fails: v1, the interface that needs nothing. */
const V1: ShellChoice = { shell: 'v1', development: false };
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

/**
 * 設定 › 關於's developer tools (元件總覽 and the v2 token sample): development runs in v2
 * only. The packaged app shows people the 「使用舊版介面」 switch alone.
 */
export function devToolsShown(choice: ShellChoice): boolean {
  return choice.development && choice.shell === 'v2';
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

/** Save the other shell; every window reloads into it. */
export function switchShell(next: ShellVersion): Promise<void> {
  const bridge = window.creatorhub;
  if (bridge === undefined) return Promise.resolve();
  return bridge.setShell(next);
}
