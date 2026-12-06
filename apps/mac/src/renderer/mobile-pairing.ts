import type { DevicePlatform, PairedDevice } from '@qiu-creator/contracts';

/** Format a 6-digit pairing code with a thin visual group split: `482915` -> `482 915`. */
export function formatPairingCode(code: string): string {
  const digits = code.replace(/\s+/g, '');
  if (digits.length === 6) return `${digits.slice(0, 3)} ${digits.slice(3)}`;
  return code;
}

/** Remaining whole seconds until `expiresAt` (ISO timestamp), clamped at 0. */
export function remainingPairingSeconds(expiresAt: string, nowMs: number = Date.now()): number {
  const target = Date.parse(expiresAt);
  if (!Number.isFinite(target)) return 0;
  return Math.max(0, Math.ceil((target - nowMs) / 1000));
}

/** Format remaining seconds as `MM:SS` (e.g. `04:59`, `00:00`). */
export function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Product display name for a mobile device platform. */
export function devicePlatformLabel(platform: DevicePlatform): 'iPhone' | 'iPad' {
  return platform === 'ipados' ? 'iPad' : 'iPhone';
}

/** Active devices first (newest activity/pairing first), then revoked devices. */
export function sortPairedDevices(devices: readonly PairedDevice[]): PairedDevice[] {
  const rank = (d: PairedDevice) => (d.revoked_at === null ? 0 : 1);
  const stamp = (d: PairedDevice) => d.last_used_at ?? d.revoked_at ?? d.created_at;
  return [...devices].sort((a, b) => rank(a) - rank(b) || stamp(b).localeCompare(stamp(a)));
}

/** Count of currently active (non-revoked) paired devices. */
export function activeDeviceCount(devices: readonly PairedDevice[] | null): number {
  return devices === null ? 0 : devices.filter((d) => d.revoked_at === null).length;
}
