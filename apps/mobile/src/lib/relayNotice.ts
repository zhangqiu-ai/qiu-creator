/** What the app says about a slow or broken connection (docs/mobile-relay-plan.md 8.2). */
import { isTailscaleAddress, type EndpointRouterState } from './endpointRouter.ts';
import type { RelayNetwork } from './relayNative.ts';

export type RelayNotice =
  'slow_vpn' | 'slow_network' | 'unreachable' | 'unreachable_vpn' | 'ended' | 'tailscale_off';

const SLOW_HANDSHAKE_MS = 800;
const HANDSHAKES_TO_JUDGE = 5;

export function medianOf(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

/** A VPN that answers names with addresses of its own (198.18.0.0/15), as Shadowrocket does. */
export function isFakeAddress(address: string): boolean {
  return /^198\.1[89]\./.test(address);
}

/** Tailscale has its own route, so here a VPN means one the relay could be going through. */
export function otherVpnUp(network: RelayNetwork): boolean {
  return network.vpnAddresses.some((address) => !isTailscaleAddress(address));
}

export function tailscaleUp(network: RelayNetwork): boolean {
  return network.vpnAddresses.some(isTailscaleAddress);
}

export function isSlow(network: RelayNetwork): boolean {
  return (
    network.handshakes.length >= HANDSHAKES_TO_JUDGE &&
    (medianOf(network.handshakes) ?? 0) > SLOW_HANDSHAKE_MS
  );
}

/** The banner comes once a day and can be closed, so the diagnostics page asks this itself. */
export function relaySlowedByVpn(network: RelayNetwork): boolean {
  return isSlow(network) && otherVpnUp(network);
}

export function relayNoticeOf(
  state: EndpointRouterState,
  online: boolean,
  network: RelayNetwork,
): RelayNotice | null {
  if (!state.relayEnrolled) return null;
  if (state.mode === 'remote' && state.tailscaleUp === false) return 'tailscale_off';
  if (state.relayEnded && !(online && state.activeRoute === 'lan')) return 'ended';
  const vpn = otherVpnUp(network);
  if (!online) {
    if (state.relayFailure === null) return null;
    return vpn ? 'unreachable_vpn' : 'unreachable';
  }
  if (state.activeRoute !== 'relay' || !isSlow(network)) return null;
  return vpn ? 'slow_vpn' : 'slow_network';
}

/** Slow notices come at most once a day on one network; the others stay while they are true. */
export class NoticeGate {
  private shown: string | null = null;
  private last: string | null;

  constructor(last: string | null) {
    this.last = last;
  }

  /** The key of the last slow notice, to be remembered between launches. */
  get key(): string | null {
    return this.last;
  }

  pass(notice: RelayNotice | null, networkId: string | null, today: string): RelayNotice | null {
    if (notice !== 'slow_vpn' && notice !== 'slow_network') {
      this.shown = null;
      return notice;
    }
    const key = `${today} ${networkId ?? ''}`;
    if (this.shown === key) return notice;
    if (this.last === key) return null;
    this.shown = key;
    this.last = key;
    return notice;
  }

  dismiss(): void {
    this.shown = null;
  }
}
