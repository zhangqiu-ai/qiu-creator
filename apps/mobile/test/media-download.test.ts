import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  downloadMediaToCache,
  getShareOptionsForFilename,
  isDownloadableMediaUrl,
  sanitizeDownloadFilename,
  saveMediaToPhotos,
  shareMediaFile,
  type MediaDownloadAdapter,
  type ShareLocalFileOptions,
} from '../src/lib/mediaDownload.ts';

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function makeStubAdapter(overrides: Partial<MediaDownloadAdapter> = {}): MediaDownloadAdapter {
  return {
    downloadToCache: ({ filename, onProgress }) => {
      onProgress?.(0.5);
      onProgress?.(1);
      return Promise.resolve({
        uri: `file:///var/mobile/Caches/qc-media-downloads/${filename}`,
        size: 128_000,
        status: 200,
        cleanup: () => Promise.resolve(),
      });
    },
    requestPhotosWritePermission: () => Promise.resolve(true),
    saveLocalFileToPhotos: () => Promise.resolve(),
    isSharingAvailable: () => Promise.resolve(true),
    shareLocalFile: () => Promise.resolve(),
    ...overrides,
  };
}

void describe('mediaDownload filename & URL helpers', async () => {
  await it('validates downloadable media URLs', () => {
    assert.equal(isDownloadableMediaUrl('http://192.168.1.142:7420/api/v1/media/signed/1'), true);
    assert.equal(isDownloadableMediaUrl('https://mac.ts.net/api/v1/media/signed/2'), true);
    assert.equal(isDownloadableMediaUrl('file:///tmp/demo.mp4'), true);
    assert.equal(isDownloadableMediaUrl(''), false);
    assert.equal(isDownloadableMediaUrl(null), false);
    assert.equal(isDownloadableMediaUrl('ftp://mac.local/a.mp4'), false);
  });

  await it('sanitizes video and image filenames with accurate extensions', () => {
    assert.equal(
      sanitizeDownloadFilename(
        'My Vlog',
        'http://192.168.1.142:7420/stream/clip.mov?sig=abc',
        'video',
      ),
      'My Vlog.mov',
    );
    assert.equal(
      sanitizeDownloadFilename(
        'cover:draft/1*2',
        'https://mac.local/signed/123',
        'image',
        'image/png',
      ),
      'cover draft 1 2.png',
    );
    assert.equal(
      sanitizeDownloadFilename('hero.webp', 'https://mac.local/signed/123', 'image'),
      'hero.webp',
    );
    assert.equal(
      sanitizeDownloadFilename('', 'https://mac.local/signed/photo.heic?token=xyz', 'image'),
      'image.heic',
    );
    assert.equal(sanitizeDownloadFilename('', null, 'image'), 'image.jpg');
    assert.equal(sanitizeDownloadFilename('', null, 'video'), 'video.mp4');
  });

  await it('maps share options cleanly without double-extension traps for .jpg', () => {
    assert.deepEqual(getShareOptionsForFilename('clip.mp4'), {
      uti: 'public.mpeg-4',
      mimeType: 'video/mp4',
      dialogTitle: 'clip.mp4',
    });
    assert.deepEqual(getShareOptionsForFilename('poster.png'), {
      uti: 'public.png',
      mimeType: 'image/png',
      dialogTitle: 'poster.png',
    });
    assert.deepEqual(getShareOptionsForFilename('photo.jpg'), {
      dialogTitle: 'photo.jpg',
    });
  });
});

