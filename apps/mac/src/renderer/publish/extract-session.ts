import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import {
  ExtractFieldResultSchema,
  ExtractPublishDataResultSchema,
  platformFields,
  type AiJobRecord,
  type AiModelChoice,
  type AiProviderStatus,
  type ExtractFieldResult,
  type ExtractInstruction,
  type Platform,
  type PublishField,
  type UndoVariantChange,
} from '@qiu-creator/contracts';
import { interfaceLanguage } from '../ai-library.js';
import { blockOf, JobWatch, messageOf, type AiBlock, type AiProviders } from '../ai-session.js';
import { t } from '../i18n.js';
import { aiWriteOf } from './publish-model.js';

/**
 * 「AI 從正文提取」 (QC-138, PT-20261129-003) for one work: one platform at a
 * time. The service writes each field as its own `ai` revision as it goes
 * (the platform's session picks them up from `work.variant_changed`); this
 * keeps the run's progress for the cards, 停止, and what 撤銷／重做 need.
 */

export interface ExtractFailure {
  code: string | null;
  message: string;
  detail?: string | null;
}

export interface ExtractState {
  /** Which AI is ready (null until read, or when none is: see `block`). */
  provider: AiProviderStatus | null;
  block: AiBlock | null;
  phase: 'idle' | 'running' | 'done' | 'failed' | 'cancelled';
  platform: Platform | null;
  jobId: string | null;
  /** Each field of the run as it goes (pending → running → written／skipped／unchanged／failed). */
  fields: ExtractFieldResult[];
  /** The platform's revision before the run's first write (全部撤銷). */
  beforeRevision: number | null;
  /** The work has no picture: the cover card offers AI 生成. */
  noImage: boolean;
  failure: ExtractFailure | null;
  /** Fields undone per platform, with the AI revision 重做 brings back. */
  undone: Partial<Record<Platform, Partial<Record<PublishField, number>>>>;
}

const PUBLISH_FIELDS: readonly PublishField[] = ['title', 'summary', 'tags', 'cover'];

/** `undone` of one platform without `fields`. */
function withoutFields(
  undone: Partial<Record<PublishField, number>> | undefined,
  fields: readonly PublishField[],
): Partial<Record<PublishField, number>> {
  const out: Partial<Record<PublishField, number>> = {};
  for (const f of PUBLISH_FIELDS) {
    const at = undone?.[f];
    if (at !== undefined && !fields.includes(f)) out[f] = at;
  }
  return out;
}

