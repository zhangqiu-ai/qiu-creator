import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import type {
  ChangeEvent,
  CreatePublicationRequest,
  PublishErrorCode,
} from '@qiu-creator/contracts';
import { PUBLISH_ERROR_CODES } from '@qiu-creator/contracts';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  isActive,
  recordOf,
  stateOf,
  summaryOf,
  taskOf,
  type PublishState,
  type SendRecord,
  type SendTask,
  type WorkDraftSummary,
} from './draft-model.js';

/**
 * The App's view of 傳到草稿箱 (QC-137) over the service's publishing API:
 * the account, each work's latest send and the work list's summaries,
 * shared by the 排版 row, 設定 › 發布帳號, the work list, 歷史 and 匯入任務.
 * Sends run in the service and go on when a window closes; the store follows
 * them through `publication.changed` and the account through
 * `publishing.changed`. Everything that changes something outside this Mac is
 * one request the user pressed for; agents cannot make any of them.
 */

interface Snapshot {
  publish: PublishState;
  /** The latest send of each work (live, or the last one that ended in this run). */
  tasks: ReadonlyMap<string, SendTask>;
  summaries: ReadonlyMap<string, WorkDraftSummary>;
  /** All works' recent sends, newest first (匯入任務). */
  recent: readonly SendTask[];
}

export function errorCode(err: unknown): PublishErrorCode | null {
  const code = err instanceof ApiError ? err.code : undefined;
  return (PUBLISH_ERROR_CODES as readonly string[]).includes(code ?? '')
    ? (code as PublishErrorCode)
    : null;
}

export class DraftStore {
  private snap: Snapshot = {
    publish: { status: 'loading' },
    tasks: new Map(),
    summaries: new Map(),
    recent: [],
  };
  private readonly listeners = new Set<() => void>();
  private readonly finished = new Set<(task: SendTask) => void>();
  private started = false;

  constructor(readonly client: CreatorHubClient) {}

  get snapshot(): Snapshot {
    return this.snap;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.started) {
      this.started = true;
      if (typeof window !== 'undefined')
        window.creatorhub?.onEvent((event) => {
          this.onEvent(event);
        });
      void this.refreshState();
      void this.refreshRecent();
    }
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(change: Partial<Snapshot>): void {
    this.snap = { ...this.snap, ...change };
    for (const l of this.listeners) l();
  }

  private onEvent(event: ChangeEvent): void {
    if (event.action === 'publishing.changed') {
      void this.refreshState();
      return;
    }
    if (event.action !== 'publication.changed') return;
    const id = event.data['publication_id'];
    if (typeof id === 'string') void this.refreshTask(id);
  }

  private accountId(): string | null {
    return this.snap.publish.status === 'connected' ? this.snap.publish.account.id : null;
  }

  setTask(task: SendTask): void {
    const before = this.snap.tasks.get(task.workId);
    // An older send's late event does not replace a newer one.
    if (
      before !== undefined &&
      before.id !== task.id &&
      Date.parse(before.startedAt) > Date.parse(task.startedAt)
    )
      return;
    const recent = [task, ...this.snap.recent.filter((t) => t.id !== task.id)].slice(0, 50);
    this.set({ tasks: new Map(this.snap.tasks).set(task.workId, task), recent });
    if (before?.id === task.id && isActive(before) && !isActive(task)) {
      for (const l of this.finished) l(task);
      void this.refreshSummaries([task.workId]);
    }
  }

  async refreshTask(id: string): Promise<void> {
    try {
      this.setTask(taskOf(await this.client.publishing.publication(id)));
    } catch {
      // The next event reads it again.
    }
  }

  /** Called when a send ends (records to reload). */
  onFinished(listener: (task: SendTask) => void): () => void {
    this.finished.add(listener);
    return () => {
      this.finished.delete(listener);
    };
  }

  async refreshState(): Promise<void> {
    try {
      this.set({ publish: stateOf(await this.client.publishing.accounts()) });
    } catch {
      this.set({ publish: { status: 'none', connection: null, shipped: null } });
    }
  }

  async refreshRecent(): Promise<void> {
    try {
      const res = await this.client.publishing.recent(50);
      this.set({ recent: res.items.map(taskOf) });
    } catch {
      // Keeps what it had.
    }
  }

