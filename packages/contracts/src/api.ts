import { z } from 'zod';
import { AutoAssignmentSchema } from './project-rules.js';
import { PUBLISH_ERROR_CODES } from './publishing.js';
import { ScriptConversionSchema } from './text-script.js';
import {
  IdSchema,
  RevisionSchema,
  TagsSchema,
  WorkSchema,
  WorkStatusSchema,
  WorkTypeSchema,
} from './entities.js';

/** Uniform error body for every non-2xx response. */
export const ErrorCodeSchema = z.enum([
  'unauthorized',
  'not_found',
  'validation_error',
  'revision_conflict',
  'precondition_required',
  'range_not_satisfiable',
  'path_rejected',
  'internal_error',
  'unsupported_media_type',
  'payload_too_large',
  'forbidden',
  'url_rejected',
  'idempotency_key_reused',
  'job_not_retryable',
  'source_missing',
  'mount_rejected',
  /** The provider's first-use notice has not been confirmed (or a newer version exists). */
  'ai_consent_required',
  /** No API key stored in the Keychain for this provider. */
  'ai_key_missing',
  /** Another update to the New API credential pair is still being saved. */
  'ai_credentials_busy',
  /** The job already finished, failed or was cancelled. */
  'job_not_cancellable',
  /** The AI job is not a succeeded rewrite of this work, so there is nothing to accept. */
  'ai_job_not_acceptable',
  /** QC-161 G9 用 AI 起草: the work already has text (a draft never replaces it). */
  'draft_needs_empty_work',
  /** QC-161 G9: no title and no instruction to draft from. */
  'draft_needs_title',
  /** QC-161 G9: only articles are drafted. */
  'draft_needs_article',
  /** The backup failed its integrity check or comes from a newer version (QC-030). */
  'backup_not_restorable',
  /** A restore was already accepted; the service is about to reload (QC-030). */
  'restore_in_progress',
  /** Writes are refused while the service switches to a restored database; retry shortly (503). */
  'restoring',
  /**
   * A backup could not be made (QC-030). On restore (409): the safety backup of
   * the current state failed, so nothing was restored and nothing changed.
   * On a manual backup (500): no copy was made. `details.reason` is a
   * `BackupFailureReason`, `details.detail` the untranslated technical text.
   */
  'backup_failed',
  /** The asset is used by works or platform variants; resend with `confirm: true` (409, QC-037). `details.references`. */
  'asset_in_use',
  /** The asset is in 回收站; restore it first (409, QC-037). */
  'asset_in_trash',
  /** The external file is not at its path any more (e.g. still in the macOS Trash); put it back first (409, QC-037). */
  'asset_file_missing',
  /** The original could not be moved to the macOS Trash; nothing changed (500, QC-037). */
  'trash_failed',
  /**
   * attach (QC-039): an external (mounted) work cannot take a copied-in file;
   * the app never writes into the user's own folders.
   */
  'attach_external_unsupported',
  /**
   * The work's front matter is not valid YAML, so the service will not rewrite
   * the file; fix it in the file first (409, QC-045/046).
   */
  'front_matter_invalid',
  /**
   * A platform body follows the work (QC-084): edit the work instead. Only
   * `body: null` (drop a legacy body override) is accepted (400).
   */
  'body_not_editable',
  /** The work is in 回收站; restore it before editing (409, QC-051). */
  'work_in_trash',
  /**
   * QC-089: an agent token was not allowed to change a work's text directly
   * (403). No longer sent since QC-123: every token with `write` edits text
   * directly; kept so older clients still read the code.
   */
  'direct_edit_not_allowed',
  /**
   * QC-089: a proposal's changes overlap edits made after its base, so it
   * cannot be accepted as is (409); `details.conflicts` has base, mine and
   * theirs for each overlapping change.
   */
  'proposal_conflict',
  /** QC-089: the proposal was already accepted or discarded (409). */
  'proposal_closed',
  /**
   * QC-089: a token limited to some projects tried to act outside them, e.g.
   * create a work in no allowed project (403). Reads outside are plain 404.
   */
  'project_scope',
  /**
   * QC-092: the owner put this work in the project by hand; agents and
   * automatic rules leave it, and 復原歸入 only undoes agent or rule
   * assignments (409).
   */
  'membership_manual',
  /** QC-113: the project already has a group with this name (409); `details.group_id`. */
  'group_name_taken',
  /** QC-113: these works are not in the project, so they cannot go in its groups (409); `details.work_ids`. */
  'work_not_in_project',
  /** No card image to serve: `details.reason` none/missing/needs_frame/decode_failed (404, QC-061). */
  'thumbnail_unavailable',
  /** The uploaded frame is for a video or time the work no longer uses as its card; reload (409, QC-061). */
  'thumbnail_frame_stale',
  /** The New API relay refused the stored key (401/403) while listing models (502, QC-054). */
  'ai_key_invalid',
  /** The relay could not be reached: `details.reason` timeout/dns/tls/connection/unavailable (502, QC-054). */
  'ai_gateway_unreachable',
  /** The relay answered, but not with a model list: `details.reason` (502, QC-054). */
  'ai_gateway_bad_response',
  // QC-142 前端 重新辨識: not a picture, or no on-device recognizer on this Mac.
  'not_an_image',
  'ocr_unavailable',
  /** QC-230: pairing code was unknown, expired, or already used (401). */
  'invalid_pairing_code',
  /** QC-230: too many pairing attempts from this client (429). */
  'rate_limited',
  /** The relay enrollment code was unknown, expired or already used (403). */
  'invalid_relay_code',
  /** The certificate to renew is not valid any more; enroll again at home (403). */
  'relay_certificate_invalid',
  /** The relay has no address yet, or its keys could not be read (409). */
  'relay_unavailable',
  /** AI filling has nothing to write from (409): `NoMaterialDetails` says what to do (QC-266). */
  'no_material',
  /** The chosen model cannot see pictures (409, QC-266): choose another, or send `use_images: false`. */
  'ai_model_no_vision',
  /** 公眾號草稿箱直傳 (QC-137): see `PUBLISH_ERROR_CODES` and `PUBLISH_ERROR_SEGMENT`. */
  ...PUBLISH_ERROR_CODES,
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorResponseSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

/** Body of a 409 response: the client must rebase onto `current_revision`. */
export const RevisionConflictResponseSchema = z.object({
  error: z.object({
    code: z.literal('revision_conflict'),
    message: z.string(),
    details: z.object({
      current_revision: IdSchema,
      base_revision: z.string().nullable(),
    }),
  }),
});
export type RevisionConflictResponse = z.infer<typeof RevisionConflictResponseSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('creatorhub-mac-server'),
  version: z.string(),
  /**
   * Git commit the build was made from; null when running from source (QC-030).
   * Absent from servers before QC-030, so clients still accept their answer.
   */
  commit: z.string().nullable().optional(),
  /** When the build artifact was made; null when running from source, absent before QC-030. */
  built_at: z.string().nullable().optional(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const MAX_MARKDOWN_BYTES = 5 * 1024 * 1024;
export const MarkdownSchema = z.string().max(MAX_MARKDOWN_BYTES);

/** Longest description of an image or video work (QC-045/046), in characters. */
export const WORK_DESCRIPTION_MAX_CHARS = 20_000;
export const WorkDescriptionSchema = z.string().max(WORK_DESCRIPTION_MAX_CHARS);

export const CreateWorkRequestSchema = z.object({
  title: z.string().trim().min(1).max(500),
  /**
   * Articles: the Markdown. Image and video works: the whole file, front matter
   * included, if given; otherwise the service writes the front matter itself.
   */
  markdown: MarkdownSchema.default(''),
  /** Image and video works only (QC-045/046): the description below the front matter. */
  description: WorkDescriptionSchema.optional(),
  type: WorkTypeSchema.default('article'),
  status: WorkStatusSchema.default('drafting'),
  tags: TagsSchema.default([]),
  source: z.string().trim().min(1).max(200).default('api'),
  /** Projects to put the new work in (QC-062); 404 for a deleted or unknown project. */
  project_ids: z
    .array(IdSchema)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, 'project_ids must not repeat')
    .default([]),
  /**
   * QC-092: also put the work in every project whose rules score it ≥ 0.8
   * (only projects the token may use). The response's `auto_assignment` says
   * which and why, and lists 0.5–0.8 suggestions it did not act on.
   */
  auto_assign: z.boolean().default(false),
});
export type CreateWorkRequest = z.input<typeof CreateWorkRequestSchema>;

// ---- Image-post and video works (QC-045/046) ----------------------------------------

/**
 * One image or video file of a work, as named in its front matter. `path` is
 * relative to the Markdown file; `asset_id` is the library asset it came from
 * (copied in through QC-039 attach) or, for external works, the asset indexing
 * the file in place; null when no asset matches.
 */
export const WorkMediaItemSchema = z.object({
  path: z.string(),
  asset_id: IdSchema.nullable(),
  kind: z.enum(['image', 'video']),
  /** `missing`: no readable file at `path` (deleted, moved, or its folder is not mounted). */
  status: z.enum(['present', 'missing']),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  duration_seconds: z.number().nonnegative().nullable(),
});
export type WorkMediaItem = z.infer<typeof WorkMediaItemSchema>;

/** The cover: one image file, or a frame of the video. */
export const WorkMediaCoverSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('image'), item: WorkMediaItemSchema }),
  z.object({ kind: z.literal('frame'), time_seconds: z.number().nonnegative() }),
]);
export type WorkMediaCover = z.infer<typeof WorkMediaCoverSchema>;

