import { z } from 'zod';
import { AssetRecordSchema } from './assets.js';
import { AssetKindSchema, IdSchema, RevisionSchema, TimestampSchema } from './entities.js';

// ---- Revisions: read one, restore (QC-010) ----------------------------------

export const RevisionParamsSchema = z.object({ id: IdSchema, rid: IdSchema });

/** One historical revision with its full Markdown snapshot. */
export const RevisionDetailSchema = RevisionSchema.extend({
  /** Work title at the time of this revision. */
  title: z.string(),
  markdown: z.string(),
});
export type RevisionDetail = z.infer<typeof RevisionDetailSchema>;

/**
 * Restore an old revision. Requires `base_revision` (the revision the client
 * is looking at as current) or an `If-Match` header; a stale base returns 409.
 * Restoring never rewrites history: it appends a new `restore` revision whose
 * Markdown and title are copied from the chosen one.
 */
export const RestoreRevisionRequestSchema = z.object({
  base_revision: IdSchema.optional(),
});
export type RestoreRevisionRequest = z.input<typeof RestoreRevisionRequestSchema>;

// ---- Markdown media references (QC-010) -------------------------------------

/**
 * How one image/media reference in a work's Markdown resolved:
 * - `resolved`: a local file inside the work (managed: `assets/…`) or its mount; `url` streams it.
 * - `missing`: the path is allowed but no such file exists.
 * - `rejected`: the path escapes the work/mount root, crosses a symlink, or is not allowed.
 * - `unsupported`: the file exists but is not an allowed image/video/audio type (SVG, HTML, …).
 * - `remote`: an `http(s)://` URL; not fetched (use URL import to bring it in).
 * - `inline`: a `data:` URI; nothing to resolve.
 */
export const MediaRefStatusSchema = z.enum([
  'resolved',
  'missing',
  'rejected',
  'unsupported',
  'remote',
  'inline',
]);
export type MediaRefStatus = z.infer<typeof MediaRefStatusSchema>;

export const MediaRefSchema = z.object({
  /** The reference exactly as written in the Markdown (`![](src)` or `<img src>`). */
  src: z.string(),
  status: MediaRefStatusSchema,
  /**
   * Normalized path relative to the work folder (managed) or the mount root
   * (external), for `resolved` / `missing` / `unsupported`. Null otherwise.
   */
  path: z.string().nullable(),
  /** Registered asset for this file (external works are indexed in place, never moved). */
  asset_id: IdSchema.nullable(),
  kind: AssetKindSchema.nullable(),
  mime_type: z.string().nullable(),
  bytes: z.number().int().nonnegative().nullable(),
  /**
   * Short-lived signed URL, relative to the server base URL, usable without an
   * Authorization header (e.g. `<img src>` in the Electron renderer). Supports Range.
   */
  url: z.string().nullable(),
  /**
   * The same picture re-encoded small (`MEDIA_VARIANTS`), signed like `url`:
   * most pictures in a text have no `asset_id` to ask for one with. Null for
   * anything but a resolved image; absent from a server that cannot make them.
   */
  small_url: z.string().nullable().optional(),
  preview_url: z.string().nullable().optional(),
  /**
   * Names this content of the file, whatever its signature, expiry or route:
   * the client's disk cache key. Add `:small` / `:preview` for those pictures.
   */
  cache_key: z.string().nullable().optional(),
});
export type MediaRef = z.infer<typeof MediaRefSchema>;

export const WorkMediaResponseSchema = z.object({
  work_id: IdSchema,
  /** Revision whose Markdown was scanned. */
  revision_id: IdSchema,
  items: z.array(MediaRefSchema),
  /** When the signed URLs in `items` stop working; call again to refresh. */
  expires_at: TimestampSchema,
});
export type WorkMediaResponse = z.infer<typeof WorkMediaResponseSchema>;

// ---- Signed media URLs ------------------------------------------------------

/** Unauthenticated (signature-checked) media routes live under this prefix. */
export const SIGNED_MEDIA_PREFIX = '/media/v1';

/**
 * Smaller WebP copies of an image for slow connections
 * (docs/mobile-relay-plan.md 8.4): `small` for lists, `preview` for pictures
 * in a text and the first look at a large one. Longest edge in pixels, never
 * enlarged. An animated image becomes its first frame.
 */
export const MEDIA_VARIANTS = {
  small: { max_edge: 400, quality: 70 },
  preview: { max_edge: 1600, quality: 75 },
} as const;
export const MediaVariantSchema = z.enum(['small', 'preview']);
export type MediaVariant = z.infer<typeof MediaVariantSchema>;

/** What a signed asset URL opens: the original, the 512 px thumbnail, or a `MEDIA_VARIANTS` copy. */
export const SignedAssetVariantSchema = z.enum([
  'stream',
  'thumbnail',
  ...MediaVariantSchema.options,
]);
export type SignedAssetVariant = z.infer<typeof SignedAssetVariantSchema>;

export const SignedAssetUrlsRequestSchema = z.object({
  asset_ids: z.array(IdSchema).min(1).max(200),
  /** An older server answers 400 to `small` and `preview`. */
  variant: SignedAssetVariantSchema.default('stream'),
});
export type SignedAssetUrlsRequest = z.input<typeof SignedAssetUrlsRequestSchema>;

export const SignedAssetUrlsResponseSchema = z.object({
  items: z.array(
    z.object({
      asset_id: IdSchema,
      url: z.string(),
      /** Names this content in this variant, whatever the signature: the client's disk cache key. */
      cache_key: z.string().optional(),
    }),
  ),
  expires_at: TimestampSchema,
});
export type SignedAssetUrlsResponse = z.infer<typeof SignedAssetUrlsResponseSchema>;

/**
 * Make an asset usable from a managed work's Markdown (QC-039): the service
 * copies the asset's file into the work's own `assets/` folder (an
 * independent copy; same content is not copied twice, a different file never
 * overwrites one with the same name) and links the asset to the work. It
 * never writes the work's Markdown: the editor inserts `![](src)` and saves
 * through the normal revision path.
 */
export const AttachWorkMediaRequestSchema = z.object({ asset_id: IdSchema });
export type AttachWorkMediaRequest = z.input<typeof AttachWorkMediaRequestSchema>;

export const AttachWorkMediaResponseSchema = z.object({
  /** Markdown-relative path to write in `![](src)`, e.g. `assets/kyoto.png`. */
  src: z.string(),
  /** False when the same content was already in the work's `assets/`. */
  copied: z.boolean(),
  asset: AssetRecordSchema,
});
export type AttachWorkMediaResponse = z.infer<typeof AttachWorkMediaResponseSchema>;
