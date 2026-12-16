import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AiModelChoice,
  AiOutputLanguage,
  ConversationCommand,
  ConversationMessage,
  ConversationStreamEvent,
  ConversationTarget,
  ConversationVariantField,
  ConversationWriteResult,
  ExtractFieldResult,
  PatchVariantOverridesRequest,
  Platform,
  PublishField,
  Revision,
  WorkTextFieldResult,
} from '@qiu-creator/contracts';
import { bodyStart, parseWorkSource } from '@qiu-creator/domain';
import { newChatOptions, type ChatOptions } from './memory/chat-options.js';
import { interfaceLanguage } from './ai-library.js';
import { blockOf, messageOf, nextWriteSeq, type AiBlock, type AiProviders } from './ai-session.js';
import { t } from './i18n.js';
import type { RevealSignal, RevealSource } from './RevealLayer.js';
import type { WorkSession } from './work-session.js';
import { ownTextOf } from './work-text.js';

/*
 * 頁間 (QC-209, PT-20261205-001): the work's conversation as the right panel
 * shows it. The service streams replies and writes rewrites itself (QC-208);
 * this keeps the thread current from `conversation.stream` blocks and change
 * events, takes a written body into the editor, and feeds the reveal.
 */

export interface ConversationSendInput {
  text: string;
  target: ConversationTarget;
  command?: ConversationCommand;
  language?: AiOutputLanguage;
  model?: AiModelChoice | null;
}

export interface ConversationState {
  memory: ChatOptions;
  loaded: boolean;
  messages: readonly ConversationMessage[];
  hasMore: boolean;
  /** No ready provider: the key or the cloud notice is missing. */
  block: AiBlock | null;
  sending: boolean;
  /** One line under the input (could not send, apply blocked, …). */
  notice: string | null;
  /** Assistant messages whose tool call started (正在改寫…). */
  writing: ReadonlySet<string>;
  /** Candidates the author set aside with 捨棄 (this window only). */
  dismissed: ReadonlySet<string>;
  /** Writes taken back here: their cards say 已復原. */
  restored: ReadonlySet<string>;
  /** Candidates put into the text with 套用到目前版本. */
  applied: ReadonlySet<string>;
}

export type ConversationOutcome = 'done' | 'conflict' | 'blocked';

interface SentBody {
  /** The saved Markdown the target's range refers to. */
  base: string;
  range: { start: number; end: number };
}

