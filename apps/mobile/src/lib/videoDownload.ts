/**
 * Compatibility re-exports for video download helpers.
 * New code should import from `./mediaDownload` directly.
 */
import { isDownloadableMediaUrl, sanitizeDownloadFilename } from './mediaDownload.ts';

export {
  downloadMediaToCache,
  getShareOptionsForFilename,
  isDownloadableMediaUrl,
  sanitizeDownloadFilename,
  saveMediaToPhotos,
  shareMediaFile,
  type CachedMediaFile,
  type DownloadMediaOptions,
  type MediaDownloadAdapter,
  type MediaDownloadKind,
  type SaveMediaToPhotosResult,
  type ShareLocalFileOptions,
  type ShareMediaFileResult,
} from './mediaDownload.ts';

export function isDownloadableVideoUrl(url: string | null | undefined): url is string {
  return isDownloadableMediaUrl(url);
}

export function suggestVideoFilename(title?: string | null, url?: string | null): string {
  return sanitizeDownloadFilename(title, url, 'video');
}
