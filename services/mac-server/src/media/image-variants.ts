import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MEDIA_VARIANTS, type MediaVariant } from '@qiu-creator/contracts';
import { ServiceError } from '../errors.js';
import type { Layout } from '../layout.js';
import { renderThumbnail } from './thumbnails.js';

export interface VariantSource {
  /** Asset or work the picture belongs to: its cached copies go when it does. */
  ownerId: string;
  /** Tells apart the pictures of one owner (a work's files); empty for an asset. */
  name: string;
  absPath: string;
  size: number;
  mtimeMs: number;
}

export interface VariantFile {
  file: string;
  version: string;
}

/** Renders at the same time; a text with ten pictures asks for them all at once. */
const CONCURRENCY = 2;

const digest = (parts: readonly (string | number)[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

/** Changes with the file's content, as `WorkCardImages` tells: size and modification time. */
export function sourceVersion(source: Pick<VariantSource, 'size' | 'mtimeMs'>): string {
  return digest([source.size, Math.trunc(source.mtimeMs)]);
}

/**
 * The `small` and `preview` WebP copies (docs/mobile-relay-plan.md 8.4), made
 * on first use in `cache/media-variants/<owner>/` and named by the source's
 * version, so they are rebuildable and never stale. Sources are only read.
 */
export class ImageVariants {
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly waiting: (() => void)[] = [];
  private running = 0;

  constructor(private readonly layout: Layout) {}

  async file(source: VariantSource, variant: MediaVariant): Promise<VariantFile> {
    const version = sourceVersion(source);
    const dir = this.dir(source.ownerId);
    const prefix = `${digest([source.name])}-${variant}-`;
    const file = path.join(dir, `${prefix}${version}.webp`);
    if (!fs.existsSync(file)) {
      let job = this.inflight.get(file);
      if (job === undefined) {
        job = this.render(source.absPath, file, variant, prefix).finally(() =>
          this.inflight.delete(file),
        );
        this.inflight.set(file, job);
      }
      await job;
    }
    return { file, version };
  }

  /** The owner was deleted for good. */
  drop(ownerId: string): void {
    fs.rmSync(this.dir(ownerId), { recursive: true, force: true });
  }

  private dir(ownerId: string): string {
    return this.layout.abs(this.layout.mediaVariantsRel(ownerId));
  }

  private async render(
    source: string,
    target: string,
    variant: MediaVariant,
    prefix: string,
  ): Promise<void> {
    if (this.running >= CONCURRENCY) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running += 1;
    }
    try {
      const { max_edge: maxEdge, quality } = MEDIA_VARIANTS[variant];
      await renderThumbnail(source, target, { maxEdge, quality });
    } catch {
      throw new ServiceError(404, 'thumbnail_unavailable', 'this image cannot be decoded', {
        reason: 'decode_failed',
      });
    } finally {
      // Hand the place over, or give it back.
      const next = this.waiting.shift();
      if (next === undefined) this.running -= 1;
      else next();
    }
    // Only the current version of a picture is worth keeping.
    const dir = path.dirname(target);
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(prefix) && name.endsWith('.webp') && name !== path.basename(target)) {
        fs.rmSync(path.join(dir, name), { force: true });
      }
    }
  }
}
