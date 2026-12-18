import { ApiError, rewriteOf, type CreatorHubClient } from '@qiu-creator/api-client';
import { codeText, t } from './i18n.js';
import {
  AI_NOTHING_SUPPORTED,
  type AiFailureCode,
  type AiJobRecord,
  type AiModelChoice,
  type AiProvider,
  type AiProviderStatus,
  type RewriteMode,
  type ReferenceChanges,
  type RewriteResult,
  type WritingMemoryMode,
  ReferenceChangesSchema,
} from '@qiu-creator/contracts';
import { interfaceLanguage } from './ai-library.js';
import { countWords } from './format.js';
import { referenceText } from './reference-text.js';
import {
  composeSegments,
  diffSentences,
  hunkCount,
  insertAfter,
  splice,
  type Segment,
} from './rewrite-diff.js';
import type { WorkSession } from './work-session.js';

/** Default order when the user has not chosen a provider in this editor. */
export const PROVIDER_ORDER: readonly AiProvider[] = ['anthropic', 'gemini', 'openai', 'new-api'];

/** Why AI cannot be used right now; the panel shows a 「前往設定」 notice. */
export type AiBlock = 'key' | 'consent';

/** Getters, so the labels follow the interface language (QC-042). */
export const AI_BLOCK_LABEL: Readonly<Record<AiBlock, string>> = {
  get key() {
    return t('ai.blockKey');
  },
  get consent() {
    return t('ai.blockConsent');
  },
};

export const FAILURE_LABEL: Readonly<Record<AiFailureCode, string>> = {
  get rate_limited() {
    return t('ai.failRateLimited');
  },
  get invalid_key() {
    return t('ai.failInvalidKey');
  },
  get missing_key() {
    return t('ai.failMissingKey');
  },
  get consent_required() {
    return t('ai.failConsentRequired');
  },
  get timeout() {
    return t('ai.failTimeout');
  },
  get content_blocked() {
    return t('ai.failContentBlocked');
  },
  get provider_unavailable() {
    return t('ai.failProviderUnavailable');
  },
  get bad_request() {
    return t('ai.failBadRequest');
  },
  get invalid_output() {
    return t('ai.failInvalidOutput');
  },
  get file_processing_failed() {
    return t('ai.failFileProcessing');
  },
  get credential_changed() {
    return t('ai.failCredentialChanged');
  },
  get source_unavailable() {
    return t('ai.failSourceUnavailable');
  },
  get nothing_to_add() {
    return t('ai.nothingToAdd');
  },
  get unknown() {
    return t('ai.failUnknown');
  },
};

/** First ready provider in `PROVIDER_ORDER`, or why none is. */
export function pickProvider(
  items: readonly AiProviderStatus[],
): { provider: AiProviderStatus; block: null } | { provider: null; block: AiBlock } {
  for (const id of PROVIDER_ORDER) {
    const p = items.find((x) => x.provider === id);
    if (p?.ready === true) return { provider: p, block: null };
  }
  return { provider: null, block: items.some((p) => p.key_configured) ? 'consent' : 'key' };
}

/**
 * Who a fill goes to (QC-268): the model's own service when its key is set, even before its
 * notice was agreed to (the notice is then shown beside the button), never another one in its
 * place; without a choice the first ready one, else the first with a key. Null: no key at all.
 */
export function pickService(
  items: readonly AiProviderStatus[],
  wanted: AiProvider | null,
): AiProviderStatus | null {
  const keyed = items.filter((p) => p.key_configured);
  const inOrder = PROVIDER_ORDER.flatMap((id) => keyed.filter((p) => p.provider === id));
  return (
    keyed.find((p) => p.provider === wanted) ?? inOrder.find((p) => p.ready) ?? inOrder[0] ?? null
  );
}

export function blockOf(err: unknown): AiBlock | null {
  if (!(err instanceof ApiError)) return null;
  if (err.code === 'ai_key_missing') return 'key';
  if (err.code === 'ai_consent_required') return 'consent';
  return null;
}

/**
 * Interface text for a failed call: the error code, never the service's own
 * (English) message (QC-042). A failed fetch is reported as 「無法連線到服務」,
 * the wording these panels have always used.
 */
export function messageOf(err: unknown): string {
  return err instanceof ApiError ? codeText(err.code) : t('common.cannotConnect');
}

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);

/** Follows one AI job: on SSE nudges (`check`) and a slow poll as a fallback. */
export class JobWatch {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private checking: Promise<void> | null = null;
  /** A check is waiting for a read that starts after it was asked for. */
  private asked = false;

