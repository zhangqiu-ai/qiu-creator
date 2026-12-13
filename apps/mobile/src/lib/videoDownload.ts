/**
 * Pure helpers for downloading / saving signed video URLs to the user's phone
 * using the native iOS share/save sheet (`Share.share`) with optional fallback
 * to `Linking.openURL`. Kept free of static React Native imports so Node unit
 * tests can exercise every branch directly.
 */

export interface VideoSaveAdapter {
  shareUrl: (params: { url: string; title?: string }) => Promise<'shared' | 'dismissed'>;
  openUrl?: (url: string) => Promise<void>;
}

export type VideoDownloadResult =
  | { status: 'shared'; filename: string }
  | { status: 'dismissed'; filename: string }
  | { status: 'error'; reason: string };

const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv']);

export function isDownloadableVideoUrl(url: string | null | undefined): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return /^https?:\/\/.+/i.test(trimmed) || /^file:\/\/.+/i.test(trimmed);
}

function extractVideoExtension(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const clean = raw.split(/[?#]/)[0] ?? raw;
  const dot = clean.lastIndexOf('.');
  if (dot < 0 || dot === clean.length - 1) return null;
  const ext = clean.slice(dot + 1).toLowerCase();
  return VIDEO_EXTENSIONS.has(ext) ? ext : null;
}

export function suggestVideoFilename(title?: string | null, url?: string | null): string {
  const trimmedTitle = (title ?? '').trim();
  const titleExt = extractVideoExtension(trimmedTitle);
  const urlExt = extractVideoExtension(url);
  const ext = titleExt ?? urlExt ?? 'mp4';

  const baseRaw = titleExt !== null ? trimmedTitle.slice(0, -(titleExt.length + 1)) : trimmedTitle;
  const sanitized = baseRaw
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = sanitized === '' ? 'video' : sanitized;
  return `${base}.${ext}`;
}

export async function saveVideoToPhone(options: {
  url: string | null | undefined;
  title?: string;
  adapter: VideoSaveAdapter;
}): Promise<VideoDownloadResult> {
  if (!isDownloadableVideoUrl(options.url)) {
    return { status: 'error', reason: 'Invalid video URL' };
  }

  const url = options.url.trim();
  const filename = suggestVideoFilename(options.title, url);

  try {
    const outcome = await options.adapter.shareUrl({ url, title: filename });
    return { status: outcome, filename };
  } catch (err) {
    if (options.adapter.openUrl !== undefined) {
      try {
        await options.adapter.openUrl(url);
        return { status: 'shared', filename };
      } catch (openErr) {
        return {
          status: 'error',
          reason: openErr instanceof Error ? openErr.message : String(openErr),
        };
      }
    }
    return {
      status: 'error',
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
