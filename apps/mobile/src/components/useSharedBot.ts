import type { CreatorHubClient } from '@qiu-creator/api-client';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { ALWAYS_FOCUSED, type FocusSignal, whileFocused } from '../lib/focusSignal';
import { sharedBotSession } from '../lib/sharedBotSession';

/** Polls while enabled, focused and the app is active; focus changes do not re-render. */
export function useSharedBot(
  client: CreatorHubClient,
  enabled: boolean,
  endpointEpoch: number,
  focus: FocusSignal = ALWAYS_FOCUSED,
) {
  const bot = sharedBotSession(client);
  const state = useSyncExternalStore(bot.subscribe, bot.snapshot);
  useEffect(() => {
    if (!enabled) return;
    return whileFocused(focus, () => {
      let stop: (() => void) | undefined;
      const sync = (status: string) => {
        stop?.();
        stop = status === 'active' ? bot.startPolling() : undefined;
      };
      const subscription = AppState.addEventListener('change', sync);
      sync(AppState.currentState ?? 'active');
      return () => {
        subscription.remove();
        stop?.();
      };
    });
  }, [bot, enabled, endpointEpoch, focus]);
  return { bot, state };
}
