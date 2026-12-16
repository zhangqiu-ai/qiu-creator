import { z } from 'zod';
import {
  IdSchema,
  PlatformSchema,
  TagsSchema,
  TimestampSchema,
  type Platform,
} from './entities.js';
import { PLATFORM_RULES } from './platform-rules.js';
import { ScriptConversionSchema } from './text-script.js';

// ---- Per-platform limits ------------------------------------------------------

/**
 * Per-platform content limits.
 *
 * **參考值、可調。** These are reference values from public creator guidance
 * at the time of writing, not scraped from or verified against the platforms,
 * and the platforms change them. They only produce warnings: an over-limit
 * variant is still saved. Adjust them in
 * `platform-rules.ts`; both the server and the UI read this.
 *
 * Lengths count Unicode code points (a Chinese character, a letter and an
 * emoji each count as 1). `null` = no limit checked for that field.
 */
export interface PlatformLimits {
  titleMaxChars: number | null;
  bodyMaxChars: number | null;
  /**
   * QC-138: 摘要 (公眾號) or 描述 (抖音, 視頻號), stored on the platform
   * version; null where the platform has none (小紅書). NOT_VERIFIED against
   * the platforms (公眾號 120 is the prototype's reference figure; 抖音 and
   * 視頻號 reuse their body limit).
   */
  summaryMaxChars: number | null;
  imagesMax: number | null;
  tagsMax: number | null;
  /** Whether the body is shown as rendered Markdown (articles) or plain text (posts, captions). */
  bodyFormat: 'markdown' | 'plain';
  /**
   * Limits with no source we could check (QC-161 G3): the 發布檢查 shows
   * them as `unverified`, never as the platform's rule. The others are
   * reference values (`suggestion`).
   */
  unverified?: readonly ('title' | 'body' | 'summary' | 'images' | 'tags')[];
  /**
   * Images in an image post when it differs from `imagesMax` (QC-045): 公眾號
   * articles take any number, but its 貼圖 posts take 20. Reference value,
   * warnings only.
   */
  imagePostImagesMax?: number | null;
}

/** Images allowed for a platform: the image-post limit for image works, else `imagesMax`. */
export function imagesLimit(platform: Platform, workType: string): number | null {
  const l = PLATFORM_LIMITS[platform];
  return workType === 'image' && l.imagePostImagesMax !== undefined
    ? l.imagePostImagesMax
    : l.imagesMax;
}

function limitsOf(platform: Platform): PlatformLimits {
  const { title, summary, body, tags, images } = PLATFORM_RULES[platform];
  // Only 描述 was ever shown as unverified; `PLATFORM_RULES[…].basis` has every field's source.
  const unverified = summary !== null && summary.basis !== 'official';
  return {
    titleMaxChars: title.max,
    bodyMaxChars: body.max,
    summaryMaxChars: summary?.max ?? null,
    imagesMax: images.max,
    tagsMax: tags.max,
    bodyFormat: body.format,
    ...(unverified ? { unverified: ['summary'] as const } : {}),
    ...(images.imagePostMax === undefined ? {} : { imagePostImagesMax: images.imagePostMax }),
  };
}

/** Made from `PLATFORM_RULES` (QC-266): change the values there. */
export const PLATFORM_LIMITS: Readonly<Record<Platform, PlatformLimits>> = {
  xiaohongshu: limitsOf('xiaohongshu'),
  wechat_mp: limitsOf('wechat_mp'),
  douyin: limitsOf('douyin'),
  wechat_channels: limitsOf('wechat_channels'),
};

/**
 * Limits a delivery enforces (its request is refused over them), unlike the
 * reference values in `PLATFORM_LIMITS`, which only warn. 傳到草稿箱 checks
 * these in `DraftFieldsSchema`; the checklist marks a field over them as
 * blocking that action only (decision 2026-12-01: never cut on the server).
 */
export const DELIVERY_LIMITS = {
  wechat_draft: { titleMaxChars: 64, digestMaxChars: 120, authorMaxChars: 16 },
} as const;

export const VariantWarningCodeSchema = z.enum([
  /** QC-138: 摘要／描述 over `summaryMaxChars`. */
  'summary_too_long',
  'title_too_long',
  'body_too_long',
  'too_many_images',
  'too_many_tags',
]);
export type VariantWarningCode = z.infer<typeof VariantWarningCodeSchema>;

