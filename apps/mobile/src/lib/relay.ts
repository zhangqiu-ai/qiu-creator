import { requireOptionalNativeModule } from 'expo';
import { RelayGateway } from './relayGateway';
import type { RelayNative } from './relayNative';
import { createMobileClient, createTimedFetch, nativeFetch } from './client';
import { RelayLink } from './relayLink';
import { loadStoredRelay, saveStoredRelay } from './storage';

export const relayNative = requireOptionalNativeModule<RelayNative>('RelayGateway');
export const relayGateway = new RelayGateway(relayNative);
export const relayLink = new RelayLink({
  native: relayNative,
  gateway: relayGateway,
  api: (lanUrl, token) =>
    createMobileClient(lanUrl, token, createTimedFetch(nativeFetch, 10_000)).relay,
  storage: { load: loadStoredRelay, save: saveStoredRelay },
});
