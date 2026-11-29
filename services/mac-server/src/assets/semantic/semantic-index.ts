import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AssetSemanticIndexStatusSchema,
  type AssetRecord,
  type AssetSemanticIndexStatus,
} from '@qiu-creator/contracts';
import type { Db } from '../../db/database.js';
import { extractFrame } from '../../media/ffmpeg.js';
import { BATTERY_PAUSE_MS, type PowerMonitor } from '../../power/power-source.js';
import { normalize, type Embedder } from './embedder.js';
import type { SemanticModelStore } from './model-store.js';

/**
 * 語意索引 (QC-143). Like the text index (QC-142): migration 0030's triggers
 * bump `asset_semantic.dirty` when an asset is added or its file changes,
 * and this indexer works through the queue in the background, one asset at
 * a time — an image is one vector, a video three key frames (at 10%, 50%,
 * 90% of its length, with ffmpeg). On battery it rests between assets.
 *
 * Vectors are stored as float32 BLOBs and kept in memory; a query compares
 * against all of them (brute force). For a personal library (5,000 assets,
 * ~6,000 vectors of 512 floats) that is a few milliseconds and needs no
 * SQLite extension; see docs/architecture.md「語意搜尋（QC-143）」.
 */

export interface SemanticIndexOptions {
  /** ffmpeg for video key frames; null: videos are skipped (`none`). */
  ffmpeg?: string | null;
  power: PowerMonitor;
  pollMs?: number;
  /** Rest after each asset on battery (tests set it small). */
  batteryPauseMs?: number;
}

interface QueueRow {
  id: string;
  kind: string;
  path: string;
  mount_id: string | null;
  sha256: string;
  duration: number | null;
  dirty: number;
}

/** Fractions of a video's length where key frames are taken. */
const VIDEO_FRAMES = [0.1, 0.5, 0.9] as const;
/** All of them: the caller filters nearest-first in batches. */
export const CANDIDATES = Number.POSITIVE_INFINITY;

export interface SemanticHit {
  id: string;
  score: number;
}

export class SemanticIndex {
  private readonly ffmpeg: string | null;
  private readonly power: PowerMonitor;
  private readonly pollMs: number;
  private readonly batteryPauseMs: number;
  /** asset id → its vectors (one per image, several per video), for the current model. */
  private vectors = new Map<string, Float32Array[]>();
  private cacheModel: string | null = null;
  private stopped = true;
  private closing = false;
  private loop: Promise<void> | undefined;
  private wake: (() => void) | undefined;
  private idleWaiters: (() => void)[] = [];
  private unsubscribe: (() => void) | undefined;
  private readonly textCache = new Map<string, Float32Array>();

  constructor(
    private readonly db: Db,
    private readonly model: SemanticModelStore,
    private readonly filePath: (asset: Pick<AssetRecord, 'path' | 'mount_id'>) => string,
    options: SemanticIndexOptions,
  ) {
    this.ffmpeg = options.ffmpeg ?? null;
    this.power = options.power;
    this.pollMs = options.pollMs ?? 1000;
    this.batteryPauseMs = options.batteryPauseMs ?? BATTERY_PAUSE_MS;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.closing = false;
    this.unsubscribe = this.model.onChange((e) => {
      if (e === null) this.dropAll();
      this.kick();
    });
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.closing = true;
    this.unsubscribe?.();
    this.wake?.();
    await this.loop;
    this.loop = undefined;
  }

  kick(): void {
    this.wake?.();
  }