export const VariantWarningSchema = z.object({
  code: VariantWarningCodeSchema,
  field: z.enum(['title', 'body', 'image_asset_ids', 'tags', 'summary']),
  limit: z.number().int().nonnegative(),
  actual: z.number().int().nonnegative(),
  message: z.string(),
  /**
   * `body_too_long` only (QC-084): where the platform would cut, as a
   * code-point index into the derived body (the limit itself). Absent on
   * older servers and on other warnings.
   */
  cut_at: z.number().int().nonnegative().optional(),
  /**
   * `body_too_long` only (QC-084): the same place in the body's source (the
   * work Markdown, or the description of image and video works), as a UTF-16
   * offset; null when the body is a legacy override with no source.
   */
  source_offset: z.number().int().nonnegative().nullable().optional(),
});
export type VariantWarning = z.infer<typeof VariantWarningSchema>;

/** Length in Unicode code points, the unit used by every limit. */
export function charCount(text: string): number {
  return Array.from(text).length;
}

/**
 * Over-limit warnings for a variant. Pure, so the UI can show the same
 * warnings live while the user types. Never blocks a save.
 */
export function checkVariantLimits(
  platform: Platform,
  v: { title: string; body: string; image_asset_ids: readonly string[]; tags: readonly string[] },
  limits: Readonly<Record<Platform, PlatformLimits>> = PLATFORM_LIMITS,
  /** The work's type: image posts use `imagePostImagesMax` where a platform has one (QC-045). */
  workType?: string,
): VariantWarning[] {
  const l = limits[platform];
  const imagesMax =
    workType === 'image' && l.imagePostImagesMax !== undefined ? l.imagePostImagesMax : l.imagesMax;
  const out: VariantWarning[] = [];
  const check = (
    code: VariantWarningCode,
    field: VariantWarning['field'],
    limit: number | null,
    actual: number,
    what: string,
    unit: string,
  ): void => {
    if (limit !== null && actual > limit) {
      out.push({
        code,
        field,
        limit,
        actual,
        message: `${what}共 ${String(actual)} ${unit}，超過參考上限 ${String(limit)} ${unit}`,
      });
    }
  };
  check('title_too_long', 'title', l.titleMaxChars, charCount(v.title), '標題', '字');
  check('body_too_long', 'body', l.bodyMaxChars, charCount(v.body), '正文', '字');
  check('too_many_images', 'image_asset_ids', imagesMax, v.image_asset_ids.length, '圖片', '張');
  check('too_many_tags', 'tags', l.tagsMax, v.tags.length, '標籤', '個');
  return out;
}

// ---- Variants -----------------------------------------------------------------

/** Same ceiling as a work's Markdown, so a draft copied from any original always fits. */
export const VARIANT_BODY_MAX_CHARS = 5 * 1024 * 1024;
export const VARIANT_IMAGES_MAX = 100;

export const VariantRevisionSourceSchema = z.enum(['draft', 'edit']);
export type VariantRevisionSource = z.infer<typeof VariantRevisionSourceSchema>;

const VariantFieldsShape = {
  title: z.string().max(500),
  body: z.string().max(VARIANT_BODY_MAX_CHARS),
  cover_asset_id: IdSchema.nullable(),
  /** Ordered images of the post; duplicates are not allowed. */
  image_asset_ids: z
    .array(IdSchema)
    .max(VARIANT_IMAGES_MAX)
    .refine((ids) => new Set(ids).size === ids.length, 'image_asset_ids must not repeat'),
  tags: TagsSchema,
};

/** A variant's cover: an image asset, or a frame of the work's video (QC-046). */
/**
 * QC-138: a crop box in the picture, as fractions of its width and height
 * (0–1), so it survives any resize. The file is never cropped.
 */
export const CoverCropSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().gt(0).max(1),
    h: z.number().gt(0).max(1),
  })
  .strict()
  .refine(
    (c) => c.x + c.w <= 1.000001 && c.y + c.h <= 1.000001,
    'crop must stay inside the picture',
  );
export type CoverCrop = z.infer<typeof CoverCropSchema>;

const CoverCropFields = {
  /** The platform's crop box (its cover ratio); absent: centred. */
  crop: CoverCropSchema.optional(),
  /** 公眾號 only: the 1:1 crop (shares and the feed). */
  crop_square: CoverCropSchema.optional(),
};

export const VariantCoverSchema = z.union([
  z.object({ asset_id: IdSchema, ...CoverCropFields }).strict(),
  z
    .object({
      time_seconds: z
        .number()
        .nonnegative()
        .max(24 * 60 * 60),
      ...CoverCropFields,
    })
    .strict(),
]);
export type VariantCover = z.infer<typeof VariantCoverSchema>;

