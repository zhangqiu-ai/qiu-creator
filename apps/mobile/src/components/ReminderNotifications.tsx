import * as Notifications from 'expo-notifications';
import React, { useEffect, useState } from 'react';
import { notificationId } from '../lib/reminders';
import { useSession } from '../state/session';
import { ReminderSettings } from './ReminderSettings';

function receipt(notification: Notifications.Notification) {
  const { trigger, content } = notification.request;
  if (!trigger || !('type' in trigger) || trigger.type !== 'push') return;
  return notificationId(trigger.payload) ?? notificationId(content.data);
}

export function ReminderNotifications() {
  const { client, status } = useSession();
  const [selected, setSelected] = useState<string>();
  const [pending, setPending] = useState<string[]>([]);
  useEffect(() => {
    const receive = (notification: Notifications.Notification, open = false) => {
      const id = receipt(notification);
      if (!id) return;
      setPending((ids) => (ids.includes(id) ? ids : [...ids, id]));
      if (open) {
        setSelected(id);
        Notifications.clearLastNotificationResponse();
      }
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
  }, []);
  const next = pending[0];
  useEffect(() => {
    if (!next || status !== 'online') return;
    let live = true;
    const done = () => {
      if (live) setPending((ids) => ids.filter((id) => id !== next));
    };
    void client.reminders.apply({ type: 'ack', notification_id: next }).then(done, done);
    return () => {
      live = false;
    };
  }, [client, next, status]);
  return selected && status === 'online' ? (
    <ReminderSettings
      notificationId={selected}
      onClose={() => {
        setSelected(undefined);
      }}
    />
  ) : null;
}