  constructor(
    private readonly client: CreatorHubClient,
    readonly id: string,
    private readonly onUpdate: (job: AiJobRecord) => void | Promise<void>,
    private readonly pollMs: number,
  ) {
    this.schedule();
  }

  /**
   * Follow a job just asked for, and look at it once: it may have ended while the answer to the
   * request was on its way, and its events with it (QC-268). The poll alone would be late.
   */
  static begin(...args: ConstructorParameters<typeof JobWatch>): JobWatch {
    const watch = new JobWatch(...args);
    void watch.check();
    return watch;
  }

  private schedule(): void {
    if (this.stopped) return;
    this.cancelPoll();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.check();
    }, this.pollMs);
  }

  /**
   * Look at the job now. Resolves once a read that started after this call
   * was handled (or the watch stopped): a read already on its way may predate
   * the change being reported, so one more follows it (QC-166).
   */
  check(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.asked = true;
    this.checking ??= this.read();
    return this.checking;
  }

  /** One read at a time, until none was asked for during the last one. */
  private async read(): Promise<void> {
    // The poll waits again from the end of these reads.
    this.cancelPoll();
    while (this.asked && !this.isStopped()) {
      this.asked = false;
      try {
        const job = await this.client.ai.job(this.id);
        if (this.isStopped()) break;
        await this.onUpdate(job);
        if (TERMINAL.has(job.status)) this.stop();
      } catch {
        // Offline: the poll tries again.
      }
    }
    // Cleared in the same turn as the last look at `asked`, so no check is lost.
    this.checking = null;
    this.schedule();
  }

  /** A method, so checks after an await are not narrowed away. */
  private isStopped(): boolean {
    return this.stopped;
  }

  private cancelPoll(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  stop(): void {
    this.stopped = true;
    this.cancelPoll();
  }
}

const agreedListeners = new Set<() => void>();

/** A notice was agreed to beside a button (QC-268): other panels re-read who can be used. */
export function onServiceAgreed(listener: () => void): () => void {
  agreedListeners.add(listener);
  return () => {
    agreedListeners.delete(listener);
  };
}

export function serviceAgreed(): void {
  for (const l of [...agreedListeners]) l();
}

/** Shared provider lookup for the panel's two tabs. */
export class AiProviders {
  private cached: Promise<AiProviderStatus[]> | null = null;
  private selected: AiProvider | null = null;

  constructor(private readonly client: CreatorHubClient) {}

  /** Re-read from the server next time (after a key or consent error, or returning from settings). */
  invalidate(): void {
    this.cached = null;
  }

  select(provider: AiProvider): void {
    this.selected = provider;
  }

  async list(): Promise<AiProviderStatus[]> {
    this.cached ??= this.client.ai.providers().then((r) => r.items);
    try {
      return await this.cached;
    } catch (err) {
      this.cached = null;
      throw err;
    }
  }

  /**
   * The provider to send to: `wanted` (the model menu's choice, QC-075) when it
   * is ready, else the one chosen in the panel, else the first ready one.
   */
  async pick(wanted: AiProvider | null = null): Promise<ReturnType<typeof pickProvider>> {
    const items = await this.list();
    if (wanted !== null) {
      const it = items.find((item) => item.provider === wanted);
      if (it?.ready === true) return { provider: it, block: null };
    }
    return pickProvider(
      this.selected === null ? items : items.filter((item) => item.provider === this.selected),
    );
  }
}

// ---- Rewrite ---------------------------------------------------------------------------------

export interface RewriteInput {
  /** Omitted with a prompt: the prompt decides (custom, or the built-in's own mode). */
  mode?: RewriteMode | 'continue';
  /** `continue`: about how much more to write. */
  targetChars?: number;
  tone?: string;
  instruction?: string;
  /** A prompt-library entry (QC-075); its variables are expanded by the service. */
  promptId?: string;
  /**
   * The model picked in the toolbar or the panel (QC-075); null or omitted:
   * the first ready provider's own model. A prompt with its own model wins.
   */
  model?: AiModelChoice | null;
  /** Markdown range of the current revision; null = the whole text. */
  range: { start: number; end: number } | null;
  memoryMode?: WritingMemoryMode;
}