/** One platform version of a work, with its own revision counter. */
export const PlatformVariantRecordSchema = z.object({
  id: IdSchema,
  work_id: IdSchema,
  platform: PlatformSchema,
  ...VariantFieldsShape,
  /**
   * Follows the work's shared copy (QC-045/046): `title`, `body` and `tags`
   * shown here are the work's title, description (image and video works) and
   * tags, not the variant's own saved text, which is kept for when it stops
   * inheriting. Absent from older servers.
   */
  inherit: z.boolean().optional(),
  /** `cover_asset_id` as an object, or a video frame; null when there is none. */
  cover: VariantCoverSchema.nullable().optional(),
  /** Starts at 1 and increases by one per change; also the ETag (`"3"`). */
  revision: z.number().int().positive(),
  /** Work revision the latest draft was generated from (null if never drafted). */
  source_work_revision_id: IdSchema.nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  /** Over-limit warnings against `PLATFORM_LIMITS`; informational only. */
  warnings: z.array(VariantWarningSchema),
});
export type PlatformVariantRecord = z.infer<typeof PlatformVariantRecordSchema>;

export const VariantListResponseSchema = z.object({ items: z.array(PlatformVariantRecordSchema) });
export type VariantListResponse = z.infer<typeof VariantListResponseSchema>;

export const VariantParamsSchema = z.object({ id: IdSchema, platform: PlatformSchema });
export const VariantRevisionParamsSchema = VariantParamsSchema.extend({
  revision: z.coerce.number().int().positive(),
});

/**
 * Edit a variant. Requires `base_revision` or `If-Match: "<revision>"`; a
 * stale base returns 409 and nothing is written. Limits never block a save.
 */