void describe('downloadMediaToCache', async () => {
  await it('rejects non-2xx responses, non-file URIs, and empty files while cleaning up', async () => {
    let cleaned = 0;
    await assert.rejects(
      () =>
        downloadMediaToCache('http://192.168.1.142:7420/video', {
          kind: 'video',
          adapter: makeStubAdapter({
            downloadToCache: () =>
              Promise.resolve({
                uri: 'file:///tmp/bad.mp4',
                size: 100,
                status: 404,
                cleanup: () => {
                  cleaned += 1;
                  return Promise.resolve();
                },
              }),
          }),
        }),
      /HTTP 404/,
    );
    assert.equal(cleaned, 1);

    await assert.rejects(
      () =>
        downloadMediaToCache('http://192.168.1.142:7420/video', {
          kind: 'video',
          adapter: makeStubAdapter({
            downloadToCache: () =>
              Promise.resolve({
                uri: 'http://192.168.1.142:7420/video.mp4',
                size: 100,
                status: 200,
                cleanup: () => {
                  cleaned += 1;
                  return Promise.resolve();
                },
              }),
          }),
        }),
      /local file:\/\//,
    );
    assert.equal(cleaned, 2);

    await assert.rejects(
      () =>
        downloadMediaToCache('http://192.168.1.142:7420/photo', {
          kind: 'image',
          adapter: makeStubAdapter({
            downloadToCache: () =>
              Promise.resolve({
                uri: 'file:///tmp/empty.jpg',
                size: 0,
                status: 200,
                cleanup: () => {
                  cleaned += 1;
                  return Promise.resolve();
                },
              }),
          }),
        }),
      /empty/i,
    );
    assert.equal(cleaned, 3);
  });
});

void describe('saveMediaToPhotos', async () => {
  await it('saves real local file:// binary to Photos and always cleans up cache', async () => {
    let savedUri: string | null = null;
    let cleaned = false;
    const progressEvents: number[] = [];

    const result = await saveMediaToPhotos('http://192.168.1.142:7420/api/v1/media/signed/v1', {
      kind: 'video',
      title: 'Launch Demo',
      onProgress: (fraction) => progressEvents.push(fraction),
      adapter: makeStubAdapter({
        downloadToCache: ({ filename, onProgress }) => {
          onProgress?.(0.4);
          onProgress?.(1);
          return Promise.resolve({
            uri: `file:///cache/${filename}`,
            size: 512_000,
            status: 200,
            cleanup: () => {
              cleaned = true;
              return Promise.resolve();
            },
          });
        },
        saveLocalFileToPhotos: (localUri) => {
          savedUri = localUri;
          return Promise.resolve();
        },
      }),
    });

    assert.deepEqual(result, { ok: true, filename: 'Launch Demo.mp4' });
    assert.equal(savedUri, 'file:///cache/Launch Demo.mp4');
    assert.equal(cleaned, true);
    assert.deepEqual(progressEvents, [0.4, 1]);
  });

  await it('returns permission_denied without downloading when Photos access is denied', async () => {
    let downloadCalled = false;
    const result = await saveMediaToPhotos('http://192.168.1.142:7420/api/v1/media/signed/img1', {
      kind: 'image',
      title: 'Cover',
      adapter: makeStubAdapter({
        requestPhotosWritePermission: () => Promise.resolve(false),
        downloadToCache: () => {
          downloadCalled = true;
          return Promise.reject(new Error('should not download'));
        },
      }),
    });

    assert.deepEqual(result, { ok: false, reason: 'permission_denied' });
    assert.equal(downloadCalled, false);
  });

  await it('cleans up temporary cache file even if saving to Photos fails', async () => {
    let cleaned = false;
    const result = await saveMediaToPhotos('http://192.168.1.142:7420/api/v1/media/signed/img2', {
      kind: 'image',
      title: 'Poster',
      contentType: 'image/png',
      adapter: makeStubAdapter({
        downloadToCache: ({ filename }) =>
          Promise.resolve({
            uri: `file:///cache/${filename}`,
            size: 4096,
            status: 200,
            cleanup: () => {
              cleaned = true;
              return Promise.resolve();
            },
          }),
        saveLocalFileToPhotos: () => Promise.reject(new Error('disk full')),
      }),
    });

    assert.deepEqual(result, { ok: false, reason: 'save_failed', message: 'disk full' });
    assert.equal(cleaned, true);
  });
});

