import * as Notifications from 'expo-notifications';
import { uuid } from 'expo';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { AppState, useWindowDimensions } from 'react-native';
import { requestOpenBotScreen } from '../lib/botNavigation';
import { createMobileClient, createTimedFetch, nativeFetch } from '../lib/client';
import {
  configureForegroundNotifications,
  ensureMobileRemindersOnDevice,
  syncLocalRemindersOnDevice,
} from '../lib/mobileReminderRuntime';
import { Settings } from '../lib/nativePreferences';
import { receiptQueue } from '../lib/reminderReceipts';
import { inspectReminderNotification } from '../lib/reminders';
import { useSession } from '../state/session';

configureForegroundNotifications();

function inspectNotification(notification: Notifications.Notification) {
  const { identifier, trigger, content } = notification.request;
  const triggerType = trigger && 'type' in trigger ? trigger.type : undefined;
  const payload = trigger && 'payload' in trigger ? trigger.payload : undefined;
  return inspectReminderNotification({
    identifier,
    triggerType,
    payload,
    data: content.data,
  });
}

export function ReminderNotifications() {
  useEffect(() => {
    configureForegroundNotifications();
  }, []);

  const { ready, token } = useSession();
  if (!ready || !token) return null;
  const pairing = uuid.v5(token, '31736a7a-997f-4717-beef-92c0659abc52');
  return <PairedNotifications key={pairing} pairing={pairing} />;
}

function PairedNotifications({ pairing }: { pairing: string }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isPad = width >= 768;
  const { token, activeServerUrl, status, lastEvent } = useSession();
  const [queue] = useState(() => receiptQueue(pairing, Settings));
  const [, refresh] = useState(0);

  const openProactiveBot = useCallback(() => {
    requestOpenBotScreen();
    if (!isPad) {
      router.navigate('/ai-bot');
    }
  }, [isPad, router]);

  // Listen for incoming notifications and user taps (both local scheduled & remote APNs).
  useEffect(() => {
    const receive = (notification: Notifications.Notification, tapped = false) => {
      const info = inspectNotification(notification);
      if (!info.isReminder) return;
      if (info.ackId) {
        queue.enqueue(info.ackId, false);
        refresh((n) => n + 1);
      }
      if (tapped) {
        Notifications.clearLastNotificationResponse();
        openProactiveBot();
      }
    };
    const received = Notifications.addNotificationReceivedListener((n) => {
      receive(n, false);
    });
    const tapped = Notifications.addNotificationResponseReceivedListener((r) => {
      receive(r.notification, true);
    });
    const last = Notifications.getLastNotificationResponse();
    if (last) receive(last.notification, true);
    return () => {
      received.remove();
      tapped.remove();
    };
  }, [openProactiveBot, queue]);

  // Silently auto-register APNs (if already granted) and sync local iOS schedules on connect & foreground resume.
  useEffect(() => {
    if (status !== 'online' || !activeServerUrl) return;
    const api = createMobileClient(activeServerUrl, token, createTimedFetch(nativeFetch)).reminders;
    void ensureMobileRemindersOnDevice(api, { interactive: false });

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void ensureMobileRemindersOnDevice(api, { interactive: false });
      }
    });
    return () => {
      sub.remove();
    };
  }, [activeServerUrl, status, token]);

  // Re-sync local iOS schedules immediately whenever Mac emits `reminders.changed` or `backup.restored`.
  useEffect(() => {
    if (status !== 'online' || !activeServerUrl) return;
    if (lastEvent?.action === 'backup.restored') {
      const api = createMobileClient(
        activeServerUrl,
        token,
        createTimedFetch(nativeFetch),
      ).reminders;
      void ensureMobileRemindersOnDevice(api, { interactive: false });
      return;
    }
    if (lastEvent?.action !== 'reminders.changed') return;
    const api = createMobileClient(activeServerUrl, token, createTimedFetch(nativeFetch)).reminders;
    void syncLocalRemindersOnDevice(api);
  }, [activeServerUrl, lastEvent, status, token]);

  const next = queue.next();
  const due = next?.due;
  useEffect(() => {
    if (!next || due == null || status !== 'online' || !activeServerUrl) return;
    let live = true;
    // Pin both endpoint and identity through the GET/POST pair.
    const api = createMobileClient(activeServerUrl, token, createTimedFetch(nativeFetch)).reminders;
    const timer = setTimeout(
      () => {
        void queue
          .send(api, () => live)
          .then(() => {
            if (!live) return;
            refresh((n) => n + 1);
          });
      },
      Math.max(0, due - Date.now()),
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [activeServerUrl, token, status, queue, next, due]);

  return null;
}
