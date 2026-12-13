import * as Notifications from 'expo-notifications';
import { uuid } from 'expo';
import React, { useEffect, useState } from 'react';
import { createMobileClient, createTimedFetch, nativeFetch } from '../lib/client';
import { Settings } from '../lib/nativePreferences';
import { receiptQueue } from '../lib/reminderReceipts';
import { notificationId } from '../lib/reminders';
import { useSession } from '../state/session';
import { ReminderSettings } from './ReminderSettings';

function receipt(notification: Notifications.Notification) {
  const { trigger, content } = notification.request;
  if (!trigger || !('type' in trigger) || trigger.type !== 'push') return;
  return notificationId(trigger.payload) ?? notificationId(content.data);
}

export function ReminderNotifications() {
  const { ready, token } = useSession();
  if (!ready || !token) return null;
  const pairing = uuid.v5(token, '31736a7a-997f-4717-beef-92c0659abc52');
  return <PairedNotifications key={pairing} pairing={pairing} />;
}

function PairedNotifications({ pairing }: { pairing: string }) {
  const { token, activeServerUrl, status } = useSession();
  const [queue] = useState(() => receiptQueue(pairing, Settings));
  const [selected, setSelected] = useState<string>();
  const [, refresh] = useState(0);
  useEffect(() => {
    const receive = (notification: Notifications.Notification, open = false) => {
      const id = receipt(notification);
      if (!id) return;
      queue.enqueue(id, open);
      refresh((n) => n + 1);
      if (open) Notifications.clearLastNotificationResponse();
    };
    const received = Notifications.addNotificationReceivedListener((n) => {
      receive(n);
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
  }, [queue]);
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
          .then((id) => {
            if (!live) return;
            if (id) setSelected(id);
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
  return selected && status === 'online' ? (
    <ReminderSettings
      notificationId={selected}
      onClose={() => {
        setSelected(undefined);
      }}
    />
  ) : null;
}
