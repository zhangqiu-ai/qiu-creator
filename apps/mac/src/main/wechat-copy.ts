import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { WechatPicture } from '../shared/bridge.js';

/**
 * 複製到公眾號 in the main process (QC-136): the clipboard (HTML and plain
 * text, or one picture), 全部匯出… into a folder and 另存成 HTML 檔…. Pictures
 * come either as PNG bytes the renderer drew (formulas, diagrams) or as a
 * media URL of the local service, which only the main process fetches: it
 * checks the URL belongs to the service, so the renderer cannot make it
 * fetch anything else.
 */

/** The biggest picture copied or exported (a large photo is well under this). */
export const PICTURE_MAX_BYTES = 64 * 1024 * 1024;
/** The biggest HTML written to the clipboard or a file. */
export const HTML_MAX_CHARS = 8 * 1024 * 1024;

export function isPicture(value: unknown): value is WechatPicture {
  if (typeof value !== 'object' || value === null) return false;
  if ('data' in value)
    return value.data instanceof Uint8Array && value.data.byteLength <= PICTURE_MAX_BYTES;
  if ('url' in value) return typeof value.url === 'string' && value.url.length < 4096;
  return false;
}

export function isRichContent(value: unknown): value is { html: string; text: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'html' in value &&
    'text' in value &&
    typeof value.html === 'string' &&
    typeof value.text === 'string' &&
    value.html.length <= HTML_MAX_CHARS &&
    value.text.length <= HTML_MAX_CHARS
  );
}

/** Only a URL on the service itself, over http(s), with no credentials in it. */
export function serviceUrl(url: string, baseUrl: string): URL | null {
  let u: URL;
  let base: URL;
  try {
    u = new URL(url);
    base = new URL(baseUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.origin !== base.origin || u.username !== '' || u.password !== '') return null;
  return u;
}

export type FetchLike = (
  url: string,
  init: { redirect: 'error'; signal: AbortSignal },
) => Promise<Response>;

/** The bytes of a picture: as given, or fetched from the service. */
export async function pictureBytes(
  picture: WechatPicture,
  baseUrl: string | null,
  fetcher: FetchLike,
): Promise<Uint8Array> {
  if ('data' in picture) return picture.data;
  const u = baseUrl === null ? null : serviceUrl(picture.url, baseUrl);
  if (u === null) throw new Error('not a service URL');
  const res = await fetcher(u.href, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
  const length = Number(res.headers.get('content-length') ?? '0');
  if (length > PICTURE_MAX_BYTES) throw new Error('too large');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > PICTURE_MAX_BYTES) throw new Error('too large');
  return buf;
}

/** A file name with no folders in it, never overwriting: `01-a.jpg`, then `01-a (2).jpg`. */
export function freeName(folder: string, wanted: string): string {
  const base = path.basename(wanted).replace(/^\.+/, '') || 'image';
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  let name = base;
  for (let i = 2; existsSync(path.join(folder, name)); i += 1)
    name = `${stem} (${String(i)})${ext}`;
  return name;
}

export interface ExportItem {
  picture: WechatPicture;
  fileName: string;
}

export function isExportList(value: unknown): value is ExportItem[] {
  return (
    Array.isArray(value) &&
    value.length <= 500 &&
    value.every(
      (v: unknown) =>
        typeof v === 'object' &&
        v !== null &&
        'fileName' in v &&
        'picture' in v &&
        typeof v.fileName === 'string' &&
        v.fileName.length <= 255 &&
        isPicture(v.picture),
    )
  );
}

/** Writes every picture into `folder`; returns how many were written. */
export async function exportPictures(
  folder: string,
  items: readonly ExportItem[],
  baseUrl: string | null,
  fetcher: FetchLike,
): Promise<number> {
  await mkdir(folder, { recursive: true });
  let written = 0;
  for (const item of items) {
    const bytes = await pictureBytes(item.picture, baseUrl, fetcher);
    await writeFile(path.join(folder, freeName(folder, item.fileName)), bytes, { flag: 'wx' });
    written += 1;
  }
  return written;
}

/** A whole HTML file around the article, so a browser shows it as the editor would get it. */
export function htmlDocument(title: string, body: string): string {
  const safeTitle = title.replace(/[&<>]/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;',
  );
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>${safeTitle}</title></head><body>\n${body}\n</body></html>\n`;
}

/** `一人寫作的週末流程.html`: the title without characters a file system dislikes. */
export function htmlFileName(title: string): string {
  const safe = safeFileChars(title).trim().slice(0, 120);
  return `${safe === '' ? 'article' : safe}.html`;
}

/** Characters a file name cannot hold (slashes, colons, quotes, control characters) become 「-」. */
function safeFileChars(name: string): string {
  return Array.from(name)
    .map((ch) => (ch.charCodeAt(0) < 32 || '/\\:*?"<>|'.includes(ch) ? '-' : ch))
    .join('');
}