export const PatchVariantRequestSchema = z
  .object({
    base_revision: z.number().int().positive().optional(),
    title: VariantFieldsShape.title.optional(),
    body: VariantFieldsShape.body.optional(),
    cover_asset_id: VariantFieldsShape.cover_asset_id.optional(),
    image_asset_ids: VariantFieldsShape.image_asset_ids.optional(),
    tags: VariantFieldsShape.tags.optional(),
    /** Same as `image_asset_ids` (QC-045/046 naming); send one of the two. */
    images: VariantFieldsShape.image_asset_ids.optional(),
    /** An image asset or a video frame; null removes it. Replaces `cover_asset_id`. */
    cover: VariantCoverSchema.nullable().optional(),
    /** Follow the work's shared title, description and tags (see the record). */
    inherit: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.title !== undefined ||
      v.body !== undefined ||
      v.cover_asset_id !== undefined ||
      v.image_asset_ids !== undefined ||
      v.tags !== undefined ||
      v.images !== undefined ||
      v.cover !== undefined ||
      v.inherit !== undefined,
    { message: 'at least one editable field is required' },
  )
  .refine((v) => v.images === undefined || v.image_asset_ids === undefined, {
    message: 'send images or image_asset_ids, not both',
  })
  .refine((v) => v.cover === undefined || v.cover_asset_id === undefined, {
    message: 'send cover or cover_asset_id, not both',
  });
export type PatchVariantRequest = z.input<typeof PatchVariantRequestSchema>;

/**
 * Generate drafts from the work's current original by fixed rules (no AI).
 * Platforms that already have a variant are left untouched and reported in
 * `skipped`; regenerate one with `POST …/variants/:platform/draft`.
 */
export const GenerateVariantsRequestSchema = z.object({
  platforms: z
    .array(PlatformSchema)
    .min(1)
    .default(['xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels']),
});
export type GenerateVariantsRequest = z.input<typeof GenerateVariantsRequestSchema>;

export const GenerateVariantsResponseSchema = z.object({
  created: z.array(PlatformVariantRecordSchema),
  skipped: z.array(PlatformSchema),
});
export type GenerateVariantsResponse = z.infer<typeof GenerateVariantsResponseSchema>;

/**
 * Regenerate one platform's draft from the original. Creates the variant if
 * it does not exist (no base needed); otherwise needs `base_revision` or
 * `If-Match` and writes a new `draft` revision (history is kept).
 */
export const RedraftVariantRequestSchema = z.object({
  base_revision: z.number().int().positive().optional(),
});
export type RedraftVariantRequest = z.input<typeof RedraftVariantRequestSchema>;

export const VariantRevisionSchema = z.object({
  variant_id: IdSchema,
  platform: PlatformSchema,
  revision: z.number().int().positive(),
  source: VariantRevisionSourceSchema,
  ...VariantFieldsShape,
  /** Whether this revision followed the work's shared copy (QC-045/046). */
  inherit: z.boolean().optional(),
  cover: VariantCoverSchema.nullable().optional(),
  created_at: TimestampSchema,
});
export type VariantRevision = z.infer<typeof VariantRevisionSchema>;

export const VariantRevisionListResponseSchema = z.object({
  items: z.array(VariantRevisionSchema),
});
export type VariantRevisionListResponse = z.infer<typeof VariantRevisionListResponseSchema>;

// ---- 公眾號排版主題 (QC-136, PT-20261129-001) ------------------------------------

/**
 * Layout themes for 公眾號 articles. The app renders and copies the styled
 * article itself (`@qiu-creator/platform-preview`); the server only stores
 * which theme each work uses and the last one the user picked.
 */
export const WECHAT_LAYOUT_THEMES = ['sujian', 'qingdan', 'liubai', 'moxian'] as const;
export const WechatLayoutThemeSchema = z.enum(WECHAT_LAYOUT_THEMES);
export type WechatLayoutTheme = z.infer<typeof WechatLayoutThemeSchema>;

/** 素箋: the theme when a work has none and the user never picked one. */
export const DEFAULT_WECHAT_LAYOUT_THEME: WechatLayoutTheme = 'sujian';

/** Where a 公眾號 variant's effective theme comes from. */
export const WechatLayoutThemeSourceSchema = z.enum(['override', 'preference', 'default']);
export type WechatLayoutThemeSource = z.infer<typeof WechatLayoutThemeSourceSchema>;

/**
 * `GET /api/v1/settings/wechat-layout-theme`: the theme the user last picked
 * for a 公眾號 article, which works without their own theme follow. Set by
 * the owner writing a `layout_theme` on a 公眾號 variant (agents' writes do
 * not change it); null until then.
 */
export const WechatLayoutThemeSettingSchema = z.object({
  theme: WechatLayoutThemeSchema.nullable(),
  /** The theme works without their own use now: `theme`, or 素箋. */
  effective: WechatLayoutThemeSchema,
  updated_at: TimestampSchema.nullable(),
});
export type WechatLayoutThemeSetting = z.infer<typeof WechatLayoutThemeSettingSchema>;

// ---- Overrides (QC-084) ---------------------------------------------------------

/**
 * Since QC-084 a platform variant stores only overrides: title, cover, image
 * order and tags, each null while it follows the work. The body is never
 * stored for new data; it is derived from the work with `deriveVariantBody`
 * (`@qiu-creator/platform-preview`). Variants migrated from QC-009/045/046
 * whose body the user had edited keep it as a legacy `body_override`, which
 * can only be cleared.
 */
export const VariantFieldSourceSchema = z.enum(['work', 'override']);
export type VariantFieldSource = z.infer<typeof VariantFieldSourceSchema>;

export const VariantBodySourceSchema = z.enum(['work', 'legacy_override']);
export type VariantBodySource = z.infer<typeof VariantBodySourceSchema>;

export const VARIANT_TITLE_MAX_CHARS = 500;

/** QC-138: most characters a 摘要／描述 may have when saved (limits only warn below this). */
export const VARIANT_SUMMARY_MAX_CHARS = 5000;

/** QC-138: the fields of a platform version an extraction fills. */
export const PublishFieldSchema = z.enum(['title', 'summary', 'tags', 'cover']);
export type PublishField = z.infer<typeof PublishFieldSchema>;

/**
 * Who last set a publish field (QC-138): `ai` (an AI job), `user` (the owner),
 * or `agent` (an agent token, QC-161 G5). `user` and `agent` fields are
 * protected: batch AI and「只填空白」sync leave them alone.
 */
export const VariantFieldMarkSchema = z.enum(['ai', 'user', 'agent']);
export type VariantFieldMark = z.infer<typeof VariantFieldMarkSchema>;

export const VariantFieldMarksSchema = z.partialRecord(PublishFieldSchema, VariantFieldMarkSchema);
export type VariantFieldMarks = z.infer<typeof VariantFieldMarksSchema>;

/**
 * Who wrote a platform revision (QC-161 G5): the owner, or an agent token
 * (its id and name at the time). Null on revisions written before it, and
 * on writes made outside a request (AI jobs: see `ai_job_id`).
 */
export const VariantRevisionActorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('owner') }),
  z.object({ kind: z.literal('agent'), token_id: IdSchema, name: z.string() }),
]);
export type VariantRevisionActor = z.infer<typeof VariantRevisionActorSchema>;

