import {
  AiCostEstimateSchema,
  AiTextInputSchema,
  costUsd,
  coverRatio,
  cropAround,
  defaultWechatMasterCrops,
  ExtractPublishDataRequestSchema,
  ExtractPublishDataResultSchema,
  PLATFORM_RULES,
  platformFields,
  PublishFieldValueSchema,
  charCount,
  TagSchema,
  isUntitled,
  type AiBudgetStatus,
  type AiConcreteLanguage,
  type AiCostEstimate,
  type AiJobRecord,
  type AiProvider,
  type AiTask,
  type CoverFramesResponse,
  type CreateAiJobRequest,
  type ExtractCoverChoice,
  type ExtractEstimateResponse,
  type ExtractFieldResult,
  type ExtractPublishDataRequest,
  type ExtractPublishDataResult,
  type MemoryRule,
  type MemoryRuleField,
  type MemoryUnmet,
  type NoMaterialDetails,
  type Platform,
  type PublishField,
  type PublishFieldValue,
  type VariantCover,
  type WorkDetail,
  type WorkTextField,
  type WorkTextFieldResult,
  type WritingMemoryMode,
} from '@qiu-creator/contracts';
import { FrontMatterError, writeWorkSource } from '@qiu-creator/domain';
import { detectLanguage } from '@qiu-creator/domain/search';
import { z } from 'zod';
import type { AssetService } from '../assets/asset-service.js';
import { currentPrincipal } from '../auth/actor-context.js';
import { ServiceError } from '../errors.js';
import { activeRules } from '../memory/rules.js';
import type { MemoryService, WorkMemorySelection } from '../memory/service.js';
import type { VariantService } from '../variants/variant-service.js';
import { convertPlain } from '../works/text-script.js';
import { isTypedWork } from '../works/typed-media.js';
import type { WorkService } from '../works/work-service.js';
import type { AiService, AiTaskExecutor } from './ai-service.js';
import { type FillMaterialService, type Material } from './fill-material.js';
import {
  fillOutputTokens,
  fillPrompt,
  fillSchema,
  fillSystem,
  lengthOf,
  problemOf,
  rewritePrompt,
  ruleOf,
  type FillAsk,
  type FillMode,
  keepsLayout,
  type Problem,
  type RewriteAsk,
  type Slot,
  type TextField,
} from './fill-prompts.js';
import { withLayout } from './content.js';
import { prose, resolveLanguage, splitCredits, withCredits } from './language.js';
import {
  contextChanged,
  isAbort,
  outputLimit,
  ProviderError,
  providerError,
  retryLimit,
  type AiImage,
  type AiTextResult,
} from './provider.js';
import type { Ceiling } from './spending.js';
import type { VideoAiService } from './video-tasks.js';
import { canSeeImages } from './vision.js';

type ExtractTask = Extract<AiTask, { type: 'platform_extract' }>;

/** Calls after the first one, to redo what was not usable. */
const MAX_REWRITES = 2;
/** The generic AI job prompt's ceiling (`AiTextInputSchema`). */
const MAX_PROMPT_CHARS = 500_000;
/** Most tokens a picture of `AI_IMAGE_MAX_EDGE` costs with any of the providers. */
const IMAGE_TOKENS = 1600;

type Executor = Parameters<AiTaskExecutor>[0];
/** The part of a running job a fill needs. */
type Run = Pick<Executor, 'job' | 'signal' | 'apiKey' | 'baseUrl' | 'reportProgress'>;

interface Ran {
  result: ExtractPublishDataResult;
  usage: AiTextResult['usage'];
  model: string;
}

type PlatformTarget = ExtractFieldResult & { platform: Platform };
type WorkTarget = WorkTextFieldResult & { platform: 'work' };
type Target = PlatformTarget | WorkTarget;
type Asked = FillAsk & { target: Target };
type Patch = Partial<
  Pick<
    ExtractFieldResult,
    | 'status'
    | 'reason'
    | 'error_code'
    | 'candidate'
    | 'limit'
    | 'actual'
    | 'over_target'
    | 'shortened'
    | 'credits'
    | 'memory_unmet'
  >
>;

/** Kept on the job so that a stop or a retry knows about its video analysis. */
const AnalysisStateSchema = z.object({ started: z.boolean(), failed: z.boolean().optional() });

function parseJson(text: string): unknown {
  const m = /^\s*```[a-zA-Z]*\n([\s\S]*?)\n```\s*$/.exec(text);
  try {
    return JSON.parse(m?.[1] ?? text);
  } catch {
    return null;
  }
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};

const shown = (value: string | string[]): string =>
  typeof value === 'string' ? value : value.join('\n');

interface Plan {
  request: CreateAiJobRequest;
  task: ExtractTask;
  estimate: AiCostEstimate;
  calls: number;
  material: Material;
  /** Why it cannot run, or null. */
  blocked: NoMaterialDetails | null;
  /** Pictures would go to a model that cannot see them. */
  noVision: boolean;
  selection: WorkMemorySelection;
  memoryMode: WritingMemoryMode;
}

const EMPTY_MEMORY_SELECTION: WorkMemorySelection = {
  notes: [],
  items: [],
  omitted: 0,
  block: '',
  rules: [],
  facts: [],
};

/**
 * AI filling of 發布資料 (QC-138「從正文提取」, rebuilt for QC-266): one job for
 * one or more platforms, and for the work's own title and description. The
 * work's material is sent once and one call writes every field; lengths and
 * language are checked here, and what is not right goes back, together, at
 * most twice. Text still past the AI's own target is saved and marked; text
 * past the app's limit is not saved but kept for the user to decide. Nothing
 * is ever cut. Each field written is its own revision marked as AI's. Covers
 * are picked from the work's own pictures or video, without AI.
 */
export class ExtractAiService {
  constructor(
    private readonly ai: AiService,
    private readonly works: WorkService,
    private readonly variants: VariantService,
    private readonly assets: AssetService,
    private readonly material: FillMaterialService,
    private readonly videos: VideoAiService,
    private readonly memory?: MemoryService,
  ) {
    ai.registerExecutor('platform_extract', (ctx) => this.execute(ctx));
    ai.registerFinalizer('platform_extract', (output) => {
      const parsed = ExtractPublishDataResultSchema.safeParse(parseJson(output.text));
      if (!parsed.success) throw providerError('invalid_output', 'unexpected extraction result');
      return { text: summarize(parsed.data), json: parsed.data };
    });
  }

  private memoryMode(requested: WritingMemoryMode | undefined): WritingMemoryMode {
    return currentPrincipal()?.kind === 'agent' || requested === 'off' ? 'off' : 'normal';
  }

  private selectMemory(workId: string, mode: WritingMemoryMode, text: string): WorkMemorySelection {
    if (this.memory === undefined || mode === 'off') return EMPTY_MEMORY_SELECTION;
    return this.memory.selectForWork(workId, 'fill', mode, text);
  }

