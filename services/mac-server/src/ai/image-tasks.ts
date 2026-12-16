import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AI_IMAGE_CANDIDATE_TTL_HOURS,
  AI_IMAGE_MAX_BYTES,
  AiCostEstimateSchema,
  AiImageKeepRequestSchema,
  AiImageRequestSchema,
  AiImageResultSchema,
  PLATFORM_COVER_RATIOS,
  PlatformSchema,
  estimateTokens,
  type AiCostEstimate,
  type AiImageAspectRatio,
  type AiImageEstimateResponse,
  type AiImageKeepRequest,
  type AiImageKeepResponse,
  type AiImageRequest,
  type AiImageResult,
  type AiJobRecord,
  type AiTask,
  type AssetRecord,
  type Prompt,
  type WorkAiJobResponse,
  type WorkDetail,
} from '@qiu-creator/contracts';
import { bodyStart, writeWorkSource } from '@qiu-creator/domain';
import sharp from 'sharp';
import type { AssetLibrary } from '../assets/asset-library.js';
import type { AssetService } from '../assets/asset-service.js';
import { ServiceError } from '../errors.js';
import type { Layout } from '../layout.js';
import type { WorkMediaAttacher } from '../media/attach.js';
import { DownloadError, safeDownload, type DownloadOptions } from '../net/safe-download.js';
import { workPlainText } from '../works/card-images.js';
import type { WorkService } from '../works/work-service.js';
import type { AiService, AiTaskExecutor } from './ai-service.js';
import type { AiTextResult } from './provider.js';
import { providerError } from './provider.js';
import type { NewApiImageClient } from './providers/new-api-images.js';
import { PLATFORM_NAMES } from './language.js';
import { expandPrompt, usesSelection, type PromptService } from './prompt-service.js';

type ImageTask = Extract<AiTask, { type: 'image_generation' }>;

export interface ImageTaskOptions {
  /** How long unkept candidates stay (default `AI_IMAGE_CANDIDATE_TTL_HOURS`). */
  candidateTtlMs?: number;
  /** How often old candidates are swept (default hourly). */
  sweepIntervalMs?: number;
  /** Tests: DNS and socket seams for downloading image URLs (policy checks still run). */
  download?: Pick<DownloadOptions, 'resolver' | 'connectOverride'>;
  now?: () => Date;
}

const ASPECT_RATIOS: Readonly<Record<AiImageAspectRatio, number>> = {
  '1:1': 1,
  '3:4': 3 / 4,
  '4:3': 4 / 3,
  '9:16': 9 / 16,
  '16:9': 16 / 9,
  '2:3': 2 / 3,
  '3:2': 3 / 2,
  '2.35:1': 2.35,
  '3.35:1': 3.35,
  '6:7': 6 / 7,
};

/** Ratio as a number (width / height). */
export function ratioOf(aspect: AiImageAspectRatio): number {
  return ASPECT_RATIOS[aspect];
}

/**
 * The size asked of the relay: the nearest of the sizes OpenAI-compatible
 * image models accept everywhere (results are cropped to the exact ratio).
 */
export function generationSize(aspect: AiImageAspectRatio): string {
  const r = ratioOf(aspect);
  if (Math.abs(r - 1) < 0.1) return '1024x1024';
  return r < 1 ? '1024x1536' : '1536x1024';
}

const COVER_TEXT_CHARS = 500;

/**
 * AI image and cover generation through the New API relay (QC-070).
 *
 * - Sent only when the user asks, with the relay's first-use notice confirmed.
 * - QC-139: every image the job makes goes into the library as soon as the
 *   job has it (cropped to the asked ratio, decoded and re-encoded, so only
 *   real images are kept), with where it came from (`asset_ai_sources`).
 *   `cache/ai-images/` is only where it passes through. Nothing touches the
 *   work until the user keeps one, which copies that asset into the work's
 *   `assets/` and writes an `ai_accepted` revision; discarding moves the
 *   asset to the library's 回收站.
 * - Candidates of jobs from before QC-139 still in the cache are brought into
 *   the library when the service starts; the cache is swept after
 *   `AI_IMAGE_CANDIDATE_TTL_HOURS` as before.
 */
