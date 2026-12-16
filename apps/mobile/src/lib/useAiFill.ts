import type { CreatorHubClient } from '@qiu-creator/api-client';
import { ApiError } from '@qiu-creator/api-client';
import { requestStop, type StopState } from './stopJob.ts';
import type { AiJobRecord, Platform } from '@qiu-creator/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  batchKeyName,
  FillGuard,
  requestFingerprint,
  runErrorKey,
  slotStatesFromJob,
  slotsFromTask,
  type FillBatch,
  type RunErrorKey,
  type SlotState,
} from './aiFill.ts';
import { createIdempotencyKey } from './format.ts';

/** One field of one platform, as the screen names it. */
export const slotOf = (platform: Platform | 'work', field: string): string =>
  `${platform}:${field}`;

export type { SlotState } from './aiFill.ts';

export interface FillRun {
  jobId: string | null;
  /** The slots this run covers, in order. */
  slots: readonly string[];
  /** Per platform: the revision before the first write, for undo. */
  before: Readonly<Partial<Record<Platform, number>>>;
  /** The work's own revision before a `work:` write, for undo. */
  beforeWork?: string | undefined;
  finished: boolean;
  error: RunErrorKey | null;
  errorDetail?: string | undefined;
  /** 第幾項（1 起算）. */
  at: number;
}

/** How long a lost connection is waited out before the screen stops following. */
const FOLLOW_GIVE_UP_MS = 10 * 60 * 1000;
const POLL_MS = 1200;

/**
 * Runs AI fills against the Mac and follows them to the end (QC-274). A field
 * is never sent twice at once; a lost connection frees the field and keeps the
 * idempotency key so a retry is the same job; a job still running when the app
 * comes back to the foreground is picked up again from the service.
 */
