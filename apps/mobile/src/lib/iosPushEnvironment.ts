import {
  applicationId,
  ApplicationReleaseType,
  getIosApplicationReleaseTypeAsync,
  getIosPushNotificationServiceEnvironmentAsync,
} from 'expo-application';
import { expo } from '../../app.json';
import { resolvePushEnvironment } from './reminders';

export async function iosPushEnvironment() {
  if (applicationId !== expo.ios.bundleIdentifier) return null;
  return resolvePushEnvironment({
    debug: __DEV__,
    profile: getIosPushNotificationServiceEnvironmentAsync,
    isStoreBuild: async () =>
      (await getIosApplicationReleaseTypeAsync()) === ApplicationReleaseType.APP_STORE,
  });
}
