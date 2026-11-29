import { z } from 'zod';
import { IdSchema, TimestampSchema } from './entities.js';

/**
 * 素材庫搜尋 (QC-142, layer one): every asset has searchable text from each
 * of its sources, kept apart so a hit can say where it was found. Indexed
 * locally (SQLite FTS5); searching never calls the network. QC-143 adds a
 * second group, 「語意相近」, to the same response (`semantic`).
 */

/** Where in an asset a search hit was found. */
export const AssetSearchFieldSchema = z.enum([
  /** The name shown in the app, or the original file name. */
  'name',
  /** The file's path in the library or the mounted folder. */
  'path',
  'tags',
  /** The user's note and alt text. */
  'note',
  /** The prompt an AI image was made from (QC-139). */
  'ai_prompt',
  /** An AI image's model, purpose (配圖／封面) and platform. */
  'ai_meta',
  /** The title of a work that uses the asset (`work_id` says which). */
  'work',
  /** EXIF camera (make and model). Never GPS. */
  'camera',
  /** Text found in the picture by on-device recognition (macOS Vision). */
  'ocr',
  /** A video's understanding summary (QC-023). */
  'video_summary',
  /** The text of a Markdown or text file (the first 50,000 characters). */
  'text',
]);
export type AssetSearchField = z.infer<typeof AssetSearchFieldSchema>;

/** A highlighted range in `snippet`: UTF-16 offsets, `end` exclusive. */
export const SnippetRangeSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
});

/** Why an asset matched: the field, a passage of it, and the hits in that passage. */
export const AssetSearchMatchSchema = z.object({
  field: AssetSearchFieldSchema,
  /** At most about 80 characters around the first hit, `…` where cut. */
  snippet: z.string(),
  highlights: z.array(SnippetRangeSchema),
  /** For `work`: the work whose title matched. */
  work_id: IdSchema.optional(),
});
export type AssetSearchMatch = z.infer<typeof AssetSearchMatchSchema>;

/** Text recognition state of one asset (images only). */
export const AssetOcrStatusSchema = z.enum([
  /** Waiting in the queue. */
  'pending',
  'ready',
  /** Not an image. */
  'none',
  /** The recognizer is not installed on this Mac (development builds). */
  'unavailable',
  'failed',
]);
export type AssetOcrStatus = z.infer<typeof AssetOcrStatusSchema>;

/**
 * `GET /api/v1/assets/search-index`, and `index` in a search: how far the
 * background indexer is. Search works throughout; assets still waiting
 * match by name only.
 */
export const AssetSearchIndexStatusSchema = z.object({
  state: z.enum(['idle', 'indexing', 'rebuilding']),
  /** Assets whose text is waiting to be indexed. */
  pending: z.number().int().nonnegative(),
  /** Images waiting for text recognition. */
  ocr_pending: z.number().int().nonnegative(),
  /** Whether on-device text recognition is available on this Mac. */
  ocr_available: z.boolean(),
  indexed: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** When the last full rebuild finished; null if never. */
  rebuilt_at: TimestampSchema.nullable(),
});
export type AssetSearchIndexStatus = z.infer<typeof AssetSearchIndexStatusSchema>;

/** `POST /api/v1/assets/search-index/rebuild` (owner): index everything again, in the background. */
export const RebuildAssetSearchIndexRequestSchema = z.object({
  /** Also run text recognition again on every image (slow); otherwise only changed files. */
  ocr: z.boolean().default(false),
});
export type RebuildAssetSearchIndexRequest = z.input<typeof RebuildAssetSearchIndexRequestSchema>;

/**
 * Reserved for QC-143 (「語意相近」, local embeddings): a second group of
 * results beside the exact matches. Always null until QC-143 ships.
 */
export const AssetSemanticHitSchema = z.object({
  asset_id: IdSchema,
  /** Similarity, 0–1. */
  score: z.number().min(0).max(1),
});
export const AssetSemanticGroupSchema = z.object({
  items: z.array(AssetSemanticHitSchema),
  /** `unavailable`: no model downloaded; `indexing`: vectors are still being built. */
  status: z.enum(['ready', 'indexing', 'unavailable']),
});
export type AssetSemanticGroup = z.infer<typeof AssetSemanticGroupSchema>;
