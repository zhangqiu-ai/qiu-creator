/**
 * Pure, injectable helpers for downloading signed remote media (videos & images)
 * into a local `file://` cache path and saving directly into iPhone Photos or
 * handing off the real local binary file to the native iOS Share Sheet / Files.
 *
 * Kept free of static React Native / Expo native imports so Node unit tests can
 * exercise every branch directly.
 */

export type MediaDownloadKind = 'image' | 'video';

export interface CachedMediaFile {
  uri: string;
  filename: string;
  size: number;
  cleanup: () => Promise<void>;
}

export interface ShareLocalFileOptions {
  mimeType?: string;
  uti?: string;
  dialogTitle?: string;
}

export interface MediaDownloadAdapter {
  downloadToCache: (params: {
    url: string;
    filename: string;
    onProgress?: (fraction: number) => void;
  }) => Promise<{
    uri: string;
    size: number;
    status?: number;
    cleanup: () => Promise<void>;
  }>;
  requestPhotosWritePermission: () => Promise<boolean>;
  saveLocalFileToPhotos: (localUri: string) => Promise<void>;
  isSharingAvailable: () => Promise<boolean>;
  shareLocalFile: (localUri: string, options: ShareLocalFileOptions) => Promise<void>;
}

export interface DownloadMediaOptions {
  title?: string | null;
  kind: MediaDownloadKind;
  contentType?: string | null;
  onProgress?: (fraction: number) => void;
  adapter: MediaDownloadAdapter;
}

export type SaveMediaToPhotosResult =
  | { ok: true; filename: string }
  | { ok: false; reason: 'permission_denied' }
  | { ok: false; reason: 'invalid_url' | 'download_failed' | 'save_failed'; message: string };

export type ShareMediaFileResult =
  | { ok: true; filename: string; localUri: string }
  | {
      ok: false;
      reason: 'invalid_url' | 'unavailable' | 'download_failed' | 'share_failed';
      message: string;
    };

const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv']);
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'heic', 'heif', 'gif', 'avif']);

const CONTENT_TYPE_EXTENSIONS: Readonly<Record<string, string>> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

const MAX_BASE_LENGTH = 80;

export function isDownloadableMediaUrl(url: string | null | undefined): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return /^https?:\/\/.+/i.test(trimmed) || /^file:\/\/.+/i.test(trimmed);
}

function allowedExtensionsFor(kind: MediaDownloadKind): ReadonlySet<string> {
  return kind === 'video' ? VIDEO_EXTENSIONS : IMAGE_EXTENSIONS;
}

function extractExtensionFromRaw(
  raw: string | null | undefined,
  allowed: ReadonlySet<string>,
): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const clean = raw.split(/[?#]/)[0] ?? raw;
  const lastSegment = clean.split('/').pop() ?? clean;
  const dot = lastSegment.lastIndexOf('.');
  if (dot <= 0 || dot === lastSegment.length - 1) return null;
  const ext = lastSegment.slice(dot + 1).toLowerCase();
  return allowed.has(ext) ? ext : null;
}

function extractExtensionFromContentType(
  contentType: string | null | undefined,
  allowed: ReadonlySet<string>,
): string | null {
  if (typeof contentType !== 'string' || contentType.trim() === '') return null;
  const mime = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  const mapped = CONTENT_TYPE_EXTENSIONS[mime];
  return mapped !== undefined && allowed.has(mapped) ? mapped : null;
}

/**
 * Produces a safe local filename that ALWAYS has a valid media extension
 * (`.mp4`/`.mov` for video, `.png`/`.jpg`/`.webp`/`.heic` for image) so iOS
 * Photos and Files recognize the binary file type reliably.
 */
export function sanitizeDownloadFilename(
  title?: string | null,
  url?: string | null,
  kind: MediaDownloadKind = 'video',
  contentType?: string | null,
): string {
  const allowed = allowedExtensionsFor(kind);
  const trimmedTitle = (title ?? '').trim();
  const titleExt = extractExtensionFromRaw(trimmedTitle, allowed);
  const urlExt = extractExtensionFromRaw(url, allowed);
  const mimeExt = extractExtensionFromContentType(contentType, allowed);
  const ext = titleExt ?? urlExt ?? mimeExt ?? (kind === 'video' ? 'mp4' : 'jpg');

  const baseRaw = titleExt !== null ? trimmedTitle.slice(0, -(titleExt.length + 1)) : trimmedTitle;
  const sanitized = baseRaw
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, MAX_BASE_LENGTH)
    .trim();

  const base = sanitized === '' ? (kind === 'video' ? 'video' : 'image') : sanitized;
  return `${base}.${ext}`;
}

/**
 * Maps a sanitized local filename to iOS UTI & MIME hints for `expo-sharing`.
 * Note: for `.jpg`, iOS `UTType("public.jpeg")` has preferred extension `jpeg`,
 * which causes `expo-sharing` to append `.jpeg` (`photo.jpg.jpeg`). Omitting
 * UTI/mimeType for `.jpg` lets iOS infer JPEG natively from `.jpg` cleanly.
 */
