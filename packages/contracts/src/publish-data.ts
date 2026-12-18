import { z } from 'zod';
import { AiCostEstimateSchema, AiEstimateResponseSchema, AiProviderSchema } from './ai.js';
import { VideoResolutionSchema } from './ai-video.js';
import { AiLanguageRequestShape } from './ai-prompts.js';
import { PLATFORM_COVER_RATIOS } from './ai-images.js';
import { ReferenceChangesSchema } from './ai-text.js';
import { IdSchema, PlatformSchema, type Platform } from './entities.js';
import { MemoryResultMarks, WritingMemoryModeSchema } from './memory.js';
import {
  CoverCropSchema,
  PLATFORM_LIMITS,
  PublishFieldSchema,
  type ApplyFieldOutcome,
  type CoverCrop,
  type PublishField,
  type VariantCover,
} from './variants.js';

/**
 * 發布資料 (QC-138, PT-20261129-003): one platform's title, 摘要／描述, tags
 * and cover, filled from the work by AI (「從正文提取」), and copied to other
 * platforms (「套用到其他平台」).
 */

// ---- 從正文提取 --------------------------------------------------------------------

/**
 * `POST /api/v1/works/:id/ai/extract` (owner only, like every AI route): one
 * AI job for one platform. Title, 摘要／描述 and tags are written by AI, one
 * field at a time; the cover is picked from the work's own pictures (no AI
 * image is made). Only fields that are empty, follow the work, or were last
 * written by an extraction are filled; fields the user changed are skipped.
 * Each written field is its own revision marked `ai`.
 */
export const ExtractInstructionSchema = z.enum(['fill', 'optimize', 'shorten']);
export type ExtractInstruction = z.infer<typeof ExtractInstructionSchema>;

/**
 * QC-161 G4: `instruction` `optimize` (優化標題) or `shorten` (AI 縮短) works
 * on the field's current value instead of writing it afresh from the body,
 * for one field (`title` or `summary`). `explicit`: the user pressed AI on
 * this one field, so it is written even when the user or an agent set it
 * (still a revision of its own, marked `ai`, undoable); `optimize` and
 * `shorten` are always explicit. Without it (智能完善) such fields are
 * skipped, as before. An explicit write is skipped (`user_edited`) only if
 * the field changed after the request.
 */
/** A work's own text, shared by every platform (QC-266). */
export const WorkTextFieldSchema = z.enum(['title', 'description']);
export type WorkTextField = z.infer<typeof WorkTextFieldSchema>;

interface AskedFields {
  fields?: PublishField[] | undefined;
  targets?: { platform: Platform; fields: PublishField[] }[] | undefined;
  work_fields?: WorkTextField[] | undefined;
}

/** The one kind of field a request is about (`work.…`: the work's own), or null for several or all. */
function onlyField(r: AskedFields): string | null {
  if (r.targets === undefined && r.fields === undefined) return null;
  const asked = new Set<string>([
    ...(r.targets === undefined ? (r.fields ?? []) : r.targets.flatMap((t) => t.fields)),
    ...(r.work_fields ?? []).map((f) => `work.${f}`),
  ]);
  return asked.size === 1 ? ([...asked][0] ?? null) : null;
}

function onlyTextField(r: AskedFields): string | null {
  const only = onlyField(r);
  return only === 'cover' ? null : only;
}

