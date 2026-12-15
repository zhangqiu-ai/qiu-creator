import { clearInitialURL } from 'expo-linking';
import { takeRelayLink } from '../src/lib/relayInvitations';

export function redirectSystemPath(event: { path: string; initial: boolean }): string | null {
  const path = takeRelayLink(event.path, event.initial);
  // The system keeps the last link, code included, and hands it out again when the app reloads.
  if (path !== event.path) clearInitialURL();
  return path;
}
