import { z } from 'zod';
import { AiProviderSchema } from './ai.js';
import { AiLanguageRequestShape } from './ai-prompts.js';
import { PLATFORM_COVER_RATIOS } from './ai-images.js';
import { IdSchema, PlatformSchema, TagSchema, type Platform } from './entities.js';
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
export const ExtractPublishDataRequestSchema = z
  .object({
    platform: PlatformSchema,
    /** Omitted: every field the platform has (小紅書 has no 摘要). */
    fields: z.array(PublishFieldSchema).min(1).optional(),
    provider: AiProviderSchema,
    model: z.string().trim().min(1).max(100).optional(),
    ...AiLanguageRequestShape,
    instruction: ExtractInstructionSchema.optional(),
    /** `shorten`: the most characters (default: the platform's limit for the field). */
    target_chars: z.number().int().positive().max(5000).optional(),
    explicit: z.boolean().optional(),
  })
  .refine(
    (r) =>
      (r.instruction ?? 'fill') === 'fill' ||
      (r.fields?.length === 1 && (r.fields[0] === 'title' || r.fields[0] === 'summary')),
    { message: 'optimize and shorten take one field: title or summary', path: ['fields'] },
  )
  .refine((r) => r.explicit !== true || r.fields?.length === 1, {
    message: 'explicit takes one field',
    path: ['fields'],
  })
  .refine((r) => r.target_chars === undefined || r.instruction === 'shorten', {
    message: 'target_chars is for shorten',
    path: ['target_chars'],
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

export const ExtractFieldResultSchema = z.object({
  field: PublishFieldSchema,
  status: ExtractFieldStatusSchema,
  /** `no_value` (QC-161 G4): nothing to optimize or shorten (the field is empty). */
  reason: z.enum(['user_edited', 'no_image', 'same', 'not_on_platform', 'no_value']).nullable(),
  /** The revision this field's write made. */
  revision: z.number().int().positive().nullable(),
  /** AI failure code (`rate_limited`, `invalid_output`, …) when `failed`. */
  error_code: z.string().nullable(),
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
});

/** `result.json` of an extraction (also live in `progress.fields` while it runs). */
export const ExtractPublishDataResultSchema = z.object({
  type: z.literal('platform_extract'),
  platform: PlatformSchema,
  /** The platform's revision before the first write: `to_revision` to undo the whole run. */
  before_revision: z.number().int().nonnegative(),
  fields: z.array(ExtractFieldResultSchema),
  /** Null with `no_image`: the work has no picture to make a cover from (offer AI 生成). */
  cover_choice: ExtractCoverChoiceSchema.nullable(),
});
export type ExtractPublishDataResult = z.infer<typeof ExtractPublishDataResultSchema>;

/** What the extraction asks the AI for, per field (structured output). */
export const ExtractTitleOutputSchema = z.object({ title: z.string() });
export const ExtractSummaryOutputSchema = z.object({ summary: z.string() });
export const ExtractTagsOutputSchema = z.object({ tags: z.array(TagSchema) });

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
