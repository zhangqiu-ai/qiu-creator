import type { ShellChoice, ShellVersion } from '../shared/bridge.js';

/**
 * Which app shell a window uses. `v2` is the default (QC-161 M7, decided
 * 2026-12-02); `v1`, the interface before it, stays one release as the
 * fallback 設定 › 關於 「使用舊版介面」 turns on. The saved choice wins; with
 * none, `QC_SHELL=v1|v2` sets the start (development runs and the e2e lanes,
 * the packaged app included), then v2.
 */
export function isShellVersion(value: unknown): value is ShellVersion {
  return value === 'v1' || value === 'v2';
}

export function resolveShell(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv,
  saved: ShellVersion | null,
): ShellChoice {
  const fromEnv = env['QC_SHELL']?.trim();
  const start = isShellVersion(fromEnv) ? fromEnv : 'v2';
  return { shell: saved ?? start, development: !isPackaged };
}

/** Only v1 and v2 can be saved. */
export function canSaveShell(value: unknown): value is ShellVersion {
  return isShellVersion(value);
}