/**
 * `POST /api/v1/works/:id/variants/:platform/revert` (QC-138): set fields back
 * to what they were at `to_revision` (all of title, summary, tags and cover
 * when `fields` is absent), as a new revision. Undoes an extraction (its
 * `before_revision`), one field of it, or an apply to this platform. Needs
 * `base_revision` or `If-Match`; 409 when stale.
 */
export const RevertVariantRequestSchema = z.object({
  base_revision: z.number().int().nonnegative().optional(),
  to_revision: z.number().int().nonnegative(),
  fields: z.array(PublishFieldSchema).min(1).optional(),
});
export type RevertVariantRequest = z.input<typeof RevertVariantRequestSchema>;

/**
 * `POST /api/v1/works/:id/variants/apply` (QC-138 套用到其他平台, QC-161 G2
 * 同步到其他平台): copy fields of one platform to others, each adapted to the
 * target's limits (`adaptToPlatform`). Each target needs its own
 * `base_revision`; one target's 409 does not stop the others. A field that
 * does not fit is not written and comes back with a reason.
 *
 * `mode` (QC-161 G2):
 * - absent: every adapted field replaces what the target has (QC-138; older clients).
 * - `fill_empty`: only blank target fields are written (`isBlankField`);
 *   others come back `skipped` with `kept_existing`.
 * - `choose`: blank fields are written; a field that has a value is
 *   replaced only with a `replace` decision for it, else kept.
 *
 * `dry_run`: nothing is written; each field says what would happen, with the
 * target's own value (`current`), the adapted one (`incoming`), whether the
 * target field is blank and its mark. Bases are still checked.
 */
export const ApplyModeSchema = z.enum(['fill_empty', 'choose']);
export type ApplyMode = z.infer<typeof ApplyModeSchema>;

export const ApplyDecisionSchema = z.object({
  platform: PlatformSchema,
  field: PublishFieldSchema,
  action: z.enum(['keep', 'replace']),
});
export type ApplyDecision = z.infer<typeof ApplyDecisionSchema>;

export const ApplyVariantFieldsRequestSchema = z.object({
  from: PlatformSchema,
  fields: z.array(PublishFieldSchema).min(1),
  targets: z
    .array(z.object({ platform: PlatformSchema, base_revision: z.number().int().nonnegative() }))
    .min(1),
  mode: ApplyModeSchema.optional(),
  /** `choose` only: per target field; a field with a value and no decision is kept. */
  decisions: z.array(ApplyDecisionSchema).max(16).optional(),
  dry_run: z.boolean().optional(),
});
export type ApplyVariantFieldsRequest = z.input<typeof ApplyVariantFieldsRequestSchema>;

export const ApplyFieldOutcomeSchema = z.object({
  field: PublishFieldSchema,
  /** `applied` (as is), `adjusted` (fitted to the target), `skipped` (not written). */
  result: z.enum(['applied', 'adjusted', 'skipped']),
  /**
   * `tags_trimmed` (only the first N kept), `title_too_long`, `summary_too_long`
   * (not written: shorten it first), `no_summary` (the target has none),
   * `cover_recropped` (cut to the target's ratio around the source crop),
   * `same` (already that value), `source_empty`, `kept_existing` (the
   * target has its own value and `mode` or the decision kept it, QC-161 G2).
   */
  reason: z
    .enum([
      'tags_trimmed',
      'title_too_long',
      'summary_too_long',
      'no_summary',
      'cover_recropped',
      'same',
      'source_empty',
      'kept_existing',
    ])
    .nullable(),
  /** `dry_run` only (QC-161 G2): the target field has no value of its own. */
  blank: z.boolean().optional(),
  /** `dry_run` only: who set the target field, or null (blank). */
  mark: VariantFieldMarkSchema.nullable().optional(),
  /** `dry_run` only: the target's own value (null when blank). */
  current: z
    .lazy(() => PublishFieldValueSchema)
    .nullable()
    .optional(),
  /** `dry_run` only: what would be written (null when nothing would). */
  incoming: z
    .lazy(() => PublishFieldValueSchema)
    .nullable()
    .optional(),
});
export type ApplyFieldOutcome = z.infer<typeof ApplyFieldOutcomeSchema>;