export function getShareOptionsForFilename(
  filename: string,
  dialogTitle?: string,
): ShareLocalFileOptions {
  const dot = filename.lastIndexOf('.');
  const ext = dot >= 0 ? filename.slice(dot + 1).toLowerCase() : '';
  const title = dialogTitle ?? filename;

  switch (ext) {
    case 'mp4':
      return { uti: 'public.mpeg-4', mimeType: 'video/mp4', dialogTitle: title };
    case 'mov':
      return { uti: 'com.apple.quicktime-movie', mimeType: 'video/quicktime', dialogTitle: title };
    case 'm4v':
      return { uti: 'com.apple.m4v-video', mimeType: 'video/x-m4v', dialogTitle: title };
    case 'webm':
      return { mimeType: 'video/webm', dialogTitle: title };
    case 'png':
      return { uti: 'public.png', mimeType: 'image/png', dialogTitle: title };
    case 'jpeg':
      return { uti: 'public.jpeg', mimeType: 'image/jpeg', dialogTitle: title };
    case 'jpg':
      return { dialogTitle: title };
    case 'webp':
      return { uti: 'org.webmproject.webp', mimeType: 'image/webp', dialogTitle: title };
    case 'heic':
      return { uti: 'public.heic', mimeType: 'image/heic', dialogTitle: title };
    case 'heif':
      return { uti: 'public.heif', mimeType: 'image/heif', dialogTitle: title };
    case 'gif':
      return { uti: 'com.compuserve.gif', mimeType: 'image/gif', dialogTitle: title };
    default:
      return { dialogTitle: title };
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Downloads a signed HTTP(S) media URL to a local `file://` cache path,
 * verifying HTTP 2xx status (when reported), local `file://` scheme, and
 * non-empty file size.
 */
export async function downloadMediaToCache(
  url: string | null | undefined,
  options: DownloadMediaOptions,
): Promise<CachedMediaFile> {
  if (!isDownloadableMediaUrl(url)) {
    throw new Error('Invalid media URL');
  }

  const trimmedUrl = url.trim();
  const filename = sanitizeDownloadFilename(
    options.title,
    trimmedUrl,
    options.kind,
    options.contentType,
  );

  const result = await options.adapter.downloadToCache({
    url: trimmedUrl,
    filename,
    onProgress: options.onProgress,
  });

  if (result.status !== undefined && (result.status < 200 || result.status >= 300)) {
    await result.cleanup().catch(() => undefined);
    throw new Error(`HTTP ${result.status}`);
  }

  if (!result.uri.startsWith('file://')) {
    await result.cleanup().catch(() => undefined);
    throw new Error('Downloaded file URI must be a local file:// path');
  }

  if (result.size <= 0) {
    await result.cleanup().catch(() => undefined);
    throw new Error('Downloaded media file is empty');
  }

  return {
    uri: result.uri,
    filename,
    size: result.size,
    cleanup: result.cleanup,
  };
}

/**
 * Requests write-only Photos permission, downloads the actual media binary to
 * cache, saves it directly into iPhone Photos, and deletes the temporary cache
 * file in `finally`.
 */
export async function saveMediaToPhotos(
  url: string | null | undefined,
  options: DownloadMediaOptions,
): Promise<SaveMediaToPhotosResult> {
  if (!isDownloadableMediaUrl(url)) {
    return { ok: false, reason: 'invalid_url', message: 'Invalid media URL' };
  }

  let granted: boolean;
  try {
    granted = await options.adapter.requestPhotosWritePermission();
  } catch (err) {
    return { ok: false, reason: 'save_failed', message: errorMessage(err) };
  }

  if (!granted) {
    return { ok: false, reason: 'permission_denied' };
  }

  let cached: CachedMediaFile;
  try {
    cached = await downloadMediaToCache(url, options);
  } catch (err) {
    return { ok: false, reason: 'download_failed', message: errorMessage(err) };
  }

  try {
    await options.adapter.saveLocalFileToPhotos(cached.uri);
    return { ok: true, filename: cached.filename };
  } catch (err) {
    return { ok: false, reason: 'save_failed', message: errorMessage(err) };
  } finally {
    await cached.cleanup().catch(() => undefined);
  }
}

/**
 * Downloads the actual media binary to a local `file://` cache path, presents
 * the native iOS Share Sheet for the real file (Files, AirDrop, WeChat, etc. —
 * NEVER a remote LAN HTTP URL), and cleans up the cache file afterwards.
 */
export async function shareMediaFile(
  url: string | null | undefined,
  options: DownloadMediaOptions & { dialogTitle?: string },
): Promise<ShareMediaFileResult> {
  if (!isDownloadableMediaUrl(url)) {
    return { ok: false, reason: 'invalid_url', message: 'Invalid media URL' };
  }

  const available = await options.adapter.isSharingAvailable();
  if (!available) {
    return {
      ok: false,
      reason: 'unavailable',
      message: 'File sharing is not available on this device',
    };
  }

  let cached: CachedMediaFile;
  try {
    cached = await downloadMediaToCache(url, options);
  } catch (err) {
    return { ok: false, reason: 'download_failed', message: errorMessage(err) };
  }

  try {
    const shareOpts = getShareOptionsForFilename(cached.filename, options.dialogTitle);
    await options.adapter.shareLocalFile(cached.uri, shareOpts);
    return { ok: true, filename: cached.filename, localUri: cached.uri };
  } catch (err) {
    return { ok: false, reason: 'share_failed', message: errorMessage(err) };
  } finally {
    await cached.cleanup().catch(() => undefined);
  }
}
