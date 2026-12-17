/*
 * What the Bot says while it works on an answer (QC-286 prototype): nothing for the first eight
 * seconds, just its own face thinking; one short line at 8 s and another at 20 s. With Reduce
 * Motion the face holds still and says 「正在想」 beside it instead.
 */
export const WAIT_STILL_MS = 8000;
export const WAIT_LONG_MS = 20000;

export type WaitLine = 'thinking' | 'still' | 'many' | 'long';

/** Which line goes beside the face after `elapsedMs`; null is the face alone. */
export function waitLine(input: {
  elapsedMs: number;
  reducedMotion: boolean;
  /** Several things were handed over at once: the later lines say so. */
  many?: boolean;
}): WaitLine | null {
  if (input.elapsedMs >= WAIT_STILL_MS) {
    if (input.many === true) return 'many';
    return input.elapsedMs >= WAIT_LONG_MS ? 'long' : 'still';
  }
  return input.reducedMotion ? 'thinking' : null;
}

/** Milliseconds until the line changes next; null when it will not. */
export function nextWaitChangeMs(elapsedMs: number): number | null {
  if (elapsedMs < WAIT_STILL_MS) return WAIT_STILL_MS - elapsedMs;
  if (elapsedMs < WAIT_LONG_MS) return WAIT_LONG_MS - elapsedMs;
  return null;
}