export const ApplyVariantFieldsResponseSchema = z.object({
  items: z.array(
    z.object({
      platform: PlatformSchema,
      /** Revision before this apply (pass it as `to_revision` to revert). */
      before_revision: z.number().int().nonnegative(),
      /**
       * The revision this apply wrote (QC-161 G2; undo it with
       * `POST …/variants/undo`), or null when nothing was written or on a dry run.
       */
      written_revision: z.number().int().positive().nullable().optional(),
      fields: z.array(ApplyFieldOutcomeSchema),
      /** The target after the apply, or null when its base was stale. */
      variant: z.lazy(() => VariantViewSchema).nullable(),
      /** `revision_conflict` when `base_revision` was stale; nothing was written then. */
      error: z.enum(['revision_conflict']).nullable(),
    }),
  ),
  /** QC-161 G2: true when nothing was written (`dry_run`). */
  dry_run: z.boolean().optional(),
});
export type ApplyVariantFieldsResponse = z.infer<typeof ApplyVariantFieldsResponseSchema>;

/** n/m 已填 of a platform (QC-161 G6); see `platformCompletion` in publish-check. */
export const PlatformCompletionSchema = z.object({
  /** Fields with something in them; over a limit still counts (PT-20261129-003). */
  filled: z.number().int().nonnegative(),
  /** Fields the platform has: 3 on 小紅書 (no 摘要), else 4. */
  total: z.number().int().positive(),
  missing: z.array(PublishFieldSchema),
  /** Fields over the platform's reference limit (title, 摘要, tags). */
  over: z.array(PublishFieldSchema),
});
export type PlatformCompletion = z.infer<typeof PlatformCompletionSchema>;

/** A platform as it would publish: overrides applied to what the work gives. */
export const VariantViewSchema = z.object({
  work_id: IdSchema,
  platform: PlatformSchema,
  /**
   * False while the platform has no row yet (everything follows the work).
   * `revision` is then 0, or the deleted row's last revision.
   */
  exists: z.boolean(),
  /** 0 before the first override; then increases by one per change. Also the ETag (`"3"`). */
  revision: z.number().int().nonnegative(),
  title: z.string(),
  title_source: VariantFieldSourceSchema,
  /** The derived body (or the legacy override, see `body_source`). Never truncated. */
  body: z.string(),
  body_source: VariantBodySourceSchema,
  /** `markdown` for 公眾號, `plain` for the others. */
  body_format: z.enum(['markdown', 'plain']),
  cover: VariantCoverSchema.nullable(),
  cover_source: VariantFieldSourceSchema,
  /** Images the platform shows, in order (source images minus hidden ones, override order first). */
  images: z.array(IdSchema),
  images_source: VariantFieldSourceSchema,
  /** Images of the work this platform hides (only with an images override). */
  hidden_images: z.array(IdSchema),
  tags: TagsSchema,
  tags_source: VariantFieldSourceSchema,
  /**
   * QC-138: 摘要 (公眾號) or 描述 (抖音, 視頻號). Never follows the work:
   * null until written. Always null on 小紅書 (`summary_max_chars` null).
   */
  summary: z.string().nullable(),
  summary_max_chars: z.number().int().positive().nullable(),
  /**
   * QC-138: who last set each field of this platform: `ai` (an extraction),
   * `user` (anyone else), or absent while it follows the work (or is empty).
   * An extraction only fills fields that are not `user`.
   */
  field_marks: VariantFieldMarksSchema,
  /** Over-limit warnings on the resolved values; `body_too_long` has `cut_at`/`source_offset`. */
  warnings: z.array(VariantWarningSchema),
  /**
   * QC-161 G6: n/m 已填 by `platformCompletion` (follows and the work's cover
   * count as filled). Absent from older servers.
   */
  completion: PlatformCompletionSchema.optional(),
  /**
   * 公眾號 only (QC-136): this work's own layout theme, or null to follow the
   * last one the user picked. Always null on the other platforms.
   */
  layout_theme: WechatLayoutThemeSchema.nullable(),
  /**
   * 公眾號 only: the theme to render with, resolved by the server (own theme,
   * else the last picked, else 素箋). Null on the other platforms.
   */
  layout_theme_effective: WechatLayoutThemeSchema.nullable(),
  /** Where `layout_theme_effective` comes from; null on the other platforms. */
  layout_theme_source: WechatLayoutThemeSourceSchema.nullable(),
  /** Last override change; null while `exists` is false. */
  updated_at: TimestampSchema.nullable(),
  /** Only on a PATCH by an agent token whose title or tags were converted (QC-103). */
  script_conversion: ScriptConversionSchema.optional(),
});
export type VariantView = z.infer<typeof VariantViewSchema>;

/** All four platforms, in platform order, whether or not they have overrides. */
export const VariantViewListResponseSchema = z.object({ items: z.array(VariantViewSchema) });
export type VariantViewListResponse = z.infer<typeof VariantViewListResponseSchema>;

