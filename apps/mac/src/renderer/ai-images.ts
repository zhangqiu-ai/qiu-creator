import { imageResultOf, type CreatorHubClient } from '@qiu-creator/api-client';
import {
  AiImageAspectRatioSchema,
  type AiFailureCode,
  type AiImageAspectRatio,
  type AiImageCandidate,
  type AiImageEstimateResponse,
  type AiImagePlacement,
  type AiImageRequest,
  type AiJobRecord,
  type AiProviderStatus,
  type AiRelayModel,
  type AssetRecord,
} from '@qiu-creator/contracts';
import { thumbnailUrl } from '../shared/bridge.js';
import {
  blockOf,
  JobWatch,
  messageOf,
  nextWriteSeq,
  type AiBlock,
  type AiProviders,
} from './ai-session.js';
import { t } from './i18n.js';
import type { WorkSession } from './work-session.js';

/**
 * AI 生成圖片與封面 (QC-070), the data layer under the editor's image panel.
 * New API only: the relay's image models, a cost estimate before sending, one
 * job at a time, and its images. Since QC-139 every image is in 素材庫 as soon
 * as the job ends, never in the work until the person places it: 插入 or 設為
 * 封面 writes it into the work through `WorkSession.keepAiImage`, so a stale
 * base opens the usual conflict flow. 移到回收站 moves the library asset to
 * 回收站 (還原 brings it back); taking a job off the screen leaves its images
 * in the library. Images made for this work earlier come back as `past` jobs.
 * The UI only renders this state.
 */

export type ImagePurpose = 'image' | 'cover';

export interface ImageRequest {
  purpose: ImagePurpose;
  model: string;
  /** Required for `image`; for `cover`, words added to the title and text. */
  prompt?: string;
  style?: string;
  aspectRatio: AiImageAspectRatio;
  /** 1–4 images. */
  count: number;
}

/**
 * What became of an image on this screen: `new` is in the library and not
 * placed here yet, `kept` was inserted or made the cover, `discarded` is in
 * 回收站, `expired` is gone for good (or a pre-QC-139 candidate timed out).
 */
export type CandidateFate = 'new' | 'kept' | 'discarded' | 'expired';

export interface ImageCandidateView {
  index: number;
  width: number;
  height: number;
  /** URL for `<img src>`; null once the image is gone for good. */
  src: string | null;
  fate: CandidateFate;
  /** The library asset it is (QC-139); null from an older service. */
  assetId: string | null;
  /** How it was kept (inserted, made the cover, or only put in the library). */
  keptAs: AiImagePlacement['type'] | null;
}

export type ImageJobPhase = 'generating' | 'ready' | 'failed' | 'cancelled';

/**
 * One generation: from the selection toolbar (in the text), from the 圖片
 * panel, or (`past`) one made for this work before this editor opened.
 */
export interface ImageJobView {
  /** Local key (the job id is only known once the service queued it). */
  key: string;
  jobId: string | null;
  request: ImageRequest;
  origin: 'inline' | 'panel' | 'past';
  /** Inline: the Markdown offset after which the placeholder stands (a block end). */
  anchor: number | null;
  phase: ImageJobPhase;
  candidates: ImageCandidateView[];
  failure: { code: AiFailureCode | null; message: string; detail?: string | null } | null;
  /** The candidate being kept. */
  busy: number | null;
}

export interface ImageGenState {
  /** New API as the service reports it; null until read. */
  provider: AiProviderStatus | null;
  /** Why nothing can be generated yet (no key, or the notice not yet accepted). */
  block: AiBlock | null;
  /** The relay's image models (`kind: image`); null until read, [] when it offers none. */
  models: AiRelayModel[] | null;
  /** Cost of the request being composed; null until asked (or when it failed). */
  estimate: AiImageEstimateResponse | null;
  /** Generations, newest first: this editor's, then (`past`) those read from the library. */
  jobs: ImageJobView[];
  /** The revision before the last keep that changed the work, for 復原 (and ⌘Z for an insert). */
  undo: ImageUndo | null;
  /** What ⇧⌘Z puts back (QC-183): an insert just undone, while nothing came after the undo. */
  redo: ImageRedo | null;
}

export interface ImageUndo {
  /** The revision before the keep. */
  revisionId: string;
  placement: 'insert' | 'cover';
  /** An insert only: the revision the keep made, and the text right after it (for ⌘Z in the text). */
  writtenRevisionId: string;
  written: string;
  seq: number;
}

