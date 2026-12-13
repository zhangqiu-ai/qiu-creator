import type { ReminderState } from '@qiu-creator/contracts';
import * as Notifications from 'expo-notifications';
import { Alert, Linking } from 'react-native';
import { iosPushEnvironment } from './iosPushEnvironment';
import {
  ensureMobileReminderReady,
  FOREGROUND_NOTIFICATION_BEHAVIOR,
  syncLocalReminderNotifications,
  type LocalNotificationSchedulerPort,
  type LocalReminderRequest,
  type MobileReminderRuntimePort,
  type ReminderApiPort,
} from './reminders';

let foregroundConfigured = false;
const RECENT_FOREGROUND_RULE_TTL_MS = 60_000;
const recentForegroundRules = new Map<string, number>();

function extractRuleIdFromNotification(notification: Notifications.Notification): string | null {
  const data = notification.request.content.data;
  const fromData = data?.reminder_rule_id;
  if (typeof fromData === 'string' && fromData) return fromData;
  const trigger = notification.request.trigger;
  if (trigger && 'payload' in trigger && trigger.payload && typeof trigger.payload === 'object') {
    const fromPayload = trigger.payload.reminder_rule_id;
    if (typeof fromPayload === 'string' && fromPayload) return fromPayload;
  }
  return null;
}

export function configureForegroundNotifications(): void {
  if (foregroundConfigured) return;
  try {
    Notifications.setNotificationHandler({
      handleNotification: (notification) => {
        const ruleId = extractRuleIdFromNotification(notification);
        if (ruleId) {
          const now = Date.now();
          for (const [key, seenAt] of recentForegroundRules) {
            if (now - seenAt > RECENT_FOREGROUND_RULE_TTL_MS) {
              recentForegroundRules.delete(key);
            }
          }
          const prev = recentForegroundRules.get(ruleId);
          if (prev !== undefined && now - prev <= RECENT_FOREGROUND_RULE_TTL_MS) {
            return Promise.resolve({
              shouldShowBanner: false,
              shouldShowList: false,
              shouldPlaySound: false,
              shouldSetBadge: false,
            });
          }
          recentForegroundRules.set(ruleId, now);
        }
        return Promise.resolve({ ...FOREGROUND_NOTIFICATION_BEHAVIOR });
      },
    });
    foregroundConfigured = true;
  } catch {
    // Safe fallback in headless test harnesses without native NotificationCenter.
  }
}

function toExpoTrigger(
  trigger: LocalReminderRequest['trigger'],
): Notifications.NotificationTriggerInput {
  switch (trigger.type) {
    case 'daily':
      return {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: trigger.hour,
        minute: trigger.minute,
      };
    case 'weekly':
      return {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        weekday: trigger.weekday,
        hour: trigger.hour,
        minute: trigger.minute,
      };
    case 'date':
      return {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: trigger.date,
      };
    case 'calendar':
      return {
        type: Notifications.SchedulableTriggerInputTypes.CALENDAR,
        hour: trigger.hour,
        minute: trigger.minute,
        ...(trigger.weekday !== undefined ? { weekday: trigger.weekday } : {}),
        timezone: trigger.timezone,
        repeats: true,
      };
  }
}

export const nativeNotificationScheduler: LocalNotificationSchedulerPort = {
  getPermissionsAsync: () => Notifications.getPermissionsAsync(),
  getAllScheduledNotificationsAsync: () => Notifications.getAllScheduledNotificationsAsync(),
  cancelScheduledNotificationAsync: (identifier) =>
    Notifications.cancelScheduledNotificationAsync(identifier),
  scheduleNotificationAsync: (request) =>
    Notifications.scheduleNotificationAsync({
      identifier: request.identifier,
      content: request.content,
      trigger: toExpoTrigger(request.trigger),
    }),
};

export const nativeMobileReminderRuntime: MobileReminderRuntimePort = {
  scheduler: nativeNotificationScheduler,
  requestPermissions: (req) => Notifications.requestPermissionsAsync(req),
  environment: iosPushEnvironment,
  token: Notifications.getDevicePushTokenAsync,
  confirmEnablePrompt: ({ title, body, cancelText, confirmText }) =>
    new Promise<boolean>((resolve) => {
      Alert.alert(
        title,
        body,
        [
          {
            text: cancelText,
            style: 'cancel',
            onPress: () => {
              resolve(false);
            },
          },
          {
            text: confirmText,
            style: 'default',
            onPress: () => {
              resolve(true);
            },
          },
        ],
        {
          cancelable: true,
          onDismiss: () => {
            resolve(false);
          },
        },
      );
    }),
  confirmDeniedPrompt: ({ title, body, cancelText, openSettingsText }) =>
    new Promise<boolean>((resolve) => {
      Alert.alert(
        title,
        body,
        [
          {
            text: cancelText,
            style: 'cancel',
            onPress: () => {
              resolve(false);
            },
          },
          {
            text: openSettingsText,
            style: 'default',
            onPress: () => {
              resolve(true);
            },
          },
        ],
        {
          cancelable: true,
          onDismiss: () => {
            resolve(false);
          },
        },
      );
    }),
  openSettings: async () => {
    await Linking.openSettings();
  },
};

export function ensureMobileRemindersOnDevice(
  api: ReminderApiPort,
  options: { interactive: boolean; state?: ReminderState },
) {
  configureForegroundNotifications();
  return ensureMobileReminderReady(api, nativeMobileReminderRuntime, options);
}

export function syncLocalRemindersOnDevice(api: ReminderApiPort, state?: ReminderState) {
  configureForegroundNotifications();
  return syncLocalReminderNotifications(api, nativeNotificationScheduler, { state });
}