  create(
    workId: string,
    body: ExtractPublishDataRequest,
    /** All its calls together, the tries after a failure too. */
    ceiling?: Ceiling,
  ): { job: AiJobRecord; budget: AiBudgetStatus; in_progress: boolean } {
    const { request, task, estimate, selection, memoryMode } = this.checked(
      this.plan(workId, body),
    );
    if (task.analyze_video === undefined) {
      const submitted = this.ai.submitOnce(request, {
        task,
        estimate,
        maxAttempts: 1,
        ...(ceiling === undefined ? {} : { remoteState: { ceiling } }),
      });
      if (!submitted.in_progress) {
        this.memory?.traceWork(submitted.job.id, workId, 'fill', memoryMode, selection);
      }
      return submitted;
    }
    // Nothing is uploaded for a fill that could not run afterwards.
    this.ai.assertReady(request.provider);
    const { asset_id, resolution } = task.analyze_video;
    const analysis = this.videos.analyze(asset_id, {
      work_id: workId,
      ...(resolution === undefined ? {} : { resolution }),
    });
    const submitted = this.ai.submitOnce(request, {
      task: { ...task, analyze_video: { ...task.analyze_video, job_id: analysis.job.id } },
      estimate,
      maxAttempts: 1,
      remoteState: { started: !analysis.cached && !analysis.in_progress, ceiling },
    });
    if (!submitted.in_progress) {
      this.memory?.traceWork(submitted.job.id, workId, 'fill', memoryMode, selection);
    }
    return submitted;
  }

  private checked(plan: Plan): Plan {
    if (plan.blocked !== null) {
      throw new ServiceError(
        409,
        'no_material',
        'the work has no text, video analysis or pictures to write from',
        plan.blocked,
      );
    }
    if (plan.noVision) {
      throw new ServiceError(
        409,
        'ai_model_no_vision',
        'this model cannot see pictures; choose another or send use_images: false',
        { provider: plan.request.provider, model: plan.estimate.model },
      );
    }
    return plan;
  }

  /** The most the same request can cost, every rewrite included. Sends nothing. */
  estimate(workId: string, body: ExtractPublishDataRequest): ExtractEstimateResponse {
    const { estimate, calls, material, blocked, noVision, task } = this.plan(workId, body);
    const video =
      material.videoId === null || material.video !== null
        ? null
        : this.analysisCost(material.videoId, body.analyze_video?.resolution);
    const analysed = task.analyze_video === undefined ? 0 : (video?.estimate.max_cost_usd ?? null);
    const total =
      estimate.max_cost_usd === null || analysed === null ? null : estimate.max_cost_usd + analysed;
    return {
      estimate,
      budget: this.ai.budget(undefined, total ?? 0),
      max_calls: calls,
      materials: material.used,
      no_material: blocked,
      analysis: video,
      total_max_cost_usd: total,
      model_no_vision: noVision,
    };
  }

  /** AI 挑一格 (QC-268): the analysis's cover moments. No AI call, nothing written. */
  coverFrames(workId: string): CoverFramesResponse {
    const { videoId, video } = this.material.collect(workId);
    return {
      asset_id: videoId,
      analyzed: video !== null,
      items: (video?.cover_suggestions ?? [])
        .filter((c) => c.within_duration !== false)
        .map(({ time_seconds, label, description }) => ({ time_seconds, label, description })),
    };
  }

  /** Null when this video cannot be analysed (format, size, length): then it is no way out. */
  private analysisCost(
    assetId: string,
    resolution: 'default' | 'low' | undefined,
  ): ExtractEstimateResponse['analysis'] {
    try {
      const { estimate, size_bytes, duration_seconds } = this.videos.estimate(assetId, {
        ...(resolution === undefined ? {} : { resolution }),
      });
      return { asset_id: assetId, estimate, size_bytes, duration_seconds };
    } catch (err) {
      if (err instanceof ServiceError) return null;
      throw err;
    }
  }

  private plan(workId: string, body: ExtractPublishDataRequest): Plan {
    const req = ExtractPublishDataRequestSchema.parse(body);
    const work = this.works.get(workId);
    const targets = (
      req.targets ??
      (req.platforms ?? [req.platform]).map((platform) => ({
        platform,
        fields: req.fields ?? platformFields(platform),
      }))
    ).map(({ platform, fields }) => ({ platform, fields: fieldsOf(platform, fields) }));
    const workFields = req.work_fields ?? [];
    if (workFields.includes('description') && !isTypedWork(work.type)) {
      throw new ServiceError(
        400,
        'validation_error',
        'only image and video works have a description',
        { field: 'work_fields' },
      );
    }
    if (req.base_revision !== undefined && req.base_revision !== work.current_revision_id) {
      throw new ServiceError(
        409,
        'revision_conflict',
        'work was changed since base_revision; reload before filling',
        { current_revision: work.current_revision_id, base_revision: req.base_revision },
      );
    }

    const mode: FillMode = req.another === true ? 'another' : (req.instruction ?? 'fill');
    const explicit = mode !== 'fill' || req.explicit === true;
    const slots = slotsOf(targets, workFields);
    const pictures = req.use_images !== false && usesPictures(mode) && slots.length > 0;
    const material = this.material.collect(workId, { pictures });
    const memoryMode = this.memoryMode(req.memory_mode);
    const selection = this.selectMemory(workId, memoryMode, material.words);
    const asks = slots.map((slot) =>
      this.ask(
        work,
        slot,
        mode,
        req.target_chars,
        req.source_text ?? this.ownText(workId, slot),
        selection.rules,
      ),
    );
    const analyse =
      req.analyze_video !== undefined && material.videoId !== null && material.video === null
        ? {
            asset_id: material.videoId,
            ...(req.analyze_video.resolution === undefined
              ? {}
              : { resolution: req.analyze_video.resolution }),
          }
        : undefined;
    const { missing } = material;
    // A value to rework is something to write from; a blank page is not.
    const blocked =
      mode !== 'fill' ||
      asks.length === 0 ||
      analyse !== undefined ||
      (req.title_only === true && missing?.title_only === true)
        ? null
        : missing;
    const { language, source } = resolveLanguage({
      request: req.language,
      preference: this.ai.outputLanguage(),
      source:
        mode === 'fill'
          ? material.words
          : reworkWords(
              asks[0]?.current === undefined ? undefined : prose(asks[0].current),
              material.words,
            ),
      interfaceLanguage: req.interface_language,
    });
    const only = targets[0]?.fields[0];
    // QC-161 G4: what the user's field was when they asked, to leave it alone if it changes.
    const bases =
      explicit && only !== undefined
        ? Object.fromEntries(
            targets.map(({ platform: p }) => [p, this.variants.fieldState(workId, p, only)]),
          )
        : undefined;
    const task: ExtractTask = {
      type: 'platform_extract',
      platform: req.platform,
      platforms: targets.map((t) => t.platform),
      fields: targets.find((t) => t.platform === req.platform)?.fields ?? [],
      targets,
      language,
      language_source: source,
      material_hash: material.hash,
      ...(workFields.length === 0
        ? {}
        : { work_fields: workFields, base_revision: work.current_revision_id }),
      ...(req.instruction === undefined || req.instruction === 'fill'
        ? {}
        : { instruction: req.instruction }),
      ...(req.another === true ? { another: true } : {}),
      ...(req.only_empty === true ? { only_empty: true } : {}),
      ...(req.title_only === true ? { title_only: true } : {}),
      ...(req.use_images === false ? { use_images: false } : {}),
      ...(req.source_text === undefined ? {} : { source_text: req.source_text }),
      ...(req.target_chars === undefined ? {} : { target_chars: req.target_chars }),
      ...(analyse === undefined ? {} : { analyze_video: analyse }),
      ...(explicit ? { explicit: true } : {}),
      ...(bases === undefined ? {} : { base_values: bases }),
      ...(memoryMode === 'off' ? { memory_mode: 'off' as const } : {}),
    };
    const images = material.images.length;
    const prompt = fillPrompt(asks, material.text, {
      thin: missing !== null,
      images,
      memory: selection.block,
    });
    if (prompt.length > MAX_PROMPT_CHARS) {
      throw new ServiceError(413, 'payload_too_large', 'the text is too long to send to AI', {
        max_chars: MAX_PROMPT_CHARS,
      });
    }
    const request: CreateAiJobRequest = {
      provider: req.provider,
      ...(req.model === undefined ? {} : { model: req.model }),
      action: 'platform_variant',
      work_id: workId,
      source_revision: work.current_revision_id,
      input: AiTextInputSchema.parse({
        system: fillSystem(language),
        prompt,
        max_output_tokens: fillLimit(req.provider, asks),
      }),
    };
    const calls = asks.length === 0 ? 0 : 1 + MAX_REWRITES;
    const estimate = this.worstCase(request, asks, calls, images);
    const noVision = images > 0 && !canSeeImages(req.provider, estimate.model);
    return {
      request,
      task,
      calls,
      material,
      blocked,
      noVision,
      estimate,
      selection,
      memoryMode,
    };
  }

