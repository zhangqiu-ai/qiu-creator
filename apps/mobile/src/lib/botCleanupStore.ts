/*
 * Which message bubbles the Bot is cleaning up, so the rows can hide them while the overlay
 * performs and then close the gap (mobile-bot-cleanup).
 */

/** The author's message, or the Bot's reply, of one turn. */
export type CleanupPart = 'text' | 'reply';

/**
 * - `hidden`: the overlay draws the message now (its snapshot), the bubble itself is invisible.
 * - `fading`: Reduce Motion: the bubble fades out in place.
 * - `collapsing`: the message is gone; the gap closes with a spring.
 * - `removed`: nothing left to show.
 */
export type CleanupState = 'hidden' | 'fading' | 'collapsing' | 'removed';

export function cleanupKey(taskId: string, part: CleanupPart): string {
  return taskId + ':' + part;
}

export interface CleanupStore {
  get: (key: string) => CleanupState | undefined;
  set: (key: string, state: CleanupState) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createCleanupStore(): CleanupStore {
  const states = new Map<string, CleanupState>();
  const listeners = new Set<() => void>();
  return {
    get: (key) => states.get(key),
    set(key, state) {
      if (states.get(key) === state) return;
      states.set(key, state);
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Cleanups play one at a time, in order. While more are waiting, the Bot goes straight from one
 * message to the next instead of hopping home in between.
 */
export interface CleanupQueue<T> {
  push(job: T): void;
  /** Whether another job is waiting after the one playing. */
  hasNext(): boolean;
  /** Takes the next waiting job out of the queue (to merge it into the one playing). */
  take(): T | undefined;
  readonly size: number;
}

export function createCleanupQueue<T>(play: (job: T) => Promise<void>): CleanupQueue<T> {
  const waiting: T[] = [];
  let playing = false;
  const next = () => {
    const job = waiting.shift();
    if (job === undefined) {
      playing = false;
      return;
    }
    playing = true;
    void play(job).finally(next);
  };
  return {
    push(job) {
      waiting.push(job);
      if (!playing) next();
    },
    hasNext: () => waiting.length > 0,
    take: () => waiting.shift(),
    get size() {
      return waiting.length + (playing ? 1 : 0);
    },
  };
}
