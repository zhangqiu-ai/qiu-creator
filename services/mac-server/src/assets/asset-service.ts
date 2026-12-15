import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  ASSET_TRASH_RETENTION_DAYS,
  AssetRecordSchema,
  AiImageSourceSchema,
  ListAssetsQuerySchema,
  SimilarAssetsQuerySchema,
  WorkGeneratedImagesQuerySchema,
  type AssetKind,
  type AssetOrigin,
  type AssetRecord,
  type AssetWorkItem,
  type AiImageSource,
  type AssetFacets,
  type AssetSemanticItem,
  type Platform,
  type ListAssetsQuery,
  type SimilarAssetsQuery,
  type SimilarAssetsResponse,
  type WorkGeneratedImagesQuery,
  type ListAssetsResponse,
  type WorkAssetItem,
  type WorkAssetRole,
  type MediaVariant,
} from '@qiu-creator/contracts';
import { sha256Hex, UnsafePathError } from '@qiu-creator/domain';
import { ProjectScope } from '../auth/project-scope.js';
import type { z } from 'zod';
import { AssetSearchIndex, type AssetSearchIndexOptions } from './asset-search-index.js';
import type { SemanticModelStore } from './semantic/model-store.js';
import { SemanticIndex, type SemanticIndexOptions } from './semantic/semantic-index.js';
import type { Db } from '../db/database.js';
import { notFound, ServiceError } from '../errors.js';
import type { ChangeFeed } from '../events/change-feed.js';
import { ContainedPathError, openContainedFile, type ContainedFile } from '../fs/contained-file.js';
import { resolveRealPathInside } from '../fs/safe-path.js';
import { PermanentJobError, type JobQueue, type JobRecord } from '../jobs/job-queue.js';
import type { Layout } from '../layout.js';
import {
  DEFAULT_SIZE_LIMITS,
  detectMedia,
  MediaRejectedError,
  type SizeLimits,
} from '../media/detect.js';
import { probeMedia } from '../media/ffprobe.js';
import { ImageVariants, type VariantFile } from '../media/image-variants.js';
import { renderThumbnail } from '../media/thumbnails.js';

const MIME_BY_EXT: Record<string, { mime: string; kind: AssetKind }> = {
  '.mp4': { mime: 'video/mp4', kind: 'video' },
  '.m4v': { mime: 'video/x-m4v', kind: 'video' },
  '.mov': { mime: 'video/quicktime', kind: 'video' },
  '.webm': { mime: 'video/webm', kind: 'video' },
  '.jpg': { mime: 'image/jpeg', kind: 'image' },
  '.jpeg': { mime: 'image/jpeg', kind: 'image' },
  '.png': { mime: 'image/png', kind: 'image' },
  '.gif': { mime: 'image/gif', kind: 'image' },
  '.webp': { mime: 'image/webp', kind: 'image' },
  '.heic': { mime: 'image/heic', kind: 'image' },
  '.mp3': { mime: 'audio/mpeg', kind: 'audio' },
  '.m4a': { mime: 'audio/mp4', kind: 'audio' },
  '.wav': { mime: 'audio/wav', kind: 'audio' },
  '.md': { mime: 'text/markdown; charset=utf-8', kind: 'markdown' },
};

/** Extension-based guess. Only for the M0 dev helper; uploads are identified by content. */
export function guessMedia(fileName: string): { mime: string; kind: AssetKind } {
  return (
    MIME_BY_EXT[path.extname(fileName).toLowerCase()] ?? {
      mime: 'application/octet-stream',
      kind: 'other',
    }
  );
}

/** An opened file ready to stream. `open` consumes the descriptor; call `close` if not streaming. */
export interface StreamTarget {
  size: number;
  mimeType: string;
  /** Strong validator of exactly these bytes, for resumed downloads. */
  etag: string;
  open: (start: number, end: number) => Readable;
  close: () => void;
}

/**
 * Changes with any write to the file or its replacement by another one, also
 * when size and modification time are kept. Taken from the open descriptor, so
 * it describes what is sent; hashing the content would read a whole video for
 * every 1 MB chunk.
 */
function fileEtag(fd: number): string {
  const { dev, ino, size, mtimeNs, ctimeNs } = fs.fstatSync(fd, { bigint: true });
  return `"${sha256Hex([dev, ino, size, mtimeNs, ctimeNs].join(':')).slice(0, 32)}"`;
}

/** Stream target over an already-open descriptor (closed when the stream ends). */
export function fdStreamTarget(fd: number, size: number, mimeType: string): StreamTarget {
  let closed = false;
  return {
    size,
    mimeType,
    etag: fileEtag(fd),
    open: (start, end) => {
      closed = true;
      return fs.createReadStream('', { fd, start, end, autoClose: true });
    },
    close: () => {
      if (!closed) {
        closed = true;
        fs.closeSync(fd);
      }
    },
  };
}

/** What `registerExternal` needs to know about a file it indexes in place. */
export interface ExternalFileInfo {
  mountId: string;
  /** Path relative to the mount root, `/`-separated. */
  rel: string;
  kind: AssetKind;
  mime: string;
  bytes: number;
  mtimeMs: number;
  /** Computes the sha256 only when the indexed copy is stale. */
  sha256: () => Promise<string>;
}