  /** Tests: index everything waiting (loading the model if needed), then resolve. */
  async drain(): Promise<void> {
    const e = await this.model.load();
    if (e === null) return;
    if (this.stopped) {
      while (await this.step(e)) {
        // keep going
      }
      return;
    }
    if (this.pending() === 0) return;
    await new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
      this.kick();
    });
  }

  status(): AssetSemanticIndexStatus {
    const ready = this.model.status().state === 'ready' && this.model.status().runtime_available;
    const counts = this.db
      .prepare<[string, string], { total: number; pending: number; indexed: number }>(
        `SELECT coalesce(sum(a.kind IN ('image','video')), 0) AS total,
                coalesce(sum(a.kind IN ('image','video')
                             AND (s.dirty > 0 OR coalesce(s.model_id, '') <> ?)), 0) AS pending,
                coalesce(sum(s.status = 'ready' AND s.model_id = ?), 0) AS indexed
         FROM asset_semantic s JOIN assets a ON a.id = s.asset_id
         WHERE a.deleted_at IS NULL`,
      )
      .get(this.model.modelId, this.model.modelId);
    const pending = counts?.pending ?? 0;
    return AssetSemanticIndexStatusSchema.parse({
      state: !ready ? 'unavailable' : pending > 0 ? 'indexing' : 'idle',
      pending: ready ? pending : 0,
      indexed: counts?.indexed ?? 0,
      total: counts?.total ?? 0,
    });
  }

  /** 'ready', 'indexing' or 'unavailable', for a result group. */
  groupStatus(): 'ready' | 'indexing' | 'unavailable' {
    const s = this.status();
    return s.state === 'unavailable'
      ? 'unavailable'
      : s.state === 'indexing'
        ? 'indexing'
        : 'ready';
  }

  // ---- Queries --------------------------------------------------------------------

  /** Nearest assets to a text, best first (null when no model is ready). */
  async nearText(text: string, limit = CANDIDATES): Promise<SemanticHit[] | null> {
    const e = await this.model.load();
    if (e === null) return null;
    const key = text.trim();
    let q = this.textCache.get(key);
    if (q === undefined) {
      q = normalize(await e.embedText(key));
      this.textCache.set(key, q);
      if (this.textCache.size > 200) {
        const first = this.textCache.keys().next().value;
        if (first !== undefined) this.textCache.delete(first);
      }
    }
    this.ensureCache(e);
    return this.nearest(q, limit, null);
  }

  /** Nearest assets to another asset's pictures (null: no model; [] when it has no vectors yet). */
  async nearAsset(assetId: string, limit = CANDIDATES): Promise<SemanticHit[] | null> {
    const e = await this.model.load();
    if (e === null) return null;
    this.ensureCache(e);
    const own = this.vectors.get(assetId);
    if (own === undefined || own.length === 0) return [];
    // A video is the average of its frames.
    const q = new Float32Array(e.dim);
    for (const v of own) for (let i = 0; i < q.length; i += 1) q[i] = (q[i] ?? 0) + (v[i] ?? 0);
    return this.nearest(normalize(q), limit, assetId);
  }

  hasVectors(assetId: string): boolean {
    return (this.vectors.get(assetId)?.length ?? 0) > 0;
  }

  private nearest(q: Float32Array, limit: number, exclude: string | null): SemanticHit[] {
    const hits: SemanticHit[] = [];
    for (const [id, vs] of this.vectors) {
      if (id === exclude) continue;
      let best = -1;
      for (const v of vs) {
        let dot = 0;
        for (let i = 0; i < v.length; i += 1) dot += (v[i] ?? 0) * (q[i] ?? 0);
        if (dot > best) best = dot;
      }
      hits.push({ id, score: best });
    }
    hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    return (Number.isFinite(limit) ? hits.slice(0, limit) : hits).map((h) => ({
      id: h.id,
      score: Math.min(1, Math.max(0, h.score)),
    }));
  }

  /** Load every vector of the current model into memory once. */
  private ensureCache(e: Embedder): void {
    if (this.cacheModel === e.modelId) return;
    this.vectors = new Map();
    const rows = this.db
      .prepare<[string], { asset_id: string; vector: Buffer }>(
        'SELECT asset_id, vector FROM asset_vectors WHERE model_id = ? ORDER BY asset_id, frame',
      )
      .all(e.modelId);
    for (const r of rows) {
      const list = this.vectors.get(r.asset_id) ?? [];
      list.push(fromBlob(r.vector));
      this.vectors.set(r.asset_id, list);
    }
    this.cacheModel = e.modelId;
  }

  /** The model was deleted: its vectors go too, and every asset waits for the next one. */
  private dropAll(): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM asset_vectors').run();
      this.db
        .prepare(
          "UPDATE asset_semantic SET status = 'pending', model_id = NULL, sha256 = NULL, error = NULL, indexed_at = NULL, dirty = dirty + 1",
        )
        .run();
    })();
    this.vectors = new Map();
    this.cacheModel = null;
    this.textCache.clear();
  }

  // ---- Indexing -------------------------------------------------------------------

  private live(): boolean {
    return !this.closing && this.db.open;
  }

  private pending(): number {
    return this.status().pending;
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      let did = false;
      try {
        const e =
          this.model.loaded() ??
          (this.model.status().state === 'ready' ? await this.model.load() : null);
        if (e !== null) did = await this.step(e);
      } catch (err) {
        if (!this.live()) break;
        process.stderr.write(
          `semantic index: ${err instanceof Error ? err.message : String(err)}\n`,
        );
      }
      if (did) {
        // 用電池時降速: rest between assets instead of stopping.
        const rest = this.power.current() === 'battery' ? this.batteryPauseMs : 0;
        await this.sleep(rest);
        continue;
      }
      for (const resolve of this.idleWaiters.splice(0)) resolve();
      await this.sleep(this.pollMs);
    }
    for (const resolve of this.idleWaiters.splice(0)) resolve();
  }

  private sleep(ms: number): Promise<void> {
    if (ms <= 0) return new Promise((resolve) => setImmediate(resolve));
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.wake = undefined;
        resolve();
      }, ms);
      this.wake = () => {
        clearTimeout(timer);
        this.wake = undefined;
        resolve();
      };
    });
  }

  /** One asset. False when nothing is waiting. */
  private async step(e: Embedder): Promise<boolean> {
    if (!this.live()) return false;
    this.ensureCache(e);
    const row = this.db
      .prepare<[string], QueueRow>(
        `SELECT a.id, a.kind, a.path, a.mount_id, a.sha256, a.duration, s.dirty
         FROM asset_semantic s JOIN assets a ON a.id = s.asset_id
         -- A failure stays failed until the file changes (dirty) or the model does.
         WHERE a.deleted_at IS NULL AND (s.dirty > 0 OR coalesce(s.model_id, '') <> ?)
         ORDER BY a.created_at DESC LIMIT 1`,
      )
      .get(e.modelId);
    if (row === undefined) return false;
    let vectors: Float32Array[] = [];
    let status: 'ready' | 'none' | 'failed' = 'ready';
    let error: string | null = null;
    try {
      if (row.kind === 'image') vectors = [normalize(await e.embedImage(this.filePath(row)))];
      else if (row.kind === 'video' && this.ffmpeg !== null)
        vectors = await this.videoFrames(e, row);
      else status = 'none';
    } catch (err) {
      if (!this.live()) return true;
      status = 'failed';
      error = err instanceof Error ? err.message.slice(0, 300) : String(err);
    }
    if (!this.live()) return true;
    const frames = row.kind === 'video' ? framesMs(row.duration ?? 0) : [0];
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM asset_vectors WHERE asset_id = ?').run(row.id);
      const insert = this.db.prepare(
        'INSERT INTO asset_vectors (asset_id, frame, model_id, vector) VALUES (?, ?, ?, ?)',
      );
      vectors.forEach((v, i) => insert.run(row.id, frames[i] ?? i, e.modelId, toBlob(v)));
      this.db
        .prepare(
          `UPDATE asset_semantic SET status = ?, model_id = ?, sha256 = ?, error = ?, indexed_at = ?,
             dirty = CASE WHEN dirty = ? THEN 0 ELSE dirty END
           WHERE asset_id = ?`,
        )
        .run(status, e.modelId, row.sha256, error, new Date().toISOString(), row.dirty, row.id);
    })();
    if (vectors.length > 0) this.vectors.set(row.id, vectors);
    else this.vectors.delete(row.id);
    return true;
  }

  private async videoFrames(e: Embedder, row: QueueRow): Promise<Float32Array[]> {
    const ffmpeg = this.ffmpeg;
    if (ffmpeg === null) return [];
    const video = this.filePath(row);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-frames-'));
    try {
      const out: Float32Array[] = [];
      for (const [i, ms] of framesMs(row.duration ?? 0).entries()) {
        const target = path.join(dir, `${String(i)}.png`);
        await extractFrame(ffmpeg, video, ms / 1000, target);
        out.push(normalize(await e.embedImage(target)));
      }
      return out;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

/** Key frame times in ms; a video of unknown length gets one frame at 1 s. */
export function framesMs(durationSeconds: number): number[] {
  if (!(durationSeconds > 0)) return [1000];
  return VIDEO_FRAMES.map((f) => Math.round(durationSeconds * f * 1000));
}

function toBlob(v: Float32Array): Buffer {
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
}

function fromBlob(b: Buffer): Float32Array {
  // Copy: the Buffer may share a larger pool and need not be 4-byte aligned.
  const copy = new Uint8Array(b.byteLength);
  copy.set(b);
  return new Float32Array(copy.buffer);
}