export function useAiFill(input: {
  client: CreatorHubClient;
  workId: string;
  /** False while offline or reconnecting. */
  online: boolean;
  /** False: the Mac is too old for the new requests; nothing may be sent. */
  supported: boolean;
  /** Called after fields were written, so the screen reloads its variants. */
  onWritten: () => void;
}): {
  slots: Readonly<Record<string, SlotState>>;
  run: FillRun | null;
  running: boolean;
  submit: (batches: readonly FillBatch[]) => Promise<void>;
  /** 「停止」: cancel the running job; what it already wrote stays (and can be undone). */
  stop: () => void;
  /** `stopping` from the press until the job ends; `failed` when the request did not get through. */
  stopState: StopState;
  dismiss: () => void;
} {
  const { client, workId, online, supported, onWritten } = input;
  const guard = useMemo(() => new FillGuard(createIdempotencyKey), []);
  const [slots, setSlots] = useState<Record<string, SlotState>>({});
  const [run, setRun] = useState<FillRun | null>(null);
  const alive = useRef(true);
  const followingJob = useRef<string | null>(null);
  const runSlots = useRef<readonly string[]>([]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const apply = useCallback(
    (job: AiJobRecord, names: readonly string[], offset = 0, all = names) => {
      const { next, done, finished, dropped, before, beforeWork } = slotStatesFromJob(job, names);
      if (!alive.current) return finished;
      setSlots((prev) => {
        const merged = { ...prev, ...next };
        return Object.fromEntries(Object.entries(merged).filter(([k]) => !dropped.includes(k)));
      });
      setRun({
        jobId: job.id,
        slots: all,
        before,
        beforeWork,
        finished,
        error:
          finished && job.status !== 'succeeded' && job.status !== 'cancelled'
            ? runErrorKey(job.error_code ?? null, false)
            : null,
        errorDetail: job.error_detail ?? undefined,
        at: Math.min(all.length, offset + done + 1),
      });
      return finished;
    },
    [],
  );

  /** The follow ended without an answer: nothing may keep turning for ever. */
  const settle = useCallback((names: readonly string[], error: RunErrorKey, lost: boolean) => {
    if (!alive.current) return;
    setSlots((prev) => {
      const next: Record<string, SlotState> = {};
      for (const [name, slot] of Object.entries(prev)) {
        if (!names.includes(name) || slot.status !== 'running') {
          next[name] = slot;
        } else if (!lost) {
          const field = name.split(':')[1] ?? '';
          next[name] = { status: 'failed', result: { field, status: 'failed', error_code: null } };
        }
      }
      return next;
    });
    setRun((prev) => (prev === null ? prev : { ...prev, finished: true, error }));
  }, []);

  const follow = useCallback(
    async (
      jobId: string,
      names: readonly string[],
      offset = 0,
      all: readonly string[] = names,
    ): Promise<'done' | 'failed' | 'lost'> => {
      if (followingJob.current === jobId) return 'done';
      followingJob.current = jobId;
      try {
        const giveUpAt = Date.now() + FOLLOW_GIVE_UP_MS;
        for (;;) {
          let job: Awaited<ReturnType<typeof client.ai.job>>;
          try {
            job = await client.ai.job(jobId);
          } catch (err) {
            // A dropped connection is not the end: the job keeps running on the
            // Mac, so keep asking until it answers (or this has gone on too long).
            if (err instanceof ApiError || Date.now() > giveUpAt || !alive.current) throw err;
            await new Promise<void>((resolve) => {
              setTimeout(resolve, POLL_MS * 2);
            });
            continue;
          }
          if (apply(job, names, offset, all)) {
            if (job.status === 'succeeded') onWritten();
            return job.status === 'succeeded' ? 'done' : 'failed';
          }
          await new Promise<void>((resolve) => {
            setTimeout(resolve, POLL_MS);
          });
          if (!alive.current) return 'lost';
        }
      } catch (err) {
        // The service answered with an error, or the connection stayed gone: either
        // way the fields end in a state (failed, or free to be sent again), never
        // in a spinner that stays. A job still running is picked up again on
        // the next foreground or reconnect.
        if (err instanceof ApiError) {
          settle(names, 'other', false);
          return 'failed';
        }
        settle(names, 'offline', true);
        return 'lost';
      } finally {
        if (followingJob.current === jobId) followingJob.current = null;
      }
    },
    [client, apply, onWritten, settle],
  );

  const submit = useCallback(
    async (batches: readonly FillBatch[]) => {
      const names = batches.flatMap((b) => b.slots);
      if (names.length === 0) return;
      if (!supported) {
        setRun({ jobId: null, slots: names, before: {}, finished: true, error: 'old_mac', at: 1 });
        return;
      }
      const free = names.filter((n) => guard.begin(n));
      if (free.length !== names.length) {
        for (const n of free) guard.release(n);
        return; // some of it is already running: never send twice
      }
      runSlots.current = names;
      if (!online) {
        for (const n of names) guard.release(n);
        setRun({ jobId: null, slots: names, before: {}, finished: true, error: 'offline', at: 1 });
        return;
      }
      setSlots((prev) => ({
        ...prev,
        ...Object.fromEntries(names.map((n) => [n, { status: 'running' }])),
      }));
      setRun({ jobId: null, slots: names, before: {}, finished: false, error: null, at: 1 });
      let offset = 0;
      for (const batch of batches) {
        const keyName = batchKeyName(batch.slots);
        try {
          // The key belongs to this exact content: a retry of the same request
          // reuses it, a changed one gets a new key.
          const key = guard.keyFor(keyName, requestFingerprint(batch.request));
          const res = await client.ai.extract(workId, batch.request, { idempotencyKey: key });
          const outcome = await follow(res.job.id, batch.slots, offset, names);
          for (const n of batch.slots) guard.finish(n);
          guard.finish(keyName);
          if (outcome === 'lost') {
            for (const n of names.slice(offset + batch.slots.length)) guard.release(n);
            return;
          }
          if (outcome === 'failed') {
            for (const n of names.slice(offset + batch.slots.length)) {
              guard.finish(n);
            }
            if (alive.current) {
              setSlots((prev) =>
                Object.fromEntries(
                  Object.entries(prev).filter(
                    ([k]) => !names.slice(offset + batch.slots.length).includes(k),
                  ),
                ),
              );
            }
            return;
          }
        } catch (err) {
          const code = err instanceof ApiError ? (err.code ?? null) : null;
          const lost = !(err instanceof ApiError);
          const rest = names.slice(offset);
          for (const n of rest) {
            if (lost) guard.release(n);
            else guard.finish(n);
          }
          if (!lost) guard.finish(keyName);
          if (!alive.current) return;
          setSlots((prev) =>
            Object.fromEntries(Object.entries(prev).filter(([k]) => !rest.includes(k))),
          );
          setRun({
            jobId: null,
            slots: names,
            before: {},
            finished: true,
            error: runErrorKey(code, lost),
            errorDetail: err instanceof Error ? err.message : undefined,
            at: 1,
          });
          return;
        }
        offset += batch.slots.length;
      }
    },
    [client, workId, online, supported, guard, follow],
  );

  // Back from the background, or back online: pick a job still waiting or
  // running up again (what it covers is on the task the service recorded).
  const resume = useCallback(async () => {
    if (!online) return;
    try {
      const [queued, running] = await Promise.all([
        client.ai.jobs({ work_id: workId, status: 'queued' }),
        client.ai.jobs({ work_id: workId, status: 'running' }),
      ]);
      const job = [...running.items, ...queued.items].find(
        (j) => j.task?.type === 'platform_extract',
      );
      if (job === undefined || followingJob.current !== null) return;
      const task = job.task;
      if (task?.type !== 'platform_extract') return;
      const names = slotsFromTask(task);
      if (names.length === 0) return;
      const free = names.filter((n) => guard.begin(n));
      void follow(job.id, names).finally(() => {
        for (const n of free) guard.finish(n);
      });
    } catch {
      // Still offline: nothing to resume yet.
    }
  }, [client, workId, online, follow, guard]);

  useEffect(() => {
    void resume();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void resume();
    });
    return () => {
      sub.remove();
    };
  }, [resume]);

  const dismiss = useCallback(() => {
    setRun(null);
    setSlots({});
  }, []);

  const [stopState, setStopState] = useState<StopState>('idle');
  const stopJobId = run?.finished === true ? null : (run?.jobId ?? null);
  useEffect(() => {
    // A new job, or none: the last stop no longer applies.
    setStopState('idle');
  }, [stopJobId]);
  const stop = useCallback(() => {
    if (stopJobId === null || stopState === 'stopping') return;
    setStopState('stopping');
    void requestStop(
      (id) => client.ai.cancel(id),
      stopJobId,
      (err) => err instanceof ApiError && (err.status === 404 || err.status === 409),
    ).then((out) => {
      if (alive.current && out === 'failed') setStopState('failed');
    });
  }, [client, stopJobId, stopState]);

  const running = Object.values(slots).some((s) => s.status === 'running');
  return { slots, run, running, submit, stop, stopState, dismiss };
}
