import { requireOptionalNativeModule } from 'expo';
import { RelayGateway } from './relayGateway';
import type { RelayNative } from './relayNative';

export const relayNative = requireOptionalNativeModule<RelayNative>('RelayGateway');
export const relayGateway = new RelayGateway(relayNative);