export const ExtractPublishDataRequestSchema = z
  .object({
    platform: PlatformSchema,
    /**
     * QC-266: several platforms in one run and one AI call; `platform` is one
     * of them. Omitted: `platform` alone.
     */
    platforms: z.array(PlatformSchema).min(1).max(4).optional(),
    /** Omitted: every field each platform has (小紅書 has no 摘要). */
    fields: z.array(PublishFieldSchema).min(1).optional(),
    /**
     * QC-266: other fields on each platform (小紅書's title and 公眾號's 摘要),
     * instead of `platforms` and `fields`. Empty: no platform at all, only
     * `work_fields` (`platform` is then not used).
     */
    targets: z
      .array(
        z.object({ platform: PlatformSchema, fields: z.array(PublishFieldSchema).min(1).max(4) }),
      )
      .max(4)
      .optional(),
    /**
     * QC-266: also write the work's own title (any work) or description
     * (image and video works; 小紅書 posts it), before the platforms. With
     * `targets: []` it is the one field `optimize`, `shorten` and `another` take. A field with
     * the user's own text is skipped unless `explicit`. Needs `base_revision`.
     */
    work_fields: z.array(WorkTextFieldSchema).min(1).max(2).optional(),
    /** With `work_fields`: the work revision the user saw; another one is 409 `revision_conflict`. */
    base_revision: IdSchema.optional(),
    provider: AiProviderSchema,
    model: z.string().trim().min(1).max(100).optional(),
    ...AiLanguageRequestShape,
    instruction: ExtractInstructionSchema.optional(),
    /** `shorten`: the most characters (default: the platform's limit for the field). */
    target_chars: z.number().int().positive().max(5000).optional(),
    explicit: z.boolean().optional(),
    /**
     * QC-266 換一個: one text field, written afresh and clearly different from
     * its value now; explicit like `optimize`.
     */
    another: z.boolean().optional(),
    /** QC-266 只填空白欄位: fields with a value of their own are left alone, AI's included. */
    only_empty: z.boolean().optional(),
    /**
     * QC-266 只照標題和標籤寫: the user chose to go on although the work has no
     * text, picture or analysis to write from. Without it such a work is 409
     * `no_material`; with neither title nor tags it still is.
     */
    title_only: z.boolean().optional(),
    /**
     * QC-266 先看視頻再填: analyse the work's video first, then fill, in one
     * job the service finishes by itself. Present only when the user agreed to
     * this upload and its cost, every time. Nothing is uploaded when the video
     * has an analysis already.
     */
    analyze_video: z
      .object({ upload_confirmed: z.literal(true), resolution: VideoResolutionSchema.optional() })
      .optional(),
    /**
     * QC-266 縮到 N 字再用: `shorten` this text instead of the field's value
     * now (a suggestion the user picked), then write it into the field.
     */
    source_text: z.string().trim().min(1).max(5000).optional(),
    /** QC-266: false: do not send the pictures of an image work (default: send them). */
    use_images: z.boolean().optional(),
    /** QC-280: `off` skips author memories for this single run (default: `normal`). */
    memory_mode: WritingMemoryModeSchema.optional(),
  })
  .refine(
    (r) =>
      ((r.instruction ?? 'fill') === 'fill' && r.another !== true) || onlyTextField(r) !== null,
    { message: 'optimize, shorten and another take one text field', path: ['fields'] },
  )
  .refine((r) => r.another !== true || (r.instruction ?? 'fill') === 'fill', {
    message: 'another is not an optimize or shorten',
    path: ['another'],
  })
  .refine(
    (r) =>
      r.platforms === undefined ||
      (r.platforms.includes(r.platform) && new Set(r.platforms).size === r.platforms.length),
    { message: 'platforms must hold platform and not repeat', path: ['platforms'] },
  )
  .refine(
    (r) =>
      r.only_empty !== true ||
      (r.explicit !== true && r.another !== true && (r.instruction ?? 'fill') === 'fill'),
    { message: 'only_empty is for filling', path: ['only_empty'] },
  )
  .refine((r) => r.explicit !== true || onlyField(r) !== null, {
    message: 'explicit takes one field',
    path: ['fields'],
  })
  .refine(
    (r) => r.target_chars === undefined || (r.instruction === 'shorten' && onlyField(r) !== 'tags'),
    { message: 'target_chars is for shortening text', path: ['target_chars'] },
  )
  .refine(
    (r) =>
      r.targets === undefined ||
      (r.platforms === undefined &&
        r.fields === undefined &&
        new Set(r.targets.map((t) => t.platform)).size === r.targets.length &&
        (r.targets.length === 0
          ? r.work_fields !== undefined
          : r.targets.some((t) => t.platform === r.platform))),
    {
      message: 'targets replace platforms and fields, hold platform, and do not repeat',
      path: ['targets'],
    },
  )
  .refine((r) => (r.work_fields === undefined) === (r.base_revision === undefined), {
    message: 'work_fields and base_revision go together',
    path: ['base_revision'],
  })
  .refine(
    (r) =>
      r.source_text === undefined ||
      (r.instruction === 'shorten' &&
        onlyField(r) !== 'tags' &&
        (r.platforms?.length ?? r.targets?.length ?? 1) <= 1),
    { message: 'source_text is for shortening one text field', path: ['source_text'] },
  )
  .refine((r) => r.analyze_video === undefined || r.title_only !== true, {
    message: 'choose analyze_video or title_only',
    path: ['analyze_video'],
  });
