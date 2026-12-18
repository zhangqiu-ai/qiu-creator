import { ApiError, applyBotStream, type CreatorHubBotApi } from '@qiu-creator/api-client';
import type {
  BotPage,
  BotResolve,
  BotRetryRequest,
  BotSendRequest,
  BotStep,
  BotStreamEvent,
  BotTask,
  WorkListItem,
} from '@qiu-creator/contracts';
import { translate, type MessageKey } from '@qiu-creator/i18n';
import { t } from './i18n.js';

// Older task records store the original step label. New tools may identify
// the same step by its action. Never translate arbitrary titles or model text.
const stepLabels = new Map<string, MessageKey>();
for (const key of [
  'bot.works_count',
  'bot.works_search',
  'bot.works_open',
  'bot.memory_list',
  'bot.memory_remember',
  'bot.memory_correct',
  'bot.memory_forget',
  'bot.reminder_create',
  'bot.reminder_update',
  'bot.reminder_cancel',
  'bot.reminder_resume',
  'bot.reminder_list',
  'bot.process',
  'bot.draft',
  'bot.rewrite',
  'bot.publishCheck',
  'bot.prepareRednote',
  'bot.prepareDouyin',
  'bot.prepareWechat',
  'bot.prepareChannels',
  'bot.receipt',
] as const) {
  stepLabels.set(key.slice(4), key);
  stepLabels.set(translate('zh-Hant', key), key);
}

export function botStepText({ label, detail }: BotStep) {
  const key = stepLabels.get(label);
  if (key === 'bot.works_search' && detail === translate('zh-Hant', 'memory.allProjects'))
    detail = t('memory.allProjects');
  if (key === 'bot.receipt') {
    for (const msg of ['bot.missingClaim', 'bot.differentReceipt'] as const)
      if (detail === translate('zh-Hant', msg)) detail = t(msg);
  }
  return { label: key ? t(key) : label, detail };
}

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
> & { timezone?: string };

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

/** The reply is being worked on or written (a check that waits for its time is not). */
export function writingTask(task: BotTask): boolean {
  return task.status === 'queued' || task.status === 'running';
}

/**
 * The reply is all there and only a step of it did not work: that step says why and is tried again
 * by itself. The service ends both this and a reply that broke off as failed for an unknown
 * reason; only the second has a step left undone or the provider's error.
 */
export function onlyStepFailed(task: BotTask): boolean {
  return (
    task.status === 'failed' &&
    task.error?.code === 'unknown' &&
    !task.details?.error &&
    !task.steps.some((step) => step.status === 'failed') &&
    (task.cards ?? []).some(
      (card) =>
        card.kind === 'done' &&
        card.steps.some((step) => step.state === 'failed' && step.can_retry),
    )
  );
}

/** Turns from before QC-285 have no `attempt`: they are asked again as a new message. */
export function attemptOf(task: BotTask): number {
  return task.attempt ?? 1;
}

/** The newer of two readings of one turn. */
function newer(previous: BotTask, task: BotTask): BotTask {
  // A retry goes back from ended to running: the larger attempt wins before any time is compared.
  if (attemptOf(previous) !== attemptOf(task))
    return attemptOf(task) > attemptOf(previous) ? task : previous;
  // A removal does not move `updated_at`; a list read before it must not bring the words back.
  if (
    (previous.text_recalled_at != null && task.text_recalled_at == null) ||
    (previous.reply_deleted_at != null && task.reply_deleted_at == null)
  )
    return previous;
  // A poll may have started before a successful cancellation or a resend.
  if (
    previous.updated_at > task.updated_at ||
    (!activeTask(previous) && previous.status !== task.status)
  )
    return previous;
  // The stream is ahead of what a poll read.
  if (
    writingTask(previous) &&
    writingTask(task) &&
    previous.reply.length > task.reply.length &&
    previous.reply.startsWith(task.reply)
  )
    return { ...task, reply: previous.reply, cards: previous.cards };
  return task;
}

