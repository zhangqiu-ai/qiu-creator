/**
 * Expo SDK 58 native adapter for `mediaDownload.ts`:
 * - `expo-file-system` (`File`, `Directory`, `Paths`) for streaming binary downloads to local cache
 * - `expo-media-library` (`requestPermissionsAsync(true)` + `Asset.create`) for direct save to Photos
 * - `expo-sharing` (`isAvailableAsync` + `shareAsync`) for sharing the local `file://` binary
 */
import { Directory, File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import type { MediaDownloadAdapter } from './mediaDownload';

const CACHE_SUBDIR = 'qc-media-downloads';

export const expoMediaDownloadAdapter: MediaDownloadAdapter = {
  downloadToCache: async ({ url, filename, onProgress }) => {
    if (url.startsWith('file://')) {
      const existing = new File(url);
      const info = existing.info();
      const size = info.exists && typeof info.size === 'number' ? info.size : 0;
      return {
        uri: existing.uri,
        size,
        cleanup: () => Promise.resolve(),
      };
    }

    const rootDir = new Directory(Paths.cache, CACHE_SUBDIR);
    rootDir.create({ idempotent: true, intermediates: true });

    const runDir = new Directory(
      rootDir,
      `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    runDir.create({ idempotent: true, intermediates: true });

    const targetFile = new File(runDir, filename);
    const cleanup = (): Promise<void> => {
      try {
        if (runDir.exists) {
          runDir.delete();
        }
      } catch {
        // Ignore temporary cache cleanup failures.
      }
      return Promise.resolve();
    };

    try {
      const downloaded = await File.downloadFileAsync(url, targetFile, {
        idempotent: true,
        onProgress:
          onProgress !== undefined
            ? (progress) => {
                if (progress.totalBytes > 0) {
                  const fraction = Math.max(
                    0,
                    Math.min(1, progress.bytesWritten / progress.totalBytes),
                  );
                  onProgress(fraction);
                }
              }
            : undefined,
      });

      const info = downloaded.info();
      const size = info.exists && typeof info.size === 'number' ? info.size : 0;
      return {
        uri: downloaded.uri,
        size,
        cleanup,
      };
    } catch (err) {
      await cleanup();
      throw err;
    }
  },

  requestPhotosWritePermission: async () => {
    const permission = await MediaLibrary.requestPermissionsAsync(true);
    return permission.granted;
  },

  saveLocalFileToPhotos: async (localUri) => {
    await MediaLibrary.Asset.create(localUri);
  },

  isSharingAvailable: async () => Sharing.isAvailableAsync(),

  shareLocalFile: async (localUri, options) => {
    await Sharing.shareAsync(localUri, {
      UTI: options.uti,
      mimeType: options.mimeType,
      dialogTitle: options.dialogTitle,
    });
  },
};
