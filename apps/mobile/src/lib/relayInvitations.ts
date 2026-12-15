/**
 * Where a scanned enrollment link goes. The link holds a secret code, so it is taken out of the
 * URL before navigation sees it and lives in memory only, until the enrollment screen takes it.
 */
import { readRelayInvitation, type RelayInvitation } from './relayEnrollment.ts';

const RELAY_LINK = /^(?:qiu-creator:)?\/{0,3}relay(?:[/?#]|$)/i;

/** `unreadable` is a relay link that isn't complete. */
export type OfferedInvitation = RelayInvitation | 'unreadable';

let offered: OfferedInvitation | null = null;
const listeners = new Set<() => void>();

function set(next: OfferedInvitation | null): void {
  offered = next;
  for (const listener of listeners) listener();
}

export const relayInvitations = {
  current: (): OfferedInvitation | null => offered,
  offer: set,
  clear: (): void => {
    set(null);
  },
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/**
 * For `app/+native-intent.ts`. A relay link never becomes a path: a cold start opens the first
 * screen instead, and an app that is already open stays where it is.
 */
export function takeRelayLink(path: string, initial: boolean): string | null {
  if (!RELAY_LINK.test(path)) return path;
  relayInvitations.offer(readRelayInvitation(path) ?? 'unreadable');
  return initial ? '/' : null;
}