export type ExtractPublishDataRequest = z.input<typeof ExtractPublishDataRequestSchema>;

export const ExtractFieldStatusSchema = z.enum([
  /** Waiting for its turn. */
  'pending',
  'running',
  /** Written as its own `ai` revision. */
  'written',
  /** The user changed it: not touched (`reason: user_edited`). */
  'skipped',
  /** Nothing to write (`reason`: `no_image`, `same`, `not_on_platform`, `no_value`). */
  'unchanged',
  /** The AI call failed: retry this field alone with another extraction. */
  'failed',
]);
export type ExtractFieldStatus = z.infer<typeof ExtractFieldStatusSchema>;

/** QC-266: one of the work's own fields in a run; statuses and codes as for platform fields. */
export const WorkTextFieldResultSchema = z.object({
  field: WorkTextFieldSchema,
  status: ExtractFieldStatusSchema,
  reason: z.enum(['user_edited', 'same', 'no_value']).nullable(),
  error_code: z.string().nullable(),
  /** The work revision this write made. */
  revision_id: IdSchema.nullable(),
  candidate: z.string().optional(),
  over_target: z.boolean().optional(),
  limit: z.number().int().nonnegative().optional(),
  actual: z.number().int().nonnegative().optional(),
  rewrites: z.number().int().nonnegative().optional(),
  /** `references_changed`: what is missing from the text, and what it should not have. */
  references: ReferenceChangesSchema.optional(),
  /** QC-268, conversation only: the author gave this text, and it had to be shortened to fit. */
  shortened: z.boolean().optional(),
  ...MemoryResultMarks,
});
export type WorkTextFieldResult = z.infer<typeof WorkTextFieldResultSchema>;

export const ExtractFieldResultSchema = z.object({
  field: PublishFieldSchema,
  status: ExtractFieldStatusSchema,
  /** `no_value` (QC-161 G4): nothing to optimize or shorten (the field is empty). */
  reason: z.enum(['user_edited', 'no_image', 'same', 'not_on_platform', 'no_value']).nullable(),
  /** The revision this field's write made. */
  revision: z.number().int().positive().nullable(),
  /**
   * When `failed`: the AI failure code (`rate_limited`, `invalid_output`, …),
   * or QC-266: `over_limit` (still past the app's limit after the rewrites: not
   * written, see `candidate`), `output_truncated` (the model's answer was cut
   * off, twice), `wrong_language` (still not in the asked language), `layout_lost`
   * (縮短 ran the description's lines together, see `candidate`),
   * `references_changed` (the description lost or made up links, see `references`),
   * `content_lost` (縮短 took whole paragraphs, headings or list items of the
   * description away, or far more than the limit asks; no `candidate`).
   * `source_changed` on a `skipped` field: the work's text changed while the
   * AI wrote.
   */
  error_code: z.string().nullable(),
  /** QC-266: the field's platform; absent from older jobs (the result's `platform`). */
  platform: PlatformSchema.optional(),
  /** `over_limit`, `layout_lost` and `references_changed`: the AI's best try, for the user to decide; tags one per line. */
  candidate: z.string().optional(),
  /**
   * Written, but past the AI's own stricter limit for the platform (`limit`)
   * after the rewrites, and within the app's. Say so; it is not an error.
   */
  over_target: z.boolean().optional(),
  /** `over_limit` and `over_target`: the limit passed, and the length (tags: how many) as counted here. */
  limit: z.number().int().nonnegative().optional(),
  actual: z.number().int().nonnegative().optional(),
  /** How often this field was sent back for a rewrite. */
  rewrites: z.number().int().nonnegative().optional(),
  /**
   * 抖音 and 視頻號 descriptions of a work whose own ends with the credits or
   * licence of its music: `added` as they are, or `left_out` (no room within the
   * platform's limit, or the author gave the text). Say so when left out.
   */
  credits: z.enum(['added', 'left_out']).optional(),
  /** QC-268, conversation only: the author gave this text, and it had to be shortened to fit. */
  shortened: z.boolean().optional(),
  ...MemoryResultMarks,
});
export type ExtractFieldResult = z.infer<typeof ExtractFieldResultSchema>;