  /** Every call with the whole material, every answer as long as allowed. */
  private worstCase(
    request: CreateAiJobRequest,
    asks: FillAsk[],
    calls: number,
    images: number,
  ): AiCostEstimate {
    const one = this.ai.estimateCall({
      ...request,
      input: { ...request.input, json_schema: fillSchema(asks) },
    });
    // All calls of a run share this much (see `run`), however it is spent.
    const output = calls * one.max_output_tokens;
    // A rewrite also sends back what was written.
    const input =
      (one.input_tokens + images * IMAGE_TOKENS) * calls +
      fillOutputTokens(asks) * Math.max(0, calls - 1);
    return AiCostEstimateSchema.parse({
      ...one,
      input_tokens: input,
      max_output_tokens: output,
      max_cost_usd: calls === 0 ? 0 : one.price === null ? null : costUsd(one.price, input, output),
    });
  }

  /**
   * A description without its music's credits and licence, and those lines: its
   * own, or for 抖音 and 視頻號 the ones the work's description ends with.
   */
  private credited(work: WorkDetail, slot: Slot, text: string): [string, string] {
    const credits =
      slot.field === 'summary' && slot.platform !== 'wechat_mp'
        ? splitCredits(work.description ?? '')[1]
        : '';
    if (slot.field !== 'description' && credits === '') return [text, ''];
    const [own, its] = splitCredits(text);
    return [own, credits === '' ? its : credits];
  }

  /** Takes the credits' room out of the limit; false when that leaves none for words. */
  private reserve(ask: FillAsk, credits: string, wanted?: number): boolean {
    const hard = (ruleOf(ask)?.max ?? Infinity) - charCount(credits) - 2;
    if (hard < MIN_WORDS) return false;
    ask.credits = true;
    // A length asked for is the whole text's, unless that leaves no room for words.
    const rest = wanted === undefined ? Infinity : wanted - charCount(credits) - 2;
    const max =
      wanted === undefined ? (ask.maxChars ?? Infinity) : rest < MIN_WORDS ? wanted : rest;
    const limit = Math.min(max, hard);
    if (limit !== Infinity) ask.maxChars = limit;
    return true;
  }

  private ask(
    work: WorkDetail,
    slot: Slot,
    mode: FillMode,
    maxChars: number | undefined,
    current: string,
    memoryRules: readonly MemoryRule[] = [],
    wish = '',
  ): FillAsk {
    const slotField: MemoryRuleField = slot.field === 'description' ? 'summary' : slot.field;
    const slotPlatform: Platform | null = slot.platform === 'work' ? null : slot.platform;
    const active =
      memoryRules.length === 0
        ? []
        : activeRules(memoryRules, {
            entry: 'fill',
            platform: slotPlatform,
            field: slotField,
            requestText: wish,
            ...(maxChars === undefined ? {} : { targetChars: maxChars }),
          });
    const memMax = active.find(
      (r): r is Extract<MemoryRule, { kind: 'max' }> => r.kind === 'max',
    )?.value;
    // 縮短 without a length still has to come out shorter than it was.
    const now = lengthOf(slot.field, current);
    const shortenMax =
      mode === 'shorten' && now > 1
        ? memMax === undefined
          ? now - 1
          : Math.min(now - 1, memMax)
        : memMax;
    const max = maxChars ?? shortenMax;
    const rule = slot.platform === 'work' ? (ruleOf(slot)?.max ?? null) : null;
    // Over the app's limit, and no shorter length asked for.
    const fits = mode === 'shorten' && rule !== null && now > rule && (max ?? rule) >= rule;
    const beforeText =
      (mode === 'optimize' || mode === 'shorten') && current !== '' ? current : undefined;
    return {
      ...slot,
      mode,
      workType: work.type,
      ...(mode === 'fill' ? {} : { current }),
      ...(max === undefined ? {} : { maxChars: max }),
      ...(fits ? { fits } : {}),
      ...(active.length === 0 ? {} : { memoryRules: active }),
      ...(beforeText === undefined || active.length === 0 ? {} : { memoryBeforeText: beforeText }),
    };
  }

  /** The field's value, good enough for an estimate: the platform's own, else the work's. */
  private ownText(workId: string, slot: Slot): string {
    const work = this.works.get(workId);
    if (slot.platform === 'work') return workText(work, slot.field);
    const value = this.variants.fieldState(workId, slot.platform, slot.field)?.value ?? null;
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.join('\n');
    return slot.field === 'title' ? work.title : '';
  }

  private readonly execute: AiTaskExecutor = async (ctx) => {
    const task = ctx.job.task;
    const workId = ctx.job.work_id;
    if (task.type !== 'platform_extract' || workId === null) throw providerError('invalid_output');
    const ready = task.analyze_video === undefined ? task : await this.analyse(ctx, workId, task);
    const { result, usage, model } = await this.run(ctx, workId, ready);
    return { text: JSON.stringify(result), usage, model, finish: 'stop' };
  };