  /** Reads the summaries of these works (the work list, a work just sent). */
  async refreshSummaries(workIds: readonly string[]): Promise<void> {
    const ids = [...new Set(workIds)].slice(0, 200);
    if (ids.length === 0) return;
    try {
      const res = await this.client.publishing.summaries(ids);
      const next = new Map(this.snap.summaries);
      const tasks = new Map(this.snap.tasks);
      for (const s of res.items) {
        const sum = summaryOf(s, this.accountId());
        next.set(s.work_id, sum);
        if (sum.running !== null && !tasks.has(s.work_id)) tasks.set(s.work_id, sum.running);
      }
      this.set({ summaries: next, tasks });
    } catch {
      // Keeps what it had.
    }
  }

  /** This work's ended sends for 歷史, newest first. */
  async records(workId: string): Promise<readonly SendRecord[]> {
    const res = await this.client.publishing.forWork(workId);
    const sum = summaryOf(res.summary, this.accountId());
    this.set({ summaries: new Map(this.snap.summaries).set(workId, sum) });
    return res.items
      .filter((p) => p.status !== 'queued' && p.status !== 'running' && p.status !== 'needs_action')
      .map(recordOf);
  }

  async send(workId: string, input: CreatePublicationRequest): Promise<SendTask> {
    const task = taskOf(await this.client.publishing.send(workId, input));
    this.setTask(task);
    return task;
  }

  async resolve(task: SendTask, decision: 'retry' | 'skip' | 'accept_quality'): Promise<void> {
    this.setTask(taskOf(await this.client.publishing.resolve(task.id, { decision })));
  }

  async cancel(task: SendTask): Promise<void> {
    this.setTask(taskOf(await this.client.publishing.cancel(task.id)));
  }

  /** Forget an ended send on screen (its record stays in history). */
  dismiss(workId: string): void {
    const t = this.snap.tasks.get(workId);
    if (t === undefined || isActive(t)) return;
    const next = new Map(this.snap.tasks);
    next.delete(workId);
    this.set({ tasks: next });
  }
}

const stores = new WeakMap<CreatorHubClient, DraftStore>();

/** One store per service connection (a reconnect gives a new client). */
export function draftStore(client: CreatorHubClient): DraftStore {
  let store = stores.get(client);
  if (store === undefined) {
    store = new DraftStore(client);
    stores.set(client, store);
  }
  return store;
}

const EMPTY: Snapshot = {
  publish: { status: 'loading' },
  tasks: new Map(),
  summaries: new Map(),
  recent: [],
};
const noSubscribe = () => () => undefined;

/** No service yet (store null): nothing about drafts. */
function useSnapshot(store: DraftStore | null): Snapshot {
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, () => store?.snapshot ?? EMPTY);
}

export function usePublishState(store: DraftStore | null): PublishState {
  return useSnapshot(store).publish;
}

export function useWorkDraft(
  store: DraftStore | null,
  workId: string,
): { summary: WorkDraftSummary | null; task: SendTask | null } {
  const snap = useSnapshot(store);
  useEffect(() => {
    if (store !== null && workId !== '') void store.refreshSummaries([workId]);
  }, [store, workId]);
  return { summary: snap.summaries.get(workId) ?? null, task: snap.tasks.get(workId) ?? null };
}

/** The work list: summaries of the works shown. */
export function useDraftSummaries(
  store: DraftStore | null,
  workIds: readonly string[],
): ReadonlyMap<string, WorkDraftSummary> {
  const snap = useSnapshot(store);
  const key = workIds.join(',');
  useEffect(() => {
    if (store !== null && key !== '') void store.refreshSummaries(key.split(','));
  }, [store, key]);
  return snap.summaries;
}

/** What the store has read (no request): the cards of the work list. */
export function useSummariesSnapshot(
  store: DraftStore | null,
): ReadonlyMap<string, WorkDraftSummary> {
  return useSnapshot(store).summaries;
}

export function useLiveTasks(store: DraftStore | null): ReadonlyMap<string, SendTask> {
  return useSnapshot(store).tasks;
}

export function useRecentSends(store: DraftStore | null): readonly SendTask[] {
  return useSnapshot(store).recent;
}

/** Re-reads the account when a screen opens (another window may have changed it). */
export function useRefreshOnMount(store: DraftStore | null): void {
  const refresh = useCallback(() => {
    if (store !== null) void store.refreshState();
  }, [store]);
  useEffect(refresh, [refresh]);
}
