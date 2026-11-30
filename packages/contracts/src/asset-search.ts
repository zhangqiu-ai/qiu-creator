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
/** The semantic layer of the index (QC-143): image and video-frame vectors. */
export const AssetSemanticIndexStatusSchema = z.object({
  /** `unavailable`: the model is not downloaded (or not loaded yet). */
  state: z.enum(['unavailable', 'idle', 'indexing']),
  /** Images and videos waiting for their vectors. */
  pending: z.number().int().nonnegative(),
  /** Assets that have vectors from the current model. */
  indexed: z.number().int().nonnegative(),
  /** Images and videos in the library (what can have vectors). */
  total: z.number().int().nonnegative(),
});
export type AssetSemanticIndexStatus = z.infer<typeof AssetSemanticIndexStatusSchema>;

/** Whether this Mac runs on battery: the indexer slows down then (never stops). */
export const PowerSourceSchema = z.enum(['ac', 'battery', 'unknown']);
export type PowerSource = z.infer<typeof PowerSourceSchema>;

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
  /** QC-143: the third layer, 語意. */
  semantic: AssetSemanticIndexStatusSchema,
  /** QC-143: on battery, OCR and vectors run one at a time with pauses (用電池時降速). */
  power: PowerSourceSchema,
});
export type AssetSearchIndexStatus = z.infer<typeof AssetSearchIndexStatusSchema>;

/** `POST /api/v1/assets/search-index/rebuild` (owner): index everything again, in the background. */
export const RebuildAssetSearchIndexRequestSchema = z.object({
  /** Also run text recognition again on every image (slow); otherwise only changed files. */
  ocr: z.boolean().default(false),
});
export type RebuildAssetSearchIndexRequest = z.input<typeof RebuildAssetSearchIndexRequestSchema>;

/**
 * 「語意相近」 (QC-143): assets whose pictures are close to the query (or to
 * another asset), from local image–text vectors. The asset itself is in
 * `asset` (see `assets.ts`).
 */
export const AssetSemanticHitSchema = z.object({
  asset_id: IdSchema,
  /**
   * Cosine similarity of the vectors, clamped to 0–1. For ordering and
   * reference only: it is not a quality score, and its scale depends on the model.
   */
  score: z.number().min(0).max(1),
});
export const AssetSemanticGroupStatusSchema = z.enum(['ready', 'indexing', 'unavailable']);

// ---- The semantic model (QC-143) --------------------------------------------------

/** One file of the model, as listed in the download manifest. */
export const SemanticModelFileSchema = z.object({
  name: z.string(),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/** Where the model files come from (QC-150): the mirror first, Hugging Face when it fails. */
export const SemanticModelSourceIdSchema = z.enum(['mirror', 'official']);
export type SemanticModelSourceId = z.infer<typeof SemanticModelSourceIdSchema>;

export const SemanticModelSourceSchema = z.object({
  id: SemanticModelSourceIdSchema,
  /** `hf-mirror.com`, `Hugging Face`. */
  name: z.string(),
  /** The base URL the files are fetched under. */
  url: z.string(),
});
export type SemanticModelSource = z.infer<typeof SemanticModelSourceSchema>;

/** What the download consent sheet shows (模型、來源、大小、授權、存放). */
export const SemanticModelInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The first source tried (`sources[0].url`). */
  source_url: z.string(),
  /** Every source, in the order they are tried (QC-150). */
  sources: z.array(SemanticModelSourceSchema).min(1),
  license: z.string(),
  license_url: z.string(),
  bytes: z.number().int().positive(),
  files: z.array(SemanticModelFileSchema),
  /** Where it is stored on this Mac. */
  directory: z.string(),
  /** Vector length. */
  dim: z.number().int().positive(),
});
export type SemanticModelInfo = z.infer<typeof SemanticModelInfoSchema>;

/**
 * Why one source failed for one file (QC-150): `unreachable` (no
 * connection), `timeout`, `http_status` (not 200/206), `bad_content_type`
 * (a web page instead of the file), `size_mismatch`, `redirect_rejected`
 * (sent to a host outside the allowed list), `interrupted` (the connection
 * dropped part way), `checksum_mismatch` (the whole file arrived but its
 * sha256 is wrong; the next source is asked for it).
 */
export const SemanticModelAttemptSchema = z.object({
  source: SemanticModelSourceIdSchema,
  file: z.string(),
  code: z.enum([
    'unreachable',
    'timeout',
    'http_status',
    'bad_content_type',
    'size_mismatch',
    'redirect_rejected',
    'interrupted',
    'checksum_mismatch',
  ]),
  message: z.string(),
});
export type SemanticModelAttempt = z.infer<typeof SemanticModelAttemptSchema>;

/**
 * How the download reaches the network (QC-150). Never holds the proxy's
 * address or credentials.
 */
export const SemanticModelNetworkSchema = z.object({
  proxy: z.object({
    /** `system`: the macOS network settings; `environment`: `HTTPS_PROXY`; `direct`: none. */
    mode: z.enum(['direct', 'system', 'environment']),
    /** A system proxy setting the service cannot follow (it connects directly instead). */
    unsupported: z.enum(['pac', 'socks']).nullable(),
  }),
  /** The source of the current or last download; null before the first one. */
  source: SemanticModelSourceIdSchema.nullable(),
  /**
   * Failures in the current or last download, oldest first (at most 10).
   * With `error.code` `download_failed` they say what each source answered.
   */
  attempts: z.array(SemanticModelAttemptSchema),
});
export type SemanticModelNetwork = z.infer<typeof SemanticModelNetworkSchema>;

/**
 * `GET /api/v1/assets/semantic-model`. Downloading is the only time it uses
 * the network, and only when the user starts it in the app.
 */
export const SemanticModelStatusSchema = z.object({
  state: z.enum([
    'not_downloaded',
    'downloading',
    /** Stopped by the user (or by a restart) with part of it on disk: download again to resume. */
    'paused',
    /** Checking the files' sha256. */
    'verifying',
    'ready',
    'failed',
  ]),
  model: SemanticModelInfoSchema,
  bytes_done: z.number().int().nonnegative(),
  bytes_total: z.number().int().positive(),
  /** `download_failed`, `checksum_mismatch`, `load_failed`, … with a message; null otherwise. */
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  /** Whether this build can run the model at all (the runtime is installed). */
  runtime_available: z.boolean(),
  network: SemanticModelNetworkSchema,
});
export type SemanticModelStatus = z.infer<typeof SemanticModelStatusSchema>;
