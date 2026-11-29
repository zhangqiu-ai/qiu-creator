import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CopyImageNote, CopyImageResult, CopyPicture } from '../shared/bridge.js';
import { PICTURE_MAX_BYTES, serviceUrl } from './wechat-copy.js';

/**
 * 複製圖片 (QC-145): one picture onto the clipboard, from wherever the App
 * shows it. A library asset is read as its original file with the App's token,
 * a media URL only when it belongs to the local service, and anything else
 * arrives as bytes the renderer drew. The clipboard gets PNG, which every
 * editor takes; the original files are only read.
 */

/** The longest edge written to the clipboard; a larger picture is scaled down. */
export const COPY_MAX_EDGE = 8192;

export type ImageFormat = 'png' | 'jpeg' | 'gif' | 'webp' | 'heic' | 'avif';

/** What Electron's `NativeImage` offers, as far as the copy needs it. */
export interface Bitmap {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  resize(to: { width?: number; height?: number; quality: 'best' }): Bitmap;
  toPNG(): Buffer;
}

export interface CopyDeps {
  service: { baseUrl: string; token: string } | null;
  fetcher: (url: string, init: RequestInit) => Promise<Response>;
  decode: (bytes: Uint8Array) => Bitmap;
  /** To PNG, for the formats `decode` cannot read. */
  convert: (bytes: Uint8Array, format: ImageFormat) => Promise<Uint8Array>;
  write: (image: Bitmap) => Promise<void>;
}

type Reason = Extract<CopyImageResult, { ok: false }>['reason'];

class CopyFailure extends Error {
  constructor(readonly reason: Reason) {
    super(reason);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCopyPicture(value: unknown): value is CopyPicture {
  if (typeof value !== 'object' || value === null) return false;
  if ('assetId' in value) return typeof value.assetId === 'string' && UUID.test(value.assetId);
  if ('url' in value) return typeof value.url === 'string' && value.url.length < 4096;
  if ('data' in value)
    return value.data instanceof Uint8Array && value.data.byteLength <= PICTURE_MAX_BYTES;
  return false;
}

const text = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

export function sniffImage(bytes: Uint8Array): ImageFormat | null {
  if (text(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (text(bytes, 0, 4) === 'GIF8') return 'gif';
  if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 12) === 'WEBP') return 'webp';
  if (text(bytes, 4, 8) !== 'ftyp') return null;
  // The major brand and the compatible brands that follow the minor version.
  const end = Math.min(bytes.length, bytes[3] ?? 0);
  const brands = [text(bytes, 8, 12)];
  for (let i = 16; i + 4 <= end; i += 4) brands.push(text(bytes, i, i + 4));
  if (brands.some((b) => b === 'avif' || b === 'avis')) return 'avif';
  return brands.some((b) => ['heic', 'heix', 'heim', 'heis', 'hevc', 'mif1', 'msf1'].includes(b))
    ? 'heic'
    : null;
}

/** Skip a GIF block's data: sized runs ending with an empty one. */
function afterSubBlocks(bytes: Uint8Array, from: number): number {
  let i = from;
  while (i < bytes.length && bytes[i] !== 0) i += (bytes[i] ?? 0) + 1;
  return i + 1;
}

const colorTable = (flags: number) => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);

function gifMoves(bytes: Uint8Array): boolean {
  let i = 13 + colorTable(bytes[10] ?? 0);
  let frames = 0;
  while (i < bytes.length) {
    if (bytes[i] === 0x2c) {
      frames += 1;
      if (frames > 1) return true;
      // Descriptor, local colour table, LZW code size, then the data.
      i = afterSubBlocks(bytes, i + 11 + colorTable(bytes[i + 9] ?? 0));
    } else if (bytes[i] === 0x21) i = afterSubBlocks(bytes, i + 2);
    else break;
  }
  return false;
}

/** Whether copying keeps only the first frame. */
export function isAnimated(bytes: Uint8Array, format: ImageFormat): boolean {
  if (format === 'gif') return gifMoves(bytes);
  if (format === 'webp') return text(bytes, 12, 16) === 'VP8X' && ((bytes[20] ?? 0) & 0x02) !== 0;
  if (format === 'png') {
    // APNG announces itself with an acTL chunk before the picture data.
    const head = Buffer.from(bytes.subarray(0, 4096));
    const animation = head.indexOf('acTL');
    const data = head.indexOf('IDAT');
    return animation >= 0 && (data < 0 || animation < data);
  }
  return false;
}

/** macOS's own converter, on a private temporary copy. */
export async function sipsToPng(bytes: Uint8Array, format: ImageFormat): Promise<Uint8Array> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'qc-copy-'));
  try {
    const source = path.join(dir, `picture.${format}`);
    const target = path.join(dir, 'picture.png');
    await writeFile(source, bytes);
    await new Promise<void>((resolve, reject) => {
      execFile(
        '/usr/bin/sips',
        ['-s', 'format', 'png', source, '--out', target],
        { timeout: 30_000 },
        (error) => {
          if (error === null) resolve();
          else reject(new Error('sips could not convert the picture', { cause: error }));
        },
      );
    });
    return new Uint8Array(await readFile(target));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function download(url: string, headers: HeadersInit, deps: CopyDeps): Promise<Response> {
  const res = await deps.fetcher(url, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new CopyFailure('unavailable');
  return res;
}

async function body(res: Response): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > PICTURE_MAX_BYTES) {
    await res.body?.cancel();
    throw new CopyFailure('too_large');
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > PICTURE_MAX_BYTES) throw new CopyFailure('too_large');
  return bytes;
}