/** The picture an extraction chose for the cover. */
export const ExtractCoverChoiceSchema = z.object({
  cover: z.union([
    z.object({
      asset_id: IdSchema,
      crop: CoverCropSchema,
      crop_square: CoverCropSchema.optional(),
    }),
    z.object({ time_seconds: z.number().nonnegative() }),
  ]),
  /** Why this one: `largest` body picture, `first_image` (貼圖), `video_frame`. */
  basis: z.enum(['largest', 'first_image', 'video_frame']),
  /** `video_frame`: the time is one the video analysis suggested (QC-266). */
  suggested: z.boolean().optional(),
});

export type ExtractCoverChoice = z.infer<typeof ExtractCoverChoiceSchema>;

/** Most pictures of an image work one run sends, in the work's order. */
export const FILL_MAX_IMAGES = 9;

/**
 * QC-266: what a run wrote from. `title`, `tags` and `project` alone are not
 * enough to write from. A video is analysed only with `analyze_video`.
 */
export const FillMaterialSchema = z.object({
  kind: z.enum([
    'title',
    'body',
    'description',
    'video_analysis',
    'image_notes',
    'project',
    'tags',
    /** The pictures themselves (image works), made smaller and sent to the model. */
    'images',
  ]),
  /** 0 for `images`. */
  chars: z.number().int().nonnegative(),
  /** `images`: how many the work has, and how many were sent (at most `FILL_MAX_IMAGES`). */
  count: z.number().int().nonnegative().optional(),
  sent: z.number().int().nonnegative().optional(),
});
export type FillMaterial = z.infer<typeof FillMaterialSchema>;

/** `details` of the 409 `no_material`: what the user can do about it. */
export const NoMaterialDetailsSchema = z.object({
  /** `analyze_video`: the work has a video without an analysis (`asset_id`); else write some text. */
  next: z.enum(['analyze_video', 'write_text']),
  asset_id: IdSchema.nullable(),
  /** Whether `title_only` would work: there is a title or a tag to write from. */
  title_only: z.boolean().optional(),
});
export type NoMaterialDetails = z.infer<typeof NoMaterialDetailsSchema>;

