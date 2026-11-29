import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { DEFAULT_SCENARIO, FakeDraftGateway, type FakeScenario } from './draft-fake.js';
import type { DraftGateway, SendInput } from './draft-gateway.js';
import {
  isActive,
  type PublishState,
  type SendTask,
  type WorkDraftSummary,
} from './draft-model.js';

/**
 * The App's view of 傳到草稿箱 (QC-137): the account, each work's latest send
 * and the work list's summaries, shared by the 排版 row, 設定 › 發布帳號, the
 * work list, 歷史 and 匯入任務. Screens read it through the hooks below; all
 * changes go through the gateway, and tasks keep going when a window closes
 * (they run in the service), so a send started here shows up everywhere.
 */

interface Snapshot {
  publish: PublishState;
  /** The latest send of each work (live, or the last one that ended in this run). */
  tasks: ReadonlyMap<string, SendTask>;
  summaries: ReadonlyMap<string, WorkDraftSummary>;
}

export class DraftStore {
  private snap: Snapshot = {
    publish: { status: 'loading' },
    tasks: new Map(),
    summaries: new Map(),
  };
  private readonly listeners = new Set<() => void>();
  private readonly finished = new Set<(task: SendTask) => void>();
  private started = false;

  constructor(readonly gateway: DraftGateway) {}

  get snapshot(): Snapshot {
    return this.snap;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.started) {
      this.started = true;
      this.gateway.onTask((task) => {
        this.setTask(task);
      });
      void this.refresh();
    }
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(change: Partial<Snapshot>): void {
    this.snap = { ...this.snap, ...change };
    for (const l of this.listeners) l();
  }

  private setTask(task: SendTask): void {
    const before = this.snap.tasks.get(task.workId);
    this.set({ tasks: new Map(this.snap.tasks).set(task.workId, task) });
    if (isActive(before ?? null) && !isActive(task)) {
      for (const l of this.finished) l(task);
      void this.refreshSummaries();
    }
  }

  /** Called when a send ends (the system notification, records to reload). */
  onFinished(listener: (task: SendTask) => void): () => void {
    this.finished.add(listener);
    return () => {
      this.finished.delete(listener);
    };
  }

  async refresh(): Promise<void> {
    const [publish, tasks] = await Promise.all([this.gateway.state(), this.gateway.tasks()]);
    const byWork = new Map(this.snap.tasks);
    for (const t of tasks) byWork.set(t.workId, t);
    this.set({ publish, tasks: byWork });
    await this.refreshSummaries();
  }

  async refreshSummaries(): Promise<void> {
    this.set({ summaries: await this.gateway.summaries() });
  }

  async refreshState(): Promise<void> {
    this.set({ publish: await this.gateway.state() });
  }

  async send(input: SendInput): Promise<SendTask> {
    const task = await this.gateway.send(input);
    this.setTask(task);
    return task;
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

let shared: DraftStore | null = null;

/** Scenario of the stand-in gateway, until the service's API is in (development only). */
function scenario(): FakeScenario {
  let saved: Partial<FakeScenario> = {};
  try {
    const raw = localStorage.getItem('qc.draft.fakeScenario');
    if (raw !== null) saved = JSON.parse(raw) as Partial<FakeScenario>;
  } catch {
    saved = {};
  }
  return { ...DEFAULT_SCENARIO, ...saved };
}

export function draftStore(): DraftStore {
  shared ??= new DraftStore(new FakeDraftGateway(scenario()));
  return shared;
}

/** Tests and the e2e fixture swap the store. */
export function setDraftStore(store: DraftStore | null): void {
  shared = store;
}

function useSnapshot(store: DraftStore): Snapshot {
  return useSyncExternalStore(store.subscribe, () => store.snapshot);
}

export function usePublishState(store: DraftStore = draftStore()): PublishState {
  return useSnapshot(store).publish;
}

export function useWorkDraft(
  workId: string,
  store: DraftStore = draftStore(),
): { summary: WorkDraftSummary | null; task: SendTask | null } {
  const snap = useSnapshot(store);
  return { summary: snap.summaries.get(workId) ?? null, task: snap.tasks.get(workId) ?? null };
}

export function useDraftSummaries(
  store: DraftStore = draftStore(),
): ReadonlyMap<string, WorkDraftSummary> {
  return useSnapshot(store).summaries;
}

export function useLiveSends(store: DraftStore = draftStore()): readonly SendTask[] {
  return [...useSnapshot(store).tasks.values()];
}

/** Re-reads the account when a screen opens (another window may have changed it). */
export function useRefreshOnMount(store: DraftStore = draftStore()): void {
  const refresh = useCallback(() => {
    void store.refreshState();
  }, [store]);
  useEffect(refresh, [refresh]);
}
