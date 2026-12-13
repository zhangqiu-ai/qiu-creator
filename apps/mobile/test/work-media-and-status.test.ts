import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { WorkDetail } from '@qiu-creator/contracts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setSystemLocaleTagsForTesting } from '../src/i18n/index.ts';
import { workStatusLabel, workTypeLabel } from '../src/lib/format.ts';
import {
  isDownloadableVideoUrl,
  saveVideoToPhone,
  suggestVideoFilename,
} from '../src/lib/videoDownload.ts';
import {
  isPlayableVideoAsset,
  loadWorkMediaBundle,
  stripThumbnailUri,
  type ResolvedWorkAsset,
} from '../src/lib/workMedia.ts';

function makeAsset(overrides: Partial<ResolvedWorkAsset> = {}): ResolvedWorkAsset {
  return {
    key: 'a-1',
    assetId: 'asset-1',
    path: 'assets/clip.mp4',
    label: 'clip.mp4',
    kind: 'video',
    isCover: false,
    thumbUrl: 'https://mac.local/thumb/1',
    fullUrl: 'https://mac.local/stream/1',
    durationSeconds: 42,
    missing: false,
    ...overrides,
  };
}

void describe('workMedia video strip helpers', async () => {
  await it('never falls back to video stream fullUrl for strip thumbnails', () => {
    const videoWithThumb = makeAsset({
      kind: 'video',
      thumbUrl: 'https://mac.local/thumb/v1',
      fullUrl: 'https://mac.local/stream/v1.mp4',
    });
    assert.equal(stripThumbnailUri(videoWithThumb), 'https://mac.local/thumb/v1');

    const videoWithoutThumb = makeAsset({
      kind: 'video',
      thumbUrl: null,
      fullUrl: 'https://mac.local/stream/v1.mp4',
    });
    assert.equal(stripThumbnailUri(videoWithoutThumb), null);

    const imageWithoutThumb = makeAsset({
      kind: 'image',
      thumbUrl: null,
      fullUrl: 'https://mac.local/stream/photo.jpg',
    });
    assert.equal(stripThumbnailUri(imageWithoutThumb), 'https://mac.local/stream/photo.jpg');

    const missingVideo = makeAsset({ missing: true });
    assert.equal(stripThumbnailUri(missingVideo), null);
  });

  await it('identifies playable video assets accurately', () => {
    assert.equal(isPlayableVideoAsset(makeAsset()), true);
    assert.equal(isPlayableVideoAsset(makeAsset({ fullUrl: null, assetId: 'asset-2' })), true);
    assert.equal(isPlayableVideoAsset(makeAsset({ fullUrl: null, assetId: null })), false);
    assert.equal(isPlayableVideoAsset(makeAsset({ missing: true })), false);
    assert.equal(isPlayableVideoAsset(makeAsset({ kind: 'image' })), false);
  });

  await it('keeps video thumbUrl and fullUrl separate and preserves durationSeconds in loadWorkMediaBundle', async () => {
    const stubClient = {
      works: {
        media: () =>
          Promise.resolve({
            items: [
              {
                src: 'assets/demo.mp4',
                path: 'assets/demo.mp4',
                asset_id: null,
                kind: 'video',
                status: 'resolved',
                url: '/api/v1/media/signed/demo.mp4',
                bytes: 1024,
                mime_type: 'video/mp4',
              },
            ],
          }),
      },
      workAssets: {
        list: () =>
          Promise.resolve({
            items: [
              {
                role: 'body',
                asset: {
                  id: 'vid-1',
                  kind: 'video',
                  display_name: 'Demo Clip',
                  original_name: 'demo-clip.mp4',
                  duration: 85,
                  bytes: 2048,
                  mime_type: 'video/mp4',
                },
              },
            ],
          }),
      },
      media: {
        signedAssetUrls: (input: { asset_ids: string[]; variant: 'thumbnail' | 'stream' }) => {
          if (input.variant === 'thumbnail') {
            return Promise.resolve({ items: [{ asset_id: 'vid-1', url: '/signed/thumb/vid-1' }] });
          }
          return Promise.resolve({ items: [] });
        },
        absoluteUrl: (path: string) => `https://mac.local${path}`,
      },
    } as unknown as CreatorHubClient;

    const stubWork = {
      id: 'work-1',
      storage_mode: 'managed',
      media: null,
    } as unknown as WorkDetail;

    const bundle = await loadWorkMediaBundle(stubClient, stubWork, []);
    const linkedVideo = bundle.assets.find((a) => a.assetId === 'vid-1');
    assert.ok(linkedVideo !== undefined);
    assert.equal(linkedVideo.thumbUrl, 'https://mac.local/signed/thumb/vid-1');
    assert.equal(linkedVideo.fullUrl, null);
    assert.equal(linkedVideo.durationSeconds, 85);

    const refVideo = bundle.assets.find((a) => a.path === 'assets/demo.mp4');
    assert.ok(refVideo !== undefined);
    assert.equal(refVideo.kind, 'video');
    assert.equal(refVideo.thumbUrl, null);
    assert.equal(refVideo.fullUrl, 'https://mac.local/api/v1/media/signed/demo.mp4');
  });
});