export interface RewriteCandidate {
  jobId: string;
  result: RewriteResult;
  memoryMode?: WritingMemoryMode;
  /** The model that wrote it (QC-075: the candidate bar names it). */
  model: AiModelChoice;
  /** Full Markdown of the source revision. */
  source: string;
  /** The rewritten part of `source`. */
  original: string;
  segments: Segment[];
  hunks: number;
}

export type RewritePhase = 'idle' | 'loading' | 'pending' | 'failed' | 'busy';

export interface RewriteState {
  phase: RewritePhase;
  /** When it came to this phase (ISO): where the rewrite stands among the conversation's messages. */
  at: string | null;
  provider: AiProviderStatus | null;
  block: AiBlock | null;
  candidate: RewriteCandidate | null;
  picks: boolean[];
  failure: { code: AiFailureCode | null; message: string; detail?: string | null } | null;
  /** Shown after the rewrite was written (or 採用／插入), with 復原. */
  done: RewriteDone | null;
  /**
   * What ⇧⌘Z puts back (QC-176): the write just undone with ⌘Z or 復原, and the
   * revision the undo made. It stands only while the work is still on that one.
   */
  redo: { done: RewriteDone; afterRevisionId: string } | null;
  /** The pictures or links the candidate changes: said first, and written only when the person applies it. */
  references: ReferenceChanges | null;
  /** The AI answered and the text stays as it was: no edits, or nothing to write after the end. */
  nothing: 'unchanged' | 'finished' | null;
  /** One-line note in the idle state (no changes, could not accept, …). */
  notice: string | null;
}

/**
 * Where the rewrite's cards go among the messages (oldest first): after those sent before it came
 * to what it shows now, so a later reply is below it.
 */
export function placeAmong(messages: readonly { created_at: string }[], at: string | null): number {
  if (at === null) return messages.length;
  const next = messages.findIndex((m) => Date.parse(m.created_at) > Date.parse(at));
  return next === -1 ? messages.length : next;
}

let writeCounter = 0;
/**
 * The order AI writes into the work happened in (QC-183): ⌘Z takes back the latest one, whichever
 * session (a rewrite, an image put in the text) made it.
 */
export function nextWriteSeq(): number {
  writeCounter += 1;
  return writeCounter;
}

/** A rewrite that is in the work now (QC-123: written without asking first). */
export interface RewriteDone {
  label: string;
  revisionId: string;
  previousRevisionId: string;
  /** What the write changed, shown after it: the diff (deletions and insertions). */
  segments: Segment[];
  hunks: number;
  model: AiModelChoice;
  result: RewriteResult;
  memoryMode?: WritingMemoryMode;
  lengths: { before: number; after: number };
  /** Where the rewritten text is in the work's Markdown now. */
  range: { start: number; end: number };
  /** What `range` held before the write; empty for 插入 (QC-210: the reveal erases it). */
  original: string;
  /**
   * The work's text right after the write (QC-176): ⌘Z in the text takes the write back
   * while the text is still exactly this, and leaves it to the editor once it was typed in.
   */
  written: string;
  /** Where this write stands among the AI writes of the page (`nextWriteSeq`). */
  seq: number;
}

export type ApplyResult = 'accepted' | 'conflict' | 'blocked';

/**
 * 改寫 (QC-024; QC-123, decisions 2026-11-28): a finished rewrite is written
 * into the work at once through `WorkSession.acceptAi`, as an `ai_accepted`
 * revision naming the model, on the revision it was made from (409 → the
 * conflict flow, so nothing the user typed meanwhile is overwritten). What it
 * changed stays on screen (`done.segments`) with 復原, which restores the
 * revision before it as a new one. Only when it cannot be written (unsaved
 * or conflicting edits in this window) does it wait as a candidate with
 * 採用／插入 as before.
 */
export class RewriteSession {
  private state: RewriteState = {
    phase: 'idle',
    at: null,
    provider: null,
    block: null,
    candidate: null,
    picks: [],
    failure: null,
    done: null,
    redo: null,
    references: null,
    nothing: null,
    notice: null,
  };
  private readonly listeners = new Set<(s: RewriteState) => void>();
  private watch: JobWatch | null = null;
  private lastInput: RewriteInput | null = null;
  private disposed = false;

  constructor(
    private readonly client: CreatorHubClient,
    private readonly work: WorkSession,
    private readonly providers: AiProviders,
    private readonly pollMs = 3000,
  ) {}

  get snapshot(): RewriteState {
    return this.state;
  }

