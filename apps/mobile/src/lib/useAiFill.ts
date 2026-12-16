import type { CreatorHubClient } from '@qiu-creator/api-client';
import { ApiError } from '@qiu-creator/api-client';
import type { AiJobRecord, ExtractPublishDataRequest, Platform } from '@qiu-creator/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { FillGuard, runErrorKey, type FieldRow, type RunErrorKey } from './aiFill.ts';
import { createIdempotencyKey } from './format.ts';

/** One field of one platform, as the screen names it. */
export const slotOf = (platform: Platform | 'work', field: string): string =>
  `${platform}:${field}`;

export interface SlotState {
  status: 'running' | 'done' | 'failed';
  result?: FieldRow;
}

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
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);

function resultOf(job: AiJobRecord): {
  fields: FieldRow[];
  workFields: FieldRow[];
  before: Partial<Record<Platform, number>>;
  beforeWork: string | undefined;
} {
  const json = job.result?.json;
  const fields: FieldRow[] = [];
  let workFields: FieldRow[] = [];
  let beforeWork: string | undefined;
  const before: Partial<Record<Platform, number>> = {};
  if (typeof json === 'object' && json !== null) {
    const r = json as {
      platform?: Platform;
      before_revision?: number;
      fields?: FieldRow[];
      platforms?: { platform: Platform; before_revision: number }[];
      work_fields?: FieldRow[];
      before_work_revision?: string;
    };
    workFields = r.work_fields ?? [];
    beforeWork = r.before_work_revision;
    for (const f of r.fields ?? []) fields.push(f);
    if (r.platform !== undefined && r.before_revision !== undefined)
      before[r.platform] = r.before_revision;
    for (const p of r.platforms ?? []) before[p.platform] = p.before_revision;
  }
  return { fields, workFields, before, beforeWork };
}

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
  submit: (request: ExtractPublishDataRequest, slots: readonly string[]) => Promise<void>;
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

  const apply = useCallback((job: AiJobRecord, names: readonly string[]) => {
    const { fields, workFields, before, beforeWork } = resultOf(job);
    const live = job.progress?.fields ?? [];
    const rows: readonly FieldRow[] = fields.length > 0 ? fields : live;
    const liveWork = (job.progress as { work_fields?: FieldRow[] } | null | undefined)?.work_fields;
    const workRows: readonly FieldRow[] = workFields.length > 0 ? workFields : (liveWork ?? []);
    const next: Record<string, SlotState> = {};
    let done = 0;
    for (const name of names) {
      const [platform, field] = name.split(':') as [Platform | 'work', string];
      const row =
        platform === 'work'
          ? workRows.find((r) => r.field === field)
          : rows.find((r) => r.field === field && (r.platform ?? platform) === platform);
      if (row === undefined) {
        next[name] = { status: 'running' };
        continue;
      }
      if (row.status === 'pending' || row.status === 'running') {
        next[name] = { status: 'running' };
      } else {
        done += 1;
        next[name] = {
          status: row.status === 'failed' ? 'failed' : 'done',
          result: row,
        };
      }
    }
    const finished = TERMINAL.has(job.status);
    if (!alive.current) return finished;
    setSlots((prev) => ({ ...prev, ...next }));
    setRun({
      jobId: job.id,
      slots: names,
      before,
      beforeWork,
      finished,
      error:
        finished && job.status !== 'succeeded' ? runErrorKey(job.error_code ?? null, false) : null,
      errorDetail: job.error_detail ?? undefined,
      at: Math.min(names.length, done + 1),
    });
    return finished;
  }, []);

  const follow = useCallback(
    async (jobId: string, names: readonly string[]) => {
      if (followingJob.current === jobId) return;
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
          if (apply(job, names)) {
            if (job.status === 'succeeded') onWritten();
            return;
          }
          await new Promise<void>((resolve) => {
            setTimeout(resolve, POLL_MS);
          });
          if (!alive.current) return;
        }
      } catch {
        // Connection lost while following: the job keeps running on the Mac.
        // The next foreground or reconnect picks it up again.
      } finally {
        if (followingJob.current === jobId) followingJob.current = null;
      }
    },
    [client, apply, onWritten],
  );

  const submit = useCallback(
    async (request: ExtractPublishDataRequest, names: readonly string[]) => {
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
      try {
        const key = guard.keyFor(names.join('+'));
        const res = await client.ai.extract(workId, request, { idempotencyKey: key });
        await follow(res.job.id, names);
        for (const n of names) guard.finish(n);
        guard.finish(names.join('+'));
      } catch (err) {
        const code = err instanceof ApiError ? (err.code ?? null) : null;
        const lost = !(err instanceof ApiError);
        for (const n of names) {
          if (lost) guard.release(n);
          else guard.finish(n);
        }
        if (!lost) guard.finish(names.join('+'));
        if (!alive.current) return;
        setSlots((prev) =>
          Object.fromEntries(Object.entries(prev).filter(([k]) => !names.includes(k))),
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
      }
    },
    [client, workId, online, supported, guard, follow],
  );

  // Back from the background, or back online: pick a job still running up again.
  const resume = useCallback(async () => {
    if (!online) return;
    try {
      const list = await client.ai.jobs({ work_id: workId, status: 'running' });
      const job = list.items.find((j) => j.task?.type === 'platform_extract');
      if (job === undefined || followingJob.current !== null) return;
      const names =
        runSlots.current.length > 0
          ? runSlots.current
          : (job.progress?.fields ?? []).map((f) => slotOf(f.platform ?? 'xiaohongshu', f.field));
      if (names.length > 0) void follow(job.id, names);
    } catch {
      // Still offline: nothing to resume yet.
    }
  }, [client, workId, online, follow]);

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

  const running = Object.values(slots).some((s) => s.status === 'running');
  return { slots, run, running, submit, dismiss };
}