export interface ImageRedo {
  undo: ImageUndo;
  afterRevisionId: string;
}

export type KeepResult = 'kept' | 'conflict' | 'expired' | 'blocked';

const INITIAL: ImageGenState = {
  provider: null,
  block: null,
  models: null,
  estimate: null,
  jobs: [],
  undo: null,
  redo: null,
};

/** The service's request body for an editor request. */
export function toApiRequest(r: ImageRequest, sourceRevision?: string): AiImageRequest {
  const prompt = r.prompt?.trim() ?? '';
  const style = r.style?.trim() ?? '';
  return {
    provider: 'new-api',
    model: r.model,
    purpose: r.purpose,
    ...(prompt === '' ? {} : { prompt }),
    ...(style === '' ? {} : { style }),
    aspect_ratio: r.aspectRatio,
    n: r.count,
    ...(sourceRevision === undefined ? {} : { source_revision: sourceRevision }),
  };
}

/** Whether the request can be sent: a model, and a prompt for an image (a cover can do without). */
export function canSend(r: ImageRequest): boolean {
  return r.model !== '' && (r.purpose === 'cover' || (r.prompt?.trim() ?? '') !== '');
}

/** A ratio the panel can draw; images from elsewhere fall back to square. */
function ratioOf(value: string): AiImageAspectRatio {
  const parsed = AiImageAspectRatioSchema.safeParse(value);
  return parsed.success ? parsed.data : '1:1';
}

/**
 * Images made for this work earlier (`works.generatedImages`, newest first),
 * one `past` job per AI job, its images in their original order. Assets
 * without `ai_source` are left out.
 */
export function pastJobs(items: readonly AssetRecord[]): ImageJobView[] {
  const byJob = new Map<string, ImageJobView>();
  for (const asset of items) {
    const src = asset.ai_source;
    if (src == null) continue;
    let job = byJob.get(src.job_id);
    if (job === undefined) {
      job = {
        key: `past-${src.job_id}`,
        jobId: src.job_id,
        request: {
          purpose: src.purpose,
          model: src.model,
          prompt: src.prompt,
          aspectRatio: ratioOf(src.aspect_ratio),
          count: 0,
        },
        origin: 'past',
        anchor: null,
        phase: 'ready',
        candidates: [],
        failure: null,
        busy: null,
      };
      byJob.set(src.job_id, job);
    }
    job.candidates.push({
      index: src.candidate_index,
      width: asset.width ?? 1,
      height: asset.height ?? 1,
      src: thumbnailUrl(asset.id),
      fate: 'new',
      assetId: asset.id,
      keptAs: null,
    });
  }
  const jobs = [...byJob.values()];
  for (const j of jobs) {
    j.candidates.sort((a, b) => a.index - b.index);
    j.request.count = j.candidates.length;
  }
  return jobs;
}

/** Images of finished jobs that went into the library (「n 張已存進素材庫」). */
export function savedCount(job: ImageJobView): number {
  return job.phase === 'ready' ? job.candidates.filter((c) => c.assetId !== null).length : 0;
}

/** How long a send waits for the cost before treating it as 「無法預估」. */
export const COST_WAIT_MS = 8000;

/**
 * Whether the cost is unknown, within `ms`: an answer of unknown, a failed estimate and a
 * late one all count as unknown, so the confirm always comes for a cost nobody has seen.
 */
export function costUnknownWithin(unknown: Promise<boolean>, ms = COST_WAIT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve(true);
    }, ms);
    unknown.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(true);
      },
    );
  });
}

let nextKey = 0;

export class ImageGenSession {
  private state: ImageGenState = INITIAL;
  private readonly listeners = new Set<(s: ImageGenState) => void>();
  private readonly watches = new Map<string, JobWatch>();
  private estimating = 0;
  /** The latest estimate asked for, by request: a send joins it instead of asking again. */
  private latest: { key: string; done: Promise<AiImageEstimateResponse | null> } | null = null;
  private disposed = false;
  private pastRead = false;

  constructor(
    private readonly client: CreatorHubClient,
    private readonly work: WorkSession,
    private readonly providers: AiProviders,
    private readonly pollMs = 3000,
  ) {}

  get snapshot(): ImageGenState {
    return this.state;
  }

