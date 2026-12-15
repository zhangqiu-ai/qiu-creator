import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { trafficClassOf } from '../src/relay/allowlist.js';
import { mp4Bytes, pngBytes } from './fixtures.js';
import { startTestServer, type TestServer } from './helpers.js';

const servers: TestServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

async function start(): Promise<TestServer> {
  const s = await startTestServer({ jobs: { pollMs: 5 } });
  servers.push(s);
  return s;
}

const get = (s: TestServer, url: string): Promise<Response> =>
  fetch(s.client.media.absoluteUrl(url));

async function picture(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('image/webp');
  const { format, width, height } = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
  return { format, width, height };
}

function cached(s: TestServer, ownerId: string): string[] {
  const dir = path.join(s.home, 'cache/media-variants', ownerId);
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
}

async function signed(s: TestServer, id: string, variant: 'stream' | 'small' | 'preview') {
  const item = (await s.client.media.signedAssetUrls({ asset_ids: [id], variant })).items[0];
  if (item?.cache_key === undefined) throw new Error('no signed url');
  return { url: item.url, cache_key: item.cache_key };
}

describe('small and preview copies of assets', () => {
  it('serves both sizes, never enlarged, and leaves the original alone', async () => {
    const s = await start();
    const png = await pngBytes(2400, 1200);
    const { asset } = await s.client.assets.upload({ filename: 'wide.png', data: png });
    const small = await signed(s, asset.id, 'small');
    const preview = await signed(s, asset.id, 'preview');
    expect(await picture(await get(s, small.url))).toEqual({
      format: 'webp',
      width: 400,
      height: 200,
    });
    expect(await picture(await get(s, preview.url))).toEqual({
      format: 'webp',
      width: 1600,
      height: 800,
    });
    const original = await get(s, (await signed(s, asset.id, 'stream')).url);
    expect(Buffer.from(await original.arrayBuffer()).equals(png)).toBe(true);

    const tiny = await s.client.assets.upload({
      filename: 'tiny.png',
      data: await pngBytes(90, 60),
    });
    const tinyPreview = await signed(s, tiny.asset.id, 'preview');
    expect(await picture(await get(s, tinyPreview.url))).toMatchObject({ width: 90, height: 60 });
  });

  it('keeps the cache key across signatures and tells variants and contents apart', async () => {
    const s = await start();
    const a = (
      await s.client.assets.upload({ filename: 'a.png', data: await pngBytes(30, 20, '#ff0000') })
    ).asset;
    const b = (
      await s.client.assets.upload({ filename: 'b.png', data: await pngBytes(30, 20, '#0000ff') })
    ).asset;
    const first = await signed(s, a.id, 'small');
    expect((await signed(s, a.id, 'small')).cache_key).toBe(first.cache_key);
    expect(first.cache_key).not.toContain('sig');
    const keys = [
      first.cache_key,
      (await signed(s, a.id, 'preview')).cache_key,
      (await signed(s, a.id, 'stream')).cache_key,
      (await signed(s, b.id, 'small')).cache_key,
    ];
    expect(new Set(keys).size).toBe(4);
  });

  it('binds the signature to the variant, and has no copies of a video', async () => {
    const s = await start();
    const { asset } = await s.client.assets.upload({
      filename: 'a.png',
      data: await pngBytes(30, 20),
    });
    const { url } = await signed(s, asset.id, 'small');
    expect((await get(s, url.replace('/small?', '/stream?'))).status).toBe(403);
    const video = await s.client.assets.upload({ filename: 'v.mp4', data: mp4Bytes() });
    expect((await get(s, (await signed(s, video.asset.id, 'preview')).url)).status).toBe(404);
  });

  it('answers 404 thumbnail_unavailable for an image it cannot decode', async () => {
    const s = await start();
    const { asset } = await s.client.assets.upload({
      filename: 'a.png',
      data: await pngBytes(30, 20),
    });
    const row = s.db
      .prepare<[string], { path: string }>('SELECT path FROM assets WHERE id = ?')
      .get(asset.id);
    fs.writeFileSync(path.join(s.home, row?.path ?? ''), 'not an image');
    const res = await get(s, (await signed(s, asset.id, 'preview')).url);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'thumbnail_unavailable' } });
    expect(cached(s, asset.id)).toEqual([]);
  });

  it('makes a copy once for simultaneous requests, and again when the cache is gone', async () => {
    const s = await start();
    const { asset } = await s.client.assets.upload({
      filename: 'a.png',
      data: await pngBytes(1800, 900),
    });
    const { url } = await signed(s, asset.id, 'preview');
    const all = await Promise.all(Array.from({ length: 8 }, () => get(s, url)));
    for (const res of all) expect(await picture(res)).toMatchObject({ width: 1600 });
    expect(cached(s, asset.id)).toHaveLength(1);
    fs.rmSync(path.join(s.home, 'cache'), { recursive: true });
    expect(await picture(await get(s, url))).toMatchObject({ width: 1600 });
  });
});

