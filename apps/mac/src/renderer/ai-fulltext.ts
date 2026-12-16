import { rewriteOf, type CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AiFailureCode,
  AiJobRecord,
  AiModelChoice,
  RewriteResult,
} from '@qiu-creator/contracts';
import { interfaceLanguage } from './ai-library.js';
import { blockOf, JobWatch, messageOf, type AiBlock, type AiProviders } from './ai-session.js';
import { t } from './i18n.js';
import type { WorkSession } from './work-session.js';

/** How many results each work keeps; a newer one pushes the oldest out. */
export const FULL_TEXT_KEPT = 5;

/** What a 全文 prompt was run with, so 重新生成 can run it again. */
export interface FullTextInput {
  promptId: string;
  /** Shown on the result card; the prompt may be renamed or deleted later. */
  promptName: string;
  instruction?: string;
  model?: AiModelChoice | null;
}

/** One result of a 全文 prompt: text to read and copy, never written into the work. */
export interface FullTextResult {
  /** The job that made it. */
  id: string;
  input: FullTextInput;
  /** Markdown as the model wrote it; 複製 copies exactly this. */
  text: string;
  model: AiModelChoice;
  /** Language and model tags, as on a rewrite candidate. */
  tags: Pick<RewriteResult, 'language' | 'language_source' | 'model_source'>;
  /** The revision it was made from. */
  sourceRevision: string;
  /** When it finished (ms since epoch). */
  at: number;
}

export type FullTextPhase = 'idle' | 'loading' | 'failed';

export interface FullTextState {
  phase: FullTextPhase;
  block: AiBlock | null;
  /** The prompt being run while loading or that failed. */
  running: FullTextInput | null;
  failure: { code: AiFailureCode | null; message: string; detail?: string | null } | null;
  /** Newest first. */
  results: readonly FullTextResult[];
}

/**
 * Results kept for each work until the app quits (QC-151): leaving a work
 * and coming back shows them again, but they are never saved to disk, never
 * written into the work and never become a revision (decisions 2026-11-29).
 */
const kept = new Map<string, readonly FullTextResult[]>();

/** For tests: forget every kept result. */
export function forgetFullTextResults(): void {
  kept.clear();
}

/**
 * 全文 prompts in the AI panel (QC-151). The rewrite route only makes a
 * candidate and writes nothing until it is accepted; this session never
 * accepts. It saves pending edits first so the prompt reads the text on
 * screen, follows the job, and adds the finished text to the work's results.
 */
export class FullTextSession {
  private state: FullTextState;
  private readonly listeners = new Set<(s: FullTextState) => void>();
  private watch: JobWatch | null = null;
  private disposed = false;

  constructor(
    private readonly client: CreatorHubClient,
    private readonly work: WorkSession,
    private readonly providers: AiProviders,
    private readonly pollMs = 3000,
  ) {
    this.state = {
      phase: 'idle',
      block: null,
      running: null,
      failure: null,
      results: kept.get(work.snapshot.workId) ?? [],
    };
  }

  get snapshot(): FullTextState {
    return this.state;
  }