export interface AssetRow {
  id: string;
  kind: string;
  path: string;
  sha256: string;
  mime_type: string;
  bytes: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  origin: string;
  created_at: string;
  original_name: string | null;
  codec: string | null;
  metadata_status: string;
  thumbnail_status: string;
  updated_at: string | null;
  mount_id: string | null;
  file_mtime_ms: number | null;
  display_name: string | null;
  tags: string;
  alt_text: string | null;
  note: string | null;
  revision: number;
  deleted_at: string | null;
  removal: string | null;
  taken_at: string | null;
  camera: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** 語意相近 candidates checked against the filters per SQL query (QC-143). */
const SEMANTIC_BATCH = 400;

/**
 * A time filter's bound (QC-142). A date is a day on this Mac: `start` is its
 * first moment, `end` the next day's. `utc` columns (created_at) hold UTC
 * timestamps; EXIF times are the camera's wall clock, compared as written.
 */
export function timeBound(value: string, side: 'start' | 'end', utc: boolean): string {
  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (isDate) {
    const [y, m, d] = value.split('-').map(Number);
    const day = new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + (side === 'end' ? 1 : 0));
    if (utc) return day.toISOString();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${String(day.getFullYear())}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}T00:00:00`;
  }
  return utc ? new Date(value).toISOString() : value.slice(0, 19);
}

/** When a trashed asset is purged automatically. */
export function purgeAt(deletedAt: string): string {
  return new Date(Date.parse(deletedAt) + ASSET_TRASH_RETENTION_DAYS * DAY_MS).toISOString();
}

function parseTags(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

interface AiSourceRow {
  asset_id: string;
  job_id: string;
  candidate_index: number;
  work_id: string | null;
  provider: string;
  model: string;
  prompt: string;
  purpose: 'image' | 'cover';
  platform: string | null;
  aspect_ratio: string;
  generated_at: string;
}

function aiSourceOf(r: AiSourceRow): AiImageSource {
  return AiImageSourceSchema.parse({
    job_id: r.job_id,
    candidate_index: r.candidate_index,
    work_id: r.work_id,
    provider: r.provider,
    model: r.model,
    prompt: r.prompt,
    purpose: r.purpose,
    platform: r.platform,
    aspect_ratio: r.aspect_ratio,
    generated_at: r.generated_at,
  });
}

export function toRecord(row: AssetRow): AssetRecord {
  return AssetRecordSchema.parse({
    ...row,
    updated_at: row.updated_at ?? row.created_at,
    tags: parseTags(row.tags),
    purge_at: row.deleted_at === null ? null : purgeAt(row.deleted_at),
  });
}

/**
 * Assets used by the live works of one project (QC-062), bound twice to the
 * project id: work links, and the asset ids remembered for front-matter paths.
 */
export const PROJECT_ASSETS_SQL = `
  SELECT wa.asset_id FROM work_assets wa
    JOIN work_projects wp ON wp.work_id = wa.work_id
    JOIN works w ON w.id = wa.work_id
    WHERE wp.project_id = ? AND w.deleted_at IS NULL
  UNION
  SELECT j.value FROM works w
    JOIN work_projects wp ON wp.work_id = w.id, json_each(w.media_index) j
    WHERE wp.project_id = ? AND w.deleted_at IS NULL`;

/** Active (not in 最近刪除) assets that some work or platform variant uses. */
export const REFERENCED_SQL = `(
  EXISTS (SELECT 1 FROM work_assets wa WHERE wa.asset_id = assets.id)
  OR EXISTS (SELECT 1 FROM platform_variants pv
             WHERE pv.deleted_at IS NULL
               AND (${variantCoverSql('assets.id')} OR ${variantImageSql('assets.id')}))
)`;

/**
 * A variant uses an asset as cover (QC-084): its cover override once the row
 * has overrides, else (not yet migrated, see VariantService) its old cover.
 */
export function variantCoverSql(asset: string): string {
  return `(CASE WHEN pv.overrides_ready = 1
     THEN json_extract(pv.cover_override, '$.asset_id') = ${asset}
     ELSE pv.cover_asset_id = ${asset} END)`;
}

/** A variant shows an asset among its images: the override order, or the old list before migration. */
export function variantImageSql(asset: string): string {
  return `(CASE WHEN pv.overrides_ready = 1
     THEN EXISTS (SELECT 1 FROM json_each(pv.image_order_override, '$.order') j WHERE j.value = ${asset})
     ELSE EXISTS (SELECT 1 FROM json_each(pv.image_asset_ids) j WHERE j.value = ${asset}) END)`;
}

/** Make an uploaded name safe for Finder while keeping it recognizable; the extension comes from the content. */
export function storedFileName(originalName: string, ext: string): string {
  const base = path
    .basename(originalName.replaceAll('\\', '/'))
    .replace(/\.[^.]*$/, '')
    // Replace control characters and path separators.
    .split('')
    .map((ch) => (ch.charCodeAt(0) < 32 || '/\\:\u007f'.includes(ch) ? '_' : ch))
    .join('')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120);
  return `${base === '' ? 'asset' : base}.${ext}`;
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

export interface AssetServiceOptions {
  limits?: SizeLimits;
  /** Resolved ffprobe binary, or null when unavailable (metadata then degrades to `unavailable`). */
  ffprobe?: string | null;
  /** QC-142 search index: on-device OCR (null: images are indexed without their text). */
  search?: AssetSearchIndexOptions;
  /** QC-143 semantic search: the model store and the indexer's settings; absent: no semantic search. */
  semantic?: {
    model: SemanticModelStore;
    textThreshold: number;
    textMargin?: number;
  } & SemanticIndexOptions;
}

export interface IngestResult {
  asset: AssetRecord;
  deduplicated: boolean;
}

export class AssetService {
  readonly limits: SizeLimits;
  /** QC-089: hides works outside an agent token's projects. */
  /** Smaller copies for phones, of assets and of the files in a work's folder. */
  readonly variants: ImageVariants;
  private readonly scope: ProjectScope;
  private readonly ffprobe: string | null;
  /** QC-142: the searchable text of every asset, kept up to date in the background. */
  readonly search: AssetSearchIndex;
  /** QC-143: image and video-frame vectors; null when the service runs without semantic search. */
  readonly semantic: SemanticIndex | null;
  private readonly semanticThreshold: number;
  private readonly semanticMargin: number;

  constructor(
    private readonly db: Db,
    private readonly layout: Layout,
    private readonly feed?: ChangeFeed,
    private readonly jobs?: JobQueue,
    options: AssetServiceOptions = {},
  ) {
    this.limits = options.limits ?? DEFAULT_SIZE_LIMITS;
    this.variants = new ImageVariants(layout);
    this.scope = new ProjectScope(db);
    this.ffprobe = options.ffprobe ?? null;
    const sem = options.semantic;
    this.semantic =
      sem === undefined
        ? null
        : new SemanticIndex(db, sem.model, (asset) => this.assetSourcePath(asset), sem);
    this.semanticThreshold = sem?.textThreshold ?? 0;
    this.semanticMargin = sem?.textMargin ?? Number.POSITIVE_INFINITY;
    this.search = new AssetSearchIndex(db, (asset) => this.assetSourcePath(asset), feed, {
      ...options.search,
      ...(this.semantic === null ? {} : { semantic: this.semantic }),
      ...(sem === undefined ? {} : { power: sem.power }),
    });
    jobs?.register('asset.thumbnail', (job) => this.runThumbnailJob(job));
    jobs?.register('asset.probe', (job) => this.runProbeJob(job));
  }

  /**
   * Validate and store a fully received upload. `tempFile` is consumed: it is
   * moved into the library on success and deleted on rejection or duplicate.
   * Identical content (same sha256) returns the existing asset.
   */
  async ingest(
    tempFile: string,
    originalName: string,
    origin: AssetOrigin = 'upload',
  ): Promise<IngestResult> {
    let media;
    let sha;
    try {
      media = await detectMedia(tempFile, originalName, this.limits);
      sha = await sha256File(tempFile);
    } catch (err) {
      fs.rmSync(tempFile, { force: true });
      if (err instanceof MediaRejectedError) {
        throw new ServiceError(
          err.reason === 'payload_too_large' ? 413 : 415,
          err.reason,
          err.message,
        );
      }
      throw err;
    }

    // Synchronous from here on: the duplicate check and the insert cannot interleave.
    const existing = this.db
      .prepare<[string], AssetRow>(
        // External files can vanish with their folder; uploads only dedupe against managed copies.
        'SELECT * FROM assets WHERE sha256 = ? AND mount_id IS NULL ORDER BY created_at LIMIT 1',
      )
      .get(sha);
    if (existing) {
      fs.rmSync(tempFile, { force: true });
      if (existing.deleted_at !== null) {
        // Uploading the same content again brings it back from 最近刪除 (QC-037).
        this.db.transaction(() => {
          this.db
            .prepare(
              'UPDATE assets SET deleted_at = NULL, removal = NULL, updated_at = ? WHERE id = ?',
            )
            .run(new Date().toISOString(), existing.id);
          this.feed?.record('asset', existing.id, 'asset.restored', { reason: 'reuploaded' });
        })();
        return { asset: this.get(existing.id), deduplicated: true };
      }
      return { asset: this.get(existing.id), deduplicated: true };
    }

    const id = randomUUID();
    const rel = this.layout.libraryAssetRel(id, storedFileName(originalName, media.ext));
    const abs = this.layout.abs(rel);
    const bytes = fs.statSync(tempFile).size;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.renameSync(tempFile, abs);
    const now = new Date().toISOString();
    const wantsThumb = media.kind === 'image';
    const wantsProbe = media.kind === 'video' || media.kind === 'audio';
    try {
      this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO assets (id, kind, path, sha256, mime_type, bytes, duration, width, height, origin,
               created_at, original_name, codec, metadata_status, thumbnail_status, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, NULL, ?, ?, ?)`,
          )
          .run(
            id,
            media.kind,
            rel,
            sha,
            media.mime,
            bytes,
            origin,
            now,
            originalName,
            wantsProbe ? 'pending' : 'none',
            wantsThumb ? 'pending' : 'none',
            now,
          );
        this.feed?.record('asset', id, 'asset.created', { kind: media.kind });
        if (wantsThumb) this.jobs?.enqueue('asset.thumbnail', id);
        if (wantsProbe) this.jobs?.enqueue('asset.probe', id);
      })();
    } catch (err) {
      fs.rmSync(path.dirname(abs), { recursive: true, force: true });
      throw err;
    }
    return { asset: this.get(id), deduplicated: false };
  }

  get(id: string): AssetRecord {
    const row = this.db.prepare<[string], AssetRow>('SELECT * FROM assets WHERE id = ?').get(id);
    if (!row) throw notFound('asset');
    return this.withAiSources([toRecord(row)])[0] ?? toRecord(row);
  }

  /** QC-139: where AI-made images came from (`ai_source`, null for the rest). */
  withAiSources(records: AssetRecord[]): AssetRecord[] {
    if (records.length === 0) return records;
    const rows = this.db
      .prepare<[string], AiSourceRow>(
        'SELECT * FROM asset_ai_sources WHERE asset_id IN (SELECT value FROM json_each(?))',
      )
      .all(JSON.stringify(records.map((r) => r.id)));
    const by = new Map(rows.map((r) => [r.asset_id, aiSourceOf(r)]));
    return records.map((r) => ({ ...r, ai_source: by.get(r.id) ?? null }));
  }

  /** QC-139: images AI made for a work, newest first. */
  generatedFor(workId: string, query: WorkGeneratedImagesQuery = {}): AssetRecord[] {
    const q = WorkGeneratedImagesQuerySchema.parse(query);
    if (
      this.db.prepare<[string], { id: string }>('SELECT id FROM works WHERE id = ?').get(workId) ===
      undefined
    ) {
      throw notFound('work');
    }
    const where = ['s.work_id = ?'];
    const params: (string | number)[] = [workId];
    if (q.scope === 'active') where.push('a.deleted_at IS NULL');
    if (q.scope === 'trash') where.push('a.deleted_at IS NOT NULL');
    if (q.purpose !== undefined) {
      where.push('s.purpose = ?');
      params.push(q.purpose);
    }
    if (q.platform !== undefined) {
      where.push('s.platform = ?');
      params.push(q.platform);
    }
    const rows = this.db
      .prepare<(string | number)[], AssetRow>(
        `SELECT a.* FROM asset_ai_sources s JOIN assets a ON a.id = s.asset_id
         WHERE ${where.join(' AND ')}
         ORDER BY s.generated_at DESC, s.candidate_index LIMIT ?`,
      )
      .all(...params, q.limit);
    return this.withAiSources(rows.map(toRecord));
  }

  /**
   * QC-139: record where an AI image came from. The first source wins when
   * the same picture (by content) was made again.
   */
  recordAiSource(assetId: string, source: AiImageSource): void {
    this.db
      .prepare(
        `INSERT INTO asset_ai_sources (asset_id, job_id, candidate_index, work_id, provider, model,
           prompt, purpose, platform, aspect_ratio, generated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (asset_id) DO NOTHING`,
      )
      .run(
        assetId,
        source.job_id,
        source.candidate_index,
        source.work_id,
        source.provider,
        source.model,
        source.prompt,
        source.purpose,
        source.platform,
        source.aspect_ratio,
        source.generated_at,
      );
  }

  /** QC-139: the asset an AI job's image became (also when deduplicated into an older one). */
  aiCandidateAsset(jobId: string, index: number): string | null {
    const row = this.db
      .prepare<[string, number], { asset_id: string }>(
        `SELECT asset_id FROM asset_ai_candidates WHERE job_id = ? AND candidate_index = ?`,
      )
      .get(jobId, index);
    return row?.asset_id ?? null;
  }

  /** QC-139: remember which asset a job's image became. */
  linkAiCandidate(jobId: string, index: number, assetId: string): void {
    this.db
      .prepare(
        `INSERT INTO asset_ai_candidates (job_id, candidate_index, asset_id) VALUES (?, ?, ?)
         ON CONFLICT (job_id, candidate_index) DO UPDATE SET asset_id = excluded.asset_id`,
      )
      .run(jobId, index, assetId);
  }

  list(query: ListAssetsQuery = {}): ListAssetsResponse {
    const q = ListAssetsQuerySchema.parse(query);
    const { where, params } = this.filterSql(q);
    // QC-142: the search index (name, tags, note, AI prompt, works, camera, OCR, video, text).
    const search = q.q === undefined ? null : this.search.searchSql(q.q);
    if (search !== null) {
      where.push(search.where);
      params.push(...search.params);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const byRelevance = search !== null && (q.sort ?? 'relevance') === 'relevance';
    const order = [
      ...(q.scope === 'trash' ? ['deleted_at DESC'] : []),
      ...(byRelevance ? [search.rank] : []),
      'created_at DESC',
      'id',
    ].join(', ');
    // QC-142: with a search, the total comes with the page (the match runs once, not twice).
    const rows = this.db
      .prepare<(string | number)[], AssetRow & { total_count?: number }>(
        `SELECT *${search === null ? '' : ', count(*) OVER () AS total_count'} FROM assets ${whereSql}
         ORDER BY ${order} LIMIT ? OFFSET ?`,
      )
      .all(...params, ...(byRelevance ? search.rankParams : []), q.limit, q.offset);
    const countRow = (): number =>
      this.db
        .prepare<(string | number)[], { n: number }>(`SELECT count(*) AS n FROM assets ${whereSql}`)
        .get(...params)?.n ?? 0;
    const total =
      search !== null && rows[0] !== undefined ? (rows[0].total_count ?? 0) : countRow();
    const items = this.withAiSources(rows.map(toRecord));
    const facets = q.facets === 'true' ? { facets: this.facetsOf(q) } : {};
    if (search === null || q.q === undefined) {
      return { items, total, limit: q.limit, offset: q.offset, ...facets };
    }
    const matches = this.search.matches(items, q.q);
    return {
      items: items.map((item) => ({ ...item, matches: matches.get(item.id) ?? [] })),
      total,
      limit: q.limit,
      offset: q.offset,
      index: this.search.status(),
      ...facets,
      semantic: null,
    };
  }

  /**
   * Facet counts (QC-142 前端): one query for the assets matching every
   * non-facet filter, then each group counted in JS against all the other
   * groups' filters but not its own.
   */
  private facetsOf(q: z.output<typeof ListAssetsQuerySchema>): AssetFacets {
    const { where, params } = this.filterSql(q, { facets: true });
    const search = q.q === undefined ? null : this.search.searchSql(q.q);
    if (search !== null) {
      where.push(search.where);
      params.push(...search.params);
    }
    const rows = this.db
      .prepare<
        (string | number)[],
        {
          model: string | null;
          purpose: 'image' | 'cover' | null;
          platform: Platform | null;
          ocr: number;
          note: number;
          tags: number;
        }
      >(
        `SELECT ai.model, ai.purpose, ai.platform,
                EXISTS (SELECT 1 FROM asset_search x WHERE x.asset_id = assets.id
                        AND x.ocr_status = 'ready' AND x.ocr <> '') AS ocr,
                (coalesce(assets.note, '') <> '' OR coalesce(assets.alt_text, '') <> '') AS note,
                (json_array_length(assets.tags) > 0) AS tags
         FROM assets LEFT JOIN asset_ai_sources ai ON ai.asset_id = assets.id
         ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}`,
      )
      .all(...params);
    type Row = (typeof rows)[number];
    const flag = (want: 'true' | 'false' | undefined, value: boolean) =>
      want === undefined || (want === 'true') === value;
    const groups = {
      ai_generated: (r: Row) => flag(q.ai_generated, r.model !== null),
      ai_model: (r: Row) => q.ai_model === undefined || r.model === q.ai_model,
      ai_purpose: (r: Row) => q.ai_purpose === undefined || r.purpose === q.ai_purpose,
      ai_platform: (r: Row) => q.ai_platform === undefined || r.platform === q.ai_platform,
      has_ocr: (r: Row) => flag(q.has_ocr, r.ocr === 1),
      has_note: (r: Row) => flag(q.has_note, r.note === 1),
      has_tags: (r: Row) => flag(q.has_tags, r.tags === 1),
    };
    const names = Object.keys(groups) as (keyof typeof groups)[];
    const others = (r: Row, own: keyof typeof groups) =>
      names.every((g) => g === own || groups[g](r));
    const tally = <V extends string>(own: keyof typeof groups, pick: (r: Row) => V | null) => {
      const counts = new Map<V, number>();
      for (const r of rows) {
        const v = pick(r);
        if (v !== null && others(r, own)) counts.set(v, (counts.get(v) ?? 0) + 1);
      }
      return [...counts]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1));
    };
    const count = (own: keyof typeof groups, test: (r: Row) => boolean) =>
      rows.filter((r) => test(r) && others(r, own)).length;
    return {
      ai_generated: count('ai_generated', (r) => r.model !== null),
      ai_model: tally('ai_model', (r) => r.model),
      ai_purpose: tally('ai_purpose', (r) => r.purpose),
      ai_platform: tally('ai_platform', (r) => r.platform),
      has_ocr: count('has_ocr', (r) => r.ocr === 1),
      has_note: count('has_note', (r) => r.note === 1),
      has_tags: count('has_tags', (r) => r.tags === 1),
    };
  }

  /**
   * The list with 「語意相近」 (QC-143): with `q`, assets the text did not
   * match whose pictures are close to it, best first, with the same filters.
   * Never 回收站.
   */
  async searchList(query: ListAssetsQuery = {}): Promise<ListAssetsResponse> {
    const q = ListAssetsQuerySchema.parse(query);
    const res = this.list(q);
    if (q.q === undefined || this.semantic === null) return res;
    const status = this.semantic.groupStatus();
    if (q.scope === 'trash' || q.semantic_limit === 0 || status === 'unavailable') {
      return { ...res, semantic: { items: [], status } };
    }
    const hits = await this.semantic.nearText(q.q);
    if (hits === null) return { ...res, semantic: { items: [], status: 'unavailable' } };
    // An absolute floor, and nothing far below the query's best match.
    const floor = Math.max(this.semanticThreshold, (hits[0]?.score ?? 0) - this.semanticMargin);
    const near = hits.filter((h) => h.score >= floor);
    // Same filters, and not what the text already matched.
    const { where, params } = this.filterSql(q);
    const search = this.search.searchSql(q.q);
    if (search !== null) {
      where.push(`NOT ${search.where}`);
      params.push(...search.params);
    }
    const items = this.semanticItems(near, where, params, q.semantic_limit);
    return { ...res, semantic: { items, status } };
  }

  /** One asset with its recognized text (`GET /assets/:id`). */
  getWithOcr(id: string): AssetRecord {
    return { ...this.get(id), ...this.search.ocrOf(id) };
  }

  /** 重新辨識 (QC-142 前端): recognize one picture's text again. */
  recognizeAgain(id: string): AssetRecord {
    const asset = this.get(id);
    this.search.recognizeAgain(id, asset.kind);
    return { ...asset, ...this.search.ocrOf(id) };
  }

  /** 找相似 (QC-143): assets whose pictures are closest to this one's. */
  async similar(assetId: string, query: SimilarAssetsQuery = {}): Promise<SimilarAssetsResponse> {
    const q = SimilarAssetsQuerySchema.parse(query);
    this.get(assetId);
    if (this.semantic === null) return { asset_id: assetId, items: [], status: 'unavailable' };
    const status = this.semantic.groupStatus();
    const hits = await this.semantic.nearAsset(assetId);
    if (hits === null) return { asset_id: assetId, items: [], status: 'unavailable' };
    const { where, params } = this.filterSql(ListAssetsQuerySchema.parse({ ...q, limit: 1 }));
    const items = this.semanticItems(hits, where, params, q.limit);
    return {
      asset_id: assetId,
      items,
      // No vectors for this asset yet: say the index is still working.
      status: hits.length === 0 && !this.semantic.hasVectors(assetId) ? 'indexing' : status,
    };
  }

  /**
   * Filter nearest-first hits with SQL, a batch at a time, until `limit` are
   * found or the hits run out (a narrow filter still finds its matches).
   */
  private semanticItems(
    hits: { id: string; score: number }[],
    where: string[],
    params: (string | number)[],
    limit: number,
  ): AssetSemanticItem[] {
    const out: AssetSemanticItem[] = [];
    if (limit === 0) return out;
    const select = this.db.prepare<(string | number)[], AssetRow>(
      `SELECT * FROM assets WHERE id IN (SELECT value FROM json_each(?))
       ${where.length > 0 ? `AND ${where.join(' AND ')}` : ''}`,
    );
    for (let at = 0; at < hits.length && out.length < limit; at += SEMANTIC_BATCH) {
      const batch = hits.slice(at, at + SEMANTIC_BATCH);
      const rows = select.all(JSON.stringify(batch.map((h) => h.id)), ...params);
      const byId = new Map(this.withAiSources(rows.map(toRecord)).map((r) => [r.id, r]));
      for (const h of batch) {
        const asset = byId.get(h.id);
        if (asset === undefined) continue;
        out.push({ asset_id: h.id, score: Math.round(h.score * 10_000) / 10_000, asset });
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  /** Every list filter except `q`, as SQL to AND (the outer table is `assets`). */
  private filterSql(
    q: z.output<typeof ListAssetsQuerySchema>,
    options: { facets?: boolean } = {},
  ): {
    where: string[];
    params: (string | number)[];
  } {
    // Facet groups are counted in JS (facetsOf); leave them out of the SQL then.
    if (options.facets === true) {
      q = {
        ...q,
        ai_generated: undefined,
        ai_model: undefined,
        ai_purpose: undefined,
        ai_platform: undefined,
        has_ocr: undefined,
        has_note: undefined,
        has_tags: undefined,
      };
    }
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (q.scope === 'trash') where.push('deleted_at IS NOT NULL');
    else where.push('deleted_at IS NULL');
    if (q.scope === 'unreferenced') where.push(`NOT ${REFERENCED_SQL}`);
    if (q.project_id !== undefined) {
      // QC-062: assets the project's live works use — linked, or named in their front matter.
      const project = this.db
        .prepare<[string], { deleted_at: string | null }>(
          'SELECT deleted_at FROM projects WHERE id = ?',
        )
        .get(q.project_id);
      if (project === undefined || project.deleted_at !== null) {
        throw new ServiceError(404, 'not_found', 'project not found', { project_id: q.project_id });
      }
      where.push(`id IN (${PROJECT_ASSETS_SQL})`);
      params.push(q.project_id, q.project_id);
    }
    if (q.tag !== undefined) {
      where.push('EXISTS (SELECT 1 FROM json_each(assets.tags) t WHERE t.value = ?)');
      params.push(q.tag);
    }
    if (q.kind) {
      where.push('kind = ?');
      params.push(q.kind);
    }
    if (q.ai_generated !== undefined) {
      where.push(
        `${q.ai_generated === 'true' ? '' : 'NOT '}EXISTS (SELECT 1 FROM asset_ai_sources s WHERE s.asset_id = assets.id)`,
      );
    }
    // QC-142 前端: finer AI filters and 更多篩選.
    const ai: string[] = [];
    if (q.ai_model !== undefined) {
      ai.push('s.model = ?');
      params.push(q.ai_model);
    }
    if (q.ai_purpose !== undefined) {
      ai.push('s.purpose = ?');
      params.push(q.ai_purpose);
    }
    if (q.ai_platform !== undefined) {
      ai.push('s.platform = ?');
      params.push(q.ai_platform);
    }
    if (ai.length > 0) {
      where.push(
        `EXISTS (SELECT 1 FROM asset_ai_sources s WHERE s.asset_id = assets.id AND ${ai.join(' AND ')})`,
      );
    }
    const has = (flag: 'true' | 'false' | undefined, sql: string) => {
      if (flag !== undefined) where.push(flag === 'true' ? sql : `NOT ${sql}`);
    };
    has(
      q.has_ocr,
      "EXISTS (SELECT 1 FROM asset_search x WHERE x.asset_id = assets.id AND x.ocr_status = 'ready' AND x.ocr <> '')",
    );
    has(q.has_note, "(coalesce(assets.note, '') <> '' OR coalesce(assets.alt_text, '') <> '')");
    has(q.has_tags, 'json_array_length(assets.tags) > 0');
    // QC-142 filters.
    if (q.referenced !== undefined)
      where.push(`${q.referenced === 'true' ? '' : 'NOT '}${REFERENCED_SQL}`);
    const range = (
      column: string,
      from: string | undefined,
      to: string | undefined,
      utc: boolean,
    ) => {
      if (from !== undefined) {
        where.push(`${column} >= ?`);
        params.push(timeBound(from, 'start', utc));
      }
      if (to !== undefined) {
        where.push(`${column} < ?`);
        params.push(timeBound(to, 'end', utc));
      }
    };
    range('created_at', q.created_from, q.created_to, true);
    range('taken_at', q.taken_from, q.taken_to, false);
    return { where, params };
  }

  // ---- Work ↔ asset links -------------------------------------------------

  /**
   * Works that use an asset, most recently updated first (one row per role).
   * Works in 最近刪除 are left out (QC-053); `references` lists them apart.
   */
  assetWorks(assetId: string): AssetWorkItem[] {
    this.get(assetId);
    return this.db
      .prepare<[string], AssetWorkItem>(
        `SELECT w.id AS work_id, w.title, wa.role, wa.position, w.updated_at
         FROM work_assets wa JOIN works w ON w.id = wa.work_id
         WHERE wa.asset_id = ? AND w.deleted_at IS NULL
         ORDER BY w.updated_at DESC, w.id, wa.role`,
      )
      .all(assetId)
      .filter((w) => this.scope.allowsWork(w.work_id));
  }

  workAssets(workId: string): WorkAssetItem[] {
    this.requireWork(workId);
    const rows = this.db
      .prepare<[string], AssetRow & { link_role: string; link_position: number }>(
        `SELECT a.*, wa.role AS link_role, wa.position AS link_position
         FROM work_assets wa JOIN assets a ON a.id = wa.asset_id
         WHERE wa.work_id = ? AND a.deleted_at IS NULL ORDER BY wa.role, wa.position`,
      )
      .all(workId);
    // toRecord parses the row: the link columns are dropped.
    const records = this.withAiSources(rows.map((row) => toRecord(row)));
    return rows.map((row, i) => ({
      role: row.link_role as WorkAssetRole,
      position: row.link_position,
      asset: records[i] ?? toRecord(row),
    }));
  }

  /** Link an asset to a work under a role. Re-linking an existing pair moves it to `position`. */
  link(workId: string, assetId: string, role: WorkAssetRole, position?: number): WorkAssetItem[] {
    this.requireWork(workId);
    if (this.get(assetId).deleted_at != null) {
      throw new ServiceError(409, 'asset_in_trash', 'the asset is in 最近刪除; restore it first');
    }
    this.db.transaction(() => {
      const order = this.roleOrder(workId, role).filter((id) => id !== assetId);
      const at = position === undefined ? order.length : Math.min(position, order.length);
      order.splice(at, 0, assetId);
      this.db
        .prepare(
          'INSERT OR IGNORE INTO work_assets (work_id, asset_id, role, position) VALUES (?, ?, ?, 0)',
        )
        .run(workId, assetId, role);
      this.writeOrder(workId, role, order);
      this.feed?.record('work', workId, 'work.assets_changed', {
        role,
        asset_id: assetId,
        change: 'linked',
      });
    })();
    return this.workAssets(workId);
  }

  unlink(workId: string, assetId: string, role: WorkAssetRole): WorkAssetItem[] {
    this.requireWork(workId);
    this.db.transaction(() => {
      const removed = this.db
        .prepare('DELETE FROM work_assets WHERE work_id = ? AND asset_id = ? AND role = ?')
        .run(workId, assetId, role);
      if (removed.changes === 0) throw notFound('work asset link');
      this.writeOrder(workId, role, this.roleOrder(workId, role));
      this.feed?.record('work', workId, 'work.assets_changed', {
        role,
        asset_id: assetId,
        change: 'unlinked',
      });
    })();
    return this.workAssets(workId);
  }

  /** Replace the order of one role. `assetIds` must be exactly the assets linked under that role. */
  reorder(workId: string, role: WorkAssetRole, assetIds: string[]): WorkAssetItem[] {
    this.requireWork(workId);
    this.db.transaction(() => {
      const current = this.roleOrder(workId, role);
      const same =
        current.length === assetIds.length &&
        new Set(assetIds).size === assetIds.length &&
        assetIds.every((id) => current.includes(id));
      if (!same) {
        throw new ServiceError(
          400,
          'validation_error',
          'asset_ids must list every asset linked with this role exactly once',
          {
            current: current,
          },
        );
      }
      this.writeOrder(workId, role, assetIds);
      this.feed?.record('work', workId, 'work.assets_changed', { role, change: 'reordered' });
    })();
    return this.workAssets(workId);
  }

  hasLink(workId: string, assetId: string, role: WorkAssetRole): boolean {
    return this.roleOrder(workId, role).includes(assetId);
  }

  /**
   * QC-102: record the links of one role of an image or video work after its
   * front matter was written. `current` (in order) is what the work shows for
   * the role. `single` roles (cover, video) hold only that; for `body`, links
   * the front matter does not name are kept, after the others.
   */
  syncRole(
    workId: string,
    role: WorkAssetRole,
    current: readonly string[],
    options: { single: boolean; assetId?: string; change: 'linked' | 'reordered' },
  ): void {
    this.requireWork(workId);
    this.db.transaction(() => {
      const others = this.roleOrder(workId, role).filter((id) => !current.includes(id));
      if (options.single) {
        const drop = this.db.prepare(
          'DELETE FROM work_assets WHERE work_id = ? AND asset_id = ? AND role = ?',
        );
        for (const id of others) drop.run(workId, id, role);
      }
      const add = this.db.prepare(
        'INSERT OR IGNORE INTO work_assets (work_id, asset_id, role, position) VALUES (?, ?, ?, 0)',
      );
      for (const id of current) add.run(workId, id, role);
      this.writeOrder(workId, role, options.single ? [...current] : [...current, ...others]);
      this.feed?.record('work', workId, 'work.assets_changed', {
        role,
        ...(options.assetId === undefined ? {} : { asset_id: options.assetId }),
        change: options.change,
      });
    })();
  }

  private roleOrder(workId: string, role: WorkAssetRole): string[] {
    return this.db
      .prepare<[string, string], { asset_id: string }>(
        // Links to assets in 最近刪除 keep their row (restore brings them back) but are not ordered here.
        `SELECT wa.asset_id FROM work_assets wa JOIN assets a ON a.id = wa.asset_id
         WHERE wa.work_id = ? AND wa.role = ? AND a.deleted_at IS NULL
         ORDER BY wa.position, wa.asset_id`,
      )
      .all(workId, role)
      .map((r) => r.asset_id);
  }

  private writeOrder(workId: string, role: WorkAssetRole, order: string[]): void {
    const stmt = this.db.prepare(
      'UPDATE work_assets SET position = ? WHERE work_id = ? AND asset_id = ? AND role = ?',
    );
    order.forEach((assetId, index) => stmt.run(index, workId, assetId, role));
  }

  private requireWork(workId: string): void {
    const work = this.db
      .prepare<[string], { id: string }>('SELECT id FROM works WHERE id = ?')
      .get(workId);
    if (!work) throw notFound('work');
  }

  // ---- Files, thumbnails, metadata ------------------------------------------

  /**
   * Copy a local file into a managed work's `assets/` folder and index it.
   * M0 dev helper (scripts/register-asset.ts); uploads go through `ingest`.
   */
  registerFromFile(
    workId: string,
    sourceFile: string,
    options: { origin?: AssetOrigin; role?: WorkAssetRole } = {},
  ): { id: string } {
    this.requireWork(workId);
    const id = randomUUID();
    const { mime, kind } = guessMedia(sourceFile);
    const fileName = `${id}${path.extname(sourceFile).toLowerCase()}`;
    const rel = this.layout.assetRel(workId, fileName);
    const abs = this.layout.abs(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.copyFileSync(sourceFile, abs, fs.constants.COPYFILE_EXCL);
    const bytes = fs.statSync(abs).size;
    const sha = sha256Hex(fs.readFileSync(abs));
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO assets (id, kind, path, sha256, mime_type, bytes, duration, width, height, origin,
             created_at, original_name, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?)`,
        )
        .run(
          id,
          kind,
          rel,
          sha,
          mime,
          bytes,
          options.origin ?? 'manual',
          now,
          path.basename(sourceFile),
          now,
        );
      this.db
        .prepare(
          `INSERT INTO work_assets (work_id, asset_id, role, position)
           VALUES (?, ?, ?, (SELECT count(*) FROM work_assets WHERE work_id = ?))`,
        )
        .run(workId, id, options.role ?? (kind === 'video' ? 'video' : 'body'), workId);
      this.feed?.record('asset', id, 'asset.created', { kind });
    })();
    return { id };
  }

  /** Locate an asset's file, refusing paths that escape CREATORHUB_HOME. */
  streamTarget(id: string): StreamTarget {
    const row = this.db
      .prepare<[string], Pick<AssetRow, 'id' | 'path' | 'mime_type' | 'mount_id'>>(
        'SELECT id, path, mime_type, mount_id FROM assets WHERE id = ?',
      )
      .get(id);
    if (!row) throw notFound('asset');
    if (row.mount_id !== null) {
      const file = this.openExternal(row.mount_id, row.path);
      return fdStreamTarget(file.fd, file.size, row.mime_type);
    }
    const absPath = this.resolveAssetFile(row.path);
    const fd = fs.openSync(absPath, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      fs.closeSync(fd);
      throw new ServiceError(404, 'not_found', 'asset is not a regular file');
    }
    return fdStreamTarget(fd, stat.size, row.mime_type);
  }

  /** Managed asset row whose file is `rel` (relative to home), if any. */
  findManagedByPath(rel: string): AssetRecord | undefined {
    const row = this.db
      .prepare<[string], AssetRow>('SELECT * FROM assets WHERE path = ? AND mount_id IS NULL')
      .get(rel);
    return row ? toRecord(row) : undefined;
  }

  /**
   * Index a media file inside a mount in place (never moved or copied) and
   * link it to `workId` as body/video media if it is not linked yet. The file
   * is re-hashed only when its size or mtime changed since it was indexed.
   */
  async registerExternal(workId: string, file: ExternalFileInfo): Promise<AssetRecord> {
    const existing = this.db
      .prepare<[string, string], AssetRow>('SELECT * FROM assets WHERE mount_id = ? AND path = ?')
      .get(file.mountId, file.rel);
    const fresh =
      existing !== undefined &&
      existing.bytes === file.bytes &&
      existing.file_mtime_ms === file.mtimeMs &&
      existing.mime_type === file.mime;
    const sha = fresh ? existing.sha256 : await file.sha256();

    // Synchronous from here: the lookup-and-write cannot interleave with another request.
    const now = new Date().toISOString();
    const role: WorkAssetRole = file.kind === 'video' ? 'video' : 'body';
    let assetId = '';
    this.db.transaction(() => {
      const row = this.db
        .prepare<[string, string], AssetRow>('SELECT * FROM assets WHERE mount_id = ? AND path = ?')
        .get(file.mountId, file.rel);
      const wantsThumb = file.kind === 'image';
      const wantsProbe = file.kind === 'video' || file.kind === 'audio';
      if (row !== undefined && row.deleted_at !== null) {
        // Removed from the library by the user (QC-037): a rescan must not bring it back.
        assetId = row.id;
        return;
      }
      if (row === undefined) {
        assetId = randomUUID();
        this.db
          .prepare(
            `INSERT INTO assets (id, kind, path, sha256, mime_type, bytes, duration, width, height, origin,
               created_at, original_name, codec, metadata_status, thumbnail_status, updated_at,
               mount_id, file_mtime_ms)
             VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 'folder', ?, ?, NULL, ?, ?, ?, ?, ?)`,
          )
          .run(
            assetId,
            file.kind,
            file.rel,
            sha,
            file.mime,
            file.bytes,
            now,
            path.posix.basename(file.rel),
            wantsProbe ? 'pending' : 'none',
            wantsThumb ? 'pending' : 'none',
            now,
            file.mountId,
            file.mtimeMs,
          );
        this.feed?.record('asset', assetId, 'asset.created', {
          kind: file.kind,
          mount_id: file.mountId,
        });
        if (wantsThumb) this.jobs?.enqueue('asset.thumbnail', assetId);
        if (wantsProbe) this.jobs?.enqueue('asset.probe', assetId);
      } else {
        assetId = row.id;
        const changed =
          row.sha256 !== sha ||
          row.bytes !== file.bytes ||
          row.file_mtime_ms !== file.mtimeMs ||
          row.mime_type !== file.mime;
        if (changed) {
          this.db
            .prepare(
              `UPDATE assets SET kind = ?, sha256 = ?, mime_type = ?, bytes = ?, file_mtime_ms = ?,
                 thumbnail_status = ?, metadata_status = ?, updated_at = ? WHERE id = ?`,
            )
            .run(
              file.kind,
              sha,
              file.mime,
              file.bytes,
              file.mtimeMs,
              wantsThumb ? 'pending' : 'none',
              wantsProbe ? 'pending' : 'none',
              now,
              assetId,
            );
          this.feed?.record('asset', assetId, 'asset.updated', { sha256: sha });
          if (wantsThumb) this.jobs?.enqueue('asset.thumbnail', assetId);
          if (wantsProbe) this.jobs?.enqueue('asset.probe', assetId);
        }
      }
      const linked = this.db
        .prepare<[string, string], { n: number }>(
          'SELECT count(*) AS n FROM work_assets WHERE work_id = ? AND asset_id = ?',
        )
        .get(workId, assetId);
      if ((linked?.n ?? 0) === 0) {
        const order = this.roleOrder(workId, role);
        this.db
          .prepare(
            'INSERT INTO work_assets (work_id, asset_id, role, position) VALUES (?, ?, ?, ?)',
          )
          .run(workId, assetId, role, order.length);
        this.feed?.record('work', workId, 'work.assets_changed', {
          role,
          asset_id: assetId,
          change: 'linked',
        });
      }
    })();
    return this.get(assetId);
  }

  /** Open an external asset's file without following symlinks below the mount root. */
  private openExternal(mountId: string, rel: string): ContainedFile {
    const mount = this.db
      .prepare<[string], { root_path: string; status: string }>(
        'SELECT root_path, status FROM mounts WHERE id = ?',
      )
      .get(mountId);
    if (!mount || mount.status !== 'active') {
      throw new ServiceError(404, 'not_found', 'the folder holding this asset is not mounted');
    }
    try {
      return openContainedFile(mount.root_path, rel);
    } catch (err) {
      if (err instanceof ContainedPathError) {
        throw err.reason === 'rejected'
          ? new ServiceError(403, 'path_rejected', 'asset path is not allowed')
          : new ServiceError(404, 'not_found', 'asset file is missing on disk');
      }
      throw err;
    }
  }

  /** Real path of an asset's file, checked to stay inside its root; 404 when it is missing. */
  filePath(asset: AssetRecord): string {
    return this.assetSourcePath(asset);
  }

  /** Real path of an asset's file for tools that take a path (sharp, ffprobe). */
  private assetSourcePath(asset: Pick<AssetRecord, 'path' | 'mount_id'>): string {
    if (asset.mount_id === null || asset.mount_id === undefined) {
      return this.resolveAssetFile(asset.path);
    }
    const file = this.openExternal(asset.mount_id, asset.path);
    fs.closeSync(file.fd);
    return file.absPath;
  }

  /**
   * Path of the cached thumbnail, regenerating it if `cache/` was cleared.
   * Only images have thumbnails in M1.
   */
  async thumbnailFile(id: string): Promise<string> {
    const asset = this.get(id);
    if (asset.kind !== 'image') throw new ServiceError(404, 'not_found', 'asset has no thumbnail');
    const target = this.layout.abs(this.layout.thumbnailRel(id));
    if (!fs.existsSync(target)) {
      await this.buildThumbnail(asset);
    }
    return target;
  }

  /** A `small` or `preview` copy of an image asset, made now if it is not cached. */
  async variantFile(id: string, variant: MediaVariant): Promise<VariantFile> {
    const asset = this.get(id);
    if (asset.kind !== 'image') throw new ServiceError(404, 'not_found', 'asset has no thumbnail');
    const absPath = this.assetSourcePath(asset);
    const { size, mtimeMs } = fs.statSync(absPath);
    return this.variants.file({ ownerId: id, name: '', absPath, size, mtimeMs }, variant);
  }

  private resolveAssetFile(relPath: string): string {
    try {
      return resolveRealPathInside(this.layout.home, relPath);
    } catch (err) {
      if (err instanceof UnsafePathError) {
        throw new ServiceError(403, 'path_rejected', 'asset path is outside the CreatorHub home');
      }
      if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
        throw new ServiceError(404, 'not_found', 'asset file is missing on disk');
      }
      throw err;
    }
  }

  private async buildThumbnail(asset: AssetRecord): Promise<void> {
    const source = this.assetSourcePath(asset);
    const dims = await renderThumbnail(source, this.layout.abs(this.layout.thumbnailRel(asset.id)));
    this.updateAsset(asset.id, {
      thumbnail_status: 'ready',
      width: dims.width,
      height: dims.height,
    });
  }

  private async runThumbnailJob(job: JobRecord): Promise<void> {
    try {
      await this.buildThumbnail(this.get(job.subject_id));
    } catch (err) {
      const decodeFailed = err instanceof ServiceError && err.code === 'thumbnail_unavailable';
      if (decodeFailed || job.attempts >= job.max_attempts)
        this.updateAsset(job.subject_id, { thumbnail_status: 'failed' });
      if (decodeFailed) throw new PermanentJobError(err.message, { cause: err });
      throw err;
    }
  }

  private async runProbeJob(job: JobRecord): Promise<void> {
    const asset = this.get(job.subject_id);
    if (this.ffprobe === null) {
      // Degrade: no duration/size, but never an error.
      this.updateAsset(asset.id, { metadata_status: 'unavailable' });
      return;
    }
    try {
      const result = await probeMedia(this.ffprobe, this.assetSourcePath(asset));
      this.updateAsset(asset.id, { metadata_status: 'ready', ...result });
    } catch (err) {
      if (job.attempts >= job.max_attempts)
        this.updateAsset(asset.id, { metadata_status: 'failed' });
      throw err;
    }
  }

  private updateAsset(
    id: string,
    fields: Partial<
      Pick<
        AssetRow,
        'duration' | 'width' | 'height' | 'codec' | 'metadata_status' | 'thumbnail_status'
      >
    >,
  ): void {
    if (!this.db.open) return;
    const entries = (
      Object.entries(fields) as [string, string | number | null | undefined][]
    ).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return;
    const set = entries.map(([k]) => `${k} = ?`).join(', ');
    this.db.transaction(() => {
      this.db
        .prepare(`UPDATE assets SET ${set}, updated_at = ? WHERE id = ?`)
        .run(...entries.map(([, v]) => v), new Date().toISOString(), id);
      this.feed?.record('asset', id, 'asset.updated', Object.fromEntries(entries));
    })();
  }
}