/** `result.json` of an extraction (also live in `progress.fields` while it runs). */
export const ExtractPublishDataResultSchema = z.object({
  type: z.literal('platform_extract'),
  platform: PlatformSchema,
  /** The platform's revision before the first write: `to_revision` to undo the whole run. */
  before_revision: z.number().int().nonnegative(),
  fields: z.array(ExtractFieldResultSchema),
  /** Null with `no_image`: the work has no picture to make a cover from (offer AI 生成). */
  cover_choice: ExtractCoverChoiceSchema.nullable(),
  /**
   * QC-266: every platform of the run, in order. Undo the run with
   * `POST /works/:id/variants/undo`, one change per platform, with the job's id.
   */
  platforms: z
    .array(
      z.object({
        platform: PlatformSchema,
        before_revision: z.number().int().nonnegative(),
        cover_choice: ExtractCoverChoiceSchema.nullable(),
      }),
    )
    .optional(),
  materials: z.array(FillMaterialSchema).optional(),
  /** AI calls made: one for everything, and at most two to redo what was not usable. */
  calls: z.number().int().nonnegative().optional(),
  /**
   * The work's own fields (`work_fields`). Undo them with
   * `POST /works/:id/revisions/:rid/restore` and `before_work_revision`.
   */
  work_fields: z.array(WorkTextFieldResultSchema).optional(),
  before_work_revision: IdSchema.optional(),
  /** `analyze_video`: the analysis job this run waited for; its result stays, also when filling fails. */
  analysis_job_id: IdSchema.optional(),
  ...MemoryResultMarks,
});
export type ExtractPublishDataResult = z.infer<typeof ExtractPublishDataResultSchema>;

/**
 * `POST /api/v1/works/:id/ai/extract/estimate` (QC-266), same body: the most a
 * run can cost, every rewrite included. A null cost: the price is not known, so
 * ask before running.
 */
export const ExtractEstimateResponseSchema = AiEstimateResponseSchema.extend({
  /** AI calls in the worst case; 0 when only covers are picked. The analysis is not one of them. */
  max_calls: z.number().int().nonnegative(),
  materials: z.array(FillMaterialSchema),
  /** Why the run itself would be 409 `no_material`; null when it can run. An estimate never is one. */
  no_material: NoMaterialDetailsSchema.nullable(),
  /**
   * Set when the work has a video without an analysis: what analysing it
   * costs. Counted in `total_max_cost_usd` only with `analyze_video`.
   */
  analysis: z
    .object({
      asset_id: IdSchema,
      estimate: AiCostEstimateSchema,
      size_bytes: z.number().int().nonnegative(),
      duration_seconds: z.number().nonnegative(),
    })
    .nullable(),
  /** Filling (`estimate`) and, when asked for, the analysis; null when either price is unknown. */
  total_max_cost_usd: z.number().nonnegative().nullable(),
  /**
   * The work's pictures would be sent but this model cannot see them: the run
   * would be 409 `ai_model_no_vision`. Choose another model or `use_images: false`.
   */
  model_no_vision: z.boolean(),
});
export type ExtractEstimateResponse = z.infer<typeof ExtractEstimateResponseSchema>;

/**
 * `GET /api/v1/works/:id/ai/cover-frames` (QC-268 AI 挑一格): the moments of the
 * work's video its analysis suggests as a cover, best first. Free: it calls no
 * AI and writes nothing; the App captures the frame and saves it as the work's
 * cover. `analyzed: false`: no analysis to pick from yet (`items` is empty).
 */
export const CoverFramesResponseSchema = z.object({
  /** The work's video; null: it has none. */
  asset_id: IdSchema.nullable(),
  analyzed: z.boolean(),
  items: z.array(
    z.object({
      time_seconds: z.number().nonnegative(),
      label: z.string(),
      description: z.string(),
    }),
  ),
});
export type CoverFramesResponse = z.infer<typeof CoverFramesResponseSchema>;

/** Fields a platform has. */
export function platformFields(platform: Platform): PublishField[] {
  return PLATFORM_LIMITS[platform].summaryMaxChars === null
    ? ['title', 'tags', 'cover']
    : ['title', 'summary', 'tags', 'cover'];
}

// ---- Crops ------------------------------------------------------------------------

/** Main headline crop window ratio (`2.35:1` on 公眾號; its `3.35:1` master combines `2.35:1` + `1:1`). */
export const WECHAT_MAIN_COVER_RATIO = 2.35;
/** Moments & chat square share card crop window ratio (`1:1` on 公眾號). */
export const WECHAT_SQUARE_COVER_RATIO = 1;
/** Minimum `width / height` treated as a `~3.35:1` (`2.35:1 + 1:1`) WeChat dual-window master cover. */
export const WECHAT_MASTER_MIN_RATIO = 3.0;

