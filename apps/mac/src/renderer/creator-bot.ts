import { ApiError, type CreatorHubBotApi } from '@qiu-creator/api-client';
import type { BotSendRequest, BotTask, WorkListItem } from '@qiu-creator/contracts';

export type BotTarget = Pick<WorkListItem, 'id' | 'title' | 'current_revision_id' | 'project_ids'>;
export type BotPreferences = Pick<
  BotSendRequest,
  | 'provider'
  | 'model'
  | 'language'
  | 'interface_language'
  | 'memory_mode'
  | 'project_id'
  | 'session_id'
>;

export function botRequest(
  text: string,
  target: BotTarget | null,
  preferences: BotPreferences,
): BotSendRequest {
  return {
    text: text.trim(),
    idempotency_key: crypto.randomUUID(),
    ...preferences,
    ...(target && { work_id: target.id, base_revision: target.current_revision_id }),
  };
}

export function botWorkIssue(id: string, work: Pick<WorkListItem, 'id' | 'deleted_at'>) {
  if (work.id !== id) return 'errors.not_found';
  return work.deleted_at ? 'errors.work_in_trash' : null;
}

export function activeTask(task: BotTask): boolean {
  return task.status === 'queued' || task.status === 'running' || task.status === 'waiting';
}

function mergeTasks(existing: BotTask[], incoming: BotTask[]): BotTask[] {
  const byId = new Map(existing.map((item) => [item.id, item]));
  for (const task of incoming) {
    const previous = byId.get(task.id);
    // A poll may have started before a successful cancellation or a resend.
    if (
      previous &&
      (previous.updated_at > task.updated_at ||
        (!activeTask(previous) && previous.status !== task.status))
    )
      continue;
    byId.set(task.id, task);
  }
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

interface BotState {
  tasks: BotTask[];
  engine: BotTask['engine'] | null;
  more: boolean;
  loadingOlder: boolean;
  listError: unknown;
  olderError: unknown;
  sending: boolean;
  unsent: BotSendRequest | null;
  sendError: unknown;
}

const PAGE = 40;

/** One in-memory conversation per connection. Closing the dialog stops polling, not the tasks. */
export class CreatorBotSession {
  private readonly listeners = new Set<(state: BotState) => void>();
  private refreshing = false;
  private newest: number | undefined;
  private state: BotState = {
    tasks: [],
    engine: null,
    more: false,
    loadingOlder: false,
    listError: null,
    olderError: null,
    sending: false,
    unsent: null,
    sendError: null,
  };

  constructor(private readonly api: CreatorHubBotApi) {}

  get snapshot(): BotState {
    return this.state;
  }

  subscribe(listener: (state: BotState) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private update(patch: Partial<BotState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener(this.state);
  }

  async refresh() {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const head = await this.api.list({ limit: PAGE });
      const oldestLoaded = this.state.tasks[0]?.seq ?? 0;
      const incoming = [...head.items];
      let page = head;
      // Catch up after sleep, even when another device sent more than one page.
      while (
        this.newest !== undefined &&
        page.has_more &&
        page.items[0] &&
        page.items[0].seq > this.newest
      ) {
        page = await this.api.list({ before: page.items[0].seq, limit: PAGE });
        incoming.push(...page.items.filter((task) => task.seq >= oldestLoaded));
      }
      const first = this.state.engine === null;
      this.newest = head.items.at(-1)?.seq ?? this.newest ?? 0;
      this.update({
        tasks: mergeTasks(this.state.tasks, incoming),
        engine: head.engine,
        more: first ? head.has_more : this.state.more,
        listError: null,
      });

      // An older watch can still finish. Read only windows containing active tasks.
      let before = page.items[0]?.seq ?? 0;
      for (const task of [...this.state.tasks].reverse()) {
        if (task.seq >= before || !activeTask(task)) continue;
        const older = await this.api.list({ before: task.seq + 1, limit: PAGE });
        before = older.items[0]?.seq ?? task.seq;
        const oldest = this.state.tasks[0]?.seq ?? 0;
        this.update({
          tasks: mergeTasks(
            this.state.tasks,
            older.items.filter((item) => item.seq >= oldest),
          ),
        });
      }
    } catch (err) {
      this.update({ listError: err });
    } finally {
      this.refreshing = false;
    }
  }

  async loadOlder() {
    const before = this.state.tasks[0]?.seq;
    if (!before || !this.state.more || this.state.loadingOlder) return;
    this.update({ loadingOlder: true, olderError: null });
    try {
      const page = await this.api.list({ before, limit: PAGE });
      this.update({ tasks: mergeTasks(this.state.tasks, page.items), more: page.has_more });
    } catch (err) {
      this.update({ olderError: err });
    } finally {
      this.update({ loadingOlder: false });
    }
  }

  async stop(id: string) {
    const task = await this.api.cancel(id);
    this.update({ tasks: mergeTasks(this.state.tasks, [task]) });
  }

  dismissError() {
    this.update({ unsent: null, sendError: null });
  }

  async send(request: BotSendRequest): Promise<boolean> {
    if (this.state.sending || (this.state.unsent && request !== this.state.unsent)) return false;
    this.update({ sending: true, sendError: null });
    try {
      const task = await this.api.send(request);
      this.update({ tasks: mergeTasks(this.state.tasks, [task]), unsent: null });
      return true;
    } catch (err) {
      // Transport failures leave acceptance unknown. Replay the exact payload, including revision.
      const rejected =
        err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408;
      this.update({ sendError: err, unsent: rejected ? null : request });
      return false;
    } finally {
      this.update({ sending: false });
    }
  }
}

export function watchBot(
  session: CreatorBotSession,
  doc: EventTarget & { hidden: boolean },
  win: EventTarget,
) {
  const poll = () => {
    if (!doc.hidden) void session.refresh();
  };
  poll();
  const timer = setInterval(poll, 3000);
  doc.addEventListener('visibilitychange', poll);
  win.addEventListener('focus', poll);
  win.addEventListener('online', poll);
  win.addEventListener('pageshow', poll);
  return () => {
    clearInterval(timer);
    doc.removeEventListener('visibilitychange', poll);
    win.removeEventListener('focus', poll);
    win.removeEventListener('online', poll);
    win.removeEventListener('pageshow', poll);
  };
}