  /**
   * 先看視頻再填: waits for the analysis the user agreed to, then fills from
   * what the work says by then. The analysis is a job of its own: it stays
   * when filling fails, and asking again finds it done.
   */
  private async analyse(ctx: Executor, workId: string, task: ExtractTask): Promise<ExtractTask> {
    const jobId = task.analyze_video?.job_id;
    if (jobId === undefined) throw providerError('invalid_output', 'the analysis was not started');
    const kept = AnalysisStateSchema.safeParse(ctx.job.remoteState);
    const state = kept.success ? kept.data : { started: false };
    // The user agreed to one upload. Running this job again does not repeat it:
    // it goes on from an analysis made since, or asks for the consent anew.
    if (
      state.failed === true &&
      this.ai.get(jobId).status !== 'succeeded' &&
      this.material.collect(workId).video === null
    ) {
      throw new ProviderError(
        'source_unavailable',
        '影片還沒有分析結果。要再上傳一次，請重新確認後再填寫。',
        undefined,
        'the upload was confirmed for the first try only',
      );
    }
    ctx.reportProgress({
      phase: 'analyzing',
      uploaded_bytes: 0,
      total_bytes: 0,
      fields: targetsOf(task).map(progressOf),
      ...(task.work_fields === undefined
        ? {}
        : { work_fields: workTargetsOf(task).map(workProgressOf) }),
      analysis_job_id: jobId,
    });
    let done: AiJobRecord | null;
    try {
      done = state.failed === true ? null : await ctx.waitForJob(jobId);
    } catch (err) {
      // Stopped by the user: so is the upload this job started, not one that was running already.
      if (isAbort(err, ctx.signal) && !ctx.shuttingDown() && state.started) {
        const { status } = this.ai.get(jobId);
        if (status === 'queued' || status === 'running') this.ai.cancel(jobId);
      }
      throw err;
    }
    if (done !== null && done.status !== 'succeeded') {
      ctx.saveRemoteState({ ...state, failed: true });
      throw new ProviderError(
        done.error_code ?? 'unknown',
        `影片分析沒有完成，所以沒有填寫：${done.error ?? done.status}`,
        undefined,
        `video analysis ${done.status}${done.error_detail ? `: ${done.error_detail}` : ''}`,
      );
    }
    const material = this.material.collect(workId, { pictures: picturesFor(task) });
    return {
      ...task,
      material_hash: material.hash,
      // Nothing to tell the language from before; the analysis may say.
      ...(task.language_source === 'interface' && task.language != null
        ? {
            language: resolveLanguage({
              preference: 'follow',
              source: material.words,
              interfaceLanguage: task.language,
            }).language,
          }
        : {}),
    };
  }

  /**
   * Fills as part of another running job (the conversation, QC-266): what it
   * writes carries that job's id, and stopping that job stops it.
   */
  fill(
    ctx: Run,
    workId: string,
    body: ExtractPublishDataRequest,
    words: AuthorWords = NO_WORDS,
  ): Promise<Ran> {
    const request = this.plan(workId, body).noVision ? { ...body, use_images: false } : body;
    return this.run(ctx, workId, this.checked(this.plan(workId, request)).task, words);
  }

  /**
   * Brings one rewritten value within its platform's rules, for the
   * conversation: as it is when it fits, else sent back at most twice.
   * `refused`: it is past the app's limit and must not be saved.
   */
  async fit(
    ctx: Run,
    workId: string,
    platform: Platform,
    field: TextField,
    written: string | string[],
    memoryContext?: {
      rules?: readonly MemoryRule[];
      block?: string;
      wish?: string;
      beforeText?: string;
    },
  ): Promise<{
    value: string | string[];
    violation: Problem | null;
    refused: boolean;
    usage: AiTextResult['usage'];
    memoryUnmet: MemoryUnmet[];
  }> {
    const usage = { input_tokens: 0, output_tokens: 0 };
    const work = this.works.get(workId);
    const wish = memoryContext?.wish ?? '';
    const selection =
      memoryContext?.rules !== undefined
        ? { rules: memoryContext.rules, block: memoryContext.block ?? '' }
        : this.selectMemory(workId, 'normal', wish);
    const active = activeRules(selection.rules, {
      entry: 'fill',
      platform,
      field,
      requestText: wish,
    });
    const memMax = active.find(
      (r): r is Extract<MemoryRule, { kind: 'max' }> => r.kind === 'max',
    )?.value;
    const base: FillAsk = {
      platform,
      field,
      mode: 'fill',
      workType: work.type,
      ...(memMax === undefined ? {} : { maxChars: memMax }),
      ...(active.length === 0 ? {} : { memoryRules: active }),
      ...(memoryContext?.beforeText === undefined || active.length === 0
        ? {}
        : { memoryBeforeText: memoryContext.beforeText }),
    };
    const [words, found] = this.credited(work, base, shown(written));
    const credits = found !== '' && this.reserve(base, found, memMax) ? found : '';
    let value = cleanValue(base, credits === '' ? written : words, undefined);
    let violation = problemOf(base, value, undefined);
    for (let n = 0; n < MAX_REWRITES && violation !== null; n += 1) {
      const ask: RewriteAsk = { ...base, wrote: shown(value), violation };
      const out = await this.ai.generateText(
        ctx.job.provider,
        {
          model: ctx.job.model,
          // The conversation's value keeps its own language and script.
          system: fillSystem(null),
          prompt: rewritePrompt(
            [ask],
            this.material.collect(workId).text,
            0,
            wish,
            selection.block,
          ),
          jsonSchema: fillSchema([ask]),
          maxOutputTokens: fillLimit(ctx.job.provider, [ask]),
          signal: ctx.signal,
        },
        ctx.apiKey,
        ctx.baseUrl,
      );
      ctx.signal.throwIfAborted();
      usage.input_tokens += out.usage.input_tokens;
      usage.output_tokens += out.usage.output_tokens;
      const json = record(parseJson(out.text));
      const next = cleanValue(base, record(json[platform] ?? json)[field], undefined);
      const left = problemOf(base, next, undefined);
      // Nothing better came back: keep the closest text.
      if (left !== null && !closer(left, violation)) continue;
      value = next;
      violation = left;
    }
    const refused = violation !== null && refusal(base, violation);
    return {
      value: credits === '' ? value : withCredits(shown(value), credits),
      violation,
      refused,
      usage,
      memoryUnmet: violation !== null && !refused ? (violation.memoryUnmet ?? []) : [],
    };
  }

