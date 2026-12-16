import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp, { type Metadata, type Sharp } from 'sharp';
import { ServiceError } from '../errors.js';
import { atomicWriteFileSync } from '../fs/atomic.js';
import { writeHevcPreview } from './image-io.js';

export const THUMBNAIL_MAX_EDGE = 512;
export const THUMBNAIL_MIME = 'image/webp';

export interface ThumbnailSpec {
  /** Longest edge in pixels; smaller images are not enlarged. */
  maxEdge: number;
  quality: number;
}
const THUMBNAIL: ThumbnailSpec = { maxEdge: THUMBNAIL_MAX_EDGE, quality: 80 };

function encode(image: Sharp, spec: ThumbnailSpec): Promise<Buffer> {
  return image
    .rotate()
    .resize(spec.maxEdge, spec.maxEdge, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: spec.quality })
    .toBuffer();
}

async function imageIoThumbnail(
  source: string,
  edge: number,
  spec: ThumbnailSpec,
): Promise<Buffer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-hevc-'));
  try {
    const preview = await writeHevcPreview(source, dir, edge);
    // ImageIO carries the HEIF transform into PNG orientation. Apply it once.
    const image = sharp(preview, { failOn: 'error', limitInputPixels: edge * edge });
    const meta = await image.metadata();
    if (meta.format !== 'png' || Math.max(meta.width, meta.height) !== edge) {
      throw new Error('Unexpected ImageIO preview');
    }
    return await encode(image, spec);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// An asset job and on-demand asset/card requests can hit the same source.
// Coalesce calls and suppress bursts after failure without scheduling retries.
const pending = new Map<string, Promise<Buffer>>();
const failedUntil = new Map<string, number>();
const FAILURE_CACHE_MS = 30_000;

async function hevcThumbnail(source: string, meta: Metadata, spec: ThumbnailSpec): Promise<Buffer> {
  const stat = fs.statSync(source);
  const key = [
    stat.dev,
    stat.ino,
    stat.size,
    stat.mtimeMs,
    stat.ctimeMs,
    spec.maxEdge,
    spec.quality,
  ].join(':');
  const until = failedUntil.get(key);
  if (until !== undefined) {
    if (Date.now() < until) throw unavailable();
    failedUntil.delete(key);
  }
  const current = pending.get(key);
  if (current) return current;
  // sips -Z can also enlarge a small image.
  const edge = Math.min(spec.maxEdge, Math.max(meta.width, meta.height));
  // Route by verified codec. Concurrent libvips failures can report only
  // "Unknown error", so a decoder message cannot reliably select ImageIO.
  const task = imageIoThumbnail(source, edge, spec)
    .catch(() => {
      if (failedUntil.size >= 256) {
        const oldest = failedUntil.keys().next();
        if (!oldest.done) failedUntil.delete(oldest.value);
      }
      failedUntil.set(key, Date.now() + FAILURE_CACHE_MS);
      throw unavailable();
    })
    .finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}

function unavailable(): ServiceError {
  return new ServiceError(404, 'thumbnail_unavailable', 'Cannot decode HEVC image', {
    reason: 'decode_failed',
  });
}

/**
 * Render a WebP thumbnail (longest edge 512px unless `spec` says otherwise, EXIF orientation applied) and
 * write it atomically. Also returns the source dimensions so the asset row
 * can record width/height for images.
 */
export async function renderThumbnail(
  source: string,
  target: string,
  spec: ThumbnailSpec = THUMBNAIL,
): Promise<{ width: number; height: number }> {
  const existing = fs.statSync(target, { throwIfNoEntry: false });
  if (existing) {
    const original = fs.statSync(source);
    if (existing.dev === original.dev && existing.ino === original.ino) {
      throw new Error('Thumbnail must not replace the original');
    }
  }
  const { buffer, meta } = await shrink(source, spec);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  atomicWriteFileSync(target, buffer);
  return meta.autoOrient;
}

async function shrink(
  source: string,
  spec: ThumbnailSpec,
): Promise<{ buffer: Buffer; meta: Metadata }> {
  const image = sharp(source, { failOn: 'error', limitInputPixels: 268_402_689 });
  const meta = await image.metadata();
  const buffer =
    process.platform === 'darwin' && meta.format === 'heif' && meta.compression === 'hevc'
      ? await hevcThumbnail(source, meta, spec)
      : await encode(image, spec);
  return { buffer, meta };
}

/** Longest edge of a picture sent to an AI model: text in it stays readable. */
export const AI_IMAGE_MAX_EDGE = 1024;

/** A smaller JPEG of a picture, for an AI model (QC-266). Without the original's metadata. */
export async function renderForAi(source: string): Promise<Buffer> {
  const { buffer } = await shrink(source, { maxEdge: AI_IMAGE_MAX_EDGE, quality: 90 });
  return sharp(buffer).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer();
}
