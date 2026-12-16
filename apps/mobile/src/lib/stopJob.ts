export type StopState = 'idle' | 'stopping' | 'failed';

/**
 * Ask the service to cancel a job. `ok` when it accepted, or when the job was already over
 * (a 404/409 answer); `failed` when the request itself did not get through (offline, timeout).
 */
export async function requestStop(
  cancel: (id: string) => Promise<unknown>,
  id: string,
  isGone: (err: unknown) => boolean,
): Promise<'ok' | 'failed'> {
  try {
    await cancel(id);
    return 'ok';
  } catch (err) {
    return isGone(err) ? 'ok' : 'failed';
  }
}