void describe('videoDownload helpers', async () => {
  await it('validates downloadable video URLs', () => {
    assert.equal(isDownloadableVideoUrl('https://mac.ts.net/api/v1/media/signed/1'), true);
    assert.equal(isDownloadableVideoUrl('http://192.168.1.5:7420/video.mp4'), true);
    assert.equal(isDownloadableVideoUrl('file:///tmp/video.mov'), true);
    assert.equal(isDownloadableVideoUrl(''), false);
    assert.equal(isDownloadableVideoUrl(null), false);
    assert.equal(isDownloadableVideoUrl('ftp://example.com/v.mp4'), false);
  });

  await it('suggests clean video filenames with preserved extensions', () => {
    assert.equal(
      suggestVideoFilename('My Vlog', 'https://mac.local/stream/clip.mov?sig=1'),
      'My Vlog.mov',
    );
    assert.equal(suggestVideoFilename('clip.mp4', 'https://mac.local/stream/123'), 'clip.mp4');
    assert.equal(suggestVideoFilename('a/b:c*d', 'https://mac.local/stream/123'), 'a b c d.mp4');
    assert.equal(suggestVideoFilename('', null), 'video.mp4');
  });

  await it('shares via adapter, falls back to openUrl, and reports errors cleanly', async () => {
    const shared = await saveVideoToPhone({
      url: 'https://mac.local/stream/1.mp4',
      title: 'Intro',
      adapter: {
        shareUrl: ({ url, title }) => {
          assert.equal(url, 'https://mac.local/stream/1.mp4');
          assert.equal(title, 'Intro.mp4');
          return Promise.resolve('shared');
        },
      },
    });
    assert.deepEqual(shared, { status: 'shared', filename: 'Intro.mp4' });

    const dismissed = await saveVideoToPhone({
      url: 'https://mac.local/stream/1.mp4',
      title: 'Intro',
      adapter: {
        shareUrl: () => Promise.resolve('dismissed'),
      },
    });
    assert.deepEqual(dismissed, { status: 'dismissed', filename: 'Intro.mp4' });

    let openedUrl: string | null = null;
    const fallback = await saveVideoToPhone({
      url: 'https://mac.local/stream/1.mp4',
      title: 'Intro',
      adapter: {
        shareUrl: () => Promise.reject(new Error('share sheet unavailable')),
        openUrl: (url) => {
          openedUrl = url;
          return Promise.resolve();
        },
      },
    });
    assert.equal(openedUrl, 'https://mac.local/stream/1.mp4');
    assert.deepEqual(fallback, { status: 'shared', filename: 'Intro.mp4' });

    const invalid = await saveVideoToPhone({
      url: null,
      adapter: { shareUrl: () => Promise.resolve('shared') },
    });
    assert.equal(invalid.status, 'error');
  });
});

void describe('work type and published status labels across locales', async () => {
  await it('returns localized work type and published status labels', () => {
    setSystemLocaleTagsForTesting(['zh-Hant']);
    assert.equal(workTypeLabel('article'), '長文');
    assert.equal(workTypeLabel('image'), '圖文');
    assert.equal(workTypeLabel('video'), '視頻腳本');
    assert.equal(workStatusLabel('published'), '已發布');

    setSystemLocaleTagsForTesting(['zh-Hans']);
    assert.equal(workTypeLabel('article'), '长文');
    assert.equal(workTypeLabel('image'), '图文');
    assert.equal(workStatusLabel('published'), '已发布');

    setSystemLocaleTagsForTesting(['en-US']);
    assert.equal(workTypeLabel('article'), 'Article');
    assert.equal(workTypeLabel('image'), 'Image Post');
    assert.equal(workStatusLabel('published'), 'Published');

    setSystemLocaleTagsForTesting(null);
  });
});