  private async run(
    ctx: Run,
    workId: string,
    task: ExtractTask,
    words: AuthorWords = NO_WORDS,
  ): Promise<Ran> {
    const mode: FillMode = task.another === true ? 'another' : (task.instruction ?? 'fill');
    const pictures = picturesFor(task);
    const material = this.material.collect(workId, { pictures });
    const memoryMode: WritingMemoryMode = task.memory_mode ?? 'normal';
    if (this.memory && !this.memory.canSend(ctx.job.id)) throw contextChanged();
    const selection = this.selectMemory(
      workId,
      memoryMode,
      [material.words, words.wish].filter(Boolean).join('\n'),
    );
    this.memory?.traceWork(ctx.job.id, workId, 'fill', memoryMode, selection);
    let hash = task.material_hash ?? material.hash;
    // What was asked is written from what the work said then, or not at all.
    const sourceIsCurrent = () => {
      ctx.signal.throwIfAborted();
      return (
        this.works.get(workId).deleted_at == null &&
        this.material.collect(workId, { pictures }).hash === hash
      );
    };

    const fields = targetsOf(task);
    const workFields = workTargetsOf(task);
    // The work's own first: the platforms build on it.
    const targets: Target[] = [...workFields, ...fields];
    const platforms = [...new Set(fields.map((f) => f.platform))];
    const analysis = task.analyze_video?.job_id;
    const report = () => {
      ctx.reportProgress({
        phase: 'analyzing',
        uploaded_bytes: targets.filter((t) => t.status !== 'pending' && t.status !== 'running')
          .length,
        total_bytes: targets.length,
        fields: fields.map(progressOf),
        ...(workFields.length === 0 ? {} : { work_fields: workFields.map(workProgressOf) }),
        ...(analysis === undefined ? {} : { analysis_job_id: analysis }),
      });
    };
    const set = (target: Target, patch: Patch & { revision?: number | null }) => {
      Object.assign(target, patch);
      report();
    };
    const outdated = (target: Target) => {
      set(target, { status: 'skipped', reason: 'user_edited', error_code: 'source_changed' });
    };
    report();

    const before = new Map<Platform, number>();
    const covers = new Map<Platform, ExtractCoverChoice>();
    const fillable = new Map<Platform, Record<PublishField, boolean>>();
    for (const p of platforms) {
      before.set(p, await this.variants.revisionOf(workId, p));
      fillable.set(p, await this.variants.fillable(workId, p));
    }
    const beforeWork = this.works.get(workId).current_revision_id;
    const expected = new Map<Target, { expect: ReturnType<typeof expectedState> }>();
    const givenFor = (t: Target) =>
      words.given.find((g) => g.platform === t.platform && g.field === t.field);
    for (const t of targets) {
      const given = givenFor(t);
      if (given !== undefined) {
        // Their own choice of words: goes over anything but a change made since.
        if (given.platform !== 'work') expected.set(t, { expect: expectedState(given.expect) });
        else if (!given.unchanged) outdated(t);
        continue;
      }
      if (t.platform === 'work') {
        const now = this.works.get(workId);
        const empty = workText(now, t.field) === '';
        // Changed while its video was analysed: theirs now.
        if (task.explicit === true && analysis !== undefined && beforeWork !== task.base_revision) {
          outdated(t);
          continue;
        }
        if (task.explicit === true || empty) continue;
        if (!this.works.aiWrote(workId, t.field)) {
          set(t, { status: 'skipped', reason: 'user_edited' });
        } else if (task.only_empty === true) {
          set(t, { status: 'unchanged', reason: 'same' });
        }
      } else if (task.explicit === true) {
        expected.set(t, {
          expect: expectedState(task.base_values?.[t.platform] ?? task.base_value),
        });
      } else if (fillable.get(t.platform)?.[t.field] !== true) {
        set(t, { status: 'skipped', reason: 'user_edited' });
      } else if (task.only_empty === true) {
        const now = this.variants.fieldState(workId, t.platform, t.field);
        if (now !== null && now.value !== null) set(t, { status: 'unchanged', reason: 'same' });
        // Filled by something else meanwhile: no longer empty.
        else expected.set(t, { expect: now });
      }
    }

    const write = async (
      target: PlatformTarget,
      value: string | string[] | VariantCover,
      marks: Patch = {},
    ) => {
      const written = await this.variants.writeAi(
        workId,
        target.platform,
        target.field,
        value,
        ctx.job.id,
        sourceIsCurrent,
        expected.get(target),
      );
      if (written.status === 'skipped' && !sourceIsCurrent()) outdated(target);
      else {
        set(target, {
          ...(written.status === 'written' ? marks : {}),
          status: written.status,
          reason: written.reason,
          revision: written.revision,
          error_code: null,
        });
      }
      return written.status;
    };
    const save = async (target: Target, value: string | string[], marks: Patch = {}) => {
      if (target.platform !== 'work') {
        const credits = kept.has(target) ? 'added' : leftOut.has(target) ? 'left_out' : null;
        await write(target, value, { ...marks, ...(credits === null ? {} : { credits }) });
        return;
      }
      if (!sourceIsCurrent()) {
        outdated(target);
        return;
      }
      const revision = this.writeWork(workId, target.field, shown(value), ctx.job.id);
      // Our own write is not the user changing the text.
      hash = this.material.collect(workId, { pictures }).hash;
      if (revision === null) set(target, { status: 'unchanged', reason: 'same' });
      else {
        target.revision_id = revision;
        set(target, { ...marks, status: 'written', reason: null, error_code: null });
      }
    };

    // ---- Text: one call for everything, then only what was not usable ------------
    const usage = { input_tokens: 0, output_tokens: 0 };
    let model = ctx.job.model;
    let calls = 0;
    let asked: Asked[] = [];
    // The best try so far per field: a longer rewrite does not replace a shorter one.
    const tries = new Map<Target, { value: string | string[]; violation: Problem }>();
    const closest = (target: Target, value: string | string[], violation: Problem) => {
      const last = tries.get(target);
      const kept =
        last === undefined || closer(violation, last.violation) ? { value, violation } : last;
      tries.set(target, kept);
      return kept;
    };
    // Who made the music and under which licence is not the AI's to reword or lose.
    const kept = new Map<Target, string>();
    const leftOut = new Set<Target>();
    const whole = (target: Target, value: string | string[]) => {
      const credits = kept.get(target);
      return credits === undefined ? value : withCredits(shown(value), credits);
    };
    const work = this.works.get(workId);
    for (const t of targets) {
      if (t.status !== 'pending' || t.field === 'cover') continue;
      const slot = slotOf(t);
      if (slot === null) continue;
      const given = givenFor(t);
      if (given !== undefined) {
        const own = this.ask(work, slot, 'fill', undefined, '');
        const value = cleanValue(
          own,
          t.field === 'tags' ? given.text.split(/[\n,，、]/) : given.text,
          undefined,
        );
        const violation = problemOf(own, value, undefined);
        const [, credits] = this.credited(work, slot, '');
        // Their own words are not added to; only said when the credits are missing.
        if (credits !== '' && !given.text.includes(credits)) leftOut.add(t);
        if (violation === null || !refusal(own, violation)) {
          set(t, { status: 'running' });
          await save(t, value);
        } else if (violation.kind === 'empty') {
          set(t, { status: 'failed', error_code: 'invalid_output' });
        } else {
          // Too long for the platform: the same words, only fewer.
          closest(t, value, violation);
          const shorter = this.ask(work, slot, 'shorten', undefined, shown(value));
          asked.push({
            ...shorter,
            ...(t.field === 'description' ? { replaces: shown(value) } : {}),
            target: t,
          });
          set(t, { status: 'running', shortened: true });
        }
        continue;
      }
      const current =
        mode === 'fill' ? '' : (task.source_text ?? (await this.currentText(work, slot)));
      if (current.trim() === '' && (mode === 'optimize' || mode === 'shorten')) {
        set(t, { status: 'unchanged', reason: 'no_value' });
        continue;
      }
      const [own, credits] = this.credited(work, slot, current);
      const ask = this.ask(work, slot, mode, task.target_chars, own, selection.rules, words.wish);
      if (credits !== '') {
        if (this.reserve(ask, credits, task.target_chars ?? ask.maxChars)) kept.set(t, credits);
        else leftOut.add(t);
      }
      asked.push({
        ...ask,
        ...(t.field === 'description'
          ? { replaces: workText(work, t.field), known: material.text, wish: words.wish }
          : {}),
        target: t,
      });
      set(t, { status: 'running' });
    }
    const images = asked.length === 0 ? [] : await this.material.load(material.images);
    const materials = material.used.map((m) =>
      m.kind === 'images' ? { ...m, sent: images.length } : m,
    );
    if (material.images.length > 0 && images.length === 0 && material.text === '') {
      throw providerError('source_unavailable', 'none of the pictures could be read');
    }
    let rewrites: (RewriteAsk & { target: Target })[] = [];
    /** No more calls for this field: its best try is saved or offered, else it failed with `code`. */
    const settle = async (a: Asked, code: string) => {
      const best = tries.get(a.target);
      if (
        best === undefined ||
        best.violation.kind === 'empty' ||
        best.violation.kind === 'language'
      ) {
        set(a.target, { status: 'failed', error_code: code });
        return;
      }
      const { limit, actual } = best.violation;
      if (best.violation.kind === 'content') {
        // Text with parts missing is nothing to offer either.
        set(a.target, { status: 'failed', error_code: 'content_lost', actual });
        return;
      }
      const value = whole(a.target, best.value);
      // As the platform counts it, the credits included.
      const extra = charCount(kept.get(a.target) ?? '');
      const more = extra === 0 ? 0 : extra + 2;
      const over = limit === null ? {} : { limit: limit + more, actual: actual + more };
      if (refusal(a, best.violation)) {
        set(a.target, {
          status: 'failed',
          error_code:
            best.violation.kind === 'layout'
              ? 'layout_lost'
              : best.violation.kind === 'references'
                ? 'references_changed'
                : 'over_limit',
          ...(best.violation.references === undefined
            ? {}
            : { references: best.violation.references }),
          // What is there already is no choice to offer.
          ...(shown(value) === (await this.currentText(work, a)).trim()
            ? {}
            : { candidate: shown(value) }),
          actual: actual + more,
          ...over,
        });
      } else {
        const unmet = best.violation.memoryUnmet ?? [];
        await save(a.target, value, {
          ...(best.violation.kind === 'memory' ? {} : { over_target: true, ...over }),
          ...(unmet.length === 0 ? {} : { memory_unmet: unmet }),
        });
      }
    };
    let room = fillLimit(ctx.job.provider, asked);
    let busy = 0;
    // What the estimate promised: an answer cut off gets more room out of it, not on top of it.
    let left = room * (1 + MAX_REWRITES);
    while (asked.length > 0) {
      if (!sourceIsCurrent()) {
        for (const a of asked) outdated(a.target);
        break;
      }
      // Shorter words need no second look; an answer that was no use does.
      const look =
        rewrites.length === 0 ||
        rewrites.some((a) => a.violation.kind === 'empty' || a.violation.kind === 'language');
      const sent: AiImage[] = look ? images : [];
      let json: Record<string, unknown>;
      let cut: boolean;
      try {
        calls += 1;
        const out = await this.ai.generateText(
          ctx.job.provider,
          {
            model: ctx.job.model,
            system: fillSystem(task.language),
            prompt:
              rewrites.length === 0
                ? fillPrompt(asked, material.text, {
                    thin: material.missing !== null,
                    images: sent.length,
                    wish: words.wish,
                    memory: selection.block,
                  })
                : rewritePrompt(rewrites, material.text, sent.length, words.wish, selection.block),
            ...(sent.length === 0 ? {} : { images: sent }),
            jsonSchema: fillSchema(asked),
            maxOutputTokens: room,
            signal: ctx.signal,
          },
          ctx.apiKey,
          ctx.baseUrl,
        );
        usage.input_tokens += out.usage.input_tokens;
        usage.output_tokens += out.usage.output_tokens;
        left -= Math.max(out.usage.output_tokens, out.finish === 'max_tokens' ? room : 0);
        model = out.model;
        // Half an answer can still parse: never use one.
        cut = out.finish === 'max_tokens';
        json = cut ? {} : record(parseJson(out.text));
      } catch (err) {
        ctx.signal.throwIfAborted();
        if (
          err instanceof ProviderError &&
          (err.code === 'provider_unavailable' || err.code === 'rate_limited') &&
          busy < MAX_BUSY
        ) {
          // Busy for a moment: nothing was answered or charged, so the same once more.
          busy += 1;
          calls -= 1;
          await this.ai.pause(busy, ctx.signal);
          continue;
        }
        // What an earlier call wrote was paid for: use it where it can be.
        for (const a of asked) {
          await settle(a, err instanceof ProviderError ? err.code : 'unknown');
        }
        break;
      }
      ctx.signal.throwIfAborted();
      const last = calls > MAX_REWRITES || left < 2 * fillOutputTokens(asked);
      if (cut && !last) {
        // Asked again as it was, with more room.
        room = Math.min(retryLimit(room), left);
        continue;
      }
      const again: typeof rewrites = [];
      const single = new Set(asked.map((a) => a.platform)).size === 1;
      for (const a of asked) {
        // One platform: some models leave its level out.
        const own = json[a.platform] ?? (single ? json : undefined);
        const clean = cleanValue(a, record(own)[a.field], task.language);
        const value =
          typeof clean === 'string' && keepsLayout(a) ? withLayout(a.current, clean) : clean;
        const violation = problemOf(a, value, task.language);
        if (violation === null) {
          // The same tags in another order are no improvement to save.
          const same =
            Array.isArray(value) &&
            a.current !== undefined &&
            a.current.split('\n').sort().join('\n') === [...value].sort().join('\n');
          if (same) set(a.target, { status: 'unchanged', reason: 'same' });
          else await save(a.target, whole(a.target, value));
          continue;
        }
        const best = closest(a.target, value, violation);
        again.push({ ...a, wrote: shown(best.value), violation: best.violation });
      }
      if (last) {
        for (const a of again) {
          const kind = a.violation.kind;
          await settle(
            a,
            kind === 'language'
              ? 'wrong_language'
              : cut && kind === 'empty'
                ? 'output_truncated'
                : 'invalid_output',
          );
        }
        break;
      }
      for (const a of again) a.target.rewrites = (a.target.rewrites ?? 0) + 1;
      rewrites = again;
      asked = again;
      room = Math.min(fillLimit(ctx.job.provider, again), left);
    }

    // ---- Covers: picked here, no AI ----------------------------------------------
    for (const t of fields) {
      if (t.field !== 'cover' || t.status !== 'pending') continue;
      if (!sourceIsCurrent()) {
        outdated(t);
        continue;
      }
      set(t, { status: 'running' });
      const pick = await this.pickCover(workId, t.platform, material);
      if (pick === null) {
        set(t, { status: 'unchanged', reason: 'no_image' });
      } else if (pick.basis === 'first_image') {
        covers.set(t.platform, pick);
        // 貼圖: the cover is the first image already; reordering is the user's.
        set(t, { status: 'unchanged', reason: 'same' });
      } else if ((await write(t, pick.cover)) !== 'skipped') {
        covers.set(t.platform, pick);
      }
    }

    const allUnmet = dedupeUnmet([
      ...workFields.flatMap((f) => f.memory_unmet ?? []),
      ...fields.flatMap((f) => f.memory_unmet ?? []),
    ]);
    if (allUnmet.length > 0) {
      this.memory?.noteUnmet(`job:${ctx.job.id}`, allUnmet);
    }
    const result: ExtractPublishDataResult = {
      type: 'platform_extract',
      platform: task.platform,
      before_revision: before.get(task.platform) ?? 0,
      fields,
      cover_choice: covers.get(task.platform) ?? null,
      platforms: platforms.map((platform) => ({
        platform,
        before_revision: before.get(platform) ?? 0,
        cover_choice: covers.get(platform) ?? null,
      })),
      materials,
      calls,
      ...(workFields.length === 0
        ? {}
        : { work_fields: workFields, before_work_revision: beforeWork }),
      ...(analysis === undefined ? {} : { analysis_job_id: analysis }),
      ...(allUnmet.length === 0 ? {} : { memory_unmet: allUnmet }),
    };
    return { result, usage, model };
  }

