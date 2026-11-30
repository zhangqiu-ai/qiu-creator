import type { ShellChoice, ShellVersion } from '../shared/bridge.js';

/**
 * Which app shell a window uses (QC-161 M2, decided 2026-11-30): `v1` is the
 * released interface and stays exactly as it is; `v2` is the UI/UX overhaul
 * (PT-20261130-003), built behind this switch batch by batch. The packaged
 * app is always `v1` and has no way to change it — no environment variable,
 * no saved preference, no switch in 設定 — until the 開發總監 makes `v2` the
 * default. Development runs read `QC_SHELL=v1|v2` first, then the switch saved
 * from 設定 › 關於.
 */
export function isShellVersion(value: unknown): value is ShellVersion {
  return value === 'v1' || value === 'v2';
}

export function resolveShell(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv,
  saved: ShellVersion | null,
): ShellChoice {
  if (isPackaged) return { shell: 'v1', switchable: false };
  const fromEnv = env['QC_SHELL']?.trim();
  if (isShellVersion(fromEnv)) return { shell: fromEnv, switchable: true };
  return { shell: saved ?? 'v1', switchable: true };
}

/** Saving a shell is refused in the packaged app, whatever the renderer sends. */
export function canSaveShell(isPackaged: boolean, value: unknown): value is ShellVersion {
  return !isPackaged && isShellVersion(value);
}
