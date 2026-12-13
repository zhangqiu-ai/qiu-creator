import type { CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AiModelChoice,
  AiOutputLanguage,
  BotPage,
  BotSendRequest,
  BotTask,
  WorkDetail,
} from '@qiu-creator/contracts';
import { getLocale } from '../i18n/index.ts';
import type { ReadingState } from './assistant.ts';
import { createIdempotencyKey } from './format.ts';

export type BotTarget = Pick<WorkDetail, 'id' | 'title' | 'current_revision_id'>;
type ReadTarget = (id: string) => Promise<BotTarget & Pick<WorkDetail, 'deleted_at'>>;
type BotApi = CreatorHubClient['bot'];
type Delivery = { input: BotSendRequest; target: BotTarget | null; fromDraft: boolean };

export const confirmationConflict = Symbol('confirmationConflict');

export function activeTask(task: BotTask): boolean {
  return ['queued', 'running', 'waiting'].includes(task.status);
}

export async function readTarget(get: ReadTarget, id: string): Promise<BotTarget | null> {
  const work = await get(id);
  if (work.deleted_at || work.id !== id) return null;
  return { id, title: work.title, current_revision_id: work.current_revision_id };
}

export function delivery(
  text: string,
  target: BotTarget | null,
  choice: AiModelChoice | null,
  language: AiOutputLanguage,
  fromDraft: boolean,
  memory?: import('./homeChat.ts').ChatMemory,
): Delivery {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    fromDraft,
    target,
    input: {
      text: text.trim(),
      idempotency_key: createIdempotencyKey('mob-bot'),
      ...(target && { work_id: target.id, base_revision: target.current_revision_id }),
      ...choice,
      ...memory,
      language,
      interface_language: getLocale(),
      ...(timezone && { timezone }),
    },
  };
}

// A list request started before cancel/send can finish after the mutation response.
export function mergeTasks(current: BotTask[], incoming: BotTask[]): BotTask[] {
  const byId = new Map(current.map((task) => [task.id, task]));
  let changed = false;
  for (const task of incoming) {
    const old = byId.get(task.id);
    if (old) {
      if (!activeTask(old) && activeTask(task)) continue;
      if (Date.parse(old.updated_at) > Date.parse(task.updated_at)) continue;
      if (
        old.updated_at === task.updated_at &&
        old.status === task.status &&
        old.reply === task.reply &&
        old.work_id === task.work_id &&
        old.work_title === task.work_title &&
        old.next_run_at === task.next_run_at &&
        old.reminder_scheduled === task.reminder_scheduled &&
        old.origin === task.origin &&
        old.engine === task.engine &&
        JSON.stringify(old.confirmation) === JSON.stringify(task.confirmation) &&
        JSON.stringify(old.results) === JSON.stringify(task.results) &&
        JSON.stringify(old.memory_used) === JSON.stringify(task.memory_used) &&
        JSON.stringify(old.steps) === JSON.stringify(task.steps)
      )
        continue;
    }
    changed = true;
    byId.set(task.id, task);
  }
  return changed ? [...byId.values()].sort((a, b) => a.seq - b.seq) : current;
}

function statusCode(error: unknown): number {
  return error && typeof error === 'object' && 'status' in error && typeof error.status === 'number'
    ? error.status
    : 0;
}

interface BotState {
  tasks: BotTask[];
  engine: BotPage['engine'] | null;
  unsupported: boolean;
  hasMore: boolean;
  loadingOlder: boolean;
  syncError: unknown;
  actionError: unknown;
  sending: boolean;
  cancelling: string | null;
  resolving: string | null;
  unconfirmed: Delivery | null;
  target: BotTarget | null;
  draft: string;
}

export class SharedBotSession {
  readonly reading: ReadingState = { draft: '' };
  private readonly listeners = new Set<() => void>();
  private state: BotState = {
    tasks: [],
    engine: null,
    unsupported: false,
    hasMore: false,
    loadingOlder: false,
    syncError: null,
    actionError: null,
    sending: false,
    cancelling: null,
    resolving: null,
    unconfirmed: null,
    target: null,
    draft: '',
  };
  private latestSeq = 0;
  private refreshId: symbol | undefined;
  private readonly submittedIds = new Set<string>();
  private readonly api: BotApi;

  constructor(api: BotApi) {
    this.api = api;
  }