export const WorkMediaSchema = z.object({
  /** In order. */
  images: z.array(WorkMediaItemSchema),
  cover: WorkMediaCoverSchema.nullable(),
  video: WorkMediaItemSchema.nullable(),
  /** The front matter is not valid YAML: nothing was read and the file will not be rewritten. */
  front_matter_invalid: z.boolean(),
  /** Front-matter fields with an unusable shape, read as empty (e.g. `images`). */
  warnings: z.array(z.string()),
});
export type WorkMedia = z.infer<typeof WorkMediaSchema>;

/** Cover in a write: an image (copied into the work like the images) or a video frame. */
export const WorkCoverRequestSchema = z.union([
  z.object({ asset_id: IdSchema }).strict(),
  z
    .object({
      time_seconds: z
        .number()
        .nonnegative()
        .max(24 * 60 * 60),
    })
    .strict(),
]);
export type WorkCoverRequest = z.input<typeof WorkCoverRequestSchema>;

/** Work plus its current Markdown body. */
export const WorkDetailSchema = WorkSchema.extend({
  /** The whole source file; for image and video works this includes the front matter. */
  markdown: z.string(),
  /** Image and video works: the text below the front matter; null for articles (QC-045/046). */
  description: z.string().nullable().optional(),
  /** Image and video works: their files from the front matter; null for articles (QC-045/046). */
  media: WorkMediaSchema.nullable().optional(),
  /** Only on create with `auto_assign` (QC-092): projects assigned and suggested, with reasons. */
  auto_assignment: AutoAssignmentSchema.optional(),
  /** Only on writes by agent tokens that changed their text's script (QC-103). */
  script_conversion: ScriptConversionSchema.optional(),
});
export type WorkDetail = z.infer<typeof WorkDetailSchema>;

