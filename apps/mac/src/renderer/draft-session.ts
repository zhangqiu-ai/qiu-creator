import { rewriteOf, type CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AiJobRecord,
  AiModelChoice,
  MemoryUnmet,
  ReferenceChanges,
  WritingMemoryMode,
} from '@qiu-creator/contracts';
import { interfaceLanguage } from './ai-library.js';
import {
  AI_BLOCK_LABEL,
  blockOf,
  FAILURE_LABEL,
  JobWatch,
  messageOf,
  type AiProviders,
} from './ai-session.js';
import { t } from './i18n.js';

/*
 * 「用 AI 起草」 for an empty article (QC-161 M6, V-10 ①; service G9): a
 * rewrite in `draft` mode, from the title, written by the service when the
 * job succeeds. If the person typed meanwhile, nothing is written and the
 * draft waits here to be copied or saved as a new work.
 */

export interface DraftState {
  phase: 'idle' | 'running' | 'written' | 'skipped' | 'failed';
  /** A skipped draft's text. */
  text: string | null;
  /** Why it was skipped, when the person did not type: pictures or links it makes up. */
  references?: ReferenceChanges;
  /** Why it failed, in the interface's words. */
  error: string | null;
  /** What the service put in the work, while `written`. */
  written: string | null;
  /** Written, but well short of the length chosen: there was little to go by. */
  short: boolean;
  memoryUnmet?: readonly MemoryUnmet[];
  memoryMode?: WritingMemoryMode;
}

/** What the person asked for beside the title. */
export interface DraftAsk {
  instruction?: string;
  targetChars?: number;
  memoryMode?: WritingMemoryMode;
}

const IDLE: DraftState = { phase: 'idle', text: null, error: null, written: null, short: false };

export class DraftSession {
  private state: DraftState = IDLE;
  private readonly listeners = new Set<() => void>();
  private watch: JobWatch | null = null;
  private disposed = false;
  /** Counts the starts, so one stopped while it was being sent is stopped when its job is known. */
  private turn = 0;
  private lastMemoryMode: WritingMemoryMode | undefined = undefined;

  constructor(
    private readonly client: CreatorHubClient,
    private readonly workId: string,
    private readonly providers: AiProviders,
    /** The service wrote the draft: the editor reads the work again. */
    private readonly onWritten: () => void,
    private readonly pollMs = 1500,
  ) {}

  get snapshot(): DraftState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(next: Partial<DraftState>): void {
    if (this.disposed) return;
    this.state = { ...IDLE, ...next };
    for (const l of this.listeners) l();
  }

  /** Ask for a draft of the work as it was at `baseRevision` (empty). */
  async start(
    baseRevision: string,
    model: AiModelChoice | null,
    ask: DraftAsk = {},
  ): Promise<void> {
    if (this.state.phase === 'running') return;
    const turn = ++this.turn;
    this.lastMemoryMode = ask.memoryMode;
    this.set({ phase: 'running', text: null, error: null });
    try {
      const picked = await this.providers.pick(model?.provider ?? null);
      if (picked.provider === null) {
        this.set({
          phase: 'failed',
          text: null,
          error: AI_BLOCK_LABEL[picked.block],
        });
        return;
      }
      const chosen =
        model != null && model.provider === picked.provider.provider && model.model !== ''
          ? model.model
          : null;
      const { job } = await this.client.ai.rewrite(this.workId, {
        provider: picked.provider.provider,
        ...(chosen === null ? {} : { model: chosen }),
        mode: 'draft',
        base_revision: baseRevision,
        interface_language: interfaceLanguage(),
        ...(ask.instruction === undefined ? {} : { instruction: ask.instruction }),
        ...(ask.targetChars === undefined ? {} : { target_chars: ask.targetChars }),
        ...(ask.memoryMode === undefined ? {} : { memory_mode: ask.memoryMode }),
      });
      if (turn !== this.turn) {
        await this.client.ai.stop(job.id).catch(() => undefined);
        return;
      }
      this.follow(job);
    } catch (err) {
      if (turn !== this.turn) return;
      const block = blockOf(err);
      if (block !== null) this.providers.invalidate();
      this.set({
        phase: 'failed',
        text: null,
        error: block === null ? messageOf(err) : AI_BLOCK_LABEL[block],
      });
    }
  }

  private follow(job: AiJobRecord): void {
    this.watch?.stop();
    this.watch = JobWatch.begin(
      this.client,
      job.id,
      (j) => {
        this.onJob(j);
      },
      this.pollMs,
    );
    this.onJob(job);
  }

  /** SSE `ai_job.*`. */
  jobChanged(jobId: string): Promise<void> {
    return this.watch?.id === jobId ? this.watch.check() : Promise.resolve();
  }

  private onJob(job: AiJobRecord): void {
    switch (job.status) {
      case 'queued':
      case 'running':
        return;
      case 'failed':
      case 'cancelled':
        this.watch?.stop();
        this.set({
          phase: 'failed',
          text: null,
          error: job.error_code === null ? t('ai.generateFailed') : FAILURE_LABEL[job.error_code],
        });
        return;
      case 'succeeded':
        break;
    }
    this.watch?.stop();
    const result = rewriteOf(job);
    const draft = result?.draft;
    if (result === null || draft === undefined) {
      this.set({ phase: 'failed', text: null, error: t('ai.failInvalidOutput') });
      return;
    }
    if (draft.status === 'written') {
      this.set({
        phase: 'written',
        written: result.text,
        short: result.short !== undefined,
        ...(result.memory_unmet?.length ? { memoryUnmet: result.memory_unmet } : {}),
        ...(this.lastMemoryMode === undefined ? {} : { memoryMode: this.lastMemoryMode }),
      });
      this.onWritten();
      return;
    }
    // The person typed while it was being written, or it changes pictures or links: kept here.
    this.set({
      phase: 'skipped',
      text: result.text,
      error: null,
      ...(result.references === undefined ? {} : { references: result.references }),
    });
  }

  /** 停止: nothing is written; the work stays empty. */
  async stop(): Promise<void> {
    if (this.state.phase !== 'running') return;
    this.turn += 1;
    const id = this.watch?.id;
    this.watch?.stop();
    this.watch = null;
    this.set(IDLE);
    if (id !== undefined) await this.client.ai.stop(id).catch(() => undefined);
  }

  dismiss(): void {
    if (this.state.phase !== 'running') this.set(IDLE);
  }

  dispose(): void {
    this.watch?.stop();
    this.disposed = true;
    this.listeners.clear();
  }
}