  subscribe(listener: (s: FullTextState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<FullTextState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  private keep(results: readonly FullTextResult[]): void {
    const workId = this.work.snapshot.workId;
    if (results.length === 0) kept.delete(workId);
    else kept.set(workId, results);
    this.set({ results });
  }

  async generate(input: FullTextInput): Promise<void> {
    this.stopWatch();
    this.set({ phase: 'loading', running: input, failure: null, block: null });
    // The prompt reads the saved revision: save what is on screen first.
    await this.work.save();
    let picked: Awaited<ReturnType<AiProviders['pick']>>;
    try {
      picked = await this.providers.pick(input.model?.provider ?? null);
    } catch (err) {
      this.set({ phase: 'failed', failure: { code: null, message: messageOf(err) } });
      return;
    }
    if (picked.provider === null) {
      this.set({ phase: 'idle', running: null, block: picked.block });
      return;
    }
    const chosen =
      input.model != null && input.model.provider === picked.provider.provider
        ? input.model.model
        : null;
    try {
      const { job } = await this.client.ai.rewrite(this.work.snapshot.workId, {
        provider: picked.provider.provider,
        ...(chosen === null ? {} : { model: chosen }),
        interface_language: interfaceLanguage(),
        prompt_id: input.promptId,
        ...(input.instruction === undefined ? {} : { instruction: input.instruction }),
      });
      this.follow(job.id);
    } catch (err) {
      const block = blockOf(err);
      if (block !== null) {
        this.providers.invalidate();
        this.set({ phase: 'idle', running: null, block });
        return;
      }
      this.set({ phase: 'failed', failure: { code: null, message: messageOf(err) } });
    }
  }

  private follow(jobId: string): void {
    this.stopWatch();
    this.watch = JobWatch.begin(
      this.client,
      jobId,
      (job) => {
        this.onJob(job);
      },
      this.pollMs,
    );
  }

  private stopWatch(): void {
    this.watch?.stop();
    this.watch = null;
  }

  /** SSE `ai_job.*` for this job. */
  jobChanged(jobId: string): Promise<void> {
    return this.watch?.id === jobId ? this.watch.check() : Promise.resolve();
  }

  private onJob(job: AiJobRecord): void {
    if (this.watch?.id !== job.id) return;
    switch (job.status) {
      case 'queued':
      case 'running':
        return;
      case 'cancelled':
        this.set({ phase: 'idle', running: null });
        return;
      case 'failed':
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
    const input = this.state.running;
    if (result === null || input === null) {
      this.set({
        phase: 'failed',
        failure: { code: 'invalid_output', message: t('ai.failInvalidOutput') },
      });
      return;
    }
    const made: FullTextResult = {
      id: job.id,
      input,
      text: result.text.trim(),
      model: { provider: job.provider, model: job.model },
      tags: {
        ...(result.language === undefined ? {} : { language: result.language }),
        ...(result.language_source === undefined
          ? {}
          : { language_source: result.language_source }),
        ...(result.model_source === undefined ? {} : { model_source: result.model_source }),
      },
      sourceRevision: result.source_revision,
      at: Date.now(),
    };
    this.set({ phase: 'idle', running: null });
    this.keep(
      [made, ...this.state.results.filter((r) => r.id !== job.id)].slice(0, FULL_TEXT_KEPT),
    );
  }

  /** 停止: abort the provider call. */
  async stop(): Promise<void> {
    const id = this.watch?.id;
    this.stopWatch();
    this.set({ phase: 'idle', running: null });
    if (id !== undefined) await this.client.ai.stop(id).catch(() => undefined);
  }

  /** 重試 after a failure: re-run the failed job, or start again if it never queued. */
  async retry(): Promise<void> {
    const id = this.watch?.id ?? null;
    const input = this.state.running;
    if (id !== null) {
      this.set({ phase: 'loading', failure: null });
      try {
        await this.client.ai.retry(id);
        this.follow(id);
      } catch (err) {
        this.set({ phase: 'failed', failure: { code: null, message: messageOf(err) } });
      }
      return;
    }
    if (input !== null) await this.generate(input);
  }

  /** 重新生成: the same prompt on the text as it is now; the earlier result stays. */
  regenerate(id: string): Promise<void> {
    const r = this.state.results.find((x) => x.id === id);
    return r === undefined ? Promise.resolve() : this.generate(r.input);
  }

  /** Close the failure without running again. */
  dismissFailure(): void {
    this.stopWatch();
    this.set({ phase: 'idle', running: null, failure: null });
  }

  /** 移除: forget one result. */
  remove(id: string): void {
    this.keep(this.state.results.filter((r) => r.id !== id));
  }

  dispose(): void {
    this.stopWatch();
    this.disposed = true;
    this.listeners.clear();
  }
}