  /** One second in, past a black first frame; the middle of a video no longer than that. */
  private defaultFrame(videoId: string | null): number {
    const duration = videoId === null ? null : this.assets.get(videoId).duration;
    return duration != null && duration > 0 && duration <= 1 ? duration / 2 : 1;
  }

  /** The value a field shows now, the work's where the platform follows it. */
  private async currentText(work: WorkDetail, slot: Slot): Promise<string> {
    if (slot.platform === 'work') return workText(work, slot.field);
    const view = await this.variants.get(work.id, slot.platform);
    if (slot.field === 'title') return view.title;
    return slot.field === 'summary' ? (view.summary ?? '') : view.tags.join('\n');
  }

  /**
   * The work's own title or description as a new revision marked as this
   * job's: snapshot first, like any other write. Null when nothing changes.
   */
  private writeWork(
    workId: string,
    field: WorkTextField,
    value: string,
    jobId: string,
  ): string | null {
    const work = this.works.get(workId);
    if (workText(work, field) === value) return null;
    const state = this.works.typedState(workId, work.current_revision_id);
    const change = field === 'title' ? { title: value } : { body: value };
    let markdown = state.markdown;
    try {
      if (isTypedWork(work.type)) markdown = writeWorkSource(markdown, change);
    } catch (err) {
      if (!(err instanceof FrontMatterError)) throw err;
      throw new ServiceError(409, 'front_matter_invalid', err.message);
    }
    return this.works.commitTyped(workId, state.currentRevision, {
      markdown,
      ...(field === 'title' ? { title: value } : {}),
      fields: [field],
      mediaIndex: {},
      aiJobId: jobId,
    }).current_revision_id;
  }

