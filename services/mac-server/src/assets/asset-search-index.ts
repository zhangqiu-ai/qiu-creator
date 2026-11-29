import fs from 'node:fs';
import {
  AssetSearchIndexStatusSchema,
  type AssetOcrStatus,
  type AssetRecord,
  type AssetSearchField,
  type AssetSearchIndexStatus,
  type AssetSemanticIndexStatus,
  type AssetSearchMatch,
  type Platform,
} from '@qiu-creator/contracts';
import {
  findMatches,
  foldForSearch,
  PINYIN_LONG_TEXT_MIN_LENGTH,
  pinyinKey,
  searchKey,
  type MatchRange,
} from '@qiu-creator/domain/search';
import exifReader from 'exif-reader';
import sharp from 'sharp';
import type { Db } from '../db/database.js';
import type { ChangeFeed } from '../events/change-feed.js';
import type { OcrRecognizer } from '../media/ocr.js';
import { ServiceError } from '../errors.js';
import { BATTERY_PAUSE_MS, type PowerMonitor } from '../power/power-source.js';

/**
 * 素材庫搜尋索引 (QC-142). Migration 0029's triggers bump `asset_search.dirty`
 * whenever something an asset's text comes from changes (the asset, its AI
 * source, the works that use it, a video understanding result). This
 * indexer picks dirty rows up in the background, a batch at a time, reads
 * the slow sources (file text, EXIF), writes the original text to
 * `asset_search` and the folded text to `assets_fts`, and clears `dirty`
 * only if nothing changed meanwhile. Text recognition (OCR) is a second,
 * slower stage, one image at a time. Imports never wait for either.
 */

/** Columns of `asset_search` / `assets_fts`, best match first. */
export const SEARCH_FIELDS = [
  'name',
  'tags',
  'note',
  'ai_prompt',
  'ai_meta',
  'work',
  'camera',
  'path',
  'ocr',
  'video_summary',
  'text',
] as const satisfies readonly AssetSearchField[];

/** The FTS column of a field (`work` is stored as `works`). */
const COLUMN: Readonly<Record<AssetSearchField, string>> = {
  name: 'name',
  path: 'path',
  tags: 'tags',
  note: 'note',
  ai_prompt: 'ai_prompt',
  ai_meta: 'ai_meta',
  work: 'works',
  camera: 'camera',
  ocr: 'ocr',
  video_summary: 'video_summary',
  text: 'text',
};

/** Fields ranked one by one (best first); the rest rank together after them. */
const RANKED_FIELDS: readonly AssetSearchField[] = [
  'name',
  'tags',
  'note',
  'ai_prompt',
  'ai_meta',
  'work',
  'camera',
  'path',
];

/** Short fields also match as pinyin from 2 letters; long ones from 4 (QC-079). */
const SHORT_FIELDS: readonly AssetSearchField[] = ['name', 'tags', 'work', 'ai_meta', 'camera'];
const LONG_PINYIN_FIELDS: readonly AssetSearchField[] = ['note', 'ai_prompt'];

/** How much of a text file and of recognized text is indexed. */
export const MAX_TEXT_CHARS = 50_000;
const MAX_OCR_CHARS = 20_000;
const MAX_SUMMARY_CHARS = 20_000;
/** Markdown read for indexing: enough bytes for MAX_TEXT_CHARS of CJK text. */
const MAX_TEXT_BYTES = MAX_TEXT_CHARS * 4;
const BATCH = 50;
const MAX_MATCHES = 4;
const SNIPPET_CHARS = 80;

const PURPOSE_LABEL = { image: '配圖 image', cover: '封面 cover' } as const;
const PLATFORM_LABEL: Readonly<Record<Platform, string>> = {
  xiaohongshu: '小紅書 xiaohongshu',
  wechat_mp: '微信公眾號 wechat_mp',
  douyin: '抖音 douyin',
  wechat_channels: '微信視頻號 wechat_channels',
};

interface SourceRow {
  id: string;
  kind: string;
  path: string;
  sha256: string;
  mount_id: string | null;
  mount_name: string | null;
  original_name: string | null;
  display_name: string | null;
  tags: string;
  note: string | null;
  alt_text: string | null;
  camera: string | null;
  dirty: number;
  ocr_status: AssetOcrStatus;
  ocr_sha256: string | null;
  exif_sha256: string | null;
}

