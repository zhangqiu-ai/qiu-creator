import { useCallback } from 'react';
import { useSession } from '../state/session';
import { relayLink } from './relay';

/** Checks the connection again. Away from home it also times new connections to the Mac. */
export function useRecheck(): () => Promise<void> {
  const { status, activeRoute, reprobeEndpoints } = useSession();
  const viaRelay = status === 'online' && activeRoute === 'relay';
  return useCallback(async () => {
    if (viaRelay) await relayLink.measure();
    await reprobeEndpoints();
  }, [viaRelay, reprobeEndpoints]);
}
