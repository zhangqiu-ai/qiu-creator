import type {
  DeviceCertificate,
  DevicePlatform,
  PairedDevice,
  RelayStatus,
} from '@qiu-creator/contracts';
import { toQR } from 'toqr';

/** What 設定 › 外出連線 says about the service's relay state (PT-20261215-001). */
export type RemoteState =
  | 'not_configured'
  | 'disabled'
  | 'off'
  | 'closing'
  | 'starting'
  | 'ok'
  | 'slow'
  | 'unreachable'
  | 'start_failed'
  | 'keys_unavailable';

/** A change on its way to the service; the page shows it before the answer arrives. */
export type PendingSwitch = 'on' | 'off' | null;

export function remoteState(s: RelayStatus, pending: PendingSwitch = null): RemoteState {
  if (pending === 'on') return 'starting';
  if (pending === 'off') return 'closing';
  if (s.state === 'disabled') return 'disabled';
  if (s.error === 'not_configured' || s.relay === null) return 'not_configured';
  if (!s.enabled) return 'off';
  if (s.error === 'keys_unavailable') return 'keys_unavailable';
  if (s.state !== 'listening') return 'start_failed';
  if (s.tunnel === 'disconnected') return 'unreachable';
  if (s.tunnel !== 'connected' || s.check === null) return 'starting';
  return s.check.result === 'failed' ? 'unreachable' : s.check.result;
}

const TONE: Readonly<Record<RemoteState, 'ok' | 'warn' | 'bad' | null>> = {
  not_configured: null,
  disabled: null,
  off: null,
  closing: null,
  starting: null,
  ok: 'ok',
  slow: 'warn',
  unreachable: 'bad',
  start_failed: 'bad',
  keys_unavailable: 'bad',
};

/** The category dot; null while there is nothing to report. */
export function remoteTone(state: RemoteState | null): 'ok' | 'warn' | 'bad' | null {
  return state === null ? null : TONE[state];
}

/** Adding a phone happens on the home network, so it works while the way in from outside is down. */
export function canRegister(s: RelayStatus | null, pending: PendingSwitch): boolean {
  return s !== null && pending === null && s.enabled && s.state === 'listening';
}

const DAY_MS = 86_400_000;
/** From here on the row asks to come home once (docs/mobile-relay-plan.md 4.2). */
export const EXPIRY_WARNING_DAYS = 30;

export interface RemoteDevice {
  deviceId: string;
  name: string | null;
  platform: DevicePlatform | null;
  /** Everything to revoke so the device cannot come back with a renewed certificate. */
  certificateIds: string[];
  /** Connected through the relay right now, with any of its certificates. */
  inUse: boolean;
  lastUsedAt: string | null;
  expiresAt: string;
  /** Whole days left, rounded up; 0 when it has run out. */
  daysLeft: number;
}

/**
 * One row per device. While a renewal is under way a device has two usable
 * certificates (the one in use and the pending one): the row shows the later
 * expiry and revoking takes both.
 */
export function remoteDevices(
  certificates: readonly DeviceCertificate[],
  paired: readonly PairedDevice[],
  now: number = Date.now(),
): RemoteDevice[] {
  const byDevice = new Map<string, DeviceCertificate[]>();
  for (const c of certificates) {
    if (c.status === 'revoked' || c.status === 'superseded') continue;
    byDevice.set(c.device_id, [...(byDevice.get(c.device_id) ?? []), c]);
  }
  const rows = [...byDevice].map(([deviceId, all]): RemoteDevice => {
    const device = paired.find((d) => d.id === deviceId);
    const expiresAt = all.map((c) => c.expires_at).reduce((a, b) => (b > a ? b : a));
    const used = all.flatMap((c) => (c.last_used_at === null ? [] : [c.last_used_at])).sort();
    return {
      deviceId,
      name: device?.name ?? null,
      platform: device?.platform ?? null,
      certificateIds: all.filter((c) => c.status !== 'expired').map((c) => c.id),
      inUse: all.some((c) => c.connected),
      lastUsedAt: used.at(-1) ?? null,
      expiresAt,
      daysLeft: Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / DAY_MS)),
    };
  });
  return rows.sort(
    (a, b) =>
      Number(b.inUse) - Number(a.inUse) ||
      (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? '') ||
      b.expiresAt.localeCompare(a.expiresAt),
  );
}

/** The certificate a phone got since `known` was read: the code on screen was used. */
export function newlyRegistered(
  certificates: readonly DeviceCertificate[],
  known: ReadonlySet<string>,
): DeviceCertificate | null {
  return (
    certificates.find(
      (c) => !known.has(c.id) && (c.status === 'pending' || c.status === 'active'),
    ) ?? null
  );
}

/** `7K3MQX9T…` -> `7K3M QX9T …`, easier to compare by eye. */
export function groupCode(code: string): string {
  return code.match(/.{1,4}/g)?.join(' ') ?? code;
}

export interface QrArt {
  size: number;
  path: string;
}

/** Drawn here, on this Mac: the link carries the one-time code. */
export function qrArt(text: string): QrArt {
  const cells = toQR(text);
  const size = Math.sqrt(cells.length);
  let path = '';
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (cells[y * size + x] !== 1) continue;
      let run = 1;
      while (x + run < size && cells[y * size + x + run] === 1) run += 1;
      path += `M${String(x)} ${String(y)}h${String(run)}v1h-${String(run)}z`;
      x += run;
    }
  }
  return { size, path };
}

/** The Shadowrocket rules that keep remote access off the proxy (docs/mobile-relay-plan.md 2.2). */
export function directRules(s: Pick<RelayStatus, 'relay' | 'relay_ip'>): string[] {
  if (s.relay === null) return [];
  const rules = [`DOMAIN,${s.relay.host},DIRECT`];
  if (s.relay_ip !== null) {
    const bits = s.relay_ip.includes(':') ? 128 : 32;
    rules.push(
      `${bits === 128 ? 'IP-CIDR6' : 'IP-CIDR'},${s.relay_ip}/${String(bits)},DIRECT,no-resolve`,
    );
  }
  return rules;
}
