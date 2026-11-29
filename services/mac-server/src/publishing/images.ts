import { createHash } from 'node:crypto';
import sharp from 'sharp';

/** Body images: 公眾號 uploadimg takes JPG/PNG up to 1 MB (documented; NOT_VERIFIED). */
export const BODY_IMAGE_MAX_BYTES = 1024 * 1024;
/** Covers go in as permanent image material; kept well under its 10 MB. */
export const COVER_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
/** Below this JPEG quality, or shrunk under this width from a wider picture, it looks poor. */
const QUALITY_FLOOR = 60;
const WIDTH_FLOOR = 1080;

export interface Prepared {
  bytes: Buffer;
  mime: 'image/jpeg' | 'image/png';
  name: string;
  /** Converted or shrunk (the original file is untouched). */
  compressed: boolean;
  /** It only fit by squeezing below the quality floor. */
  poor: boolean;
}

export function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const base = (name: string): string => name.replace(/\.[^.]*$/, '') || 'image';

/**
 * Make an image fit 公眾號: JPG or PNG under `max` bytes. Small JPG/PNG go
 * as they are; other formats become JPG; large ones are re-encoded at falling
 * quality, then at smaller widths. `poor` says the result is below what the
 * user would accept without being asked.
 */
export async function prepareImage(bytes: Buffer, name: string, max: number): Promise<Prepared> {
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    throw new UnsupportedImage();
  }
  const format = meta.format;
  if ((format === 'jpeg' || format === 'png') && bytes.length <= max) {
    return {
      bytes,
      mime: format === 'jpeg' ? 'image/jpeg' : 'image/png',
      name,
      compressed: false,
      poor: false,
    };
  }
  const width = meta.width;
  const widths = [width, 1920, 1440, WIDTH_FLOOR, 800, 640].filter(
    (w, i, all) => w > 0 && w <= width && all.indexOf(w) === i,
  );
  let last: Buffer | null = null;
  for (const w of widths.length === 0 ? [0] : widths) {
    for (const quality of [85, 75, 65, QUALITY_FLOOR, 50, 40]) {
      const pipeline = sharp(bytes, { animated: false }).rotate();
      if (w > 0 && w < width) pipeline.resize({ width: w });
      const out = await pipeline
        .flatten({ background: '#ffffff' })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      last = out;
      if (out.length <= max) {
        const poor = quality < QUALITY_FLOOR || (w > 0 && w < WIDTH_FLOOR && width >= WIDTH_FLOOR);
        return {
          bytes: out,
          mime: 'image/jpeg',
          name: `${base(name)}.jpg`,
          compressed: true,
          poor,
        };
      }
    }
  }
  if (last === null) throw new UnsupportedImage();
  return {
    bytes: last,
    mime: 'image/jpeg',
    name: `${base(name)}.jpg`,
    compressed: true,
    poor: true,
  };
}

export class UnsupportedImage extends Error {
  constructor() {
    super('not an image this service can read');
    this.name = 'UnsupportedImage';
  }
}
