import type { CreatorHubClient } from '@qiu-creator/api-client';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { sharedBotSession } from '../lib/sharedBot';

export function useSharedBot(client: CreatorHubClient, enabled: boolean, endpointEpoch: number) {
  const bot = sharedBotSession(client);
  const state = useSyncExternalStore(bot.subscribe, bot.snapshot);
  useEffect(() => {
    if (!enabled) return;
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
  }, [bot, enabled, endpointEpoch]);
  return { bot, state };
}