/**
 * Change a platform's overrides (QC-084). Each field takes a value, or null
 * to follow the work again; absent fields are left as they are. Requires
 * `base_revision` or `If-Match: "<revision>"` (0 before the first override);
 * a stale base returns 409. `body` may only be null, which clears a legacy
 * body override; a string body is rejected (400 `body_not_editable`). A
 * patch that changes nothing writes nothing and keeps the revision.
 */
export const PatchVariantOverridesRequestSchema = z
  .object({
    base_revision: z.number().int().nonnegative().optional(),
    title: z.string().max(VARIANT_TITLE_MAX_CHARS).nullable().optional(),
    /** An image asset or a video frame. */
    cover: VariantCoverSchema.nullable().optional(),
    /**
     * The images to show, in order. Ids must be images of the work (or extra
     * images a migrated variant already had); work images left out are hidden.
     * Images later added to the work show after these; removed ones disappear.
     */
    images: z
      .array(IdSchema)
      .max(VARIANT_IMAGES_MAX)
      .refine((ids) => new Set(ids).size === ids.length, 'images must not repeat')
      .nullable()
      .optional(),
    tags: TagsSchema.nullable().optional(),
    /** Only null (clear a legacy body override). Kept a string type so a string gets a clear 400. */
    body: z.string().max(VARIANT_BODY_MAX_CHARS).nullable().optional(),
    /**
     * QC-138: 摘要／描述; null clears it. 400 `validation_error` on 小紅書.
     * Longer than the platform's limit is saved, with a warning.
     */
    summary: z.string().max(VARIANT_SUMMARY_MAX_CHARS).nullable().optional(),
    /**
     * 公眾號 only (QC-136): a layout theme, or null to follow the last picked
     * one. Other platforms get 400 `validation_error`. An owner write of a
     * theme also makes it the last picked one.
     */
    layout_theme: WechatLayoutThemeSchema.nullable().optional(),
    /**
     * QC-161 G8: the AI job the value came from (a succeeded
     * `video_understanding` job of this work, e.g. its title suggestion).
     * Fields written are marked `ai`, the revision is `source: ai` with this
     * id, and `POST …/variants/undo` with it reverts them. Owner only
     * (agents get 403: their writes stay theirs); another job is 400
     * `ai_job_not_acceptable`, an unknown one 404.
     */
    ai_job_id: IdSchema.optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.title !== undefined ||
      v.cover !== undefined ||
      v.images !== undefined ||
      v.tags !== undefined ||
      v.body !== undefined ||
      v.summary !== undefined ||
      v.layout_theme !== undefined,
    {
      message:
        'at least one of title, cover, images, tags, body, summary or layout_theme is required',
    },
  );
export type PatchVariantOverridesRequest = z.input<typeof PatchVariantOverridesRequestSchema>;

/** Which overrides a variant revision recorded; `migrated` revisions predate QC-084. */
export const VariantOverridesSchema = z.object({
  title: z.string().nullable(),
  cover: VariantCoverSchema.nullable(),
  /** The stored image order (visible ids in order); null = follow the work. */
  images: z.array(IdSchema).nullable(),
  hidden_images: z.array(IdSchema),
  tags: TagsSchema.nullable(),
  body: z.string().nullable(),
  /** 公眾號 layout theme (QC-136); null when following, and in revisions written before it. */
  layout_theme: WechatLayoutThemeSchema.nullable(),
  /** QC-138: 摘要／描述; null in revisions written before it. */
  summary: z.string().nullable(),
  /** QC-138: who set each field at this revision. */
  field_marks: VariantFieldMarksSchema,
});
export type VariantOverrides = z.infer<typeof VariantOverridesSchema>;

/**
 * One entry of a variant's override history, newest first. Revisions written
 * before QC-084 have `overrides: null` and their full content in `legacy`.
 */
export const VariantOverrideRevisionSchema = z.object({
  platform: PlatformSchema,
  revision: z.number().int().positive(),
  /**
   * `override` for QC-084 changes, `ai` for a field an extraction wrote
   * (QC-138; `ai_job_id` says which), `sync` for 同步到其他平台
   * (`applied_from` says from where), `undo` for `POST …/variants/undo`
   * (QC-161), `draft`/`edit` for older revisions.
   */
  source: z.enum(['override', 'ai', 'sync', 'undo', 'draft', 'edit']),
  ai_job_id: IdSchema.nullable().optional(),
  /** QC-161 G5: who wrote it; null before QC-161 and for AI jobs. */
  actor: VariantRevisionActorSchema.nullable().optional(),
  /** QC-161 G2: the platform a `sync` revision copied from. */
  applied_from: PlatformSchema.nullable().optional(),
  overrides: VariantOverridesSchema.nullable(),
  legacy: z
    .object({
      title: z.string(),
      body: z.string(),
      cover: VariantCoverSchema.nullable(),
      image_asset_ids: z.array(IdSchema),
      tags: TagsSchema,
      inherit: z.boolean(),
    })
    .nullable(),
  created_at: TimestampSchema,
});
export type VariantOverrideRevision = z.infer<typeof VariantOverrideRevisionSchema>;

export const VariantOverrideRevisionListResponseSchema = z.object({
  items: z.array(VariantOverrideRevisionSchema),
});
export type VariantOverrideRevisionListResponse = z.infer<
  typeof VariantOverrideRevisionListResponseSchema
>;

/** Deprecated `POST …/variants` (QC-084): rows with no overrides for platforms that had none. */
export const GenerateVariantViewsResponseSchema = z.object({
  created: z.array(VariantViewSchema),
  skipped: z.array(PlatformSchema),
});
export type GenerateVariantViewsResponse = z.infer<typeof GenerateVariantViewsResponseSchema>;

// ---- 撤銷與同步的判斷 (QC-161 G1, G2) ---------------------------------------------------

/** A publish field's own value: title or 摘要 text, tags, or a cover. */
export const PublishFieldValueSchema = z.union([z.string(), TagsSchema, VariantCoverSchema]);
export type PublishFieldValue = z.infer<typeof PublishFieldValueSchema>;

/**
 * A target field is blank for 同步「只填空白」 (QC-161 G2) when the platform
 * has no value of its own for it: it follows the work (title, tags, cover) or
 * is empty (摘要). A field with its own value is not blank, whoever set it.
 */
export function isBlankField(value: PublishFieldValue | null | undefined): boolean {
  return value === null || value === undefined || value === '';
}

/**
 * `POST /api/v1/works/:id/variants/undo` (QC-161 G1): undo earlier writes
 * without losing what changed since. For each change, every field the write
 * touched goes back to its value (and mark) from before the write, but only
 * while it still holds what the write left; a field changed since is kept
 * (`kept_changed`). One new revision per platform (`source: undo`).
 *
 * Name the write with `write_revision` (an apply's `written_revision`, a
 * field's revision) or `ai_job_id` (every field that job wrote on that
 * platform). `fields` narrows it. Each change needs `base_revision` (the
 * platform's current revision); a stale one is reported, the others still go.
 */
export const UndoVariantChangeSchema = z
  .object({
    platform: PlatformSchema,
    base_revision: z.number().int().nonnegative(),
    write_revision: z.number().int().positive().optional(),
    ai_job_id: IdSchema.optional(),
    fields: z.array(PublishFieldSchema).min(1).optional(),
  })
  .refine((c) => (c.write_revision === undefined) !== (c.ai_job_id === undefined), {
    message: 'send write_revision or ai_job_id, one of the two',
  });
export type UndoVariantChange = z.input<typeof UndoVariantChangeSchema>;

export const UndoVariantChangesRequestSchema = z.object({
  changes: z
    .array(UndoVariantChangeSchema)
    .min(1)
    .max(4)
    .refine((cs) => new Set(cs.map((c) => c.platform)).size === cs.length, {
      message: 'one change per platform',
    }),
});
export type UndoVariantChangesRequest = z.input<typeof UndoVariantChangesRequestSchema>;

export const UndoFieldOutcomeSchema = z.object({
  field: PublishFieldSchema,
  /**
   * `reverted` (back to before the write), `kept_changed` (changed since:
   * left as is), `same` (already the value from before).
   */
  result: z.enum(['reverted', 'kept_changed', 'same']),
});
export type UndoFieldOutcome = z.infer<typeof UndoFieldOutcomeSchema>;

export const UndoVariantChangesResponseSchema = z.object({
  items: z.array(
    z.object({
      platform: PlatformSchema,
      /** The undo's own revision, or null when nothing changed or the base was stale. */
      written_revision: z.number().int().positive().nullable(),
      fields: z.array(UndoFieldOutcomeSchema),
      variant: z.lazy(() => VariantViewSchema).nullable(),
      error: z.enum(['revision_conflict']).nullable(),
    }),
  ),
});
export type UndoVariantChangesResponse = z.infer<typeof UndoVariantChangesResponseSchema>;