  /**
   * The cover from the work's own pictures: a 貼圖's first image, a video's
   * frame, or an article's largest picture cut to the platform's ratio (and
   * 1:1 for 公眾號). Null when there is no picture.
   */
  private async pickCover(
    workId: string,
    platform: Platform,
    material: Material,
  ): Promise<ExtractCoverChoice | null> {
    const work = this.works.get(workId);
    const view = await this.variants.get(workId, platform);
    if (work.type === 'video') {
      // A frame the user chose for the work stays; else one the analysis suggested.
      const own =
        view.cover !== null && 'time_seconds' in view.cover ? view.cover.time_seconds : null;
      const suggested = material.video?.cover_suggestions.find((c) => c.within_duration !== false);
      if (own === null && suggested !== undefined) {
        return {
          cover: { time_seconds: suggested.time_seconds },
          basis: 'video_frame',
          suggested: true,
        };
      }
      return {
        cover: { time_seconds: own ?? this.defaultFrame(material.videoId) },
        basis: 'video_frame',
      };
    }
    const images = view.images
      .map((id) => {
        try {
          return this.assets.get(id);
        } catch {
          return null;
        }
      })
      .filter((a) => a !== null && a.deleted_at == null && a.width !== null && a.height !== null);
    if (images.length === 0) return null;
    if (work.type === 'image') {
      const first = images[0];
      if (first === undefined || first === null) return null;
      const w = first.width ?? 1;
      const h = first.height ?? 1;
      return {
        cover:
          platform === 'wechat_mp'
            ? { asset_id: first.id, ...defaultWechatMasterCrops(w, h) }
            : { asset_id: first.id, crop: cropAround(w, h, coverRatio(platform)) },
        basis: 'first_image',
      };
    }
    let best = images[0];
    for (const a of images) {
      if (
        a !== null &&
        best !== null &&
        best !== undefined &&
        (a.width ?? 0) * (a.height ?? 0) > (best.width ?? 0) * (best.height ?? 0)
      ) {
        best = a;
      }
    }
    if (best === undefined || best === null) return null;
    const w = best.width ?? 1;
    const h = best.height ?? 1;
    const cover: VariantCover & { crop: ReturnType<typeof cropAround> } =
      platform === 'wechat_mp'
        ? { asset_id: best.id, ...defaultWechatMasterCrops(w, h) }
        : { asset_id: best.id, crop: cropAround(w, h, coverRatio(platform)) };
    return { cover, basis: 'largest' };
  }
}

/** What the author said of the fields in the conversation, beyond naming them. */
export interface AuthorWords {
  /** Text they chose: written as it is, shortened only when the platform cannot take it. */
  given: ((
    | { platform: Platform; field: TextField; expect: unknown }
    | { platform: 'work'; field: WorkTextField; unchanged: boolean }
  ) & { text: string })[];
  /** How they want it: tone, angle, what to mention. */
  wish: string;
}

const NO_WORDS: AuthorWords = { given: [], wish: '' };

function fieldsOf(platform: Platform, asked: readonly PublishField[]): PublishField[] {
  return platformFields(platform).filter((f) => asked.includes(f));
}

/** The text fields of a run, the work's own first. */
function slotsOf(
  targets: readonly { platform: Platform; fields: PublishField[] }[],
  workFields: readonly WorkTextField[],
): Slot[] {
  return [
    ...workFields.map((field): Slot => ({ platform: 'work', field })),
    ...targets.flatMap(({ platform, fields }) =>
      fields.flatMap((field): Slot[] => (field === 'cover' ? [] : [{ platform, field }])),
    ),
  ];
}

function slotOf(target: Target): Slot | null {
  if (target.platform === 'work') return { platform: 'work', field: target.field };
  return target.field === 'cover' ? null : { platform: target.platform, field: target.field };
}

