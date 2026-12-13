import type { CreatorHubClient } from '@qiu-creator/api-client';
import { notificationId } from './reminders.ts';

type Api = CreatorHubClient['reminders'];
type Receipt = { id: string; attempts: number; due: number | null; open: boolean };
type Preferences = { get(key: string): unknown; set(values: Record<string, string>): void };

function valid(row: unknown): row is Receipt {
  return (
    !!row &&
    typeof row === 'object' &&
    'id' in row &&
    notificationId({ notification_id: row.id }) !== undefined &&
    'attempts' in row &&
    typeof row.attempts === 'number' &&
    Number.isSafeInteger(row.attempts) &&
    row.attempts >= 0 &&
    'due' in row &&
    (row.due === null || (typeof row.due === 'number' && Number.isFinite(row.due))) &&
    'open' in row &&
    typeof row.open === 'boolean'
  );
}

function permanent(error: unknown) {
  const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
  return (
    typeof status === 'number' && status >= 400 && status < 500 && ![408, 425, 429].includes(status)
  );
}

// The key is an opaque pairing UUID, never a token or a route. A null deadline parks
// a refused ID without claiming success or blocking the next receipt.
export function receiptQueue(pairing: string, preferences: Preferences) {
  const key = 'qc.mobile.receipts.' + pairing;
  const stored = preferences.get(key);
  let rows: Receipt[] = [];
  if (typeof stored === 'string') {
    try {
      const parsed: unknown = JSON.parse(stored);
      if (Array.isArray(parsed)) rows = parsed.filter(valid);
    } catch {
      // Never send unparseable data.
    }
  }
  function save() {
    preferences.set({ [key]: JSON.stringify(rows) });
  }
  function next() {
    return rows.filter((r) => r.due !== null).sort((a, b) => (a.due ?? 0) - (b.due ?? 0))[0];
  }
  return {
    next,
    enqueue(id: string, open: boolean) {
      if (!notificationId({ notification_id: id })) return;
      const item = rows.find((r) => r.id === id);
      if (item) item.open ||= open;
      else rows.push({ id, open, attempts: 0, due: 0 });
      save();
    },
    async send(api: Api, live: () => boolean, now = Date.now): Promise<string | undefined> {
      const row = next();
      if (!row || row.due === null || row.due > now() || !live()) return;
      try {
        // APNs carries no pairing identity. Never POST an ID from an old tap to a
        // different Mac. The server still checks the target device on ack.
        const state = await api.list();
        if (!live()) return;
        if (
          !state.notifications.some(
            (n) => n.channel === 'mobile' && n.id === row.id && n.is_current_device === true,
          )
        ) {
          row.due = null;
          save();
          return;
        }
        await api.apply({ type: 'ack', notification_id: row.id });
      } catch (error) {
        if (!live()) return;
        row.due = permanent(error)
          ? null
          : now() + Math.min(300000, 2000 * 2 ** Math.min(row.attempts, 8));
        row.attempts++;
        save();
        return;
      }
      if (!live()) return;
      rows = rows.filter((r) => r !== row);
      save();
      return row.open ? row.id : undefined;
    },
  };
}

export async function retireRegistration(
  previous: { token: string; urls: string[] },
  nextToken: string,
  hasNextUrl: boolean,
  connect: (url: string, token: string) => Api,
): Promise<boolean> {
  if (!previous.token || (previous.token === nextToken && hasNextUrl)) return true;
  for (const url of new Set(previous.urls.filter(Boolean))) {
    try {
      const state = await connect(url, previous.token).apply({ type: 'unregister_device' });
      if (!state.device_registered) return true;
    } catch {
      // Only try another endpoint from the previous pairing.
    }
  }
  return false;
}