  snapshot = () => this.state;

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => this.listeners.delete(notify);
  };

  private update(changes: Partial<BotState>) {
    this.state = { ...this.state, ...changes };
    for (const notify of this.listeners) notify();
  }

  setDraft = (draft: string) => {
    this.update({ draft });
  };
  setTarget = (target: BotTarget | null) => {
    this.update({ target, actionError: null });
  };
  clearError = () => {
    this.update({ actionError: null });
  };
  dismissDelivery = () => {
    this.update({ unconfirmed: null, actionError: null });
  };

  startPolling() {
    void this.refresh();
    const timer = setInterval(() => {
      if (!this.state.unsupported) void this.refresh();
    }, 3000);
    return () => {
      clearInterval(timer);
      this.refreshId = undefined;
    };
  }

  async refresh() {
    if (this.refreshId) return;
    const id = Symbol();
    this.refreshId = id;
    try {
      const head = await this.api.list({ limit: 40 });
      if (this.refreshId !== id) return;
      let page = head;
      const incoming = [...head.items];
      // Catch up after sleep, even when the phone has already received a newer POST result.
      while (
        this.latestSeq &&
        page.has_more &&
        page.items[0] &&
        page.items[0].seq > this.latestSeq
      ) {
        const before = page.items[0].seq;
        page = await this.api.list({ before, limit: 100 });
        if (this.refreshId !== id) return;
        if (!page.items[0] || page.items[0].seq >= before) break;
        incoming.push(...page.items);
      }
      const tasks = mergeTasks(this.state.tasks, incoming);
      const hasMore = this.latestSeq ? this.state.hasMore && page.has_more : page.has_more;
      this.latestSeq = head.items.at(-1)?.seq ?? this.latestSeq;
      if (
        tasks !== this.state.tasks ||
        head.engine !== this.state.engine ||
        this.state.syncError ||
        this.state.unsupported ||
        hasMore !== this.state.hasMore
      ) {
        this.update({ tasks, engine: head.engine, hasMore, syncError: null, unsupported: false });
      }

      // Long-running tasks can outlive the latest page. Skip settled history.
      let before = page.items[0]?.seq ?? 0;
      for (const task of tasks.slice().reverse()) {
        if (task.seq >= before || !activeTask(task)) continue;
        const older = await this.api.list({ before: task.seq + 1, limit: 40 });
        if (this.refreshId !== id) return;
        before = older.items[0]?.seq ?? task.seq;
        const merged = mergeTasks(
          this.state.tasks,
          older.items.filter((item) => item.seq >= (tasks[0]?.seq ?? 0)),
        );
        if (merged !== this.state.tasks) this.update({ tasks: merged });
      }
    } catch (error) {
      if (this.refreshId !== id) return;
      const unsupported = [404, 405, 501].includes(statusCode(error));
      this.update({ unsupported, syncError: unsupported ? null : error });
    } finally {
      if (this.refreshId === id) this.refreshId = undefined;
    }
  }

  async older() {
    const before = this.state.tasks[0]?.seq;
    if (!before || this.state.loadingOlder || !this.state.hasMore) return;
    this.update({ loadingOlder: true, actionError: null });
    try {
      const page = await this.api.list({ before, limit: 40 });
      this.update({ tasks: mergeTasks(this.state.tasks, page.items), hasMore: page.has_more });
    } catch (actionError) {
      this.update({ actionError });
    } finally {
      this.update({ loadingOlder: false });
    }
  }

  async send(request: Delivery) {
    if (
      this.state.sending ||
      !request.input.text ||
      (this.state.unconfirmed && this.state.unconfirmed !== request)
    )
      return;
    this.update({ sending: true, actionError: null });
    try {
      const task = await this.api.send(request.input);
      this.submittedIds.add(task.id);
      this.update({
        tasks: mergeTasks(this.state.tasks, [task]),
        unconfirmed: null,
        draft:
          request.fromDraft && this.state.draft.trim() === request.input.text
            ? ''
            : this.state.draft,
      });
    } catch (actionError) {
      const status = statusCode(actionError);
      // Keep the entire envelope, including revision and model, when acceptance is uncertain.
      const uncertain = status < 400 || status === 408 || status >= 500;
      this.update({ actionError, unconfirmed: uncertain ? request : null });
    } finally {
      this.update({ sending: false });
    }
  }

  consumeReminderCompletion(): 'scheduled' | 'mutated' | null {
    if (this.submittedIds.size === 0) return null;
    let outcome: 'scheduled' | 'mutated' | null = null;
    for (const task of this.state.tasks) {
      if (!this.submittedIds.has(task.id) || activeTask(task)) continue;
      this.submittedIds.delete(task.id);
      if (task.status !== 'succeeded') continue;
      if (task.reminder_scheduled) {
        outcome = 'scheduled';
      } else if (
        outcome !== 'scheduled' &&
        task.steps.some(
          (step) =>
            step.label === '設定提醒' ||
            step.label === '设置提醒' ||
            step.label === 'Manage reminder',
        )
      ) {
        outcome = 'mutated';
      }
    }
    return outcome;
  }

  async resolve(task: BotTask, approve: boolean) {
    const current = this.state.tasks.find((item) => item.id === task.id);
    const confirmation = current?.confirmation;
    if (
      this.state.resolving ||
      this.state.cancelling === task.id ||
      current?.status !== 'waiting' ||
      !confirmation ||
      task.confirmation?.id !== confirmation.id ||
      task.confirmation.summary !== confirmation.summary ||
      task.confirmation.kind !== confirmation.kind ||
      task.confirmation.expires_at !== confirmation.expires_at ||
      !(Date.parse(confirmation.expires_at) > Date.now())
    )
      return;
    this.update({ resolving: task.id, actionError: null });
    try {
      const result = await this.api.resolve(task.id, { confirmation_id: confirmation.id, approve });
      this.update({ tasks: mergeTasks(this.state.tasks, [result]) });
    } catch (actionError) {
      this.update({
        actionError: [409, 410].includes(statusCode(actionError))
          ? confirmationConflict
          : actionError,
      });
      // Discard a poll started before the decision and read back without replaying it.
      this.refreshId = undefined;
      await this.refresh();
    } finally {
      this.update({ resolving: null });
    }
  }

  async cancel(task: BotTask) {
    const current = this.state.tasks.find((item) => item.id === task.id);
    if (this.state.cancelling || !current || current.confirmation || !activeTask(current)) return;
    this.update({ cancelling: task.id, actionError: null });
    try {
      const result = await this.api.cancel(task.id);
      this.update({ tasks: mergeTasks(this.state.tasks, [result]) });
    } catch (actionError) {
      this.update({ actionError });
    } finally {
      this.update({ cancelling: null });
    }
  }
}

const sessions = new WeakMap<CreatorHubClient, SharedBotSession>();

export function sharedBotSession(client: CreatorHubClient): SharedBotSession {
  let session = sessions.get(client);
  if (!session) {
    session = new SharedBotSession(client.bot);
    sessions.set(client, session);
  }
  return session;
}