export function mergeTasks(existing: BotTask[], incoming: BotTask[]): BotTask[] {
  const byId = new Map(existing.map((item) => [item.id, item]));
  for (const task of incoming) {
    const previous = byId.get(task.id);
    byId.set(task.id, previous ? newer(previous, task) : task);
  }
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** The work changed since the question, or since the change to undo. */
export function isConflict(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409;
}

interface BotState {
  tasks: BotTask[];
  engine: BotTask['engine'] | null;
  /** For an empty conversation (QC-288). */
  suggestions: NonNullable<BotPage['suggestions']>;
  more: boolean;
  loadingOlder: boolean;
  listError: unknown;
  olderError: unknown;
  resolving: ReadonlySet<string>;
  /** Turns where one step is tried again by itself: its text and cards stay meanwhile. */
  steps: ReadonlyMap<string, string>;
  sending: boolean;
  unsent: BotSendRequest | null;
  sendError: unknown;
}

const PAGE = 40;

/** When an unanswered confirmation of a turn runs out; '' when there is none by that id. */
function pendingUntil(task: BotTask, id: string): string {
  const card = task.cards?.find((item) => item.kind === 'confirmation' && item.id === id);
  if (card?.kind === 'confirmation') return card.state === 'pending' ? card.expires_at : '';
  const old = task.status === 'waiting' ? task.confirmation : undefined;
  return old?.id === id ? old.expires_at : '';
}

type BotTaskApi = Pick<
  CreatorHubBotApi,
  | 'list'
  | 'get'
  | 'send'
  | 'retry'
  | 'join'
  | 'undo'
  | 'resolve'
  | 'cancel'
  | 'recall'
  | 'deleteReply'
>;

/** One in-memory conversation per connection. Closing the dialog stops polling, not the tasks. */
export class CreatorBotSession {
  private readonly listeners = new Set<(state: BotState) => void>();
  private refreshing = false;
  private readonly reading = new Set<string>();
  private newest: number | undefined;
  private state: BotState = {
    tasks: [],
    engine: null,
    suggestions: [],
    more: false,
    loadingOlder: false,
    listError: null,
    olderError: null,
    resolving: new Set(),
    steps: new Map(),
    sending: false,
    unsent: null,
    sendError: null,
  };

  constructor(private readonly api: BotTaskApi) {}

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
    if (patch.tasks) {
      const steps = [...this.state.steps].filter(([id]) =>
        this.state.tasks.some((task) => task.id === id && writingTask(task)),
      );
      if (steps.length < this.state.steps.size) this.state.steps = new Map(steps);
    }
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
        suggestions: head.suggestions ?? [],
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

  private take(task: BotTask) {
    this.update({ tasks: mergeTasks(this.state.tasks, [task]) });
  }

  /** One block of a reply as it is written. What does not fit the text at hand is read again. */
  onStream(event: BotStreamEvent) {
    const current = this.state.tasks.find((task) => task.id === event.task_id);
    if (!current) {
      // The list says what belongs to this conversation (the phone's home chat does not).
      if (event.type === 'task') void this.refresh();
      return;
    }
    const next = applyBotStream(current, event);
    if (next === null) void this.reload(event.task_id);
    else if (next !== current)
      this.update({ tasks: this.state.tasks.map((task) => (task.id === next.id ? next : task)) });
  }

  async reload(id: string) {
    if (this.reading.has(id)) return;
    this.reading.add(id);
    try {
      this.take(await this.api.get(id));
    } catch {
      // The next poll catches up.
    } finally {
      this.reading.delete(id);
    }
  }

  /** After the event stream reopens: what was written meanwhile is never sent again. */
  resume() {
    for (const task of this.state.tasks) if (writingTask(task)) void this.reload(task.id);
  }

  async stop(id: string) {
    this.take(await this.api.cancel(id));
  }

  /** Answer the same message again, in place. */
  async retry(task: BotTask, options: Omit<BotRetryRequest, 'attempt'> = {}) {
    const next = await this.api.retry(task.id, { attempt: attemptOf(task), ...options });
    if (options.change_id !== undefined && writingTask(next))
      this.state.steps = new Map(this.state.steps).set(task.id, options.change_id);
    this.take(next);
  }

  /** 撤銷 or 重做 one change. A 409 leaves everything as it is; the turn is read again. */
  async undo(id: string, changeId: string, redo: boolean) {
    try {
      this.take(await this.api.undo(id, { change_id: changeId, redo }));
    } catch (err) {
      void this.reload(id);
      throw err;
    }
  }

  /**
   * One more wish for the reply being worked on. False when it is too late for that: the words
   * are then a message of their own.
   */
  async join(id: string, text: string): Promise<boolean> {
    if (this.state.sending) return true;
    this.update({ sending: true, sendError: null });
    try {
      this.take(await this.api.join(id, { text, idempotency_key: crypto.randomUUID() }));
      return true;
    } catch (err) {
      if (err instanceof ApiError && [404, 409].includes(err.status)) return false;
      this.update({ sendError: err });
      throw err;
    } finally {
      this.update({ sending: false });
    }
  }

  async resolve(
    id: string,
    confirmationId: string,
    approve: boolean,
    scheduleOverride?: BotResolve['schedule_override'],
  ) {
    const current = this.state.tasks.find((task) => task.id === id);
    if (
      this.state.resolving.has(id) ||
      !current ||
      !(Date.parse(pendingUntil(current, confirmationId)) > Date.now())
    )
      return;
    this.update({ resolving: new Set(this.state.resolving).add(id) });
    try {
      const task = await this.api.resolve(id, {
        confirmation_id: confirmationId,
        approve,
        ...(scheduleOverride === undefined ? {} : { schedule_override: scheduleOverride }),
      });
      this.update({ tasks: mergeTasks(this.state.tasks, [task]) });
    } catch (err) {
      // Another device may have resolved the request, or the reply may have been lost.
      void this.refresh();
      throw err;
    } finally {
      const resolving = new Set(this.state.resolving);
      resolving.delete(id);
      this.update({ resolving });
    }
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