/** Most works `GET /api/v1/works?ids=` returns in one call (restoring editor tabs). */
export const WORKS_BY_IDS_MAX = 200;

export const ListWorksQuerySchema = z.object({
  /**
   * Comma-separated work ids (QC-045/046, restoring tabs): only these works, in
   * this order; `limit`/`offset` do not apply. Unknown ids are listed in `missing_ids`.
   */
  ids: z
    .string()
    .trim()
    .min(1)
    .transform((v) => [
      ...new Set(
        v
          .split(',')
          .map((id) => id.trim())
          .filter((id) => id !== ''),
      ),
    ])
    .pipe(z.array(IdSchema).min(1).max(WORKS_BY_IDS_MAX))
    .optional(),
  q: z.string().trim().min(1).max(200).optional(),
  type: WorkTypeSchema.optional(),
  status: WorkStatusSchema.optional(),
  tag: z.string().trim().min(1).max(64).optional(),
  /**
   * `active` (default): works not in 回收站. `trash`: only works in 回收站,
   * newest deletion first (QC-051). `ids` follows the scope too: works outside
   * it are listed in `missing_ids`.
   */
  scope: z.enum(['active', 'trash']).default('active'),
  /** Only works in this project (QC-062); 404 for a deleted or unknown project. */
  project_id: IdSchema.optional(),
  /** `1`: only works in no project (archived projects still count as membership). */
  unassigned: z.enum(['0', '1']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  /**
   * Keyset paging (QC-067): the `next_cursor` of the previous page. With a
   * cursor `offset` is ignored. A cursor from the other `scope`, or one that
   * was altered, is a 400 `validation_error` (`details.field` `cursor`): start
   * again without one. Ignored with `ids`.
   */
  cursor: z.string().trim().min(1).max(512).optional(),
});
/** Client-side query shape: every field optional, numbers as numbers; `ids` as a list. */
export type ListWorksQuery = Partial<Omit<z.output<typeof ListWorksQuerySchema>, 'ids'>> & {
  ids?: string[];
};

/** What a library card shows (QC-045/046). */
export const WorkThumbnailSchema = z.object({
  /** Library asset of the file, when one matches; otherwise use `path` with the work-files route. */
  asset_id: IdSchema.nullable(),
  /** Relative to the work's Markdown file. */
  path: z.string(),
  kind: z.enum(['image', 'video']),
  /** For a video frame cover. */
  time_seconds: z.number().nonnegative().optional(),
});
export type WorkThumbnail = z.infer<typeof WorkThumbnailSchema>;

/** Longest `excerpt` on a library card, in characters (QC-061). */
export const WORK_EXCERPT_MAX_CHARS = 120;
/** Largest frame the app may upload for a video card (QC-061). */
export const THUMBNAIL_FRAME_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The image a library card shows (QC-061), served as WebP by
 * `GET /api/v1/works/:id/thumbnail?v=<version>`.
 */
export const WorkCardImageSchema = z.object({
  /** Fingerprint of the source (file, size, mtime, frame time); changes whenever the image would. */
  version: z.string().regex(/^[0-9a-f]{16}$/),
  /**
   * A video work without an image cover whose frame the server cannot take
   * (no ffmpeg, or ffmpeg could not decode it): the app captures the frame at
   * `frame_source` and uploads it with `PUT /works/:id/thumbnail-frame`. Until
   * then GET answers 404 `thumbnail_unavailable` (`needs_frame`).
   */
  needs_frame: z.boolean(),
  /**
   * Signed, server-relative URL of the image for `<img src>` (use
   * `media.absoluteUrl`); no Authorization header needed. Null while
   * `needs_frame`. Valid until at least an hour after the list was served,
   * and the same for every list served within the same hour (cacheable).
   */
  url: z.string().nullable(),
  frame_source: z
    .object({
      /** Library asset of the video when known; otherwise use `path` (as in `works.media`). */
      asset_id: IdSchema.nullable(),
      /** Relative to the work's Markdown file, as in front matter and `works.media` items. */
      path: z.string(),
      /** The cover time, or 0 without one. */
      time_seconds: z.number().nonnegative(),
    })
    .optional(),
});
export type WorkCardImage = z.infer<typeof WorkCardImageSchema>;

export const WorkListItemSchema = WorkSchema.extend({
  /** Cover, else the first image, else the video; null for articles and empty works. */
  thumbnail: WorkThumbnailSchema.nullable().optional(),
  /** Image works: number of images; null otherwise. */
  image_count: z.number().int().nonnegative().nullable().optional(),
  /** Video works: length of the video when known; null otherwise. */
  duration_seconds: z.number().nonnegative().nullable().optional(),
  /** From the video, else the cover or first image; null when the size is unknown. */
  orientation: z.enum(['portrait', 'landscape', 'square']).nullable().optional(),
  /** How many image or video files named in the front matter are missing. */
  missing_media: z.number().int().nonnegative().optional(),
  /**
   * The card image (QC-061): image cover, first image, video frame, or for
   * articles the front-matter cover or first local Markdown image. Null when
   * there is none or its file is missing (show the type icon).
   */
  card_image: WorkCardImageSchema.nullable().optional(),
  /**
   * Plain-text preview for text cards (QC-061), at most `WORK_EXCERPT_MAX_CHARS`:
   * articles without front matter, the first H1, images and Markdown syntax;
   * image and video works use their description. Null when there is no text.
   */
  excerpt: z.string().nullable().optional(),
  /**
   * With `q` only (QC-068): when the title does not match but the card's plain
   * text does, the passage around the first hit, at most
   * `WORK_EXCERPT_MAX_CHARS`, with `…` where it was cut. Null otherwise,
   * including hits only in tags. Highlight it with `findMatches`.
   */
  match_excerpt: z.string().nullable().optional(),
});
export type WorkListItem = z.infer<typeof WorkListItemSchema>;

export const ListWorksResponseSchema = z.object({
  items: z.array(WorkListItemSchema),
  /** With `ids`: the requested ids that do not exist (or are outside `scope`). */
  missing_ids: z.array(IdSchema).optional(),
  /** Every work matching the filters, whatever page this is. */
  total: z.number().int().nonnegative(),
  limit: z.number().int(),
  /** 0 when the page was asked for with a cursor. */
  offset: z.number().int(),
  /**
   * Pass as `cursor` for the next page; null on the last page and with `ids`
   * (QC-067). Pages follow the list order (`updated_at` newest first, or
   * `deleted_at` in 回收站, then `id`): a work updated while paging moves
   * ahead of the cursor, so later pages neither repeat nor show it; take its
   * new place from the change events. A server older than QC-067 sends
   * none, which reads as null (one page).
   */
  next_cursor: z.string().nullable().default(null),
});
export type ListWorksResponse = z.infer<typeof ListWorksResponseSchema>;

/** Filters of `GET /api/v1/works/facets` (QC-067): the list filters without type, status and paging. */
export const WorkFacetsQuerySchema = ListWorksQuerySchema.pick({
  q: true,
  tag: true,
  scope: true,
  project_id: true,
  unassigned: true,
});
export type WorkFacetsQuery = Partial<z.output<typeof WorkFacetsQuerySchema>>;

export const WorkFacetsResponseSchema = z.object({
  /** Works matching the filters, all types and statuses. */
  total: z.number().int().nonnegative(),
  /** Counts by type, then status; a missing type or status means 0. */
  by_type_status: z.record(z.string(), z.record(z.string(), z.number().int().nonnegative())),
});
export type WorkFacetsResponse = z.infer<typeof WorkFacetsResponseSchema>;

/** Most works `GET /api/v1/works/refs` returns; more is a 413 `payload_too_large`. */
export const WORK_REFS_MAX = 10_000;

/** Filters of `GET /api/v1/works/refs` (QC-067): the list filters without paging and `ids`. */
export const WorkRefsQuerySchema = ListWorksQuerySchema.omit({
  ids: true,
  limit: true,
  offset: true,
  cursor: true,
});
export type WorkRefsQuery = Partial<z.output<typeof WorkRefsQuerySchema>>;

/** What selecting and batch actions need of a work, without card fields. */
export const WorkRefSchema = WorkSchema.pick({
  id: true,
  title: true,
  type: true,
  status: true,
  tags: true,
  current_revision_id: true,
  storage_mode: true,
  external_state: true,
}).extend({ project_ids: z.array(IdSchema) });
export type WorkRef = z.infer<typeof WorkRefSchema>;

export const WorkRefsResponseSchema = z.object({
  /** Every matching work, in list order. */
  items: z.array(WorkRefSchema),
  total: z.number().int().nonnegative(),
});
export type WorkRefsResponse = z.infer<typeof WorkRefsResponseSchema>;

export const WorkIdParamsSchema = z.object({ id: IdSchema });

/**
 * Edit a work. `base_revision` is required unless the request carries an
 * `If-Match` header; a stale base returns 409 and nothing is written.
 */
export const PatchWorkRequestSchema = z
  .object({
    base_revision: IdSchema.optional(),
    title: z.string().trim().min(1).max(500).optional(),
    markdown: MarkdownSchema.optional(),
    type: WorkTypeSchema.optional(),
    status: WorkStatusSchema.optional(),
    tags: TagsSchema.optional(),
    /** Image and video works (QC-045/046): the text below the front matter. */
    description: WorkDescriptionSchema.optional(),
    /**
     * Image works: the complete ordered list of images as library asset ids.
     * Files not yet in the work are copied into its `assets/` (QC-039 attach).
     */
    images: z
      .array(IdSchema)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length, 'images must not repeat')
      .optional(),
    /** Image or video frame; null removes the cover. */
    cover: WorkCoverRequestSchema.nullable().optional(),
    /** Video works: the video's library asset; null removes it. */
    video_asset_id: IdSchema.nullable().optional(),
    /**
     * Adopting AI suggestions (QC-046): the succeeded AI job they came from; the
     * write becomes an `ai_accepted` revision instead of `edit`.
     */
    ai_job_id: IdSchema.optional(),
  })
  .refine(
    (v) =>
      v.title !== undefined ||
      v.markdown !== undefined ||
      v.type !== undefined ||
      v.status !== undefined ||
      v.tags !== undefined ||
      v.description !== undefined ||
      v.images !== undefined ||
      v.cover !== undefined ||
      v.video_asset_id !== undefined,
    { message: 'at least one editable field is required' },
  )
  .refine((v) => v.markdown === undefined || v.description === undefined, {
    message: 'send markdown or description, not both',
  });