interface AiRow {
  model: string;
  provider: string;
  prompt: string;
  purpose: 'image' | 'cover';
  platform: Platform | null;
}

/** The original text of one asset's fields, as stored in `asset_search`. */
export interface AssetSearchText {
  name: string;
  path: string;
  tags: string;
  note: string;
  ai_prompt: string;
  ai_meta: string;
  works: { id: string; title: string }[];
  camera: string;
  ocr: string;
  video_summary: string;
  text: string;
}

interface StoredRow {
  asset_id: string;
  name: string;
  path: string;
  tags: string;
  note: string;
  ai_prompt: string;
  ai_meta: string;
  works: string;
  camera: string;
  ocr: string;
  video_summary: string;
  text: string;
}

export interface AssetSearchIndexOptions {
  /** On-device text recognition; null when unavailable. */
  ocr?: OcrRecognizer | null;
  /** Idle poll interval (dirty rows come from triggers, which cannot wake us). */
  pollMs?: number;
  /** QC-143: the semantic layer, reported with the rest. */
  semantic?: { status(): AssetSemanticIndexStatus };
  /** QC-143: on battery, rest after each picture's text recognition (用電池時降速). */
  power?: PowerMonitor;
  batteryPauseMs?: number;
}

const NO_SEMANTIC: AssetSemanticIndexStatus = {
  state: 'unavailable',
  pending: 0,
  indexed: 0,
  total: 0,
};

/** A search over the index, as SQL to AND into an asset query (`assets` is the outer table). */
export interface SearchSql {
  where: string;
  params: (string | number)[];
  /** Lower is better; for ORDER BY. */
  rank: string;
  rankParams: (string | number)[];
}

const quote = (s: string) => `"${s.replaceAll('"', '""')}"`;

export class AssetSearchIndex {
  private readonly ocr: OcrRecognizer | null;
  private readonly semantic: { status(): AssetSemanticIndexStatus } | null;
  private readonly power: PowerMonitor | null;
  private readonly batteryPauseMs: number;
  /** Whether the last step recognized a picture's text (the slow kind of work). */
  private lastWasOcr = false;
  private readonly pollMs: number;
  private stopped = true;
  /** Set by stop(): finish nothing more. (`stopped` alone also means "drain by hand".) */
  private closing = false;
  private loop: Promise<void> | undefined;
  private wake: (() => void) | undefined;
  private abort: AbortController | undefined;
  /** In tests: resolves when no work is left. */
  private idleWaiters: (() => void)[] = [];

  constructor(
    private readonly db: Db,
    /** Real path of an asset's file (throws when it is missing). */
    private readonly filePath: (asset: Pick<AssetRecord, 'path' | 'mount_id'>) => string,
    private readonly feed?: ChangeFeed,
    options: AssetSearchIndexOptions = {},
  ) {
    this.ocr = options.ocr ?? null;
    this.pollMs = options.pollMs ?? 1000;
    this.semantic = options.semantic ?? null;
    this.power = options.power ?? null;
    this.batteryPauseMs = options.batteryPauseMs ?? BATTERY_PAUSE_MS;
  }

  /** Not shutting down, and the database still open (both can change across an await). */
  private live(): boolean {
    return !this.closing && this.db.open;
  }

  get ocrAvailable(): boolean {
    return this.ocr !== null;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.closing = false;
    // Images waiting for a recognizer get one when it is installed, and stop waiting when it is not.
    this.db
      .prepare(
        this.ocr === null
          ? "UPDATE asset_search SET ocr_status = 'unavailable' WHERE ocr_status = 'pending'"
          : "UPDATE asset_search SET ocr_status = 'pending', ocr_sha256 = NULL WHERE ocr_status = 'unavailable'",
      )
      .run();
    this.abort = new AbortController();
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.closing = true;
    this.abort?.abort();
    this.wake?.();
    await this.loop;
    this.loop = undefined;
  }

  /** Look for work now instead of at the next poll (after an import, say). */
  kick(): void {
    this.wake?.();
  }