/** The bytes to copy, and whether they are only a thumbnail of what is shown. */
async function load(
  picture: CopyPicture,
  deps: CopyDeps,
): Promise<{ bytes: Uint8Array; thumbnail: boolean }> {
  if ('data' in picture) return { bytes: picture.data, thumbnail: false };
  const service = deps.service;
  if (service === null) throw new CopyFailure('unavailable');
  if ('url' in picture) {
    const url = serviceUrl(picture.url, service.baseUrl);
    if (url === null) throw new CopyFailure('unavailable');
    const bytes = await body(await download(url.href, {}, deps));
    return { bytes, thumbnail: url.pathname.endsWith('/thumbnail') };
  }
  const asset = new URL(`/api/v1/assets/${picture.assetId}/`, service.baseUrl);
  const headers = { Authorization: `Bearer ${service.token}` };
  const original = await download(new URL('stream', asset).href, headers, deps);
  if (original.headers.get('content-type')?.startsWith('image/') === true)
    return { bytes: await body(original), thumbnail: false };
  // A video (or another file) shown by its picture: copy that picture.
  await original.body?.cancel();
  const small = await download(new URL('thumbnail', asset).href, headers, deps);
  return { bytes: await body(small), thumbnail: true };
}

async function bitmap(bytes: Uint8Array, format: ImageFormat, deps: CopyDeps): Promise<Bitmap> {
  try {
    const readable =
      format === 'png' || format === 'jpeg' ? bytes : await deps.convert(bytes, format);
    const image = deps.decode(readable);
    if (!image.isEmpty()) return image;
  } catch {
    // Reported below: a damaged file and an unsupported one look the same to the person.
  }
  throw new CopyFailure('unreadable');
}

export async function copyPicture(picture: CopyPicture, deps: CopyDeps): Promise<CopyImageResult> {
  try {
    const { bytes, thumbnail } = await load(picture, deps).catch((e: unknown) => {
      throw e instanceof CopyFailure ? e : new CopyFailure('unavailable');
    });
    const format = sniffImage(bytes);
    if (format === null) throw new CopyFailure('unreadable');
    const notes: CopyImageNote[] = thumbnail ? ['thumbnail'] : [];
    if (isAnimated(bytes, format)) notes.push('still');
    let image = await bitmap(bytes, format, deps);
    const { width, height } = image.getSize();
    if (Math.max(width, height) > COPY_MAX_EDGE) {
      const edge = width >= height ? { width: COPY_MAX_EDGE } : { height: COPY_MAX_EDGE };
      image = image.resize({ ...edge, quality: 'best' });
      notes.push('scaled');
    }
    await deps.write(image).catch(() => {
      throw new CopyFailure('clipboard');
    });
    return { ok: true, notes };
  } catch (e) {
    if (e instanceof CopyFailure) return { ok: false, reason: e.reason };
    throw e;
  }
}
