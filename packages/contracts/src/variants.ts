import { z } from 'zod';
import {
  IdSchema,
  PlatformSchema,
  TagsSchema,
  TimestampSchema,
  type Platform,
} from './entities.js';
import { ScriptConversionSchema } from './text-script.js';

// ---- Per-platform limits ------------------------------------------------------

/**
 * Per-platform content limits.
 *
 * **參考值、可調。** These are reference values from public creator guidance
 * at the time of writing, not scraped from or verified against the platforms,
 * and the platforms change them. They only produce warnings: an over-limit
 * variant is still saved. Adjust here; both the server and the UI read this.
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

export const PLATFORM_LIMITS: Readonly<Record<Platform, PlatformLimits>> = {
  // 小紅書：標題 20 字、正文 1000 字、最多 18 張圖、話題建議不超過 10 個。
  xiaohongshu: {
    titleMaxChars: 20,
    bodyMaxChars: 1000,
    summaryMaxChars: null,
    imagesMax: 18,
    tagsMax: 10,
    bodyFormat: 'plain',
  },
  // 微信公眾號：標題 64 字、正文 20000 字；文章圖片數不設限。
  // 貼圖（圖片消息）暫用 20 張，只提示（QC-045，原型 PT-20261121-001 的決定）。
  wechat_mp: {
    titleMaxChars: 64,
    bodyMaxChars: 20000,
    summaryMaxChars: 120,
    imagesMax: null,
    imagePostImagesMax: 20,
    tagsMax: null,
    bodyFormat: 'markdown',
  },
  // 抖音：作品標題 30 字、作品描述 1000 字、圖文最多 35 張、話題 5 個。
  douyin: {
    titleMaxChars: 30,
    bodyMaxChars: 1000,
    summaryMaxChars: 1000,
    imagesMax: 35,
    tagsMax: 5,
    bodyFormat: 'plain',
  },
  // 微信視頻號：短標題 16 字、描述 1000 字、圖片最多 9 張。
  wechat_channels: {
    titleMaxChars: 16,
    bodyMaxChars: 1000,
    summaryMaxChars: 1000,
    imagesMax: 9,
    tagsMax: null,
    bodyFormat: 'plain',
  },
};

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

export const VariantFieldMarksSchema = z.partialRecord(PublishFieldSchema, z.enum(['ai', 'user']));
export type VariantFieldMarks = z.infer<typeof VariantFieldMarksSchema>;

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
 * `POST /api/v1/works/:id/variants/apply` (QC-138 套用到其他平台): copy
 * fields of one platform to others, each adapted to the target's limits
 * (`adaptToPlatform`). Each target needs its own `base_revision`; one target's
 * 409 does not stop the others. A field that does not fit is not written and
 * comes back with a reason.
 */
export const ApplyVariantFieldsRequestSchema = z.object({
  from: PlatformSchema,
  fields: z.array(PublishFieldSchema).min(1),
  targets: z
    .array(z.object({ platform: PlatformSchema, base_revision: z.number().int().nonnegative() }))
    .min(1),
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
   * `same` (already that value), `source_empty`.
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
    ])
    .nullable(),
});
export type ApplyFieldOutcome = z.infer<typeof ApplyFieldOutcomeSchema>;

export const ApplyVariantFieldsResponseSchema = z.object({
  items: z.array(
    z.object({
      platform: PlatformSchema,
      /** Revision before this apply (pass it as `to_revision` to revert). */
      before_revision: z.number().int().nonnegative(),
      fields: z.array(ApplyFieldOutcomeSchema),
      /** The target after the apply, or null when its base was stale. */
      variant: z.lazy(() => VariantViewSchema).nullable(),
      /** `revision_conflict` when `base_revision` was stale; nothing was written then. */
      error: z.enum(['revision_conflict']).nullable(),
    }),
  ),
});
export type ApplyVariantFieldsResponse = z.infer<typeof ApplyVariantFieldsResponseSchema>;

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
   * (QC-138; `ai_job_id` says which), `draft`/`edit` for older revisions.
   */
  source: z.enum(['override', 'ai', 'draft', 'edit']),
  ai_job_id: IdSchema.nullable().optional(),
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