  /** Tests: index everything that is waiting, then resolve. */
  async drain(): Promise<void> {
    if (this.stopped) {
      while (await this.step()) {
        // keep going until nothing is left
      }
      return;
    }
    if (!this.hasWork()) return;
    await new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
      this.kick();
    });
  }

  status(): AssetSearchIndexStatus {
    const counts = this.db
      .prepare<[], { total: number; pending: number; ocr_pending: number; indexed: number }>(
        `SELECT count(*) AS total,
                coalesce(sum(dirty > 0), 0) AS pending,
                coalesce(sum(ocr_status = 'pending'), 0) AS ocr_pending,
                coalesce(sum(indexed_at IS NOT NULL), 0) AS indexed
         FROM asset_search`,
      )
      .get();
    const meta = this.meta();
    const pending = counts?.pending ?? 0;
    const ocrPending = this.ocr === null ? 0 : (counts?.ocr_pending ?? 0);
    const busy = pending > 0 || ocrPending > 0;
    return AssetSearchIndexStatusSchema.parse({
      state: !busy ? 'idle' : meta.rebuilding ? 'rebuilding' : 'indexing',
      pending,
      ocr_pending: ocrPending,
      ocr_available: this.ocr !== null,
      indexed: counts?.indexed ?? 0,
      total: counts?.total ?? 0,
      rebuilt_at: meta.rebuiltAt,
      semantic: this.semantic?.status() ?? NO_SEMANTIC,
      power: this.power?.current() ?? 'unknown',
    });
  }

  /** One asset's recognized text and its state (the info panel; QC-142 前端). */
  ocrOf(assetId: string): { ocr_text: string | null; ocr_status: AssetOcrStatus } {
    const row = this.db
      .prepare<[string], { ocr: string; ocr_status: AssetOcrStatus }>(
        'SELECT ocr, ocr_status FROM asset_search WHERE asset_id = ?',
      )
      .get(assetId);
    if (row === undefined) return { ocr_text: null, ocr_status: 'pending' };
    return { ocr_text: row.ocr_status === 'ready' ? row.ocr : null, ocr_status: row.ocr_status };
  }

  /** 重新辨識 one picture: back in the OCR queue, even if its file did not change. */
  recognizeAgain(assetId: string, kind: string): void {
    if (kind !== 'image') {
      throw new ServiceError(400, 'not_an_image', 'only pictures have text to recognize');
    }
    if (this.ocr === null) {
      throw new ServiceError(
        409,
        'ocr_unavailable',
        'text recognition is not installed on this Mac',
      );
    }
    this.db.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO asset_search (asset_id) VALUES (?)').run(assetId);
      this.db
        .prepare(
          "UPDATE asset_search SET ocr_status = 'pending', ocr_sha256 = NULL WHERE asset_id = ?",
        )
        .run(assetId);
      this.feed?.record('asset', assetId, 'asset.updated', { ocr_status: 'pending' });
    })();
    this.kick();
  }

  /** Index every asset again; with `ocr`, recognize every image's text again too. */
  rebuild(options: { ocr: boolean }): AssetSearchIndexStatus {
    this.db.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO asset_search (asset_id) SELECT id FROM assets').run();
      this.db
        .prepare(
          `UPDATE asset_search SET dirty = dirty + 1${options.ocr ? ', ocr_sha256 = NULL' : ''}`,
        )
        .run();
      this.setMeta('rebuilding', '1');
    })();
    this.kick();
    return this.status();
  }

  // ---- Search ---------------------------------------------------------------------

  /**
   * SQL for assets matching `query`: indexed text through FTS (3+ folded
   * characters) or a scan of the folded columns (1–2), pinyin on the short
   * fields, and — for assets still waiting to be indexed — their names.
   */
  searchSql(query: string): SearchSql | null {
    const key = searchKey(query);
    if (key === '') return null;
    const py = pinyinKey(query);
    const longPy = py !== null && py.length >= PINYIN_LONG_TEXT_MIN_LENGTH;
    const cols = SEARCH_FIELDS.map((f) => COLUMN[f]);
    const any: string[] = [];
    const params: (string | number)[] = [];
    if (Array.from(key).length >= 3) {
      any.push(
        `assets.id IN (SELECT s.asset_id FROM asset_search s
           WHERE s.rowid IN (SELECT rowid FROM assets_fts WHERE assets_fts MATCH ?))`,
      );
      params.push(quote(key));
    } else {
      any.push(
        `assets.id IN (SELECT s.asset_id FROM asset_search s JOIN assets_fts f ON f.rowid = s.rowid
           WHERE ${cols.map((c) => `instr(f.${c}, ?) > 0`).join(' OR ')})`,
      );
      params.push(...cols.map(() => key));
    }
    if (py !== null) {
      // One call per row: the fields joined by line breaks, which a pinyin match never crosses.
      const pyCols = [...SHORT_FIELDS, ...(longPy ? LONG_PINYIN_FIELDS : [])].map((f) => COLUMN[f]);
      any.push(
        `assets.id IN (SELECT s.asset_id FROM asset_search s JOIN assets_fts f ON f.rowid = s.rowid
           WHERE search_pinyin(${pyCols.map((c) => `f.${c}`).join(' || char(10) || ')}, ?))`,
      );
      params.push(py);
    }
    // Not indexed yet (just imported, or changed): names still match, as before QC-142.
    const name =
      "search_fold(coalesce(assets.display_name, '') || char(10) || coalesce(assets.original_name, ''))";
    any.push(
      `(assets.id IN (SELECT asset_id FROM asset_search WHERE dirty > 0)
        AND (instr(${name}, ?) > 0${py === null ? '' : ` OR search_pinyin(${name}, ?)`}))`,
    );
    params.push(key, ...(py === null ? [] : [py]));
    // Best field first: a name hit before a tag hit before text in the picture. Only the
    // short fields are ranked one by one; long text (OCR, video, files) shares the last place.
    const cases = RANKED_FIELDS.map(
      (f, i) => `WHEN instr(f.${COLUMN[f]}, ?) > 0 THEN ${String(i)}`,
    );
    const rank = `coalesce((SELECT CASE ${cases.join(' ')} ELSE ${String(SEARCH_FIELDS.length)} END
       FROM asset_search s JOIN assets_fts f ON f.rowid = s.rowid WHERE s.asset_id = assets.id),
       ${String(SEARCH_FIELDS.length)})`;
    return {
      where: `(${any.join(' OR ')})`,
      params,
      rank,
      rankParams: RANKED_FIELDS.map(() => key),
    };
  }

  /** Why each asset matched (QC-142 命中原因), best field first. */
  matches(records: AssetRecord[], query: string): Map<string, AssetSearchMatch[]> {
    const out = new Map<string, AssetSearchMatch[]>();
    if (records.length === 0 || searchKey(query) === '') return out;
    const rows = this.db
      .prepare<[string], StoredRow>(
        `SELECT asset_id, name, path, tags, note, ai_prompt, ai_meta, works, camera, ocr,
                video_summary, text
         FROM asset_search WHERE asset_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(records.map((r) => r.id)));
    const stored = new Map(rows.map((r) => [r.asset_id, r]));
    for (const record of records) {
      // Fields the asset itself holds come from the record, so they are never stale.
      const s = stored.get(record.id);
      const live = this.liveText(record);
      const texts: [AssetSearchField, string, string?][] = [
        ['name', live.name],
        ['tags', live.tags],
        ['note', live.note],
        ['ai_prompt', live.ai_prompt],
        ['ai_meta', live.ai_meta],
        ...parseWorks(s?.works).map((w): [AssetSearchField, string, string] => [
          'work',
          w.title,
          w.id,
        ]),
        ['camera', record.camera ?? ''],
        ['path', s?.path ?? ''],
        ['ocr', s?.ocr ?? ''],
        ['video_summary', s?.video_summary ?? ''],
        ['text', s?.text ?? ''],
      ];
      const found: AssetSearchMatch[] = [];
      for (const [field, text, workId] of texts) {
        if (found.length >= MAX_MATCHES) break;
        if (text === '') continue;
        const ranges = findMatches(text, query, {
          pinyinMinLength: SHORT_FIELDS.includes(field)
            ? undefined
            : LONG_PINYIN_FIELDS.includes(field)
              ? PINYIN_LONG_TEXT_MIN_LENGTH
              : Number.POSITIVE_INFINITY,
        });
        if (ranges.length === 0) continue;
        found.push({
          field,
          ...snippet(text, ranges),
          ...(workId === undefined ? {} : { work_id: workId }),
        });
      }
      out.set(record.id, found);
    }
    return out;
  }

  // ---- Indexing ---------------------------------------------------------------------

  private async run(): Promise<void> {
    while (!this.stopped) {
      let did = false;
      try {
        did = await this.step();
      } catch (err) {
        if (!this.live()) break;
        process.stderr.write(
          `asset search index: ${err instanceof Error ? err.message : String(err)}\n`,
        );
      }
      if (did) {
        const rest =
          this.lastWasOcr && this.power?.current() === 'battery' ? this.batteryPauseMs : 0;
        await new Promise((resolve) => setTimeout(resolve, rest));
        continue;
      }
      for (const resolve of this.idleWaiters.splice(0)) resolve();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.pollMs);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wake = undefined;
    }
    for (const resolve of this.idleWaiters.splice(0)) resolve();
  }

  private hasWork(): boolean {
    const s = this.status();
    return s.pending > 0 || s.ocr_pending > 0;
  }

  /** One batch of text, else one image's OCR. False when there was nothing to do. */
  private async step(): Promise<boolean> {
    if (!this.db.open) return false;
    const rows = this.db
      .prepare<[number], SourceRow>(
        `SELECT a.id, a.kind, a.path, a.sha256, a.mount_id, m.name AS mount_name,
                a.original_name, a.display_name, a.tags, a.note, a.alt_text, a.camera,
                s.dirty, s.ocr_status, s.ocr_sha256, s.exif_sha256
         FROM asset_search s JOIN assets a ON a.id = s.asset_id
         LEFT JOIN mounts m ON m.id = a.mount_id
         WHERE s.dirty > 0 LIMIT ?`,
      )
      .all(BATCH);
    if (rows.length > 0) {
      this.lastWasOcr = false;
      for (const row of rows) {
        if (!this.live()) return true;
        await this.indexOne(row);
      }
      return true;
    }
    if (this.meta().rebuilding) {
      this.db.transaction(() => {
        this.setMeta('rebuilding', '0');
        this.setMeta('rebuilt_at', new Date().toISOString());
      })();
    }
    this.lastWasOcr = true;
    return this.ocrOne();
  }

  private async indexOne(row: SourceRow): Promise<void> {
    const ai = this.db
      .prepare<[string], AiRow>(
        'SELECT model, provider, prompt, purpose, platform FROM asset_ai_sources WHERE asset_id = ?',
      )
      .get(row.id);
    const works = this.db
      .prepare<[string, string], { id: string; title: string }>(
        `SELECT w.id, w.title FROM works w
         WHERE w.deleted_at IS NULL
           AND (w.id IN (SELECT work_id FROM work_assets WHERE asset_id = ?)
                OR EXISTS (SELECT 1 FROM json_each(w.media_index) j WHERE j.value = ?))
         ORDER BY w.updated_at DESC LIMIT 50`,
      )
      .all(row.id, row.id);
    const summary = this.videoSummary(row);
    const file = row.kind === 'image' || row.kind === 'markdown' ? this.safePath(row) : null;
    const text = row.kind === 'markdown' && file !== null ? readText(file) : '';
    let camera = row.camera ?? '';
    if (row.kind === 'image' && file !== null && row.exif_sha256 !== row.sha256) {
      camera = await this.readExif(row, file);
    }
    const ocrStatus: AssetOcrStatus =
      row.kind !== 'image'
        ? 'none'
        : row.ocr_sha256 === row.sha256 && row.ocr_status !== 'pending'
          ? row.ocr_status
          : this.ocr === null
            ? 'unavailable'
            : 'pending';
    const t: AssetSearchText = {
      ...this.liveText({
        original_name: row.original_name,
        display_name: row.display_name,
        tags: parseJsonTags(row.tags),
        note: row.note,
        alt_text: row.alt_text,
        ai_source: ai ?? null,
      }),
      // Managed files live at library/assets/<id>/<name>: only a mounted folder's path says anything.
      path: row.mount_id === null ? '' : `${row.mount_name ?? ''}/${row.path}`,
      works,
      camera,
      ocr: '',
      video_summary: summary,
      text,
    };
    if (!this.db.open) return;
    this.db.transaction(() => {
      const keepOcr = ocrStatus === 'ready' || ocrStatus === 'failed';
      this.db
        .prepare(
          `UPDATE asset_search SET name = ?, path = ?, tags = ?, note = ?, ai_prompt = ?, ai_meta = ?,
             works = ?, camera = ?, video_summary = ?, text = ?, ocr_status = ?,
             ocr = CASE WHEN ? THEN ocr ELSE '' END,
             ocr_sha256 = CASE WHEN ? THEN ocr_sha256 ELSE NULL END,
             indexed_at = ?
           WHERE asset_id = ?`,
        )
        .run(
          t.name,
          t.path,
          t.tags,
          t.note,
          t.ai_prompt,
          t.ai_meta,
          JSON.stringify(t.works),
          t.camera,
          t.video_summary,
          t.text,
          ocrStatus,
          keepOcr ? 1 : 0,
          keepOcr ? 1 : 0,
          new Date().toISOString(),
          row.id,
        );
      this.writeFts(row.id);
      this.db
        .prepare('UPDATE asset_search SET dirty = 0 WHERE asset_id = ? AND dirty = ?')
        .run(row.id, row.dirty);
    })();
  }

  /** The folded copy of a row's text, under the same rowid. */
  private writeFts(assetId: string): void {
    const s = this.db
      .prepare<[string], StoredRow & { rowid: number }>(
        'SELECT rowid, * FROM asset_search WHERE asset_id = ?',
      )
      .get(assetId);
    if (s === undefined) return;
    this.db.prepare('DELETE FROM assets_fts WHERE rowid = ?').run(s.rowid);
    this.db
      .prepare(
        `INSERT INTO assets_fts (rowid, name, path, tags, note, ai_prompt, ai_meta, works, camera,
           ocr, video_summary, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        s.rowid,
        foldForSearch(s.name),
        foldForSearch(s.path),
        foldForSearch(s.tags),
        foldForSearch(s.note),
        foldForSearch(s.ai_prompt),
        foldForSearch(s.ai_meta),
        foldForSearch(
          parseWorks(s.works)
            .map((w) => w.title)
            .join('\n'),
        ),
        foldForSearch(s.camera),
        foldForSearch(s.ocr),
        foldForSearch(s.video_summary),
        foldForSearch(s.text),
      );
  }

  private async ocrOne(): Promise<boolean> {
    if (this.ocr === null) return false;
    const row = this.db
      .prepare<[], { id: string; path: string; mount_id: string | null; sha256: string }>(
        `SELECT a.id, a.path, a.mount_id, a.sha256 FROM asset_search s JOIN assets a ON a.id = s.asset_id
         WHERE s.ocr_status = 'pending' AND s.dirty = 0 LIMIT 1`,
      )
      .get();
    if (row === undefined) return false;
    let status: AssetOcrStatus = 'ready';
    let text = '';
    try {
      const lines = await this.ocr.recognize(this.filePath(row), this.abort?.signal);
      text = lines.join('\n').slice(0, MAX_OCR_CHARS);
    } catch (err) {
      if (this.closing) return true;
      status = 'failed';
      process.stderr.write(
        `asset search index: text recognition failed for ${row.id}: ${
          err instanceof Error ? err.message : String(err)
        }\n`,
      );
    }
    if (!this.db.open) return true;
    this.db.transaction(() => {
      const changed = this.db
        .prepare(
          `UPDATE asset_search SET ocr = ?, ocr_status = ?, ocr_sha256 = ?
           WHERE asset_id = ? AND ocr_status = 'pending' AND dirty = 0`,
        )
        .run(text, status, row.sha256, row.id).changes;
      if (changed === 0) return;
      const rowid = this.db
        .prepare<[string], { rowid: number }>('SELECT rowid FROM asset_search WHERE asset_id = ?')
        .get(row.id)?.rowid;
      if (rowid !== undefined) {
        this.db
          .prepare('UPDATE assets_fts SET ocr = ? WHERE rowid = ?')
          .run(foldForSearch(text), rowid);
      }
      // The info panel refetches the asset (圖中文字).
      this.feed?.record('asset', row.id, 'asset.updated', { ocr_status: status });
    })();
    return true;
  }

  // ---- Sources ----------------------------------------------------------------------

  /** Text the asset itself holds (name, tags, note, AI source). */
  private liveText(
    a: Pick<AssetRecord, 'original_name' | 'display_name' | 'tags' | 'note' | 'alt_text'> & {
      ai_source?: Pick<AiRow, 'model' | 'provider' | 'prompt' | 'purpose' | 'platform'> | null;
    },
  ): Pick<AssetSearchText, 'name' | 'tags' | 'note' | 'ai_prompt' | 'ai_meta'> {
    const names = [a.display_name, a.original_name].filter(
      (n, i, all): n is string => typeof n === 'string' && n !== '' && all.indexOf(n) === i,
    );
    const ai = a.ai_source ?? null;
    return {
      name: names.join('\n'),
      tags: (a.tags ?? []).join(' '),
      note: [a.note, a.alt_text]
        .filter((n): n is string => typeof n === 'string' && n !== '')
        .join('\n'),
      ai_prompt: ai?.prompt ?? '',
      ai_meta:
        ai === null
          ? ''
          : [
              'AI',
              ai.model,
              ai.provider,
              PURPOSE_LABEL[ai.purpose],
              ...(ai.platform === null ? [] : [PLATFORM_LABEL[ai.platform]]),
            ].join(' '),
    };
  }

  private videoSummary(row: SourceRow): string {
    if (row.kind !== 'video') return '';
    const job = this.db
      .prepare<[string], { result: string | null }>(
        `SELECT result FROM ai_jobs
         WHERE action = 'video_understanding' AND status = 'succeeded'
           AND json_extract(task, '$.asset_id') = ?
         ORDER BY coalesce(finished_at, updated_at) DESC LIMIT 1`,
      )
      .get(row.id);
    if (job?.result === null || job?.result === undefined) return '';
    try {
      const parsed: unknown = JSON.parse(job.result);
      const json: unknown =
        typeof parsed === 'object' && parsed !== null && 'json' in parsed ? parsed.json : parsed;
      if (typeof json !== 'object' || json === null || !('summary' in json)) return '';
      const parts: string[] = [];
      if (typeof json.summary === 'string') parts.push(json.summary);
      if ('key_moments' in json && Array.isArray(json.key_moments)) {
        for (const m of json.key_moments as unknown[]) {
          if (
            typeof m === 'object' &&
            m !== null &&
            'description' in m &&
            typeof m.description === 'string'
          ) {
            parts.push(m.description);
          }
        }
      }
      return parts.join('\n').slice(0, MAX_SUMMARY_CHARS);
    } catch {
      return '';
    }
  }

  private safePath(row: Pick<SourceRow, 'path' | 'mount_id'>): string | null {
    try {
      return this.filePath(row);
    } catch {
      return null;
    }
  }

  /** EXIF capture time and camera onto the asset (never GPS); returns the camera. */
  private async readExif(row: SourceRow, file: string): Promise<string> {
    let takenAt: string | null = null;
    let camera: string | null = null;
    try {
      const meta = await sharp(file, { failOn: 'none' }).metadata();
      if (meta.exif !== undefined) {
        const tags = exifReader(meta.exif);
        const when = tags.Photo?.DateTimeOriginal ?? tags.Image?.DateTime;
        // exif-reader reads the camera's wall-clock time as if it were UTC.
        if (when instanceof Date && !Number.isNaN(when.getTime())) {
          takenAt = when.toISOString().slice(0, 19);
        }
        camera = cameraName(tags.Image?.Make, tags.Image?.Model);
      }
    } catch {
      // No readable EXIF: leave both empty.
    }
    if (!this.db.open) return camera ?? '';
    this.db.transaction(() => {
      this.db
        .prepare('UPDATE assets SET taken_at = ?, camera = ? WHERE id = ?')
        .run(takenAt, camera, row.id);
      this.db
        .prepare('UPDATE asset_search SET exif_sha256 = ? WHERE asset_id = ?')
        .run(row.sha256, row.id);
      if (takenAt !== null || camera !== null) {
        this.feed?.record('asset', row.id, 'asset.updated', { taken_at: takenAt, camera });
      }
    })();
    return camera ?? '';
  }

  private meta(): { rebuilding: boolean; rebuiltAt: string | null } {
    const rows = this.db
      .prepare<[], { key: string; value: string }>('SELECT key, value FROM asset_search_meta')
      .all();
    const get = (k: string) => rows.find((r) => r.key === k)?.value ?? null;
    return { rebuilding: get('rebuilding') === '1', rebuiltAt: get('rebuilt_at') };
  }

  private setMeta(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO asset_search_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      )
      .run(key, value);
  }
}

