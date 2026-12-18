import type { applyBotStream, CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AiModelChoice,
  AiOutputLanguage,
  BotMessagePart,
  BotMessageRemoval,
  BotPage,
  BotChange,
  BotResolve,
  BotSendRequest,
  BotStreamEvent,
  BotTask,
  WorkDetail,
} from '@qiu-creator/contracts';
import { getLocale, t } from '../i18n/index.ts';
import type { ReadingState } from './assistant.ts';
import { createIdempotencyKey } from './format.ts';

export type BotTarget = Pick<WorkDetail, 'id' | 'title' | 'current_revision_id'>;
type ReadTarget = (id: string) => Promise<BotTarget & Pick<WorkDetail, 'deleted_at'>>;
type BotApi = Pick<
  CreatorHubClient['bot'],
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
> &
  Partial<Pick<CreatorHubClient['bot'], 'runSchedule'>>;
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
      // A retry is the same turn with a larger attempt: the newer attempt wins, whatever the times say.
      const oldAttempt = old.attempt ?? 1;
      const newAttempt = task.attempt ?? 1;
      if (newAttempt < oldAttempt) continue;
      if (newAttempt === oldAttempt && !activeTask(old) && activeTask(task)) continue;
      if (newAttempt > oldAttempt) {
        changed = true;
        byId.set(task.id, task);
        continue;
      }
      if (Date.parse(old.updated_at) > Date.parse(task.updated_at)) continue;
      // Removal does not move updated_at; a list read before it must not bring the words back.
      if (
        (old.text_recalled_at && !task.text_recalled_at) ||
        (old.reply_deleted_at && !task.reply_deleted_at)
      )
        continue;
      if (
        old.updated_at === task.updated_at &&
        old.text === task.text &&
        old.text_recalled_at === task.text_recalled_at &&
        old.reply_deleted_at === task.reply_deleted_at &&
        old.status === task.status &&
        old.attempt === task.attempt &&
        JSON.stringify(old.cards) === JSON.stringify(task.cards) &&
        old.cut_at === task.cut_at &&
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
  removalNotice: RemovalNotice | null;
}

/**
 * After recalling or deleting a message: it failed (the message stays), or the removed reply
 * left changes behind that stay (reminders, memories, edits to works).
 */
export type RemovalNotice =
  | { kind: 'failed'; part: BotMessagePart; conflict: boolean }
  | { kind: 'kept'; effects: BotMessageRemoval['kept_side_effects'] };

/** A message the history no longer shows: removed here (`local`) or on another device. */
export interface RemovedMessage {
  taskId: string;
  part: BotMessagePart;
}

const KEPT_KEYS = {
  reminder: 'mobile.botKeptReminder',
  memory: 'mobile.botKeptMemory',
  work: 'mobile.botKeptWork',
} as const;

/** What the notice after a recall or delete says. */
export function removalNoticeText(notice: RemovalNotice): string {
  if (notice.kind === 'failed') {
    if (notice.conflict) return t('mobile.botRemoveConflict');
    return t(notice.part === 'text' ? 'mobile.botRecallFailed' : 'mobile.botDeleteFailed');
  }
  const kept = notice.effects.map((effect) => t(KEPT_KEYS[effect]));
  const sentence = kept.join(t('mobile.botKeptJoin'));
  return (
    t('mobile.botKeptLead') +
    sentence.charAt(0).toUpperCase() +
    sentence.slice(1) +
    t('mobile.botKeptEnd')
  );
}

/** The message a `bot.changed` event says was recalled or deleted, if it says one was. */
export function removedMessage(data: Record<string, unknown>): RemovedMessage | null {
  const { change, task_id: taskId, part } = data;
  if (change !== 'message_removed' || typeof taskId !== 'string' || taskId === '') return null;
  return part === 'text' || part === 'reply' ? { taskId, part } : null;
}

/** The turn as the history shows it once `part` is gone, or null when nothing of it is left. */
export function withoutPart(task: BotTask, part: BotMessagePart, at: string): BotTask | null {
  const next: BotTask =
    part === 'text'
      ? { ...task, text: '', text_recalled_at: task.text_recalled_at ?? at }
      : {
          ...task,
          reply: '',
          reply_deleted_at: task.reply_deleted_at ?? at,
          confirmation: undefined,
          results: undefined,
          memory_used: undefined,
        };
  return next.text_recalled_at && next.reply_deleted_at ? null : next;
}