/**
 * Width / height of a platform's main display crop window (`crop`).
 * For `wechat_mp`, `PLATFORM_COVER_RATIOS.wechat_mp` is the `3.35:1` dual-window
 * master (`2.35:1 + 1:1`), while the primary headline crop window remains `2.35`
 * (paired with `1` for `crop_square`).
 */
export function coverRatio(platform: Platform): number {
  if (platform === 'wechat_mp') return WECHAT_MAIN_COVER_RATIO;
  const [w, h] = PLATFORM_COVER_RATIOS[platform].split(':').map(Number);
  return (w ?? 1) / (h ?? 1);
}

const round = (n: number): number => Math.round(n * 10_000) / 10_000;

/**
 * The largest box of `ratio` (width / height, in pixels) inside a picture of
 * `width` × `height`, centred on (`cx`, `cy`) (fractions) as far as it fits.
 */
export function cropAround(
  width: number,
  height: number,
  ratio: number,
  cx = 0.5,
  cy = 0.5,
): CoverCrop {
  const pictureRatio = width / height;
  const w = round(pictureRatio > ratio ? ratio / pictureRatio : 1);
  const h = round(pictureRatio > ratio ? 1 : pictureRatio / ratio);
  const x = Math.min(Math.max(cx - w / 2, 0), 1 - w);
  const y = Math.min(Math.max(cy - h / 2, 0), 1 - h);
  return { x: round(x), y: round(y), w, h };
}

/** Whether `width × height` is a `~3.35:1` WeChat panoramic dual-window master cover (`width / height >= 3.0`). */
export function isWechatMasterCover(width: number, height: number): boolean {
  return width > 0 && height > 0 && width / height >= WECHAT_MASTER_MIN_RATIO;
}

/**
 * Default WeChat Official Account (`wechat_mp`) dual-window crop boxes on a picture of
 * `width` × `height`:
 * - On a `~3.35:1` master (`width / height >= 3.0`), `crop` (`2.35:1`) takes the left
 *   `2.35:1` window (`x = 0`) and `crop_square` (`1:1`) takes the right `1:1` window
 *   (`x = 1 - w`).
 * - On narrower pictures (`width / height < 3.0`), both windows default to centred crops.
 */
export function defaultWechatMasterCrops(
  width: number,
  height: number,
): { crop: CoverCrop; crop_square: CoverCrop } {
  if (isWechatMasterCover(width, height)) {
    return {
      crop: cropAround(width, height, WECHAT_MAIN_COVER_RATIO, 0, 0.5),
      crop_square: cropAround(width, height, WECHAT_SQUARE_COVER_RATIO, 1, 0.5),
    };
  }
  return {
    crop: cropAround(width, height, WECHAT_MAIN_COVER_RATIO),
    crop_square: cropAround(width, height, WECHAT_SQUARE_COVER_RATIO),
  };
}

/**
 * Populate default left `2.35:1` (`crop`) and right `1:1` (`crop_square`) boxes on a
 * `wechat_mp` image cover when its picture is a `~3.35:1` master (`width / height >= 3.0`)
 * and either crop box was omitted. Narrower pictures and video frame covers are returned as-is.
 */
export function withDefaultWechatMasterCrops<T extends VariantCover>(
  cover: T,
  width: number,
  height: number,
): T {
  if (!('asset_id' in cover) || !isWechatMasterCover(width, height)) return cover;
  if (cover.crop !== undefined && cover.crop_square !== undefined) return cover;
  const defaults = defaultWechatMasterCrops(width, height);
  return {
    ...cover,
    crop: cover.crop ?? defaults.crop,
    crop_square: cover.crop_square ?? defaults.crop_square,
  };
}