function cameraName(make: unknown, model: unknown): string | null {
  const mk = typeof make === 'string' ? make.replace(/\0/g, '').trim() : '';
  const md = typeof model === 'string' ? model.replace(/\0/g, '').trim() : '';
  if (md === '') return mk === '' ? null : mk;
  // Many cameras repeat the make in the model (`Canon` / `Canon EOS R5`).
  return mk === '' || md.toLowerCase().startsWith(mk.toLowerCase()) ? md : `${mk} ${md}`;
}

function readText(file: string): string {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(MAX_TEXT_BYTES);
      const n = fs.readSync(fd, buf, 0, MAX_TEXT_BYTES, 0);
      // A cut multi-byte character at the end decodes as U+FFFD; drop it.
      return buf.subarray(0, n).toString('utf8').replace(/�$/, '').slice(0, MAX_TEXT_CHARS);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function parseJsonTags(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

function parseWorks(raw: string | undefined): { id: string; title: string }[] {
  if (raw === undefined) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return (v as unknown[]).filter(
      (w): w is { id: string; title: string } =>
        typeof w === 'object' &&
        w !== null &&
        'id' in w &&
        typeof w.id === 'string' &&
        'title' in w &&
        typeof w.title === 'string',
    );
  } catch {
    return [];
  }
}

/**
 * A passage of about SNIPPET_CHARS characters around the first hit, `…`
 * where cut, and every hit inside it (UTF-16 offsets into the snippet).
 */
export function snippet(
  text: string,
  ranges: MatchRange[],
): { snippet: string; highlights: { start: number; end: number }[] } {
  const first = ranges[0];
  if (first === undefined) return { snippet: text.slice(0, SNIPPET_CHARS), highlights: [] };
  // Work in code points so a cut never splits a surrogate pair.
  const cps = Array.from(text);
  const unitAt: number[] = [];
  let u = 0;
  for (const c of cps) {
    unitAt.push(u);
    u += c.length;
  }
  unitAt.push(u);
  const cpOf = (unit: number) => {
    let i = 0;
    while (i < cps.length && (unitAt[i + 1] ?? u) <= unit) i += 1;
    return i;
  };
  const hitStart = cpOf(first.start);
  const hitLen = Math.max(1, cpOf(Math.max(first.end - 1, first.start)) - hitStart + 1);
  const room = Math.max(0, SNIPPET_CHARS - hitLen);
  let begin = Math.max(0, hitStart - Math.min(Math.floor(room / 3), 24));
  const finish = Math.min(cps.length, begin + SNIPPET_CHARS);
  begin = Math.max(0, Math.min(begin, finish - SNIPPET_CHARS));
  const fromUnit = unitAt[begin] ?? 0;
  const toUnit = unitAt[finish] ?? u;
  const prefix = begin > 0 ? '…' : '';
  const body = text.slice(fromUnit, toUnit);
  const highlights = ranges
    .filter((r) => r.start >= fromUnit && r.end <= toUnit)
    .map((r) => ({
      start: r.start - fromUnit + prefix.length,
      end: r.end - fromUnit + prefix.length,
    }));
  return { snippet: `${prefix}${body}${finish < cps.length ? '…' : ''}`, highlights };
}
