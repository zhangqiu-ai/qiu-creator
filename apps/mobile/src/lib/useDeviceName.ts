import { Platform } from 'react-native';
import { rt } from '../i18n/relay';

/** 這台手機, or 這台 iPad. */
export function useDeviceName(): string {
  return rt(Platform.OS === 'ios' && Platform.isPad ? 'thisPad' : 'thisPhone');
}