describe('small and preview copies of the pictures in a text', () => {
  async function withPictures(count: number) {
    const s = await start();
    const names = Array.from({ length: count }, (_, i) => `p${String(i)}.png`);
    const work = await s.client.works.create({
      title: '合成圖文',
      markdown: [...names.map((n) => `![](assets/${n})`), '![](assets/v.mp4)'].join('\n\n'),
    });
    const dir = path.join(s.home, 'library/works', work.id, 'assets');
    fs.mkdirSync(dir, { recursive: true });
    for (const n of names) fs.writeFileSync(path.join(dir, n), await pngBytes(2000, 1000));
    fs.writeFileSync(path.join(dir, 'v.mp4'), mp4Bytes());
    return { s, work, dir };
  }

  it('gives a copy without an asset id its own URLs', async () => {
    const { s, work } = await withPictures(10);
    const { items } = await s.client.works.media(work.id);
    const images = items.filter((i) => i.kind === 'image');
    expect(images).toHaveLength(10);
    expect(new Set(images.map((i) => i.cache_key)).size).toBe(10);
    await Promise.all(
      images.map(async (i) => {
        expect(await picture(await get(s, i.preview_url ?? ''))).toMatchObject({
          width: 1600,
          height: 800,
        });
        expect(await picture(await get(s, i.small_url ?? ''))).toMatchObject({ width: 400 });
      }),
    );
    const video = items.find((i) => i.kind === 'video');
    expect(video).toMatchObject({ status: 'resolved', small_url: null, preview_url: null });
    expect((await get(s, `${video?.url ?? ''}&variant=small`)).status).toBe(404);
  });

  it('follows a changed file with a new key and drops the old copy', async () => {
    const { s, work, dir } = await withPictures(1);
    const before = (await s.client.works.media(work.id)).items[0];
    await get(s, before?.preview_url ?? '');
    const old = cached(s, work.id);
    expect((await s.client.works.media(work.id)).items[0]?.cache_key).toBe(before?.cache_key);

    const file = path.join(dir, 'p0.png');
    fs.writeFileSync(file, await pngBytes(1000, 1000));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5_000));
    const after = (await s.client.works.media(work.id)).items[0];
    expect(after?.cache_key).not.toBe(before?.cache_key);
    expect(await picture(await get(s, after?.preview_url ?? ''))).toMatchObject({ width: 1000 });
    expect(cached(s, work.id)).toHaveLength(1);
    expect(cached(s, work.id)).not.toEqual(old);
  });

  it('still needs a valid signature, and refuses a file swapped for a symlink', async () => {
    const { s, work, dir } = await withPictures(1);
    const url = (await s.client.works.media(work.id)).items[0]?.preview_url ?? '';
    expect((await get(s, url.replace(/sig=[^&]+/, 'sig=AAAA'))).status).toBe(403);
    expect((await get(s, url.replace('p0.png', 'p1.png'))).status).toBe(403);
    expect((await get(s, url.replace('variant=preview', 'variant=huge'))).status).toBe(400);
    const outside = path.join(s.home, 'outside.png');
    fs.writeFileSync(outside, await pngBytes(10, 10));
    fs.unlinkSync(path.join(dir, 'p0.png'));
    fs.symlinkSync(outside, path.join(dir, 'p0.png'));
    expect((await get(s, url)).status).toBeGreaterThanOrEqual(400);
    expect(cached(s, work.id)).toEqual([]);
  });
});

describe('cleanup', () => {
  it('removes the copies when an asset or a work is deleted for good', async () => {
    const s = await start();
    const data = await pngBytes(30, 20);
    const { asset } = await s.client.assets.upload({ filename: 'a.png', data });
    await get(s, (await signed(s, asset.id, 'small')).url);
    expect(cached(s, asset.id)).toHaveLength(1);
    await s.client.assets.trash(asset.id);
    await s.client.trash.purge(asset.id);
    expect(cached(s, asset.id)).toEqual([]);

    const work = await s.client.works.create({ title: 'x', markdown: '![](assets/a.png)' });
    const dir = path.join(s.home, 'library/works', work.id, 'assets');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.png'), data);
    await get(s, (await s.client.works.media(work.id)).items[0]?.small_url ?? '');
    expect(cached(s, work.id)).toHaveLength(1);
    await s.client.works.trash(work.id, { base_revision: work.current_revision_id });
    await s.client.works.purge(work.id);
    expect(cached(s, work.id)).toEqual([]);
  });
});

describe('priority over the relay', () => {
  it('sends list pictures first and lets previews and originals wait', () => {
    const asset = '/media/v1/assets/:id/:variant';
    const file = '/media/v1/works/:id/files/*';
    expect(trafficClassOf('GET', asset, 'small')).toBe('interactive');
    expect(trafficClassOf('GET', asset, 'thumbnail')).toBe('interactive');
    expect(trafficClassOf('GET', asset, 'preview')).toBe('media');
    expect(trafficClassOf('GET', asset, 'stream')).toBe('media');
    expect(trafficClassOf('GET', file, 'small')).toBe('interactive');
    expect(trafficClassOf('GET', file, 'preview')).toBe('media');
    expect(trafficClassOf('GET', file, undefined)).toBe('media');
  });

  it('believes `small` only where a small picture is what gets sent', () => {
    for (const route of [
      '/api/v1/assets/:id/stream',
      '/api/v1/works/:id/files/*',
      '/media/v1/image-candidates/:jobId/:index',
    ]) {
      expect(trafficClassOf('GET', route, 'small'), route).toBe(
        trafficClassOf('GET', route, undefined),
      );
    }
    for (const odd of [['small', 'original'], ['small'], 'SMALL', 'huge', '']) {
      expect(trafficClassOf('GET', '/media/v1/works/:id/files/*', odd)).toBe('media');
      expect(trafficClassOf('GET', '/media/v1/assets/:id/:variant', odd)).toBe('media');
    }
  });
});