export class ImageAiService {
  private readonly ttlMs: number;
  private readonly sweepMs: number;
  private readonly now: () => Date;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly ai: AiService,
    private readonly works: WorkService,
    private readonly assets: AssetService,
    private readonly library: AssetLibrary,
    private readonly attacher: WorkMediaAttacher,
    private readonly layout: Layout,
    private readonly client: NewApiImageClient,
    private readonly prompts: PromptService,
    private readonly options: ImageTaskOptions = {},
  ) {
    this.ttlMs = options.candidateTtlMs ?? AI_IMAGE_CANDIDATE_TTL_HOURS * 3600_000;
    this.sweepMs = options.sweepIntervalMs ?? 3600_000;
    this.now = options.now ?? (() => new Date());
    ai.registerExecutor('image_generation', (ctx) => this.execute(ctx));
    ai.registerFinalizer('image_generation', (output, task, job) =>
      this.finalize(output.text, task, job.source_revision),
    );
  }

  start(): void {
    this.backfill().catch(() => undefined);
    this.sweep();
    this.timer = setInterval(() => this.sweep(), this.sweepMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  // ---- Submit ---------------------------------------------------------------------------

  estimate(workId: string, body: AiImageRequest): AiImageEstimateResponse {
    const plan = this.plan(workId, body);
    return {
      estimate: plan.estimate,
      budget: this.ai.budget(undefined, plan.estimate.max_cost_usd ?? 0),
    };
  }

  create(workId: string, body: AiImageRequest): WorkAiJobResponse {
    const plan = this.plan(workId, body);
    const result = this.ai.submitOnce(
      {
        provider: 'new-api',
        model: plan.model,
        action: 'image_generation',
        work_id: workId,
        source_revision: plan.sourceRevision,
        input: { prompt: plan.prompt, max_output_tokens: 16 },
      },
      { task: plan.task, estimate: plan.estimate, maxAttempts: 1 },
    );
    if (plan.library?.model == null) this.ai.rememberModel('image', 'new-api', plan.model);
    if (plan.library !== null) this.prompts.markUsed(plan.library.id);
    return result;
  }

  private plan(
    workId: string,
    body: AiImageRequest,
  ): {
    model: string;
    prompt: string;
    sourceRevision: string;
    task: ImageTask;
    estimate: AiCostEstimate;
    library: Prompt | null;
  } {
    const req = AiImageRequestSchema.parse(body);
    const work = this.works.get(workId);
    // A 貼圖 takes pictures to go among its own; its cover is one of those.
    if (work.type !== 'article' && !(work.type === 'image' && req.purpose === 'image')) {
      throw new ServiceError(
        400,
        'validation_error',
        'AI images are for articles, and pictures for image works',
        { field: work.type === 'image' ? 'purpose' : 'type' },
      );
    }
    if (work.storage_mode === 'external') {
      throw new ServiceError(
        409,
        'attach_external_unsupported',
        'an external work cannot take copied-in files; add the image to its own folder',
      );
    }
    const sourceRevision = req.source_revision ?? work.current_revision_id;
    const source = this.works.revision(workId, sourceRevision);
    const style = req.style === undefined ? '' : `\n風格：${req.style}`;
    const plain = workPlainText(work.type, source.markdown) ?? '';
    // QC-076: a platform's cover uses its ratio unless one is asked for.
    const aspect: AiImageAspectRatio =
      req.aspect_ratio ??
      (req.platform === undefined ? '1:1' : PLATFORM_COVER_RATIOS[req.platform]);
    // QC-075 / QC-225: an `image` prompt from the library, its variables expanded.
    // WeChat MP covers (3.35:1 master and legacy 2.35:1 generations) apply the built-in
    // WeChat cover design guidelines by default unless another prompt_id was chosen.
    const isWechatCover =
      req.platform === 'wechat_mp' || aspect === '3.35:1' || aspect === '2.35:1';
    const effectivePromptId = req.prompt_id ?? (isWechatCover ? 'builtin-wechat-cover' : undefined);
    const library =
      effectivePromptId === undefined ? null : this.prompts.resolve(effectivePromptId, ['image']);
    const libraryText =
      library === null || library.id === 'builtin-cover'
        ? null
        : expandPrompt(library.content, {
            selection: req.prompt ?? plain,
            title: source.title,
            text: plain,
            ...(req.platform !== undefined
              ? { platform: PLATFORM_NAMES[req.platform] }
              : isWechatCover
                ? { platform: PLATFORM_NAMES.wechat_mp }
                : {}),
          });
    const embedsPrompt = library !== null && usesSelection(library.content);
    // A prompt's own (New API) model wins over the request's (PT-20261122-003).
    const model =
      library?.model != null && library.model.provider === 'new-api'
        ? library.model.model
        : req.model;
    let prompt: string;
    if (req.purpose === 'cover') {
      const text = Array.from(plain).slice(0, COVER_TEXT_CHARS).join('');
      if (library?.id === 'builtin-wechat-cover' && libraryText !== null) {
        prompt = [
          libraryText,
          `標題：${source.title}`,
          ...(text === '' ? [] : [`內容摘要：${text}`]),
        ].join('\n');
      } else {
        prompt = [
          `為下面這篇文章生成一張${req.platform === undefined ? '' : `${PLATFORM_NAMES[req.platform]}的`}封面圖。畫面要能概括主題，不要在圖中放文字。`,
          `標題：${source.title}`,
          ...(text === '' ? [] : [`內容摘要：${text}`]),
        ].join('\n');
        if (libraryText !== null) prompt += `\n要求：${libraryText}`;
      }
      if (req.prompt !== undefined) prompt += `\n補充要求：${req.prompt}`;
      prompt += style;
    } else if (libraryText !== null) {
      const extra =
        req.prompt !== undefined && !embedsPrompt
          ? library?.id === 'builtin-wechat-cover'
            ? `\n畫面主題：${req.prompt}`
            : `\n${req.prompt}`
          : '';
      prompt = `${libraryText}${extra}${style}`;
    } else {
      prompt = `${req.prompt ?? ''}${style}`;
    }
    const task: ImageTask = {
      type: 'image_generation',
      purpose: req.purpose,
      aspect_ratio: aspect,
      n: req.n,
      size: generationSize(aspect),
      prompt_id: library?.id ?? null,
      platform: req.platform ?? null,
    };
    const price = this.ai.price(model, 'new-api');
    const estimate = AiCostEstimateSchema.parse({
      provider: 'new-api',
      model,
      input_tokens: estimateTokens(prompt),
      max_output_tokens: 0,
      image_count: req.n,
      max_cost_usd: price?.per_image_usd === undefined ? null : price.per_image_usd * req.n,
      price,
      estimated: true,
    });
    return { model, prompt, sourceRevision, task, estimate, library };
  }

  // ---- Run ------------------------------------------------------------------------------

  private readonly execute: AiTaskExecutor = async (ctx) => {
    const task = ctx.job.task;
    if (task.type !== 'image_generation') throw providerError('invalid_output');
    const result = await this.client.generate(
      {
        model: ctx.job.model,
        prompt: ctx.input.prompt,
        n: task.n,
        size: task.size,
        signal: ctx.signal,
      },
      ctx.apiKey,
      ctx.baseUrl,
    );
    const dir = this.layout.aiImageJobDir(ctx.job.id);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const ratio = ratioOf(task.aspect_ratio as AiImageAspectRatio);
    const meta: (Omit<AiImageResult['candidates'][number], 'url' | 'expires_at' | 'expired'> & {
      asset_id: string;
    })[] = [];
    try {
      for (const [index, image] of result.images.entries()) {
        let bytes: Buffer;
        if (image.kind === 'bytes') {
          bytes = image.data;
        } else {
          bytes = await this.download(image.url, dir, this.client.base(ctx.baseUrl), ctx.signal);
        }
        const written = await writeCandidate(bytes, ratio, dir, index);
        // QC-139: straight into the library, with where it came from.
        const assetId = await this.toLibrary(
          { id: ctx.job.id, model: ctx.job.model, work_id: ctx.job.work_id },
          task,
          ctx.input.prompt,
          written.index,
          written.mime,
        );
        meta.push({ ...written, asset_id: assetId });
      }
    } finally {
      // Only a stop on the way: everything kept is in the library now.
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const price = this.ai.price(ctx.job.model, 'new-api');
    // Per-image price when set; else tokens (when the relay reported them) at the token price.
    const costUsd =
      price?.per_image_usd !== undefined
        ? price.per_image_usd * meta.length
        : price !== null && result.usage !== null
          ? undefined
          : null;
    const out: AiTextResult = {
      text: JSON.stringify(meta),
      usage: result.usage ?? { input_tokens: 0, output_tokens: 0 },
      model: ctx.job.model,
      finish: 'stop',
      ...(costUsd === undefined ? {} : { costUsd }),
    };
    return out;
  };

  /** Fetch an image URL from the relay's answer, SSRF-safe; the relay's own origin is trusted. */
  private async download(
    url: string,
    dir: string,
    relayBase: string,
    signal: AbortSignal,
  ): Promise<Buffer> {
    const temp = path.join(dir, `${randomUUID()}.download`);
    try {
      await safeDownload(url, temp, {
        ...this.options.download,
        maxBytes: AI_IMAGE_MAX_BYTES,
        maxRedirects: 3,
        connectTimeoutMs: 15_000,
        idleTimeoutMs: 30_000,
        totalTimeoutMs: 120_000,
        allowedContentTypes: [/^image\//, /^application\/octet-stream$/, /^binary\/octet-stream$/],
        trustedOrigin: new URL(relayBase).origin,
        signal,
      });
      return fs.readFileSync(temp);
    } catch (err) {
      if (signal.aborted) throw err;
      if (err instanceof DownloadError) {
        throw providerError(
          err.retryable ? 'provider_unavailable' : 'invalid_output',
          `image download failed: ${err.code}`,
        );
      }
      throw err;
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  private finalize(
    text: string,
    task: AiTask,
    sourceRevision: string | null,
  ): { text: string; json: AiImageResult } {
    if (task.type !== 'image_generation' || sourceRevision === null) {
      throw providerError('invalid_output');
    }
    const meta = JSON.parse(text) as AiImageResult['candidates'];
    const json = AiImageResultSchema.parse({
      type: 'image_generation',
      source_revision: sourceRevision,
      purpose: task.purpose,
      aspect_ratio: task.aspect_ratio,
      candidates: meta.map((m) => ({ ...m, expired: false, url: null, expires_at: null })),
    });
    return { text: `${String(json.candidates.length)} image(s)`, json };
  }

  // ---- Candidates -----------------------------------------------------------------------

  /**
   * An image job's result with each candidate's `expired` brought up to date
   * and, when `sign` is given, a signed URL for the ones still there.
   */
  decorate(
    job: AiJobRecord,
    sign?: (pathname: string) => { url: string; expiresAt: Date },
  ): AiJobRecord {
    if (job.task?.type !== 'image_generation' || job.result === null) return job;
    const parsed = AiImageResultSchema.safeParse(job.result.json);
    if (!parsed.success) return job;
    const candidates = parsed.data.candidates.map((c) => {
      const assetId = this.assets.aiCandidateAsset(job.id, c.index);
      const asset = assetId === null ? null : this.libraryAsset(assetId);
      const there = asset !== null || this.candidatePath(job.id, c.index, c.mime) !== null;
      const known = { ...c, asset_id: asset?.id ?? null, discarded: asset?.deleted_at != null };
      if (!there) return { ...known, expired: true, url: null, expires_at: null };
      const signed = sign?.(aiImageMediaPath(job.id, c.index));
      return {
        ...known,
        expired: false,
        url: signed?.url ?? null,
        expires_at: signed === undefined ? null : signed.expiresAt.toISOString(),
      };
    });
    return { ...job, result: { ...job.result, json: { ...parsed.data, candidates } } };
  }

  /** The candidate's file and type; 404 when the job, the candidate or its file is gone. */
  candidateFile(jobId: string, index: number, workId?: string): { file: string; mime: string } {
    const { candidate } = this.candidate(jobId, index, workId);
    const assetId = this.assets.aiCandidateAsset(jobId, index);
    const asset = assetId === null ? null : this.libraryAsset(assetId);
    if (asset !== null) {
      try {
        return { file: this.assets.filePath(asset), mime: asset.mime_type };
      } catch {
        // The library file is gone: fall through to the old cache.
      }
    }
    const file = this.candidatePath(jobId, index, candidate.mime);
    if (file === null) throw new ServiceError(404, 'not_found', 'the candidate is no longer kept');
    return { file, mime: candidate.mime };
  }

  /** 捨棄 (QC-139): the image moves to the library's 回收站, where it can be restored. */
  async discard(workId: string, jobId: string, index: number): Promise<void> {
    const { job, candidate } = this.candidate(jobId, index, workId);
    const assetId = await this.ensureAsset(job, candidate);
    if (assetId === null) return;
    if (this.assets.get(assetId).deleted_at == null) await this.library.trash(assetId, {});
  }

  async keep(
    workId: string,
    jobId: string,
    body: AiImageKeepRequest,
  ): Promise<AiImageKeepResponse> {
    const req = AiImageKeepRequestSchema.parse(body);
    // An image work's pictures are its `images`, never in its description.
    if (req.placement.type !== 'library' && this.works.get(workId).type !== 'article') {
      throw new ServiceError(400, 'validation_error', 'only articles take an image in the text', {
        field: 'placement',
      });
    }
    const { job, candidate } = this.candidate(jobId, req.index, workId, true);
    // Check the base before anything is copied, so a stale keep leaves no files behind.
    const current = this.works.get(workId);
    if (req.placement.type !== 'library' && current.current_revision_id !== req.base_revision) {
      throw new ServiceError(409, 'revision_conflict', 'the work changed since', {
        current_revision: current.current_revision_id,
        base_revision: req.base_revision,
      });
    }
    // QC-139: the library asset it already is; never a second one.
    const assetId = await this.ensureAsset(job, candidate);
    if (assetId === null) {
      throw new ServiceError(409, 'ai_job_not_acceptable', 'the candidate is no longer kept', {
        expired: true,
      });
    }
    if (this.assets.get(assetId).deleted_at != null) this.library.restore(assetId);
    const attached = await this.attacher.attach(workId, assetId);
    let work: WorkDetail = current;
    if (req.placement.type !== 'library') {
      const markdown =
        req.placement.type === 'cover'
          ? writeWorkSource(current.markdown, { cover: { path: attached.src } })
          : insertImage(current.markdown, req.placement.offset, attached.src, req.placement.alt);
      work = this.works.acceptAi(workId, req.base_revision, { markdown, aiJobId: job.id });
      this.ai.markAccepted(job.id, work.current_revision_id);
    }
    return { work, asset_id: assetId, src: attached.src };
  }

  // ---- Library (QC-139) -------------------------------------------------------------------

  /** Put one image of a job into the library with where it came from; returns the asset id. */
  private async toLibrary(
    job: { id: string; model: string; work_id: string | null },
    task: ImageTask,
    prompt: string,
    index: number,
    mime: string,
    file: string = this.candidatePath(job.id, index, mime) ?? '',
  ): Promise<string> {
    const ext = mime === 'image/png' ? 'png' : 'jpg';
    const temp = path.join(this.layout.incomingDir, `${randomUUID()}.${ext}`);
    fs.copyFileSync(file, temp);
    const now = this.now();
    const stamp = now.toISOString().replace(/[-:]/g, '').slice(0, 15);
    const kind = task.purpose === 'cover' ? 'cover' : 'image';
    let assetId: string;
    try {
      const { asset } = await this.assets.ingest(
        temp,
        `ai-${kind}-${stamp}-${String(index + 1)}.${ext}`,
        'manual',
      );
      assetId = asset.id;
    } finally {
      fs.rmSync(temp, { force: true });
    }
    this.assets.recordAiSource(assetId, {
      job_id: job.id,
      candidate_index: index,
      work_id: job.work_id,
      provider: 'new-api',
      model: job.model,
      prompt,
      purpose: task.purpose,
      platform: PlatformSchema.nullable().parse(task.platform ?? null),
      aspect_ratio: task.aspect_ratio,
      generated_at: now.toISOString(),
    });
    this.assets.linkAiCandidate(job.id, index, assetId);
    return assetId;
  }

  /**
   * The asset a candidate is: recorded since QC-139, or (an older job) taken
   * from the cache into the library now. Null when it is in neither.
   */
  private async ensureAsset(
    job: AiJobRecord,
    candidate: AiImageResult['candidates'][number],
  ): Promise<string | null> {
    const known = this.assets.aiCandidateAsset(job.id, candidate.index);
    if (known !== null && this.libraryAsset(known) !== null) return known;
    const file = this.candidatePath(job.id, candidate.index, candidate.mime);
    if (file === null || job.task?.type !== 'image_generation') return null;
    return this.toLibrary(
      { id: job.id, model: job.model, work_id: job.work_id },
      job.task,
      this.ai.inputOf(job.id)?.prompt ?? '',
      candidate.index,
      candidate.mime,
      file,
    );
  }

  private libraryAsset(id: string): AssetRecord | null {
    try {
      return this.assets.get(id);
    } catch {
      return null;
    }
  }

  /**
   * After the upgrade to QC-139: images of earlier jobs still in the cache go
   * into the library once. Safe to run again (each is recorded, and the
   * library deduplicates by content); no file is deleted here.
   */
  async backfill(): Promise<number> {
    let added = 0;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.layout.aiImagesDir, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      let job: AiJobRecord;
      try {
        job = this.ai.get(entry.name);
      } catch {
        continue;
      }
      const result =
        job.task?.type === 'image_generation' && job.status === 'succeeded'
          ? AiImageResultSchema.safeParse(job.result?.json)
          : null;
      if (result?.success !== true) continue;
      for (const c of result.data.candidates) {
        if (this.assets.aiCandidateAsset(job.id, c.index) !== null) continue;
        try {
          if ((await this.ensureAsset(job, c)) !== null) added += 1;
        } catch {
          // Unreadable: left for the next start.
        }
      }
    }
    return added;
  }

  /** Delete candidates older than the TTL; returns how many job folders went. */
  sweep(): number {
    let removed = 0;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.layout.aiImagesDir, { withFileTypes: true });
    } catch {
      return 0;
    }
    const cutoff = this.now().getTime() - this.ttlMs;
    for (const entry of entries) {
      const dir = path.join(this.layout.aiImagesDir, entry.name);
      try {
        if (!entry.isDirectory() || fs.statSync(dir).mtimeMs > cutoff) continue;
        fs.rmSync(dir, { recursive: true, force: true });
        removed += 1;
      } catch {
        // Gone already or unreadable: try again next sweep.
      }
    }
    return removed;
  }

  private candidate(
    jobId: string,
    index: number,
    workId: string | undefined,
    conflict = false,
  ): { job: AiJobRecord; candidate: AiImageResult['candidates'][number] } {
    const job = this.ai.get(jobId);
    const result =
      job.task?.type === 'image_generation' && job.status === 'succeeded'
        ? AiImageResultSchema.safeParse(job.result?.json)
        : null;
    if ((workId !== undefined && job.work_id !== workId) || result === null || !result.success) {
      if (conflict) {
        throw new ServiceError(
          409,
          'ai_job_not_acceptable',
          'only a succeeded image job of this work can be kept',
          { status: job.status, task: job.task?.type ?? null },
        );
      }
      throw new ServiceError(404, 'not_found', 'no such image job');
    }
    const candidate = result.data.candidates.find((c) => c.index === index);
    if (candidate === undefined) throw new ServiceError(404, 'not_found', 'no such candidate');
    return { job, candidate };
  }

  private candidatePath(jobId: string, index: number, mime: string): string | null {
    const ext = mime === 'image/png' ? 'png' : 'jpg';
    const file = path.join(this.layout.aiImageJobDir(jobId), `${String(index)}.${ext}`);
    return fs.existsSync(file) ? file : null;
  }
}

/** Signed path of a candidate (QC-070), under the media prefix. */
export function aiImageMediaPath(jobId: string, index: number): string {
  return `/media/v1/image-candidates/${jobId}/${String(index)}`;
}

/**
 * Decode (rejecting anything that is not an image), crop to `ratio` around
 * the centre, and write PNG when the image has transparency, JPEG otherwise.
 */
async function writeCandidate(
  bytes: Buffer,
  ratio: number,
  dir: string,
  index: number,
): Promise<Omit<AiImageResult['candidates'][number], 'url' | 'expires_at' | 'expired'>> {
  let image: ReturnType<typeof sharp>;
  let width: number;
  let height: number;
  let alpha: boolean;
  try {
    image = sharp(bytes, { failOn: 'error' }).rotate();
    const meta = await image.metadata();
    width = meta.autoOrient.width;
    height = meta.autoOrient.height;
    alpha = meta.hasAlpha;
  } catch {
    throw providerError('invalid_output', 'the relay returned something that is not an image');
  }
  let cropW = width;
  let cropH = height;
  if (width / height > ratio) cropW = Math.max(1, Math.round(height * ratio));
  else cropH = Math.max(1, Math.round(width / ratio));
  const cropped = image.extract({
    left: Math.floor((width - cropW) / 2),
    top: Math.floor((height - cropH) / 2),
    width: cropW,
    height: cropH,
  });
  const mime = alpha ? 'image/png' : 'image/jpeg';
  const out = await (alpha ? cropped.png() : cropped.jpeg({ quality: 90 })).toBuffer();
  const file = path.join(dir, `${String(index)}.${alpha ? 'png' : 'jpg'}`);
  fs.writeFileSync(`${file}.tmp`, out, { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
  return { index, width: cropW, height: cropH, mime, bytes: out.length };
}

/**
 * The Markdown with `![alt](src)` as its own paragraph at the end of the line
 * holding `offset` (never inside the front matter).
 */
export function insertImage(markdown: string, offset: number, src: string, alt?: string): string {
  const top = bodyStart(markdown);
  const label = (alt ?? '').replace(/[[\]\n\r]/g, ' ').trim();
  const target = /[\s()<>]/.test(src) ? `<${src}>` : src;
  const image = `![${label}](${target})\n`;
  if (offset <= top) {
    // At the top of the body: right after the front matter.
    const rest = markdown.slice(top).replace(/^\n+/, '');
    return `${markdown.slice(0, top)}${image}${rest === '' ? '' : `\n${rest}`}`;
  }
  const lineEnd = markdown.indexOf('\n', Math.min(offset, markdown.length));
  const at = lineEnd === -1 ? markdown.length : lineEnd;
  const before = markdown.slice(0, at).replace(/\n+$/, '');
  const after = markdown.slice(at).replace(/^\n+/, '');
  return `${before}\n\n${image}${after === '' ? '' : `\n${after}`}`;
}