export type PatchWorkRequest = z.input<typeof PatchWorkRequestSchema>;

export const RevisionListResponseSchema = z.object({ items: z.array(RevisionSchema) });
export type RevisionListResponse = z.infer<typeof RevisionListResponseSchema>;

export const AssetIdParamsSchema = z.object({ id: IdSchema });

/** `GET /api/v1/works/:id/thumbnail` (QC-061); `v` is the card's `version`, for caching. */
export const WorkThumbnailQuerySchema = z.object({
  v: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
});

/** `PUT /api/v1/works/:id/thumbnail-frame` query (QC-061): which frame the body is. */
export const ThumbnailFrameQuerySchema = z.object({
  /**
   * `card_image.version` the frame was captured for. A frame captured before
   * the video or cover changed is refused (409), never stored over the new one.
   */
  version: z.string().regex(/^[0-9a-f]{16}$/),
  /** `card_image.frame_source.path`. */
  source: z.string().min(1).max(1024),
  /** `card_image.frame_source.time_seconds`. */
  time_seconds: z.coerce.number().nonnegative().max(86_400),
});
export type ThumbnailFrameQuery = z.input<typeof ThumbnailFrameQuerySchema>;

export const ThumbnailFrameResponseSchema = z.object({ card_image: WorkCardImageSchema });
export type ThumbnailFrameResponse = z.infer<typeof ThumbnailFrameResponseSchema>;