// ---- 套用到其他平台 ------------------------------------------------------------------

/** What one field of the source platform holds (resolved, as shown). */
export interface ApplySource {
  title: string;
  summary: string | null;
  tags: readonly string[];
  cover: VariantCover | null;
  /** Pixel size of the cover picture, to re-crop for the target (null: unknown). */
  coverSize: { width: number; height: number } | null;
}

/**
 * A field of one platform, fitted to another (QC-138 套用到其他平台). Pure:
 * the App shows it in the confirm sheet, the service writes the same. Over
 * the target's limit, a title or 摘要 is not shortened (that needs AI); tags
 * keep the first N; a cover is re-cut to the target's ratio around the
 * source crop's centre.
 */
export function adaptToPlatform(
  field: PublishField,
  source: ApplySource,
  target: Platform,
): { value: unknown; outcome: ApplyFieldOutcome } {
  const limits = PLATFORM_LIMITS[target];
  const chars = (s: string) => Array.from(s).length;
  const out = (result: ApplyFieldOutcome['result'], reason: ApplyFieldOutcome['reason']) => ({
    field,
    result,
    reason,
  });
  switch (field) {
    case 'title':
      if (source.title === '') return { value: null, outcome: out('skipped', 'source_empty') };
      if (limits.titleMaxChars !== null && chars(source.title) > limits.titleMaxChars) {
        return { value: null, outcome: out('skipped', 'title_too_long') };
      }
      return { value: source.title, outcome: out('applied', null) };
    case 'summary':
      if (limits.summaryMaxChars === null)
        return { value: null, outcome: out('skipped', 'no_summary') };
      if (source.summary === null || source.summary === '') {
        return { value: null, outcome: out('skipped', 'source_empty') };
      }
      if (chars(source.summary) > limits.summaryMaxChars) {
        return { value: null, outcome: out('skipped', 'summary_too_long') };
      }
      return { value: source.summary, outcome: out('applied', null) };
    case 'tags':
      if (source.tags.length === 0) return { value: null, outcome: out('skipped', 'source_empty') };
      if (limits.tagsMax !== null && source.tags.length > limits.tagsMax) {
        return {
          value: source.tags.slice(0, limits.tagsMax),
          outcome: out('adjusted', 'tags_trimmed'),
        };
      }
      return { value: [...source.tags], outcome: out('applied', null) };
    case 'cover': {
      const cover = source.cover;
      if (cover === null) return { value: null, outcome: out('skipped', 'source_empty') };
      if (source.coverSize === null || !('asset_id' in cover)) {
        // A video frame or a picture of unknown size: the target crops it centred.
        const base =
          'asset_id' in cover ? { asset_id: cover.asset_id } : { time_seconds: cover.time_seconds };
        return { value: base, outcome: out('adjusted', 'cover_recropped') };
      }
      if (
        target === 'wechat_mp' &&
        cover.crop === undefined &&
        isWechatMasterCover(source.coverSize.width, source.coverSize.height)
      ) {
        const master = defaultWechatMasterCrops(source.coverSize.width, source.coverSize.height);
        return {
          value: { asset_id: cover.asset_id, ...master },
          outcome: out('adjusted', 'cover_recropped'),
        };
      }
      const from = cover.crop ?? cropAround(source.coverSize.width, source.coverSize.height, 1);
      const crop = cropAround(
        source.coverSize.width,
        source.coverSize.height,
        coverRatio(target),
        from.x + from.w / 2,
        from.y + from.h / 2,
      );
      const square =
        target === 'wechat_mp'
          ? cropAround(
              source.coverSize.width,
              source.coverSize.height,
              1,
              from.x + from.w / 2,
              from.y + from.h / 2,
            )
          : undefined;
      return {
        value: {
          asset_id: cover.asset_id,
          crop,
          ...(square === undefined ? {} : { crop_square: square }),
        },
        outcome: out('adjusted', 'cover_recropped'),
      };
    }
  }
}