  subscribe(listener: (s: RewriteState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<RewriteState>): void {
    if (this.disposed) return;
    const moved = patch.phase !== undefined && patch.phase !== this.state.phase;
    this.state = {
      ...this.state,
      ...(moved ? { at: new Date().toISOString() } : {}),
      ...patch,
    };
    for (const l of this.listeners) l(this.state);
  }

  /** Check which provider would be used (for the header chip and the 「前往設定」 notice). */
  async loadProvider(): Promise<void> {
    try {
      const picked = await this.providers.pick();
      this.set({ provider: picked.provider, block: picked.block });
    } catch {
      // Offline: generating reports it.
    }
  }

  /** The Markdown range the running or last rewrite was asked for; null = the whole text. */
  get target(): { start: number; end: number } | null {
    return this.lastInput?.range ?? null;
  }

  async generate(input: RewriteInput): Promise<void> {
    this.stopWatch();
    this.lastInput = input;
    this.set({
      phase: 'loading',
      candidate: null,
      failure: null,
      done: null,
      redo: null,
      references: null,
      nothing: null,
      notice: null,
    });
    // The candidate is based on the saved revision: save pending edits first.
    await this.work.save();
    let picked: Awaited<ReturnType<AiProviders['pick']>>;
    try {
      picked = await this.providers.pick(input.model?.provider ?? null);
    } catch (err) {
      this.set({ phase: 'failed', failure: { code: null, message: messageOf(err) } });
      return;
    }
    if (picked.provider === null) {
      this.set({ phase: 'idle', provider: null, block: picked.block });
      return;
    }
    this.set({ provider: picked.provider, block: null });
    try {
      const chosen =
        input.model != null && input.model.provider === picked.provider.provider
          ? input.model.model
          : null;
      const { job } = await this.client.ai.rewrite(this.work.snapshot.workId, {
        provider: picked.provider.provider,
        ...(chosen === null ? {} : { model: chosen }),
        interface_language: interfaceLanguage(),
        ...(input.mode === undefined ? {} : { mode: input.mode }),
        ...(input.promptId === undefined ? {} : { prompt_id: input.promptId }),
        ...(input.targetChars === undefined ? {} : { target_chars: input.targetChars }),
        ...(input.tone === undefined ? {} : { tone: input.tone }),
        ...(input.instruction === undefined ? {} : { instruction: input.instruction }),
        ...(input.range === null ? {} : { selection: input.range }),
        ...(input.memoryMode === undefined ? {} : { memory_mode: input.memoryMode }),
      });
      this.follow(job.id);
    } catch (err) {
      const block = blockOf(err);
      if (block !== null) {
        this.providers.invalidate();
        this.set({ phase: 'idle', block });
        return;
      }
      this.set({ phase: 'failed', failure: { code: null, message: messageOf(err) } });
    }
  }

  private follow(jobId: string): void {
    this.stopWatch();
    this.watch = JobWatch.begin(this.client, jobId, (job) => this.onJob(job), this.pollMs);
  }

  private stopWatch(): void {
    this.watch?.stop();
    this.watch = null;
  }

  /** Read through a method: TypeScript would otherwise keep the narrowing from before an await. */
  private watchedId(): string | null {
    return this.watch?.id ?? null;
  }

  /** SSE `ai_job.*` for this job. */
  jobChanged(jobId: string): Promise<void> {
    return this.watch?.id === jobId ? this.watch.check() : Promise.resolve();
  }

  private async onJob(job: AiJobRecord): Promise<void> {
    if (this.watch?.id !== job.id) return;
    switch (job.status) {
      case 'queued':
      case 'running':
        if (this.state.phase !== 'loading') this.set({ phase: 'loading' });
        return;
      case 'cancelled':
        this.set({ phase: 'idle' });
        return;
      case 'failed':
        if (job.error_code === 'nothing_to_add') {
          // An answer, not a failure: the article stands as it is.
          this.foundNothing(
            'finished',
            job.error_detail === AI_NOTHING_SUPPORTED
              ? t('ai.nothingSupported')
              : t('ai.nothingToAdd'),
          );
          return;
        }
        this.set({
          phase: 'failed',
          failure: {
            code: job.error_code,
            message: t('ai.generateFailed'),
            detail: job.error_detail ?? null,
          },
        });
        return;
      case 'succeeded':
        break;
    }
    const result = rewriteOf(job);
    if (result === null) {
      this.set({
        phase: 'failed',
        failure: { code: 'invalid_output', message: t('ai.failInvalidOutput') },
      });
      return;
    }
    let source: string;
    try {
      source = (await this.client.works.revision(this.work.snapshot.workId, result.source_revision))
        .markdown;
    } catch (err) {
      this.set({ phase: 'failed', failure: { code: null, message: messageOf(err) } });
      return;
    }
    if (this.watchedId() !== job.id) return;
    const original = source.slice(result.range.start, result.range.end);
    const segments = diffSentences(original, result.text);
    const hunks = hunkCount(segments);
    if (hunks === 0) {
      this.foundNothing('unchanged', t('ai.noChanges'));
      return;
    }
    // Shown as being written (buttons off) until the write returns.
    this.set({
      phase: 'busy',
      candidate: {
        jobId: job.id,
        result,
        model: { provider: job.provider, model: job.model },
        source,
        original,
        segments,
        hunks,
      },
      picks: Array.from({ length: hunks }, () => true),
    });
    if (result.references !== undefined) {
      this.askAbout(result.references);
      return;
    }
    // QC-123: write it straight away; 復原 is one click away afterwards.
    await this.accept();
  }

  private foundNothing(nothing: 'unchanged' | 'finished', notice: string): void {
    this.set({ phase: 'idle', candidate: null, nothing, notice });
  }

  private askAbout(references: ReferenceChanges): void {
    this.set({
      phase: 'pending',
      references,
      notice: t('ai.refsChanged', { changes: referenceText(references) }),
    });
  }

  /** 完成 (esc): stop showing what the last write changed; the work keeps it. */
  dismiss(): void {
    if (this.state.done !== null) this.set({ done: null });
    if (this.state.nothing !== null) this.set({ nothing: null, notice: null });
  }

  toggle(index: number): void {
    const picks = this.state.picks.slice();
    picks[index] = picks[index] !== true;
    this.set({ picks });
  }

  /** 停止: abort the provider call. */
  async stop(): Promise<void> {
    const id = this.watch?.id;
    this.stopWatch();
    this.set({ phase: 'idle' });
    if (id !== undefined) await this.client.ai.stop(id).catch(() => undefined);
  }

  /** 重試: re-run a failed job; with a candidate on screen, ask for a new one. */
  async retry(): Promise<void> {
    const id = this.watch?.id ?? null;
    if (this.state.phase === 'failed' && id !== null) {
      this.set({ phase: 'loading', failure: null });
      try {
        await this.client.ai.retry(id);
        this.follow(id);
      } catch (err) {
        this.set({ phase: 'failed', failure: { code: null, message: messageOf(err) } });
      }
      return;
    }
    if (this.lastInput !== null) await this.generate(this.lastInput);
  }

  /** 捨棄 (esc). */
  discard(): void {
    this.stopWatch();
    this.set({ phase: 'idle', candidate: null, failure: null, nothing: null, notice: null });
  }

  /** The text the selected hunks give, for counts and preview. */
  composed(): string | null {
    const c = this.state.candidate;
    return c === null ? null : composeSegments(c.segments, this.state.picks);
  }

  lengths(): { before: number; after: number } | null {
    const c = this.state.candidate;
    const after = this.composed();
    return c === null || after === null
      ? null
      : { before: countWords(c.original), after: countWords(after) };
  }

  /** 採用 (⌘↩): the picked hunks replace the rewritten range. */
  accept(): Promise<ApplyResult> {
    const c = this.state.candidate;
    const text = this.composed();
    if (c === null || text === null || !this.state.picks.some(Boolean)) {
      return Promise.resolve('blocked');
    }
    const all = this.state.picks.every(Boolean);
    return this.apply(
      c,
      splice(c.source, c.result.range, text),
      all ? t('ai.written') : t('ai.acceptedPartial'),
      { start: c.result.range.start, end: c.result.range.start + text.length },
    );
  }

  /** 插入: keep the original and add the whole candidate after it. */
  insert(): Promise<ApplyResult> {
    const c = this.state.candidate;
    if (c === null) return Promise.resolve('blocked');
    const block = c.result.text.trim();
    // insertAfter puts the block after the range's trimmed end and a blank line.
    const start = c.source.slice(0, c.result.range.end).replace(/\s+$/, '').length + 2;
    return this.apply(
      c,
      insertAfter(c.source, c.result.range, c.result.text),
      t('ai.inserted'),
      { start, end: start + block.length },
      [{ kind: 'change', before: '', after: block, index: 0 }],
    );
  }

  private async apply(
    c: RewriteCandidate,
    markdown: string,
    label: string,
    range: { start: number; end: number },
    /** What was added, when it is not the candidate's diff (插入). */
    added: Segment[] | null = null,
  ): Promise<ApplyResult> {
    this.set({ phase: 'busy', notice: null });
    let result: ApplyResult;
    try {
      result = await this.work.acceptAi(
        c.jobId,
        markdown,
        c.result.source_revision,
        this.state.references !== null,
      );
    } catch (err) {
      const refused =
        err instanceof ApiError && err.code === 'ai_job_not_acceptable'
          ? ReferenceChangesSchema.safeParse(err.body?.error.details?.['references'])
          : null;
      if (refused?.success === true) {
        this.askAbout(refused.data);
        return 'blocked';
      }
      this.set({ phase: 'pending', notice: t('ai.cannotApply', { reason: messageOf(err) }) });
      return 'blocked';
    }
    if (result === 'accepted') {
      this.set({ references: null });
      const picks = this.state.picks;
      const segments =
        added ?? c.segments.filter((seg) => seg.kind === 'same' || picks[seg.index] === true);
      this.set({
        phase: 'idle',
        candidate: null,
        done: {
          label,
          revisionId: this.work.snapshot.baseRevision,
          previousRevisionId: c.result.source_revision,
          segments,
          hunks: segments.filter((seg) => seg.kind !== 'same').length,
          model: c.model,
          result: c.result,
          lengths: this.lengths() ?? { before: 0, after: 0 },
          range,
          original: added === null ? c.original : '',
          written: this.work.snapshot.draft.markdown,
          seq: nextWriteSeq(),
        },
        redo: null,
      });
    } else if (result === 'conflict') {
      // The conflict dialog takes over with the composed text as this window's draft.
      this.set({ phase: 'idle', candidate: null });
    } else {
      this.set({ phase: 'pending', notice: t('ai.applyBlocked') });
    }
    return result;
  }

  /** 復原 (the card's button, ⌘Z in the text): restore the revision before 採用 as a new revision. */
  async undo(): Promise<'restored' | 'conflict' | 'blocked'> {
    const done = this.state.done;
    if (done === null) return 'blocked';
    const r = await this.work.restore(done.previousRevisionId);
    // The candidate was based on the text before 採用; it is stale now.
    if (r === 'restored') {
      this.set({
        done: null,
        redo: { done, afterRevisionId: this.work.snapshot.baseRevision },
        // The author took it back: nothing to explain, and nothing is out of date.
        notice: null,
      });
    } else if (r === 'conflict') this.set({ done: null, notice: t('ai.undoConflict') });
    return r;
  }

  /**
   * Whether ⇧⌘Z has something to put back (QC-176): the undo is the last thing that
   * happened to the work (nothing typed or saved since), so the write can come back.
   */
  canRedo(): boolean {
    const redo = this.state.redo;
    return (
      redo !== null &&
      this.work.snapshot.baseRevision === redo.afterRevisionId &&
      !this.work.hasUnsavedChanges()
    );
  }

  /**
   * ⇧⌘Z after ⌘Z or 復原: restore the revision the write made, as a new one, and show the
   * write again with its 復原. Not when anything was typed or saved since the undo.
   */
  async redo(): Promise<'restored' | 'conflict' | 'blocked'> {
    const redo = this.state.redo;
    if (redo === null || !this.canRedo()) return 'blocked';
    const r = await this.work.restore(redo.done.revisionId);
    if (r === 'restored') {
      this.set({
        done: {
          ...redo.done,
          revisionId: this.work.snapshot.baseRevision,
          previousRevisionId: redo.afterRevisionId,
          written: this.work.snapshot.draft.markdown,
          seq: nextWriteSeq(),
        },
        redo: null,
        notice: null,
      });
    } else if (r === 'conflict') this.set({ redo: null, notice: t('ai.undoConflict') });
    return r;
  }

  /**
   * ⌘Z in the text (QC-176): whether it takes the last write back. Only while the text is
   * still exactly what the write left; once typed in, the editor's own undo goes first,
   * and when that brings the text back to this the next ⌘Z reaches the write.
   */
  canUndoByKey(): boolean {
    const done = this.state.done;
    return (
      done !== null &&
      this.state.phase === 'idle' &&
      this.work.snapshot.status !== 'conflict' &&
      this.work.snapshot.draft.markdown === done.written
    );
  }

  dispose(): void {
    this.stopWatch();
    this.disposed = true;
    this.listeners.clear();
  }
}