void describe('shareMediaFile', async () => {
  await it('passes a local file:// URI (never an HTTP LAN URL) to Sharing.shareAsync and cleans up', async () => {
    const sharedUris: string[] = [];
    const sharedOptionsList: ShareLocalFileOptions[] = [];
    let cleaned = false;

    const lanUrl = 'http://192.168.1.142:7420/api/v1/media/signed/clip-99';
    const result = await shareMediaFile(lanUrl, {
      kind: 'video',
      title: 'Clip 99',
      adapter: makeStubAdapter({
        downloadToCache: ({ filename }) =>
          Promise.resolve({
            uri: `file:///var/mobile/Caches/qc-media-downloads/${filename}`,
            size: 2_000_000,
            status: 200,
            cleanup: () => {
              cleaned = true;
              return Promise.resolve();
            },
          }),
        shareLocalFile: (localUri, opts) => {
          sharedUris.push(localUri);
          sharedOptionsList.push(opts);
          return Promise.resolve();
        },
      }),
    });

    assert.equal(result.ok, true);
    assert.equal(sharedUris.length, 1);
    const sharedUri = sharedUris[0] ?? '';
    assert.equal(sharedUri.startsWith('file://'), true);
    assert.equal(sharedUri.includes('192.168.1.142'), false);
    assert.deepEqual(sharedOptionsList[0], {
      uti: 'public.mpeg-4',
      mimeType: 'video/mp4',
      dialogTitle: 'Clip 99.mp4',
    });
    assert.equal(cleaned, true);
  });

  await it('shares images as local file:// binaries with accurate extension', async () => {
    const sharedUris: string[] = [];
    const result = await shareMediaFile('http://192.168.1.142:7420/api/v1/media/signed/img-7', {
      kind: 'image',
      title: 'Cover Shot',
      contentType: 'image/png',
      adapter: makeStubAdapter({
        shareLocalFile: (localUri) => {
          sharedUris.push(localUri);
          return Promise.resolve();
        },
      }),
    });

    assert.equal(result.ok, true);
    assert.equal(sharedUris[0], 'file:///var/mobile/Caches/qc-media-downloads/Cover Shot.png');
  });

  await it('reports unavailable when device sharing is unsupported', async () => {
    const result = await shareMediaFile('http://192.168.1.142:7420/api/v1/media/signed/img-7', {
      kind: 'image',
      adapter: makeStubAdapter({
        isSharingAvailable: () => Promise.resolve(false),
      }),
    });

    assert.deepEqual(result, {
      ok: false,
      reason: 'unavailable',
      message: 'File sharing is not available on this device',
    });
  });
});

void describe('mobile UI & config wiring for real binary media download', async () => {
  await it('wires VideoPlayerModal, ImageLightboxModal, and AssetDetailSheet to useMediaDownloadAction without Share.share URL sharing', () => {
    const videoSrc = readFileSync(
      resolve(MOBILE_ROOT, 'src/components/VideoPlayerModal.tsx'),
      'utf8',
    );
    assert.equal(videoSrc.includes('Share.share'), false);
    assert.equal(videoSrc.includes('useMediaDownloadAction'), true);
    assert.equal(videoSrc.includes('square.and.arrow.down'), true);

    const imageSrc = readFileSync(
      resolve(MOBILE_ROOT, 'src/components/ImageLightboxModal.tsx'),
      'utf8',
    );
    assert.equal(imageSrc.includes('useMediaDownloadAction'), true);
    assert.equal(imageSrc.includes('square.and.arrow.down'), true);
    assert.equal(imageSrc.includes("kind: 'image'"), true);

    const detailSrc = readFileSync(
      resolve(MOBILE_ROOT, 'src/components/AssetDetailSheet.tsx'),
      'utf8',
    );
    assert.equal(detailSrc.includes('useMediaDownloadAction'), true);
    assert.equal(detailSrc.includes('signedAssetUrls'), true);
    assert.equal(detailSrc.includes('square.and.arrow.down'), true);
  });

  await it('declares NSPhotoLibraryAddUsageDescription and expo-media-library plugin in app.json', () => {
    const appJson = JSON.parse(readFileSync(resolve(MOBILE_ROOT, 'app.json'), 'utf8')) as {
      expo: {
        ios: { infoPlist: Record<string, unknown> };
        plugins: unknown[];
      };
    };
    assert.equal(typeof appJson.expo.ios.infoPlist.NSPhotoLibraryAddUsageDescription, 'string');
    const hasMediaLibraryPlugin = appJson.expo.plugins.some(
      (entry) =>
        entry === 'expo-media-library' ||
        (Array.isArray(entry) && entry[0] === 'expo-media-library'),
    );
    assert.equal(hasMediaLibraryPlugin, true);
  });
});