/** The progress record's reason, as the result schema knows it. */
function reasonOf(value: string | null): ExtractFieldResult['reason'] {
  const parsed = ExtractFieldResultSchema.shape.reason.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const INITIAL: ExtractState = {
  provider: null,
  block: null,
  phase: 'idle',
  platform: null,
  jobId: null,
  fields: [],
  beforeRevision: null,
  noImage: false,
  failure: null,
  undone: {},
};

/**
 * `kept`: nothing went back, every field was changed after the AI wrote it
 * (QC-161 G1: an undo never takes later changes away).
 */
export type RevertResult = 'done' | 'kept' | 'conflict' | 'failed';

/** What the person pressed (QC-161 M4): 智能完善 fills; the others work on one field. */
export interface ExtractAsk {
  instruction?: ExtractInstruction;
  /** AI on this one field: it is written even when the person or an agent set it. */
  explicit?: boolean;
  /** `shorten`: at most this many characters (the platform's limit when absent). */
  targetChars?: number;
}

export class ExtractSession {
  private state: ExtractState = INITIAL;
  private readonly listeners = new Set<() => void>();
  private watch: JobWatch | null = null;
  private disposed = false;

  constructor(
    private readonly client: CreatorHubClient,
    private readonly workId: string,
    private readonly providers: AiProviders,
    private readonly pollMs = 3000,
  ) {}

  get snapshot(): ExtractState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<ExtractState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  /** Is an AI ready (the button is off and a notice says why otherwise)? */
  async load(): Promise<void> {
    try {
      const picked = await this.providers.pick(null);
      this.set({ provider: picked.provider, block: picked.block });
    } catch {
      // Offline: extracting reports it.
    }
  }

  /** Extract `fields` (all of the platform's when absent) with the remembered model. */
  async start(
    platform: Platform,
    model: AiModelChoice | null,
    fields?: PublishField[],
    ask: ExtractAsk = {},
  ): Promise<void> {
    if (this.state.phase === 'running') return;
    this.stopWatch();
    // A new run starts afresh for what it writes.
    const undone = {
      ...this.state.undone,
      [platform]: withoutFields(this.state.undone[platform], fields ?? PUBLISH_FIELDS),
    };
    this.set({
      phase: 'running',
      platform,
      jobId: null,
      fields: (fields ?? platformFields(platform)).map((field) => ({
        field,
        status: 'pending',
        reason: null,
        revision: null,
        error_code: null,
      })),
      beforeRevision: null,
      noImage: false,
      failure: null,
      undone,
    });
    let picked: Awaited<ReturnType<AiProviders['pick']>>;
    try {
      picked = await this.providers.pick(model?.provider ?? null);
    } catch (err) {
      this.set({ phase: 'failed', failure: { code: null, message: messageOf(err) } });
      return;
    }
    if (picked.provider === null) {
      this.set({ phase: 'idle', block: picked.block, provider: null });
      return;
    }
    const chosen =
      model != null && model.provider === picked.provider.provider && model.model !== ''
        ? model.model
        : null;
    try {
      const { job } = await this.client.ai.extract(this.workId, {
        platform,
        provider: picked.provider.provider,
        ...(chosen === null ? {} : { model: chosen }),
        ...(fields === undefined ? {} : { fields }),
        ...(ask.instruction === undefined ? {} : { instruction: ask.instruction }),
        ...(ask.explicit === true ? { explicit: true } : {}),
        ...(ask.targetChars === undefined ? {} : { target_chars: ask.targetChars }),
        interface_language: interfaceLanguage(),
      });
      this.set({ jobId: job.id, provider: picked.provider, block: null });
      this.onJob(job);
      if (this.isRunning()) this.follow(job.id);
    } catch (err) {
      const block = blockOf(err);
      if (block !== null) {
        this.providers.invalidate();
        this.set({ phase: 'idle', block, provider: null });
        return;
      }
      this.set({ phase: 'failed', failure: { code: null, message: messageOf(err) } });
    }
  }

  /** A method, so checks after an await are not narrowed away. */
  private isRunning(): boolean {
    return this.state.phase === 'running';
  }

  private follow(jobId: string): void {
    this.stopWatch();
    this.watch = new JobWatch(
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

  /** SSE `ai_job.*` (progress too). */
  jobChanged(jobId: string): Promise<void> {
    return this.watch?.id === jobId ? this.watch.check() : Promise.resolve();
  }

  private onJob(job: AiJobRecord): void {
    if (this.state.jobId !== job.id) return;
    const live = job.progress?.fields;
    if (live !== undefined) {
      this.set({
        fields: live.map((f) => ({
          field: f.field,
          status: f.status,
          reason: reasonOf(f.reason),
          revision: f.revision,
          error_code: f.error_code,
        })),
      });
    }
    switch (job.status) {
      case 'queued':
      case 'running':
        return;
      case 'cancelled':
        this.stopWatch();
        this.set({ phase: 'cancelled' });
        return;
      case 'failed':
        this.stopWatch();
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
    this.stopWatch();
    const parsed = ExtractPublishDataResultSchema.safeParse(job.result?.json);
    if (!parsed.success) {
      this.set({
        phase: 'failed',
        failure: { code: 'invalid_output', message: t('ai.failInvalidOutput') },
      });
      return;
    }
    const r = parsed.data;
    this.set({
      phase: 'done',
      fields: r.fields,
      beforeRevision: r.before_revision,
      noImage: r.cover_choice === null && r.fields.some((f) => f.reason === 'no_image'),
    });
  }

  /** 停止: what was written stays. */
  async stop(): Promise<void> {
    const id = this.state.jobId;
    this.stopWatch();
    if (id !== null) {
      try {
        const job = await this.client.ai.stop(id);
        this.onJob(job);
      } catch {
        // Already over: the next read says so.
      }
    }
    if (this.state.phase === 'running') this.set({ phase: 'cancelled' });
  }

  /** Take the run's notice away (nothing changes on the platform). */
  dismiss(): void {
    if (this.state.phase === 'running') return;
    this.set({ phase: 'idle', fields: [], beforeRevision: null, failure: null, noImage: false });
  }

  /**
   * 全部撤銷 (QC-161 G1): every field the run wrote goes back, as one new
   * revision, except those changed since (kept as they are).
   */
  async undoAll(platform: Platform, base: number): Promise<RevertResult> {
    const jobId = this.state.jobId;
    if (jobId === null || this.state.platform !== platform) return 'failed';
    const { result: r, reverted } = await this.undo({
      platform,
      base_revision: base,
      ai_job_id: jobId,
    });
    if (r === 'done' || r === 'kept') {
      // Only fields that went back can be redone: one changed since stays the person's.
      const written = this.state.fields.filter(
        (f) => f.status === 'written' && reverted.includes(f.field),
      );
      const mine: Partial<Record<PublishField, number>> = {};
      for (const f of written) if (f.revision !== null) mine[f.field] = f.revision;
      this.set({
        undone: { ...this.state.undone, [platform]: { ...this.state.undone[platform], ...mine } },
        phase: 'idle',
        fields: [],
        beforeRevision: null,
      });
    }
    return r;
  }

  /**
   * 撤銷 one field an AI wrote: back to before that write (found in the
   * history when this run is not the one on screen), unless it changed since.
   */
  async undoField(platform: Platform, field: PublishField, base: number): Promise<RevertResult> {
    const fromRun =
      this.state.platform === platform
        ? this.state.fields.find((f) => f.field === field && f.status === 'written')?.revision
        : undefined;
    let aiRevision = fromRun ?? null;
    if (aiRevision === null) {
      try {
        const history = await this.client.variants.revisions(this.workId, platform);
        aiRevision = aiWriteOf(history.items, field);
      } catch {
        return 'failed';
      }
    }
    if (aiRevision === null) return 'failed';
    const { result: r } = await this.undo({
      platform,
      base_revision: base,
      write_revision: aiRevision,
      fields: [field],
    });
    if (r === 'done') {
      this.set({
        undone: {
          ...this.state.undone,
          [platform]: { ...this.state.undone[platform], [field]: aiRevision },
        },
      });
    }
    return r;
  }

  /** 重做: the field back to what the AI wrote. */
  async redoField(platform: Platform, field: PublishField, base: number): Promise<RevertResult> {
    const aiRevision = this.state.undone[platform]?.[field];
    if (aiRevision === undefined) return 'failed';
    const r = await this.revert(platform, base, aiRevision, field);
    if (r === 'done') this.forget(platform, field);
    return r;
  }

  /** The person changed the field after 撤銷: 重做 no longer applies. */
  forget(platform: Platform, field: PublishField): void {
    const mine = this.state.undone[platform];
    if (mine?.[field] === undefined) return;
    this.set({ undone: { ...this.state.undone, [platform]: withoutFields(mine, [field]) } });
  }

  /** `reverted`: the fields that went back (not those changed since, nor already the same). */
  private async undo(
    change: UndoVariantChange,
  ): Promise<{ result: RevertResult; reverted: PublishField[] }> {
    try {
      const r = await this.client.variants.undo(this.workId, { changes: [change] });
      const item = r.items[0];
      if (item === undefined) return { result: 'failed', reverted: [] };
      if (item.error === 'revision_conflict') return { result: 'conflict', reverted: [] };
      const reverted = item.fields.filter((f) => f.result === 'reverted').map((f) => f.field);
      const kept = item.fields.length > 0 && item.fields.every((f) => f.result === 'kept_changed');
      return { result: kept ? 'kept' : 'done', reverted };
    } catch (err) {
      return {
        result: err instanceof ApiError && err.status === 409 ? 'conflict' : 'failed',
        reverted: [],
      };
    }
  }

  private async revert(
    platform: Platform,
    base: number,
    to: number,
    field?: PublishField,
  ): Promise<RevertResult> {
    try {
      await this.client.variants.revert(this.workId, platform, {
        base_revision: base,
        to_revision: to,
        ...(field === undefined ? {} : { fields: [field] }),
      });
      return 'done';
    } catch (err) {
      return err instanceof ApiError && err.status === 409 ? 'conflict' : 'failed';
    }
  }

  dispose(): void {
    this.stopWatch();
    this.disposed = true;
    this.listeners.clear();
  }
}