/** What tells the language of a value being reworked: the value itself, unless it is only a name or two. */
function reworkWords(current: string | undefined, words: string): string {
  if (current === undefined) return words;
  if (/\p{Script=Han}/u.test(current)) {
    if (detectLanguage(current) !== null) return current;
    // Chinese either way; the work may say which script.
    return detectLanguage(words) === 'en' ? '' : words;
  }
  return current.trim().split(/\s+/).length >= 4 ? current : words;
}

/** Short texts take little thought (up to about 2,000 tokens a call in use); one cut off gets more. */
const FILL_THINKING_TOKENS = 4096;

const fillLimit = (provider: AiProvider, asks: readonly FillAsk[]): number =>
  outputLimit(provider, fillOutputTokens(asks), FILL_THINKING_TOKENS);

/** Fewer characters than this say nothing: credits that leave no more are left out. */
const MIN_WORDS = 10;

/** Tries again when the provider has no room just now. */
const MAX_BUSY = 2;

/** Shortening works on the words alone. */
const usesPictures = (mode: FillMode): boolean => mode !== 'shorten';

const picturesFor = (task: ExtractTask): boolean =>
  task.use_images !== false && usesPictures(task.instruction ?? 'fill') && hasText(task);

const hasText = (task: ExtractTask): boolean =>
  targetsOf(task).some((t) => t.field !== 'cover') || (task.work_fields?.length ?? 0) > 0;

function targetsOf(task: ExtractTask): PlatformTarget[] {
  // Jobs queued before QC-266 name one platform.
  const targets = task.targets ?? [{ platform: task.platform, fields: task.fields }];
  return targets.flatMap(({ platform, fields }) =>
    fieldsOf(platform, fields).map((field) => ({
      platform,
      field,
      status: 'pending' as const,
      reason: null,
      revision: null,
      error_code: null,
    })),
  );
}

function workTargetsOf(task: ExtractTask): WorkTarget[] {
  return (task.work_fields ?? []).map((field) => ({
    platform: 'work',
    field,
    status: 'pending',
    reason: null,
    error_code: null,
    revision_id: null,
  }));
}

const progressOf = (t: PlatformTarget) => ({
  platform: t.platform,
  field: t.field,
  status: t.status,
  reason: t.reason,
  revision: t.revision,
  error_code: t.error_code,
});

const workProgressOf = (t: WorkTarget) => ({
  field: t.field,
  status: t.status,
  reason: t.reason,
  error_code: t.error_code,
  revision_id: t.revision_id,
});

function workText(work: WorkDetail, field: WorkTextField): string {
  if (field === 'description') return (work.description ?? '').trim();
  return isUntitled(work.title) ? '' : work.title.trim();
}

/**
 * Whether text with this problem must not be saved. Past the AI's own target
 * or a length asked for it may be (and is marked); past the app's limit, or
 * 縮短 that is no shorter, it may not.
 */
function refusal(ask: FillAsk, problem: Problem): boolean {
  if (problem.kind === 'memory') return false;
  if (
    problem.kind === 'empty' ||
    problem.kind === 'language' ||
    problem.kind === 'layout' ||
    problem.kind === 'references' ||
    problem.kind === 'content'
  ) {
    return true;
  }
  const max = ruleOf(ask)?.max ?? null;
  if (max !== null && problem.actual > max) return true;
  return (
    ask.mode === 'shorten' &&
    ask.current !== undefined &&
    problem.actual >= lengthOf(ask.field, ask.current)
  );
}

/** Whether `a` is nearer to the rules than `b`: usable text over none, then the smaller excess. */
function closer(a: Problem, b: Problem): boolean {
  const rank = ({ kind }: Problem): number =>
    (
      ({ empty: 4, language: 3, content: 2, layout: 1, references: 1 }) as Partial<
        Record<Problem['kind'], number>
      >
    )[kind] ?? 0;
  if (rank(a) !== rank(b)) return rank(a) < rank(b);
  const off = (p: Problem): number =>
    p.kind === 'memory' || p.limit === null ? 0 : Math.abs(p.actual - p.limit);
  if (off(a) !== off(b)) return off(a) < off(b);
  return (a.memoryUnmet?.length ?? 0) < (b.memoryUnmet?.length ?? 0);
}

function dedupeUnmet(items: readonly MemoryUnmet[]): MemoryUnmet[] {
  const seen = new Set<string>();
  const out: MemoryUnmet[] = [];
  for (const u of items) {
    const key = `${u.alias ?? ''}:${u.content}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(u);
    }
  }
  return out;
}

/** The model's value as it would be published: no wrapping quotes, no #, one script. */
function cleanValue(
  slot: Slot,
  raw: unknown,
  language: AiConcreteLanguage | null | undefined,
): string | string[] {
  // Simplified is one form a word; in Traditional text already right stays: 陽台, not 陽臺.
  const script = (text: string): string =>
    language === 'zh-Hans' || (language === 'zh-Hant' && detectLanguage(text) === 'zh-Hans')
      ? convertPlain(text, language)
      : text;
  if (slot.field === 'tags') {
    const list = Array.isArray(raw) ? raw.filter((t): t is string => typeof t === 'string') : [];
    const tags = list.map((t) =>
      script(t)
        .replace(/^[#＃\s]+/, '')
        .trim(),
    );
    return [...new Set(tags)].filter((t) => TagSchema.safeParse(t).success);
  }
  if (typeof raw !== 'string') return '';
  const text = script(raw).trim();
  if (slot.field !== 'title') return text;
  const line = text.replace(/\s*\n\s*/g, ' ');
  const quoted = /^(?:「([^「」]*)」|“([^“”]*)”|"([^"]*)")$/.exec(line);
  const title = (quoted?.[1] ?? quoted?.[2] ?? quoted?.[3] ?? line).trim();
  return slot.platform !== 'work' && PLATFORM_RULES[slot.platform].title.allowed !== undefined
    ? plainTitle(title)
    : title;
}

/**
 * 視頻號 takes no emoji and few marks. Those that only set the tone go, a
 * pause becomes a space; what could change the meaning (`3.5`, `A/B`) stays
 * and is sent back.
 */
function plainTitle(title: string): string {
  return title
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]/gu, '')
    .replace(/[。．.!！…～~]+$/u, '')
    .replace(/\s*[！!，,、；;。…～~（）()【】|｜]+\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** The state an explicit job expects its field in (null: cannot compare, write anyway). */
function expectedState(
  raw: unknown,
): { value: PublishFieldValue | null; mark: string | null } | null {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const o = raw as { value?: unknown; mark?: unknown };
  const value = PublishFieldValueSchema.nullable().safeParse(o.value ?? null);
  if (!value.success) return null;
  return { value: value.data, mark: typeof o.mark === 'string' ? o.mark : null };
}

function summarize(r: ExtractPublishDataResult): string {
  const written = r.fields.filter((f) => f.status === 'written').map((f) => f.field);
  return `written: ${written.length === 0 ? 'none' : written.join(', ')}`;
}
