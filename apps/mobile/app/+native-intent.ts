import { takeRelayLink } from '../src/lib/relayInvitations';

export function redirectSystemPath(event: { path: string; initial: boolean }): string | null {
  return takeRelayLink(event.path, event.initial);
}