/** What a removal response still shows of the turn: null when the row should go. */
export function removalOutcome(result: BotMessageRemoval): BotTask | null {
  const task = result.task;
  return task && task.text_recalled_at && task.reply_deleted_at ? null : task;
}

interface Hold {
  parts: Set<BotMessagePart>;
  /** What to show once the hold ends; undefined: keep the turn as it was. */
  next: BotTask | null | undefined;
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
    removalNotice: null,
  };
  private latestSeq = 0;
  /** Turns whose bubbles are still on screen while the Bot removes them. */
  private readonly holds = new Map<string, Hold>();
  /** Turns removed for good: a list read earlier must not bring them back. */
  private readonly gone = new Set<string>();
  private readonly removedListeners = new Set<(message: RemovedMessage) => void>();
  private refreshId: symbol | undefined;
  private readonly submittedIds = new Set<string>();
  private readonly api: BotApi;
  private readonly events: CreatorHubClient['events'] | undefined;
  private readonly streamApply: typeof applyBotStream | undefined;

  /** `stream` reads the reply as it is written; without it only the polls bring words. */
  constructor(
    api: BotApi,
    stream?: { events: CreatorHubClient['events']; apply: typeof applyBotStream },
  ) {
    this.api = api;
    this.events = stream?.events;
    this.streamApply = stream?.apply;
  }

  /**
   * Reads one event of the reply stream. An event that does not fit the text at hand (a gap, or
   * a turn this phone has not seen) is answered by reading the turn again.
   */
  applyStream(event: BotStreamEvent) {
    const current = this.state.tasks.find((item) => item.id === event.task_id);
    if (event.type !== 'task' && !current) {
      void this.reload(event.task_id);
      return;
    }
    if (!this.streamApply) return;
    const next = this.streamApply(current, event);
    if (next === null) {
      void this.reload(event.task_id);
      return;
    }
    if (next !== current) this.update({ tasks: mergeTasks(this.state.tasks, [next]) });
  }

  /** Read one turn again and merge it (after a gap in the stream, or a reconnect). */
  async reload(id: string) {
    try {
      const task = await this.api.get(id);
      this.update({ tasks: mergeTasks(this.state.tasks, [task]) });
    } catch {
      // The next poll catches up.
    }
  }

  /** Read the stream while a Bot screen is open; on each reconnect read what was missed. */
  private startStream(): () => void {
    const events = this.events;
    if (!events) return () => undefined;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isAborted = () => controller.signal.aborted;
    const run = async () => {
      while (!isAborted()) {
        const active = this.state.tasks.filter(activeTask);
        for (const task of active) void this.reload(task.id);
        try {
          await events.subscribe(() => undefined, {
            signal: controller.signal,
            onBotStream: (event) => {
              this.applyStream(event);
            },
          });
        } catch {
          // Reconnect below.
        }
        if (isAborted()) return;
        await new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 3000);
        });
      }
    };
    void run();
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }

  /** Answer the same message again, in place: the turn comes back with a larger attempt. */
  async retry(
    task: BotTask,
    options: { mode?: 'retry' | 'continue'; changeId?: string; useLatest?: boolean } = {},
  ) {
    const current = this.state.tasks.find((item) => item.id === task.id);
    if (!current || activeTask(current) || this.state.sending) return;
    this.update({ actionError: null });
    try {
      const result = await this.api.retry(task.id, {
        attempt: current.attempt ?? 1,
        mode: options.mode ?? 'retry',
        ...(options.changeId === undefined ? {} : { change_id: options.changeId }),
        ...(options.useLatest === true ? { use_latest: true } : {}),
      });
      this.update({ tasks: mergeTasks(this.state.tasks, [result]) });
    } catch (actionError) {
      this.update({ actionError });
    }
  }

  /** 撤銷 or 重做 one change of a reply. */
  async undo(task: BotTask, change: BotChange, redo: boolean) {
    this.update({ actionError: null });
    try {
      const result = await this.api.undo(task.id, { change_id: change.id, redo });
      this.update({ tasks: mergeTasks(this.state.tasks, [result]) });
    } catch (actionError) {
      this.update({ actionError });
      await this.reload(task.id);
    }
  }

  snapshot = () => this.state;

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => this.listeners.delete(notify);
  };

  private update(changes: Partial<BotState>, settle = true) {
    if (changes.tasks && settle) changes.tasks = this.settle(changes.tasks);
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

  /**
   * Keeps held turns as they are on screen (their newer copy waits for the hold to end), drops
   * removed turns, and notices removals made elsewhere that arrive with a list.
   */
  private settle(tasks: BotTask[]): BotTask[] {
    if (this.holds.size === 0 && this.gone.size === 0 && this.removedListeners.size === 0)
      return tasks;
    const shown = new Map(this.state.tasks.map((task) => [task.id, task]));
    const out: BotTask[] = [];
    let changed = false;
    for (const task of tasks) {
      if (this.gone.has(task.id)) {
        changed = true;
        continue;
      }
      const hold = this.holds.get(task.id);
      const old = shown.get(task.id);
      if (hold && old) {
        if (task !== old && hold.next !== null)
          hold.next = hold.next ? (mergeTasks([hold.next], [task])[0] ?? task) : task;
        out.push(old);
        if (task !== old) changed = true;
        continue;
      }
      if (old && task !== old) {
        // Removed on another device, seen first in a list: fade it out like the event would.
        const parts: BotMessagePart[] = [];
        if (!old.text_recalled_at && task.text_recalled_at && old.text !== '') parts.push('text');
        if (!old.reply_deleted_at && task.reply_deleted_at && old.reply !== '') parts.push('reply');
        if (parts.length > 0 && this.removedListeners.size > 0) {
          this.holds.set(task.id, { parts: new Set(parts), next: task });
          out.push(old);
          changed = true;
          for (const part of parts) this.emitRemoved({ taskId: task.id, part });
          continue;
        }
      }
      out.push(task);
    }
    return changed ? out : tasks;
  }

  private emitRemoved(message: RemovedMessage) {
    for (const listener of [...this.removedListeners]) listener(message);
  }

  /** Listens for messages removed on another device, so they can fade out before they go. */
  onRemoved = (listener: (message: RemovedMessage) => void) => {
    this.removedListeners.add(listener);
    return () => {
      this.removedListeners.delete(listener);
    };
  };

  /** Whether the part of this turn is being removed here right now. */
  isRemoving(taskId: string, part: BotMessagePart): boolean {
    return this.holds.get(taskId)?.parts.has(part) ?? false;
  }

  /**
   * Recalls the author's message or deletes the reply on the Mac. The bubble stays as it is
   * until `release`: the caller plays the Bot's cleanup first. On failure nothing changes, the
   * notice says so, and the result is null.
   */
  async remove(taskId: string, part: BotMessagePart): Promise<BotMessageRemoval | null> {
    const current = this.state.tasks.find((item) => item.id === taskId);
    if (!current || this.isRemoving(taskId, part)) return null;
    this.hold(taskId, part);
    try {
      const result = await (part === 'text'
        ? this.api.recall(taskId)
        : this.api.deleteReply(taskId));
      const hold = this.holds.get(taskId);
      if (hold) hold.next = removalOutcome(result);
      this.update({
        removalNotice:
          result.kept_side_effects.length > 0
            ? { kind: 'kept', effects: result.kept_side_effects }
            : this.state.removalNotice?.kind === 'failed'
              ? null
              : this.state.removalNotice,
      });
      return result;
    } catch (error) {
      this.release(taskId, part, false);
      this.update({ removalNotice: { kind: 'failed', part, conflict: statusCode(error) === 409 } });
      return null;
    }
  }

  /**
   * Another device removed a message (the `bot.changed` event says which). Listeners fade it
   * out and then call `release`; with none, it goes at once.
   */
  removedElsewhere(taskId: string, part: BotMessagePart) {
    const current = this.state.tasks.find((item) => item.id === taskId);
    if (!current || this.holds.has(taskId)) return;
    if (part === 'text' ? current.text_recalled_at : current.reply_deleted_at) return;
    const next = withoutPart(current, part, new Date().toISOString());
    if (this.removedListeners.size === 0) {
      this.apply(taskId, next);
      return;
    }
    this.holds.set(taskId, { parts: new Set([part]), next });
    this.emitRemoved({ taskId, part });
  }

  private hold(taskId: string, part: BotMessagePart) {
    const hold = this.holds.get(taskId);
    if (hold) hold.parts.add(part);
    else this.holds.set(taskId, { parts: new Set([part]), next: undefined });
  }

  /**
   * The bubble is gone from the screen: show the turn as the Mac has it now. With `removed`
   * false (the request failed) the turn stays, updated only by what a list brought meanwhile.
   */
  release(taskId: string, part: BotMessagePart, removed = true) {
    const hold = this.holds.get(taskId);
    if (!hold) return;
    hold.parts.delete(part);
    if (hold.parts.size > 0) return;
    this.holds.delete(taskId);
    if (hold.next === undefined) return;
    if (!removed && hold.next !== null) {
      this.update({ tasks: mergeTasks(this.state.tasks, [hold.next]) });
      return;
    }
    this.apply(taskId, hold.next);
  }

  private apply(taskId: string, next: BotTask | null) {
    if (next === null) {
      this.gone.add(taskId);
      this.update({ tasks: this.state.tasks.filter((item) => item.id !== taskId) }, false);
      return;
    }
    this.update(
      { tasks: this.state.tasks.map((item) => (item.id === taskId ? next : item)) },
      false,
    );
  }

  dismissRemovalNotice = () => {
    this.update({ removalNotice: null });
  };

  startPolling() {
    void this.refresh();
    const stopStream = this.startStream();
    const timer = setInterval(() => {
      if (!this.state.unsupported) void this.refresh();
    }, 3000);
    return () => {
      stopStream();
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

  /** The key a resent wish keeps, so a lost answer does not make it count twice. */
  private joinKeys = new Map<string, string>();

  /**
   * One more wish while the reply is being worked on. Before it has started to speak the wish
   * joins the same reply. Once it speaks, the reply is stopped first (what it said stays, marked
   * 已停止) and the wish goes out as a message of its own. If the stop fails nothing is sent and
   * the words stay in the box.
   */
  async joinOrSend(task: BotTask, request: Delivery) {
    const text = request.input.text.trim();
    if (this.state.sending || text === '') return;
    const current = this.state.tasks.find((item) => item.id === task.id) ?? task;
    if (current.reply === '') {
      this.update({ sending: true, actionError: null });
      const mark = task.id + '\u0000' + text;
      const key = this.joinKeys.get(mark) ?? createIdempotencyKey('mobj');
      this.joinKeys.set(mark, key);
      try {
        const result = await this.api.join(task.id, { text, idempotency_key: key });
        this.joinKeys.delete(mark);
        this.update({
          tasks: mergeTasks(this.state.tasks, [result]),
          draft: this.state.draft.trim() === text ? '' : this.state.draft,
          sending: false,
        });
        return;
      } catch (actionError) {
        this.update({ sending: false });
        // It began to speak in the meantime: fall through to stop it and send.
        if (statusCode(actionError) !== 409 && statusCode(actionError) !== 404) {
          this.update({ actionError });
          return;
        }
        this.joinKeys.delete(mark);
      }
    }
    this.update({ sending: true, actionError: null });
    try {
      const stopped = await this.api.cancel(task.id);
      this.update({ tasks: mergeTasks(this.state.tasks, [stopped]) });
    } catch (actionError) {
      // Already finished is fine; any other failure keeps the words where they are.
      if (statusCode(actionError) !== 409 && statusCode(actionError) !== 404) {
        this.update({ sending: false, actionError });
        return;
      }
    }
    this.update({ sending: false });
    await this.send(request);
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

  /** Answer one confirmation card of a reply (a reply can hold several). */
  async resolveCard(
    task: BotTask,
    confirmationId: string,
    approve: boolean,
    scheduleOverride?: BotResolve['schedule_override'],
  ) {
    if (this.state.resolving || this.state.cancelling === task.id) return;
    this.update({ resolving: task.id, actionError: null });
    try {
      const result = await this.api.resolve(task.id, {
        confirmation_id: confirmationId,
        approve,
        ...(scheduleOverride === undefined ? {} : { schedule_override: scheduleOverride }),
      });
      this.update({ tasks: mergeTasks(this.state.tasks, [result]) });
    } catch (actionError) {
      this.update({
        actionError: [409, 410].includes(statusCode(actionError))
          ? confirmationConflict
          : actionError,
      });
      await this.reload(task.id);
    } finally {
      this.update({ resolving: null });
    }
  }

  /** Trigger a missed paid scheduled work immediately (`[現在做]`). */
  async runSchedule(scheduleId: string): Promise<BotTask | null> {
    if (this.state.sending || this.state.resolving || this.api.runSchedule === undefined) {
      return null;
    }
    this.update({ sending: true, actionError: null });
    try {
      const result = await this.api.runSchedule(scheduleId);
      this.latestSeq = Math.max(this.latestSeq, result.seq);
      this.update({ tasks: mergeTasks(this.state.tasks, [result]) });
      return result;
    } catch (actionError) {
      this.update({ actionError });
      return null;
    } finally {
      this.update({ sending: false });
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
