import { PublicationSchema, type ChangeEvent, type Publication } from '@qiu-creator/contracts';

/**
 * 傳到草稿箱 runs in the service (QC-137): when a send ends while no App
 * window is in front — or with every window closed — the main process says so
 * with a system notification. It hears `publication.changed` from the event
 * stream it already reads, and reads the send for its title and account.
 */

/** Ends worth a notification: done, failed, or waiting for a choice. */
const ENDS = new Set(['succeeded', 'failed', 'needs_action']);

/** The send to read when an event says one ended; null otherwise. */
export function endedPublication(event: ChangeEvent): string | null {
  if (event.action !== 'publication.changed') return null;
  const id = event.data['publication_id'];
  const status = event.data['status'];
  return typeof id === 'string' && typeof status === 'string' && ENDS.has(status) ? id : null;
}

export type NoteKey = 'draft.notifyDone' | 'draft.notifyUpdated' | 'draft.notifyFailed';

/** What the notification says about a send. */
export function publicationNote(
  p: Publication,
): { key: NoteKey; title: string; account: string } | null {
  if (p.status === 'succeeded')
    return {
      key: p.action === 'update' ? 'draft.notifyUpdated' : 'draft.notifyDone',
      title: p.fields.title,
      account: p.account_name,
    };
  if (p.status === 'failed' || p.status === 'needs_action')
    return { key: 'draft.notifyFailed', title: p.fields.title, account: p.account_name };
  return null;
}

/** Reads one send from the service with the token (main process only). */
export async function readPublication(
  conn: { baseUrl: string; token: string },
  id: string,
  fetcher: typeof fetch = fetch,
): Promise<Publication | null> {
  const res = await fetcher(`${conn.baseUrl}/api/v1/publications/${encodeURIComponent(id)}`, {
    headers: { authorization: `Bearer ${conn.token}`, accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const parsed = PublicationSchema.safeParse(await res.json());
  return parsed.success ? parsed.data : null;
}
