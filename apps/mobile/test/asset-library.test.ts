import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AssetRecord, ListAssetsQuery, WorkMediaItem } from '@qiu-creator/contracts';
import {
  affectsAssetGrid,
  assetUri,
  EMPTY_PAGE,
  loadWorkImages,
  mergeAssetPage,
  pictureState,
  pictureEvent,
  readLibraryPage,
  searchWorkImages,
  signImages,
} from '../src/lib/assetLibrary.ts';
import { selectImage } from '../src/lib/assetSelection.ts';

function image(id: string): AssetRecord {
  return {
    id,
    kind: 'image',
    path: `photos/${id}.jpg`,
    original_name: `${id}.jpg`,
    mime_type: 'image/jpeg',
    bytes: 403,
    width: 30,
    height: 20,
    duration: null,
    origin: 'upload',
    sha256: 'a'.repeat(64),
    codec: null,
    metadata_status: 'none',
    thumbnail_status: 'ready',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

void describe('mobile asset library and insert picker', () => {
  for (const limit of [60, 120]) {
    void it(`loads every row past 200, retrying the same offset (page size ${limit})`, async () => {
      const records = Array.from({ length: 253 }, (_, i) => image(String(i)));
      const offsets: number[] = [];
      const assets = {
        list({ offset = 0, limit: count = 50, q, kind }: ListAssetsQuery = {}) {
          assert.equal(q, 'cloud');
          assert.equal(kind, 'image');
          offsets.push(offset);
          if (offsets.length === 2) return Promise.reject(new Error('offline'));
          return Promise.resolve({
            limit: count,
            offset,
            total: records.length,
            items: records.slice(offset, offset + count),
          });
        },
      };
      const query = { kind: 'image', q: 'cloud', limit } as const;
      let page = await readLibraryPage(assets, EMPTY_PAGE, query);
      await assert.rejects(readLibraryPage(assets, page, query), /offline/);
      assert.equal(page.assets.length, limit);
      while (page.nextOffset !== null) page = await readLibraryPage(assets, page, query);
      assert.deepEqual(offsets, limit === 60 ? [0, 60, 60, 120, 180, 240] : [0, 120, 120, 240]);
      assert.deepEqual(page.assets, records);
    });
  }

  void it('counts only raw matches for offset and promotes later semantic duplicates', () => {
    const semantic = {
      status: 'ready' as const,
      items: ['x', 'b', 'c'].map((id) => ({ asset: image(id), asset_id: id, score: 0.8 })),
    };
    const first = mergeAssetPage(EMPTY_PAGE, {
      items: [image('a'), image('b')],
      offset: 0,
      total: 5,
      semantic,
    });
    assert.equal(first.semanticCount, 2);
    assert.equal(first.nextOffset, 2);
    const second = mergeAssetPage(first, {
      items: [image('b'), image('c')],
      offset: 2,
      total: 5,
      semantic,
    });
    assert.equal(second.nextOffset, 4);
    assert.deepEqual(
      second.assets.map((a) => a.id),
      ['a', 'b', 'c', 'x'],
    );
    assert.equal(second.semanticCount, 1);
    const end = mergeAssetPage(second, { items: [], offset: 4, total: 5 });
    assert.equal(end.nextOffset, null);
  });

  void it('searches actual work links, front matter, Markdown and variants without scanning the first library page', async () => {
    const fetched: string[] = [];
    const linked = { ...image('late'), tags: ['Coast'], note: '晨光' };
    const photo: WorkMediaItem = {
      kind: 'image',
      path: 'front.jpg',
      asset_id: 'front',
      status: 'present',
      width: null,
      height: null,
      duration_seconds: null,
    };
    const workId = 'current';
    const images = await loadWorkImages(
      {
        workAssets: {
          list(id) {
            assert.equal(id, workId);
            return Promise.resolve({
              items: [
                { role: 'body', position: 0, asset: linked },
                { role: 'cover', position: 0, asset: linked },
                { role: 'video', position: 0, asset: { ...image('video'), kind: 'video' } },
              ],
            });
          },
        },
        works: {
          get(id) {
            assert.equal(id, workId);
            return Promise.resolve({
              media: {
                cover: { kind: 'image', item: photo },
                images: [photo],
                video: null,
                front_matter_invalid: false,
                warnings: [],
              },
            });
          },
          media(id) {
            assert.equal(id, workId);
            return Promise.resolve({
              items: [
                { kind: 'image', asset_id: 'body' },
                { kind: 'image', asset_id: null },
                { kind: 'video', asset_id: 'movie' },
              ],
            });
          },
        },
        variants: {
          list(id) {
            assert.equal(id, workId);
            return Promise.resolve({
              items: [
                {
                  cover: { asset_id: 'cover' },
                  images: ['late', 'front', 'body', 'missing', 'deleted'],
                },
              ],
            });
          },
        },
        assets: {
          get(id) {
            fetched.push(id);
            if (id === 'missing')
              return Promise.reject(Object.assign(new Error('gone'), { status: 404 }));
            return Promise.resolve({
              ...image(id),
              deleted_at: id === 'deleted' ? '2026-01-01' : null,
            });
          },
        },
      },
      workId,
    );
    assert.deepEqual(fetched, ['front', 'body', 'cover', 'missing', 'deleted']);
    assert.deepEqual(
      images.map((a) => a.id),
      ['late', 'front', 'body', 'cover'],
    );
    assert.deepEqual(searchWorkImages(images, ' ＣＯＡＳＴ '), [linked]);
    assert.deepEqual(searchWorkImages(images, '晨光'), [linked]);
    assert.deepEqual(
      searchWorkImages(images, 'FRONT').map((a) => a.id),
      ['front'],
    );
    assert.deepEqual(searchWorkImages(images, 'other work'), []);
  });

  void it('does not reset pagination when fetching a thumbnail triggers an asset update', () => {
    const event = {
      entity: 'asset',
      entity_id: 'late',
      action: 'asset.updated',
      data: { thumbnail_status: 'ready', width: 30, height: 20 },
    } as const;
    assert.equal(affectsAssetGrid(event), false);
    assert.equal(affectsAssetGrid({ ...event, data: { fields: ['tags'] } }), true);
    const link = {
      entity: 'work',
      entity_id: 'current',
      action: 'work.assets_changed',
      data: {},
    } as const;
    assert.equal(affectsAssetGrid(link, 'other'), false);
    assert.equal(affectsAssetGrid(link, 'current'), true);
  });

  void it('requires successful decoding after retry and ignores stale image events', () => {
    const bad = pictureEvent(pictureState('expired'), { type: 'error', uri: 'expired' });
    assert.equal(bad.phase, 'failed');
    const signing = pictureEvent(bad, { type: 'sign' });
    assert.equal(pictureEvent(signing, { type: 'signed' }).phase, 'unavailable');
    const retry = pictureEvent(signing, { type: 'signed', uri: 'renewed' });
    assert.equal(retry.phase, 'loading');
    assert.equal(pictureEvent(retry, { type: 'loaded', uri: 'expired' }).phase, 'loading');
    const ready = pictureEvent(retry, { type: 'loaded', uri: 'renewed' });
    assert.equal(ready.phase, 'ready');
    assert.equal(pictureEvent(ready, { type: 'error', uri: 'expired' }).phase, 'ready');
  });

  void it('signs in batches, re-signs a failed tile and routes signed media to the active Mac', async () => {
    const ids = Array.from({ length: 411 }, (_, n) => String(n));
    const calls: number[] = [];
    const urls = await signImages(
      {
        signedAssetUrls({ asset_ids, variant }) {
          assert.equal(variant, 'thumbnail');
          calls.push(asset_ids.length);
          return Promise.resolve({
            items: asset_ids.map((asset_id) => ({
              asset_id,
              url: `/media/v1/${asset_id}/thumbnail?exp=1`,
            })),
            expires_at: '2026-01-01T00:00:00Z',
          });
        },
      },
      ids,
      'thumbnail',
    );
    assert.deepEqual(calls, [200, 200, 11]);
    const old = assetUri(urls['410'] ?? '', 'http://local.test:7420');
    assert.equal(
      assetUri(old, 'https://remote.test/'),
      'https://remote.test/media/v1/410/thumbnail?exp=1',
    );
    const fresh = await signImages(
      {
        signedAssetUrls({ asset_ids }) {
          assert.deepEqual(asset_ids, ['410']);
          return Promise.resolve({
            items: [{ asset_id: '410', url: '/media/v1/410/thumbnail?exp=2' }],
            expires_at: '2026-01-01T00:01:00Z',
          });
        },
      },
      ['410'],
      'thumbnail',
    );
    assert.equal(
      assetUri(fresh['410'] ?? '', 'https://remote.test'),
      'https://remote.test/media/v1/410/thumbnail?exp=2',
    );
    assert.equal(assetUri('file:///local.jpg', 'https://remote.test'), 'file:///local.jpg');
  });
});

void describe('preview and confirm insertion', () => {
  const local = { uri: 'file:///picked.jpg', filename: 'picked.jpg' };
  const asset = image('picked');
  void it('cancels either preview before any upload or write, even with a late confirm', async () => {
    for (const source of [local, { asset }]) {
      const selected = selectImage(source);
      selected.cancel();
      assert.equal(
        await selected.confirm(
          () => assert.fail('uploaded'),
          () => assert.fail('inserted'),
        ),
        false,
      );
    }
  });

  void it('writes a library selection once and never uploads it', async () => {
    const selected = selectImage({ asset });
    const writes: AssetRecord[] = [];
    const confirm = () =>
      selected.confirm(
        () => assert.fail('uploaded'),
        (a) => {
          writes.push(a);
          return Promise.resolve();
        },
      );
    assert.deepEqual(await Promise.all([confirm(), confirm()]), [true, false]);
    assert.equal(await confirm(), false);
    assert.deepEqual(writes, [asset]);
  });

  void it('keeps a photo across 409 and failed reload, then requires explicit confirmation without another upload', async () => {
    const selected = selectImage(local);
    const calls: string[] = [];
    const upload = (uri: string, filename: string) => {
      assert.deepEqual({ uri, filename }, local);
      calls.push('upload');
      return Promise.resolve(asset);
    };
    const insert = (a: AssetRecord) => {
      assert.equal(a, asset);
      calls.push('insert');
      return Promise.resolve();
    };
    await assert.rejects(
      selected.confirm(upload, () =>
        Promise.reject(Object.assign(new Error('conflict'), { status: 409 })),
      ),
      /conflict/,
    );
    assert.equal(selected.conflict, true);
    assert.equal(selected.uploaded, true);
    await assert.rejects(
      selected.reload(() => Promise.reject(new Error('offline'))),
      /offline/,
    );
    assert.equal(await selected.confirm(upload, insert), false);
    await selected.reload(() => {
      calls.push('reload');
      return Promise.resolve();
    });
    assert.deepEqual(calls, ['upload', 'reload']);
    assert.equal(await selected.confirm(upload, insert), true);
    assert.deepEqual(calls, ['upload', 'reload', 'insert']);
  });
});