  subscribe(listener: (s: ImageGenState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<ImageGenState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  job(key: string): ImageJobView | undefined {
    return this.state.jobs.find((j) => j.key === key);
  }

  private patchJob(key: string, change: Partial<ImageJobView>): void {
    this.set({ jobs: this.state.jobs.map((j) => (j.key === key ? { ...j, ...change } : j)) });
  }

  private markCandidate(key: string, index: number, change: Partial<ImageCandidateView>): void {
    const j = this.job(key);
    if (j === undefined) return;
    this.patchJob(key, {
      candidates: j.candidates.map((c) => (c.index === index ? { ...c, ...change } : c)),
    });
  }

  /**
   * Read the illustrations made for this work before (once per editor), so
   * they show again after switching pages. Jobs already on screen win.
   */
  async loadPast(): Promise<void> {
    if (this.pastRead) return;
    this.pastRead = true;
    let items: AssetRecord[];
    try {
      items = (
        await this.client.works.generatedImages(this.work.snapshot.workId, { purpose: 'image' })
      ).items;
    } catch {
      this.pastRead = false;
      return;
    }
    const known = new Set(this.state.jobs.map((j) => j.jobId));
    const past = pastJobs(items).filter((j) => !known.has(j.jobId));
    if (past.length > 0) this.set({ jobs: [...this.state.jobs, ...past] });
  }

  /** Is New API ready, and which image models does it offer? */
  async load(): Promise<void> {
    let provider: AiProviderStatus | undefined;
    try {
      provider = (await this.providers.list()).find((p) => p.provider === 'new-api');
    } catch {
      // Offline: generating reports it.
      return;
    }
    const block: AiBlock | null =
      provider?.ready === true ? null : provider?.key_configured === true ? 'consent' : 'key';
    this.set({ provider: provider ?? null, block });
    if (block === 'key') {
      this.set({ models: [] });
      return;
    }
    try {
      const res = await this.client.ai.newApiModels();
      this.set({ models: res.models.filter((m) => m.kind === 'image') });
    } catch {
      this.set({ models: [] });
    }
  }

  /** The cost of `r` before sending (`max_cost_usd` null: 無法預估). Late answers are dropped. */
  estimate(r: ImageRequest): Promise<AiImageEstimateResponse | null> {
    const key = JSON.stringify(toApiRequest(r));
    const done = this.ask(r);
    this.latest = { key, done };
    return done;
  }

  private async ask(r: ImageRequest): Promise<AiImageEstimateResponse | null> {
    const n = ++this.estimating;
    if (!canSend(r)) {
      this.set({ estimate: null });
      return null;
    }
    try {
      const res = await this.client.ai.images.estimate(this.work.snapshot.workId, toApiRequest(r));
      if (n === this.estimating) this.set({ estimate: res });
      return res;
    } catch {
      if (n === this.estimating) this.set({ estimate: null });
      return null;
    }
  }

  /**
   * Whether sending `r` would cost an unknown amount, for the confirm. Waits for the answer to
   * this very request (the one on its way, or a new one when none is): a cost for an older
   * request, or none yet, is never taken as known. A failure or a wait over `COST_WAIT_MS`
   * counts as unknown.
   */
  costUnknown(r: ImageRequest): Promise<boolean> {
    const key = JSON.stringify(toApiRequest(r));
    const done = this.latest?.key === key ? this.latest.done : this.estimate(r);
    return costUnknownWithin(
      done.then((res) => res === null || res.estimate.max_cost_usd === null),
    );
  }

  /**
   * Send `r` and return the new job's key. Pending edits are saved first, so
   * the prompt and the cover's text are current. An inline job stands after
   * the block ending at `anchor`; it replaces an earlier inline job there.
   */
  async generate(
    r: ImageRequest,
    where: { origin: 'inline'; anchor: number } | { origin: 'panel' } = { origin: 'panel' },
  ): Promise<string> {
    const key = `img-${String(++nextKey)}`;
    const job: ImageJobView = {
      key,
      jobId: null,
      request: r,
      origin: where.origin,
      anchor: where.origin === 'inline' ? where.anchor : null,
      phase: 'generating',
      candidates: [],
      failure: null,
      busy: null,
    };
    // One placeholder in the text at a time: a new one replaces the old.
    const replaced =
      where.origin === 'inline' ? this.state.jobs.filter((j) => j.origin === 'inline') : [];
    for (const old of replaced) void this.remove(old.key);
    this.set({
      jobs: [
        job,
        ...this.state.jobs.filter((j) => j.origin !== 'inline' || where.origin !== 'inline'),
      ],
    });
    await this.work.save();
    try {
      const res = await this.client.ai.images.create(
        this.work.snapshot.workId,
        toApiRequest(r, this.work.snapshot.baseRevision),
      );
      if (this.job(key) === undefined) {
        // Removed while it was being sent: stop it at once.
        await this.client.ai.stop(res.job.id).catch(() => undefined);
        return key;
      }
      this.patchJob(key, { jobId: res.job.id });
      this.follow(key, res.job.id);
    } catch (err) {
      const block = blockOf(err);
      if (block !== null) {
        this.providers.invalidate();
        this.set({ block, jobs: this.state.jobs.filter((j) => j.key !== key) });
        return key;
      }
      this.patchJob(key, { phase: 'failed', failure: { code: null, message: messageOf(err) } });
    }
    return key;
  }

  private follow(key: string, jobId: string): void {
    this.watches.get(key)?.stop();
    this.watches.set(
      key,
      JobWatch.begin(
        this.client,
        jobId,
        (job) => {
          this.onJob(key, job);
        },
        this.pollMs,
      ),
    );
  }

  /** SSE `ai_job.*`. */
  async jobChanged(jobId: string): Promise<void> {
    for (const w of this.watches.values()) if (w.id === jobId) await w.check();
  }

  private onJob(key: string, job: AiJobRecord): void {
    if (this.job(key)?.jobId !== job.id) return;
    switch (job.status) {
      case 'queued':
      case 'running':
        // Image jobs report no progress: queued or running is the placeholder state.
        return;
      case 'cancelled':
        this.patchJob(key, { phase: 'cancelled' });
        return;
      case 'failed':
        this.patchJob(key, {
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
    const result = imageResultOf(job);
    if (result === null) {
      this.patchJob(key, {
        phase: 'failed',
        failure: { code: 'invalid_output', message: t('ai.failInvalidOutput') },
      });
      return;
    }
    this.patchJob(key, { phase: 'ready', candidates: result.candidates.map((c) => this.view(c)) });
  }

  private view(c: AiImageCandidate): ImageCandidateView {
    return {
      index: c.index,
      width: c.width,
      height: c.height,
      src: c.expired || c.url === null ? null : this.client.media.absoluteUrl(c.url),
      fate: c.expired ? 'expired' : c.discarded === true ? 'discarded' : 'new',
      assetId: c.asset_id ?? null,
      keptAs: null,
    };
  }

  /** 取消: abort the relay call (a request already sent may still be charged). */
  async stop(key: string): Promise<void> {
    const j = this.job(key);
    this.watches.get(key)?.stop();
    this.watches.delete(key);
    if (j === undefined) return;
    this.patchJob(key, { phase: 'cancelled' });
    if (j.jobId !== null) await this.client.ai.stop(j.jobId).catch(() => undefined);
  }

  /** 重試／重新生成: run a failed job again, or send the same request anew in its place. */
  async retry(key: string): Promise<void> {
    const j = this.job(key);
    if (j === undefined) return;
    if (j.phase === 'failed' && j.jobId !== null) {
      this.patchJob(key, { phase: 'generating', failure: null });
      try {
        await this.client.ai.retry(j.jobId);
        this.follow(key, j.jobId);
      } catch (err) {
        this.patchJob(key, { phase: 'failed', failure: { code: null, message: messageOf(err) } });
      }
      return;
    }
    const where =
      j.origin === 'inline' && j.anchor !== null
        ? ({ origin: 'inline', anchor: j.anchor } as const)
        : ({ origin: 'panel' } as const);
    if (where.origin === 'panel') await this.remove(key);
    await this.generate(j.request, where);
  }

  /**
   * Place one image: insert it at `offset` in the saved Markdown or make it
   * the cover (the service reuses its library asset, out of 回收站 if need
   * be). Several images of one job can be placed in turn.
   */
  async keep(key: string, index: number, placement: AiImagePlacement): Promise<KeepResult> {
    const j = this.job(key);
    const c = j?.candidates.find((x) => x.index === index);
    if (j?.jobId == null || c?.fate !== 'new' || j.busy !== null) return 'blocked';
    this.patchJob(key, { busy: index });
    let outcome: Awaited<ReturnType<WorkSession['keepAiImage']>>;
    try {
      outcome = await this.work.keepAiImage(j.jobId, index, placement);
    } catch (err) {
      this.patchJob(key, { busy: null, failure: { code: null, message: messageOf(err) } });
      return 'blocked';
    }
    this.patchJob(key, { busy: null });
    switch (outcome.result) {
      case 'accepted':
        this.markCandidate(key, index, { fate: 'kept', keptAs: placement.type });
        if (placement.type !== 'library' && outcome.previousRevision !== null)
          this.set({
            undo: {
              revisionId: outcome.previousRevision,
              placement: placement.type,
              writtenRevisionId: this.work.snapshot.baseRevision,
              written: this.work.snapshot.draft.markdown,
              seq: nextWriteSeq(),
            },
            redo: null,
          });
        return 'kept';
      case 'expired':
        this.markCandidate(key, index, { fate: 'expired', src: null });
        return 'expired';
      case 'conflict':
        return 'conflict';
      case 'blocked':
        return 'blocked';
    }
  }

  /** 移到回收站: the image's library asset goes to 回收站 (還原 here or in 素材庫). */
  async discard(key: string, index: number): Promise<boolean> {
    const j = this.job(key);
    const c = j?.candidates.find((x) => x.index === index);
    if (j?.jobId == null || c?.fate !== 'new') return false;
    this.markCandidate(key, index, { fate: 'discarded' });
    try {
      await this.client.ai.images.discard(this.work.snapshot.workId, j.jobId, index);
      return true;
    } catch {
      this.markCandidate(key, index, { fate: 'new' });
      return false;
    }
  }

  /** 還原 an image moved to 回收站 on this screen. */
  async restore(key: string, index: number): Promise<boolean> {
    const c = this.job(key)?.candidates.find((x) => x.index === index);
    if (c?.fate !== 'discarded' || c.assetId === null) return false;
    try {
      await this.client.assets.restore(c.assetId);
    } catch {
      return false;
    }
    this.markCandidate(key, index, { fate: 'new' });
    return true;
  }

  /** Take a job off the screen: a running one is stopped; its images stay in the library. */
  async remove(key: string): Promise<void> {
    const j = this.job(key);
    if (j === undefined) return;
    this.watches.get(key)?.stop();
    this.watches.delete(key);
    this.set({ jobs: this.state.jobs.filter((x) => x.key !== key) });
    if (j.jobId !== null && j.phase === 'generating')
      await this.client.ai.stop(j.jobId).catch(() => undefined);
  }

  /** 復原 (the button, ⌘Z in the text for an insert): restore the revision before the last keep. */
  async undo(): Promise<'restored' | 'conflict' | 'blocked'> {
    const u = this.state.undo;
    if (u === null) return 'blocked';
    const r = await this.work.restore(u.revisionId);
    if (r === 'restored') {
      this.set({
        undo: null,
        // Only an insert comes back with ⇧⌘Z: the cover is not in the text.
        redo:
          u.placement === 'insert'
            ? { undo: u, afterRevisionId: this.work.snapshot.baseRevision }
            : null,
      });
    } else if (r !== 'blocked') this.set({ undo: null });
    return r;
  }

  /**
   * ⌘Z in the text (QC-183): whether it takes the last insert back, as for a rewrite
   * (QC-176): only while the text is what the insert left. A cover is not in the text, so a
   * ⌘Z there would take it back at a moment that has nothing to do with it: 復原 is its way.
   */
  canUndoByKey(): boolean {
    const u = this.state.undo;
    return (
      u !== null &&
      u.placement === 'insert' &&
      this.work.snapshot.status !== 'conflict' &&
      this.work.snapshot.draft.markdown === u.written
    );
  }

  /** Whether ⇧⌘Z has an insert to put back: nothing was typed or saved since the undo. */
  canRedo(): boolean {
    const redo = this.state.redo;
    return (
      redo !== null &&
      this.work.snapshot.baseRevision === redo.afterRevisionId &&
      !this.work.hasUnsavedChanges()
    );
  }

  /** ⇧⌘Z: restore the revision the insert made as a new one; its 復原 and ⌘Z are back. */
  async redo(): Promise<'restored' | 'conflict' | 'blocked'> {
    const redo = this.state.redo;
    if (redo === null || !this.canRedo()) return 'blocked';
    const r = await this.work.restore(redo.undo.writtenRevisionId);
    if (r === 'restored') {
      this.set({
        undo: {
          revisionId: redo.afterRevisionId,
          placement: 'insert',
          writtenRevisionId: this.work.snapshot.baseRevision,
          written: this.work.snapshot.draft.markdown,
          seq: nextWriteSeq(),
        },
        redo: null,
      });
    } else if (r === 'conflict') this.set({ redo: null });
    return r;
  }

  dispose(): void {
    for (const w of this.watches.values()) w.stop();
    this.watches.clear();
    this.disposed = true;
    this.listeners.clear();
  }
}
