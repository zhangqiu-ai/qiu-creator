import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { AiJobRecord } from '@qiu-creator/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JobWatch } from '../src/renderer/ai-session.js';

/**
 * QC-166: a job notice arriving while the watch was already reading was
 * answered by that older read, so the caller went on with a job that still
 * looked running until the next poll. Here every read waits to be answered,
 * so the order is fixed.
 */

const POLL_MS = 1000;

function watched() {
  const reads: { answer: (status: AiJobRecord['status']) => void; fail: () => void }[] = [];
  const client = {
    ai: {
      job: (id: string) =>
        new Promise<AiJobRecord>((resolve, reject) => {
          reads.push({
            answer: (status) => {
              resolve({ id, status } as AiJobRecord);
            },
            fail: () => {
              reject(new Error('offline'));
            },
          });
        }),
    },
  } as unknown as CreatorHubClient;
  const seen: AiJobRecord['status'][] = [];
  const watch = new JobWatch(
    client,
    'job',
    (job) => {
      seen.push(job.status);
    },
    POLL_MS,
  );
  const read = (index: number) => {
    const found = reads[index];
    if (found === undefined) throw new Error(`read ${String(index)} has not started`);
    return found;
  };
  /** Ask for a check and note when it resolves. */
  const ask = () => {
    const asked = { done: false, promise: Promise.resolve() };
    asked.promise = watch.check().then(() => {
      asked.done = true;
    });
    return asked;
  };
  return { watch, reads, read, seen, ask };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe('JobWatch (QC-166)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers a check asked during a read with a newer read', async () => {
    const { reads, read, seen, ask } = watched();
    await vi.advanceTimersByTimeAsync(POLL_MS); // the poll's read is on its way
    const asked = ask(); // the service says the job changed
    read(0).answer('running'); // answered from before the change
    await settle();
    expect(asked.done).toBe(false);
    expect(reads).toHaveLength(2);
    read(1).answer('succeeded');
    await asked.promise;
    expect(seen).toEqual(['running', 'succeeded']);
  });

  it('makes one more read for any number of checks during a read', async () => {
    const { reads, read, ask } = watched();
    const all = [ask(), ask(), ask(), ask()];
    read(0).answer('running');
    await settle();
    read(1).answer('running');
    await Promise.all(all.map((a) => a.promise));
    expect(reads).toHaveLength(2);
    // The poll goes on after that.
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(reads).toHaveLength(3);
  });

  it('does not poll while a read is on its way', async () => {
    const { reads, read, ask } = watched();
    const asked = ask();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(reads).toHaveLength(1);
    read(0).answer('running');
    await asked.promise;
    expect(reads).toHaveLength(1);
  });

  it('reads no more once the job is over, and reports that once', async () => {
    const { reads, read, seen, ask } = watched();
    const all = [ask(), ask()];
    read(0).answer('succeeded');
    await Promise.all(all.map((a) => a.promise));
    await ask().promise;
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(reads).toHaveLength(1);
    expect(seen).toEqual(['succeeded']);
  });

  it('still makes the read asked for when the one before it failed', async () => {
    const { read, seen, ask } = watched();
    ask();
    const asked = ask();
    read(0).fail();
    await settle();
    read(1).answer('failed');
    await asked.promise;
    expect(seen).toEqual(['failed']);
  });

  it('reads nothing after stop', async () => {
    const { watch, reads, read, seen, ask } = watched();
    const all = [ask(), ask()];
    watch.stop();
    read(0).answer('succeeded');
    await Promise.all(all.map((a) => a.promise));
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(reads).toHaveLength(1);
    expect(seen).toEqual([]);
  });
});