const SPLIT_TAGS = /[\s,，、#]+/u;

/** Map a range of `base` onto `current`: edits inside it widen it, edits around it move it. */
export function mapRange(
  base: string,
  current: string,
  range: { start: number; end: number },
): { start: number; end: number } {
  let p = 0;
  const max = Math.min(base.length, current.length);
  while (p < max && base[p] === current[p]) p++;
  let s = 0;
  while (s < max - p && base[base.length - 1 - s] === current[current.length - 1 - s]) s++;
  const delta = current.length - base.length;
  const changedEnd = base.length - s;
  const at = (pos: number, side: 'start' | 'end'): number => {
    if (pos <= p) return pos;
    if (pos >= changedEnd) return pos + delta;
    return side === 'start' ? p : current.length - s;
  };
  const start = at(range.start, 'start');
  return { start, end: Math.max(start, at(range.end, 'end')) };
}

/** One field a fill wrote (a cover has no text). */
export interface FilledField {
  /** null: the work's own title, or its description (`summary`). */
  platform: Platform | null;
  field: PublishField;
  text: string;
}

export class ConversationSession implements RevealSource {
  private state: ConversationState = {
    memory: newChatOptions(),
    loaded: false,
    messages: [],
    hasMore: false,
    block: null,
    sending: false,
    notice: null,
    writing: new Set(),
    dismissed: new Set(),
    restored: new Set(),
    applied: new Set(),
  };
  private readonly listeners = new Set<(s: ConversationState) => void>();
  private readonly reveal = new Set<(s: RevealSignal) => void>();
  private readonly sent = new Map<string, SentBody>();
  /** The last body write here, for ⌘Z in the text. */
  private lastWrite: { messageId: string; seq: number; written: string } | null = null;
  /** Replies whose body write the reveal plays (their `finished` does not end it). */
  private readonly writtenIds = new Set<string>();
  private loading: Promise<void> | null = null;
  private reloadAgain = false;
  private disposed = false;

  constructor(
    private readonly client: CreatorHubClient,
    private readonly work: WorkSession,
    private readonly providers: AiProviders,
  ) {}

  get snapshot(): ConversationState {
    return this.state;
  }

  get workId(): string {
    return this.work.snapshot.workId;
  }

  subscribe(listener: (s: ConversationState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeReveal(listener: (s: RevealSignal) => void): () => void {
    this.reveal.add(listener);
    return () => this.reveal.delete(listener);
  }

  private set(patch: Partial<ConversationState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  private signal(s: RevealSignal): void {
    for (const l of this.reveal) l(s);
  }

  private merge(items: readonly ConversationMessage[]): void {
    const byId = new Map(this.state.messages.map((m) => [m.id, m]));
    for (const m of items) {
      const had = byId.get(m.id);
      // A delta may be ahead of the stored text while the reply streams.
      byId.set(
        m.id,
        had !== undefined && m.status === 'streaming' && had.text.length > m.text.length
          ? { ...m, text: had.text }
          : m,
      );
    }
    const messages = [...byId.values()].sort((a, b) => a.seq - b.seq);
    this.set({ messages });
  }

  private patchMessage(
    id: string,
    patch: Partial<ConversationMessage>,
  ): ConversationMessage | null {
    const at = this.state.messages.findIndex((m) => m.id === id);
    const was = this.state.messages[at];
    if (was === undefined) return null;
    const next = { ...was, ...patch };
    const messages = [...this.state.messages];
    messages[at] = next;
    this.set({ messages });
    return next;
  }

  async loadProvider(): Promise<void> {
    try {
      const picked = await this.providers.pick();
      this.set({ block: picked.block });
    } catch {
      // Offline: sending reports it.
    }
  }

  /** The newest page; again after a reconnect or a change event (debounced by the caller). */
  load(): Promise<void> {
    if (this.loading !== null) {
      this.reloadAgain = true;
      return this.loading;
    }
    const run = async (): Promise<void> => {
      do {
        this.reloadAgain = false;
        try {
          const page = await this.client.conversation.list(this.workId);
          const oldest = page.items[0]?.seq ?? null;
          // Keep older pages already read; drop what is gone (a clear).
          const kept =
            oldest === null
              ? []
              : this.state.messages.filter((m) => m.seq < oldest && this.state.loaded);
          this.set({
            loaded: true,
            messages: kept,
            hasMore: kept.length > 0 ? this.state.hasMore : page.has_more,
          });
          this.merge(page.items);
        } catch (err) {
          // Offline or older local service without /conversation route.
          if (err instanceof ApiError && err.status === 404 && /^Route\s+/u.test(err.message)) {
            this.set({ loaded: true, notice: t('yejian.serviceOutdated') });
          } else if (!this.state.loaded) {
            this.set({ loaded: true });
          }
        }
      } while (this.again());
    };
    this.loading = run().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  /** Read through a method: TypeScript keeps the narrowing from before the await otherwise. */
  private again(): boolean {
    return this.reloadAgain && !this.disposed;
  }

  async loadOlder(): Promise<void> {
    const first = this.state.messages[0];
    if (first === undefined || !this.state.hasMore) return;
    try {
      const page = await this.client.conversation.list(this.workId, { before: first.seq });
      this.set({ hasMore: page.has_more });
      this.merge(page.items);
    } catch (err) {
      this.set({ notice: messageOf(err) });
    }
  }

  /** A `conversation.stream` block from the shared SSE channel. */
  async onStream(event: ConversationStreamEvent): Promise<void> {
    if (event.work_id !== this.workId || this.disposed) return;
    const id = event.message_id;
    const msg = this.state.messages.find((m) => m.id === id);
    switch (event.type) {
      case 'delta': {
        if (msg === undefined || event.offset > msg.text.length) {
          // Missed a block (or not loaded yet): the stored text catches up.
          void this.load();
          return;
        }
        const text = msg.text.slice(0, event.offset) + event.text;
        if (text.length > msg.text.length) this.patchMessage(id, { text });
        return;
      }
      case 'tool_started':
        this.set({ writing: new Set(this.state.writing).add(id) });
        return;
      case 'written': {
        const writing = new Set(this.state.writing);
        writing.delete(id);
        this.set({ writing });
        this.patchMessage(id, { result: event.result });
        if (event.result.kind === 'body') await this.adoptBody(id, event.result);
        return;
      }
      case 'conflict':
        this.patchMessage(id, { status: 'conflict', conflict: event.conflict });
        this.endWriting(id);
        return;
      case 'failed':
        this.patchMessage(id, {
          status: 'failed',
          error_code: event.error_code,
          error_detail: event.error_detail ?? null,
        });
        this.endWriting(id);
        return;
      case 'finished':
        this.patchMessage(id, { status: event.status });
        if (event.status === 'stopped') this.endWriting(id);
        else {
          const writing = new Set(this.state.writing);
          writing.delete(id);
          this.set({ writing });
          if (msg?.result == null && !this.revealOwnsWrite(id)) this.signal({ kind: 'end' });
        }
        return;
    }
  }

  private revealOwnsWrite(id: string): boolean {
    return this.writtenIds.has(id);
  }

  private endWriting(id: string): void {
    const writing = new Set(this.state.writing);
    writing.delete(id);
    this.set({ writing });
    this.signal({ kind: 'end' });
  }

  private async adoptBody(
    id: string,
    result: Extract<NonNullable<ConversationMessage['result']>, { kind: 'body' }>,
  ): Promise<void> {
    this.writtenIds.add(id);
    const sent = this.sent.get(id);
    try {
      await this.work.adoptWrittenBody();
    } catch {
      // Offline: the change event brings it.
    }
    const now = this.work.snapshot;
    if (now.baseRevision !== result.revision_id) return;
    const written = now.draft.markdown;
    const seq = nextWriteSeq();
    this.lastWrite = { messageId: id, seq, written };
    // A 貼圖's or 視頻's draft is its description alone, the whole of which was written.
    const typed = now.media !== null;
    const full =
      sent !== undefined && sent.range.start === 0 && sent.range.end === sent.base.length;
    const from = full && !typed ? result.range.start : (sent?.range.start ?? 0);
    const original = sent === undefined ? '' : sent.base.slice(from, sent.range.end);
    this.signal({
      kind: 'written',
      seq,
      original,
      written,
      range: typed ? { start: 0, end: written.length } : result.range,
      current: () => this.lastWrite?.seq === seq,
    });
  }

  setMemory(memory: ChatOptions): void {
    this.set({ memory });
  }

  async send(input: ConversationSendInput): Promise<ConversationOutcome> {
    if (this.state.sending) return 'blocked';
    const memory = this.state.memory;
    const target = input.target;
    this.set({ sending: true, notice: null });
    try {
      // A body target refers to the saved text: save what is on screen first.
      await this.work.save();
      const w = this.work.snapshot;
      if (w.readOnly !== null || w.status === 'conflict' || w.remote !== null) {
        this.set({ notice: t('yejian.cannotSendNow') });
        return 'blocked';
      }
      let picked: Awaited<ReturnType<AiProviders['pick']>> | null = null;
      if (input.command?.name !== 'check_publish') {
        picked = await this.providers.pick(input.model?.provider ?? null);
        if (picked.provider === null) {
          this.set({ block: picked.block });
          return 'blocked';
        }
        this.set({ block: null });
      }
      const variantRevision =
        target.kind === 'variant'
          ? (await this.client.variants.get(this.workId, target.platform)).revision
          : undefined;
      const base = w.draft.markdown;
      const range =
        target.kind === 'body'
          ? target.scope === 'full'
            ? { start: 0, end: base.length }
            : target.range
          : null;
      if (range !== null && input.command?.name !== 'check_publish')
        this.signal({
          kind: 'send',
          range: target.kind === 'body' && target.scope === 'full' ? null : range,
        });
      const chosen =
        picked?.provider != null && input.model?.provider === picked.provider.provider
          ? input.model.model
          : null;
      const res = await this.client.conversation.send(this.workId, {
        ...memory,
        text: input.text,
        target,
        ...(input.command === undefined ? {} : { command: input.command }),
        base_revision: w.baseRevision,
        ...(variantRevision === undefined ? {} : { variant_revision: variantRevision }),
        idempotency_key: crypto.randomUUID(),
        interface_language: interfaceLanguage(),
        ...(input.language === undefined ? {} : { language: input.language }),
        ...(picked?.provider == null ? {} : { provider: picked.provider.provider }),
        ...(chosen === null ? {} : { model: chosen }),
      });
      if (range !== null) this.sent.set(res.assistant.id, { base, range });
      this.merge([res.author, res.assistant]);
      if (res.assistant.status !== 'streaming' && res.assistant.result === null)
        this.signal({ kind: 'end' });
      return 'done';
    } catch (err) {
      this.signal({ kind: 'end' });
      const block = blockOf(err);
      if (block !== null) {
        this.providers.invalidate();
        this.set({ block });
        return 'blocked';
      }
      if (err instanceof ApiError && err.status === 404 && /^Route\s+/u.test(err.message)) {
        this.set({ notice: t('yejian.serviceOutdated') });
        return 'blocked';
      }
      this.set({ notice: messageOf(err) });
      return err instanceof ApiError && err.status === 409 ? 'conflict' : 'blocked';
    } finally {
      this.set({ sending: false });
    }
  }

  /** 停止: the reply keeps its text so far; nothing is written. */
  async stop(messageId: string): Promise<void> {
    const msg = this.state.messages.find((m) => m.id === messageId);
    if (msg?.ai_job_id == null) return;
    try {
      await this.client.ai.cancel(msg.ai_job_id);
    } catch (err) {
      this.set({ notice: messageOf(err) });
    }
  }

  /** The reply still streaming, if any (for 停止 and the status line). */
  streaming(): ConversationMessage | null {
    return this.state.messages.findLast((m) => m.status === 'streaming') ?? null;
  }

  /** 復原 on a result card. */
  async restore(messageId: string): Promise<'restored' | 'conflict' | 'blocked'> {
    const msg = this.state.messages.find((m) => m.id === messageId);
    const result = msg?.result;
    if (msg === undefined || result == null || !this.canRestore(msg)) return 'blocked';
    if (result.kind === 'body') {
      const r = await this.work.restore(result.before_revision);
      if (r === 'restored') {
        this.markRestored(messageId);
        if (this.lastWrite?.messageId === messageId) this.lastWrite = null;
      } else if (r === 'conflict') this.set({ notice: t('ai.undoConflict') });
      return r;
    }
    try {
      const wrote =
        result.kind === 'variant'
          ? [result.platform]
          : [
              ...new Set(
                result.fields
                  .filter((f) => f.status === 'written')
                  .map((f) => f.platform ?? result.platform),
              ),
            ];
      if (wrote.length > 0)
        await this.client.variants.undo(this.workId, {
          changes: await Promise.all(
            wrote.map(async (platform) => ({
              platform,
              base_revision: (await this.client.variants.get(this.workId, platform)).revision,
              ai_job_id: result.ai_job_id,
            })),
          ),
        });
      const own = result.kind === 'extract' ? await this.restoreOwn(result) : 'restored';
      if (own === 'kept') this.set({ notice: t('publish.undoKept') });
      else if (own !== 'restored') {
        this.set({ notice: t('ai.undoConflict') });
        return own;
      }
      this.markRestored(messageId);
      return 'restored';
    } catch (err) {
      if (err instanceof ApiError && err.status === 404 && /^Route\s+/u.test(err.message)) {
        this.set({ notice: t('yejian.serviceOutdated') });
        return 'blocked';
      }
      this.set({ notice: messageOf(err) });
      return err instanceof ApiError && err.status === 409 ? 'conflict' : 'blocked';
    }
  }

  /**
   * The work's own title and description back to before the fill. A restore takes the whole work
   * back, so it is done only while the work is still as the fill left it.
   */
  private async restoreOwn(
    r: Extract<ConversationWriteResult, { kind: 'extract' }>,
  ): Promise<'restored' | 'kept' | 'conflict' | 'blocked'> {
    const last = (r.work_fields ?? []).findLast((f) => f.status === 'written')?.revision_id;
    if (last == null || r.before_work_revision === undefined) return 'restored';
    await this.work.save();
    const now = await this.client.works.get(this.workId);
    if (this.work.hasUnsavedChanges() || now.current_revision_id !== last) return 'kept';
    return this.work.restore(r.before_work_revision);
  }

  canRestore(msg: ConversationMessage): boolean {
    const result = msg.result;
    if (result == null || this.state.restored.has(msg.id)) return false;
    if (result.kind === 'body')
      return result.restorable && this.work.snapshot.baseRevision === result.revision_id;
    return result.restorable;
  }

  private markRestored(id: string): void {
    this.set({ restored: new Set(this.state.restored).add(id) });
  }

  /** ⌘Z in the text: the last body write here, while the text is still what it left. */
  undoByKey(): { seq: number; run: () => Promise<'restored' | 'conflict' | 'blocked'> } | null {
    const last = this.lastWrite;
    if (last === null) return null;
    const w = this.work.snapshot;
    if (w.status === 'conflict' || w.draft.markdown !== last.written) return null;
    return { seq: last.seq, run: () => this.restore(last.messageId) };
  }

  /** 原文 and 改後 of a write, for its card's diff (null when history no longer has them). */
  async diffOf(msg: ConversationMessage): Promise<{ before: string; after: string } | null> {
    const r = msg.result;
    if (r == null || r.kind === 'extract') return null;
    try {
      if (r.kind === 'body') {
        // Ranges are the file's; what was sent may be a description alone.
        const base = (await this.client.works.revision(this.workId, r.before_revision)).markdown;
        const range =
          msg.target.kind === 'body' && msg.target.scope !== 'full'
            ? msg.target.range
            : { start: r.range.start, end: base.length };
        const after = (await this.client.works.revision(this.workId, r.revision_id)).markdown;
        return {
          before: base.slice(range.start, range.end),
          after: after.slice(r.range.start, r.range.end),
        };
      }
      const field = (n: number): Promise<string> =>
        n === 0
          ? Promise.resolve('')
          : this.client.variants.revision(this.workId, r.platform, n).then((rev) => {
              const o = rev.overrides;
              if (o === null) return '';
              if (r.field === 'tags') return (o.tags ?? []).join('、');
              return (r.field === 'title' ? o.title : o.summary) ?? '';
            });
      return { before: await field(r.before_revision), after: await field(r.revision) };
    } catch {
      return null;
    }
  }

  /** What a fill wrote, field by field, for its card (QC-268). */
  async filledOf(msg: ConversationMessage): Promise<readonly FilledField[]> {
    const r = msg.result;
    if (r?.kind !== 'extract') return [];
    const read = async (f: ExtractFieldResult): Promise<FilledField[]> => {
      if (f.status !== 'written' || f.revision === null) return [];
      const platform = f.platform ?? r.platform;
      try {
        const o = (await this.client.variants.revision(this.workId, platform, f.revision))
          .overrides;
        const text =
          f.field === 'tags'
            ? (o?.tags ?? []).map((x) => `#${x}`).join(' ')
            : f.field === 'cover'
              ? ''
              : (o?.[f.field] ?? '');
        return [{ platform, field: f.field, text }];
      } catch {
        return [{ platform, field: f.field, text: '' }];
      }
    };
    const own = async (f: WorkTextFieldResult): Promise<FilledField[]> => {
      if (f.status !== 'written' || f.revision_id === null) return [];
      const field = f.field === 'title' ? 'title' : 'summary';
      try {
        const rev = await this.client.works.revision(this.workId, f.revision_id);
        return [{ platform: null, field, text: ownTextOf(rev, f.field) }];
      } catch {
        return [{ platform: null, field, text: '' }];
      }
    };
    return (await Promise.all([...(r.work_fields ?? []).map(own), ...r.fields.map(read)])).flat();
  }

  /** 捨棄 on a candidate card. */
  dismiss(messageId: string): void {
    this.set({ dismissed: new Set(this.state.dismissed).add(messageId) });
  }

  /** The base text a body candidate's range refers to: kept from sending, else from history. */
  private async baseOf(msg: ConversationMessage): Promise<string | null> {
    const sent = this.sent.get(msg.id);
    if (sent !== undefined) return sent.base;
    try {
      const author = this.state.messages.find((m) => m.id === msg.reply_to);
      const at = author?.created_at ?? msg.created_at;
      const { items } = await this.client.works.revisions(this.workId);
      const before = items
        .filter((r: Revision) => r.created_at <= at)
        .sort((a: Revision, b: Revision) => (a.created_at < b.created_at ? 1 : -1))[0];
      if (before === undefined) return null;
      return (await this.client.works.revision(this.workId, before.revision_id)).markdown;
    } catch {
      return null;
    }
  }

  /**
   * 套用到目前版本: the candidate goes into the text as it is now, as the
   * author's own edit (saved like typing; a conflict goes to the usual dialog).
   */
  async applyCandidate(messageId: string): Promise<ConversationOutcome> {
    const msg = this.state.messages.find((m) => m.id === messageId);
    const candidate = msg?.conflict?.candidate;
    if (msg === undefined || candidate === undefined) return 'blocked';
    const target = msg.target;
    if (target.kind === 'variant') return this.applyVariant(messageId, target, candidate);
    const w = this.work.snapshot;
    if (w.readOnly !== null || w.status === 'conflict') {
      this.set({ notice: t('yejian.cannotSendNow') });
      return 'blocked';
    }
    const current = w.draft.markdown;
    let next: string;
    if (target.scope === 'full') {
      // 全文 is the text after the front matter, which stays as it is now.
      const front = w.media === null ? current.slice(0, bodyStart(current)) : '';
      const own = (front !== '' || w.media !== null) && parseWorkSource(candidate).frontMatter;
      const text =
        own === false || own === null ? candidate : candidate.slice(bodyStart(candidate));
      const lead = /^\s*/.exec(current.slice(front.length))?.[0] ?? '';
      next = front === '' ? text : `${front}${lead}${text.trim()}\n`;
    } else {
      const base = await this.baseOf(msg);
      if (base === null) {
        this.set({ notice: t('yejian.applyNoBase') });
        return 'blocked';
      }
      const r = mapRange(base, this.work.snapshot.draft.markdown, target.range);
      const now = this.work.snapshot.draft.markdown;
      next = now.slice(0, r.start) + candidate + now.slice(r.end);
    }
    if (next === current) {
      this.set({ applied: new Set(this.state.applied).add(messageId) });
      return 'done';
    }
    this.work.edit({ markdown: next });
    await this.work.save();
    if (this.work.snapshot.status === 'conflict') return 'conflict';
    this.set({ applied: new Set(this.state.applied).add(messageId) });
    return 'done';
  }

  private async applyVariant(
    messageId: string,
    target: {
      platform: Parameters<CreatorHubClient['variants']['get']>[1];
      field: ConversationVariantField;
    },
    candidate: string,
  ): Promise<ConversationOutcome> {
    try {
      const view = await this.client.variants.get(this.workId, target.platform);
      const patch: PatchVariantOverridesRequest =
        target.field === 'title'
          ? { title: candidate.trim() }
          : target.field === 'summary'
            ? { summary: candidate.trim() }
            : { tags: candidate.split(SPLIT_TAGS).filter((s) => s !== '') };
      await this.client.variants.patch(this.workId, target.platform, patch, {
        ifMatch: view.revision,
      });
      this.set({ applied: new Set(this.state.applied).add(messageId) });
      return 'done';
    } catch (err) {
      if (err instanceof ApiError && err.status === 404 && /^Route\s+/u.test(err.message)) {
        this.set({ notice: t('yejian.serviceOutdated') });
        return 'blocked';
      }
      this.set({ notice: messageOf(err) });
      return err instanceof ApiError && err.status === 409 ? 'conflict' : 'blocked';
    }
  }

  /** 清除對話: the conversation only, never the work. */
  async clear(): Promise<void> {
    try {
      await this.client.conversation.clear(this.workId);
      this.sent.clear();
      this.lastWrite = null;
      this.set({
        messages: [],
        hasMore: false,
        writing: new Set(),
        memory: { ...this.state.memory, session_id: crypto.randomUUID() },
      });
    } catch (err) {
      this.set({ notice: messageOf(err) });
    }
  }

  dismissNotice(): void {
    this.set({ notice: null });
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.reveal.clear();
  }
}
