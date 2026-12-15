import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp, { type Sharp } from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as imageIo from '../src/media/image-io.js';
import { renderThumbnail } from '../src/media/thumbnails.js';
import { makeTempHome, startTestServer } from './helpers.js';

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = makeTempHome();
  dirs.push(dir);
  return dir;
}

// Blue on the left, red on the right. Orientation 6 puts blue on top.
async function heic(width: number, height: number, orientation: number): Promise<Buffer> {
  const dir = tempDir();
  const jpeg = path.join(dir, 'source.jpg');
  const file = path.join(dir, 'source.heic');
  await sharp({ create: { width, height, channels: 3, background: 'red' } })
    .composite([
      {
        input: { create: { width: width / 2, height, channels: 3, background: 'blue' } },
        left: 0,
        top: 0,
      },
    ])
    .withMetadata({ orientation })
    .jpeg()
    .toFile(jpeg);
  execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', jpeg, '--out', file], {
    timeout: 8000,
    env: { PATH: '/usr/bin:/bin' },
  });
  expect(await sharp(file).metadata()).toMatchObject({ format: 'heif', compression: 'hevc' });
  return fs.readFileSync(file);
}

describe.runIf(process.platform === 'darwin')('HEVC thumbnails (QC-251)', () => {
  it('renders several sizes of one HEIC file at the same time', async () => {
    const dir = tempDir();
    const source = path.join(dir, 'source.heic');
    fs.writeFileSync(source, await heic(1200, 900, 1));
    const widths = await Promise.all(
      [undefined, { maxEdge: 400, quality: 70 }, { maxEdge: 1600, quality: 75 }].map(
        async (spec, i) => {
          const target = path.join(dir, `${String(i)}.webp`);
          await renderThumbnail(source, target, spec);
          return (await sharp(target).metadata()).width;
        },
      ),
    );
    expect(widths).toEqual([512, 400, 1200]);
  });

  it('renders concurrent HEIC sources even when sharp has no HEVC error details', async () => {
    const dir = tempDir();
    const data = await heic(64, 48, 1);
    const sources = ['first.heic', 'second.heic', 'third.heic', 'fourth.heic'].map((name) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, data);
      return file;
    });
    // Concurrent libvips failures can lose the decoder message. Make that case deterministic.
    const decode = vi
      .spyOn(sharp.prototype as Sharp, 'toBuffer')
      .mockRejectedValue(new Error('Unknown error'));
    const write = imageIo.writeHevcPreview;
    const convert = vi.spyOn(imageIo, 'writeHevcPreview').mockImplementationOnce((...args) => {
      decode.mockRestore();
      return write(...args);
    });
    const results = await Promise.allSettled(
      sources.map((source) => renderThumbnail(source, source + '.webp')),
    );
    expect(results).toEqual(
      sources.map(() => ({ status: 'fulfilled', value: { width: 64, height: 48 } })),
    );
    expect(convert).toHaveBeenCalledTimes(sources.length);
    for (const source of sources) {
      expect(await sharp(source + '.webp').metadata()).toMatchObject({
        format: 'webp',
        width: 64,
        height: 48,
      });
      expect(fs.readFileSync(source)).toEqual(data);
    }
  });

  it('stores oriented source dimensions and serves an upright WebP without changing the HEIC', async () => {
    const data = await heic(1024, 512, 6);
    const convert = vi.spyOn(imageIo, 'writeHevcPreview');
    const s = await startTestServer({ jobs: { retryBaseMs: 1, pollMs: 5 } });
    try {
      const { asset } = await s.client.assets.upload({ data, filename: '藍色 (1).HEIC' });
      await s.jobs.drain();
      expect(await s.client.assets.get(asset.id)).toMatchObject({
        mime_type: 'image/heic',
        thumbnail_status: 'ready',
        width: 512,
        height: 1024,
      });
      const thumb = await s.client.assets.thumbnail(asset.id);
      expect(await sharp(thumb).metadata()).toMatchObject({
        format: 'webp',
        width: 256,
        height: 512,
      });
      const pixels = await sharp(thumb).resize(1, 2, { fit: 'fill' }).raw().toBuffer();
      expect(pixels[2]).toBeGreaterThan(200);
      expect(pixels[3]).toBeGreaterThan(200);
      expect(fs.readFileSync(s.layout.abs(asset.path))).toEqual(data);
      expect(convert).toHaveBeenCalledTimes(1);
      for (const [, dir] of convert.mock.calls) expect(fs.existsSync(dir)).toBe(false);
    } finally {
      await s.close();
    }
  });

  it('does not enlarge a small HEIF or overwrite its original', async () => {
    const dir = tempDir();
    const source = path.join(dir, '-小圖 $(echo).heif');
    const target = path.join(dir, 'thumb.webp');
    const data = await heic(320, 160, 1);
    // A generic HEIF major brand, still with the HEVC compatible brand.
    data.write('mif1', 8);
    fs.writeFileSync(source, data);
    expect(await renderThumbnail(source, target)).toEqual({ width: 320, height: 160 });
    expect(await sharp(target).metadata()).toMatchObject({
      format: 'webp',
      width: 320,
      height: 160,
    });
    await expect(renderThumbnail(source, source)).rejects.toThrow();
    expect(fs.readFileSync(source)).toEqual(data);
  });

  it('rebuilds a previously failed HEIF on demand without reimporting it', async () => {
    const data = await heic(640, 320, 1);
    data.write('mif1', 8);
    const s = await startTestServer({ jobs: { start: false } });
    try {
      const { asset } = await s.client.assets.upload({ data, filename: '舊照片.heif' });
      expect(asset.mime_type).toBe('image/heif');
      // Reproduce the state left by a sharp-only server.
      s.db.prepare("UPDATE assets SET thumbnail_status = 'failed' WHERE id = ?").run(asset.id);
      const thumb = await s.client.assets.thumbnail(asset.id);
      expect(await sharp(thumb).metadata()).toMatchObject({
        format: 'webp',
        width: 512,
        height: 256,
      });
      expect(await s.client.assets.get(asset.id)).toMatchObject({
        thumbnail_status: 'ready',
        width: 640,
        height: 320,
      });
      expect(fs.readFileSync(s.layout.abs(asset.path))).toEqual(data);
    } finally {
      await s.close();
    }
  });

  it('ends a failed job and suppresses repeat conversions on demand, even with partial output', async () => {
    const data = await heic(800, 400, 1);
    const convert = vi.spyOn(imageIo, 'writeHevcPreview').mockImplementation((_source, dir) => {
      fs.writeFileSync(path.join(dir, 'preview.png'), 'partial');
      return Promise.reject(new Error('timed out'));
    });
    const s = await startTestServer({ jobs: { retryBaseMs: 1, pollMs: 5 } });
    try {
      const { asset } = await s.client.assets.upload({ data, filename: 'broken.heic' });
      await s.jobs.drain();
      expect(s.jobs.list(asset.id)).toMatchObject([{ status: 'failed', attempts: 1 }]);
      expect((await s.client.assets.get(asset.id)).thumbnail_status).toBe('failed');
      await expect(s.client.assets.thumbnail(asset.id)).rejects.toMatchObject({
        status: 404,
        code: 'thumbnail_unavailable',
      });
      expect(convert).toHaveBeenCalledTimes(1);
      for (const [, dir] of convert.mock.calls) expect(fs.existsSync(dir)).toBe(false);
      expect(fs.existsSync(s.layout.abs(s.layout.thumbnailRel(asset.id)))).toBe(false);
      expect(fs.readFileSync(s.layout.abs(asset.path))).toEqual(data);
    } finally {
      await s.close();
    }
  });

  it('allows a later explicit request after a transient ImageIO failure without scheduling a retry', async () => {
    const dir = tempDir();
    const source = path.join(dir, 'same.heic');
    const target = path.join(dir, 'thumb.webp');
    fs.writeFileSync(source, await heic(64, 48, 1));
    const convert = vi.spyOn(imageIo, 'writeHevcPreview').mockRejectedValueOnce(new Error('busy'));
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    await expect(renderThumbnail(source, target)).rejects.toMatchObject({
      code: 'thumbnail_unavailable',
    });
    await expect(renderThumbnail(source, target)).rejects.toMatchObject({
      code: 'thumbnail_unavailable',
    });
    clock.mockReturnValue(now + 30_000);
    expect(convert).toHaveBeenCalledTimes(1);
    expect(await renderThumbnail(source, target)).toEqual({ width: 64, height: 48 });
    expect(await sharp(target).metadata()).toMatchObject({ format: 'webp', width: 64, height: 48 });
    expect(convert).toHaveBeenCalledTimes(2);
  });

  it('preserves a previous WebP on invalid output and retries after the source is replaced', async () => {
    const dir = tempDir();
    const source = path.join(dir, 'image.heic');
    const target = path.join(dir, 'thumb.webp');
    const previous = await sharp({
      create: { width: 1, height: 1, channels: 3, background: 'blue' },
    })
      .webp()
      .toBuffer();
    fs.writeFileSync(target, previous);
    const data = await heic(640, 320, 1);
    fs.writeFileSync(source, data);
    const convert = vi
      .spyOn(imageIo, 'writeHevcPreview')
      .mockImplementationOnce((_source, temp) => {
        const file = path.join(temp, 'preview.png');
        fs.writeFileSync(file, 'not a PNG');
        return Promise.resolve(file);
      });
    await expect(renderThumbnail(source, target)).rejects.toMatchObject({
      code: 'thumbnail_unavailable',
    });
    expect(fs.readFileSync(target)).toEqual(previous);
    expect(fs.readFileSync(source)).toEqual(data);
    const replacement = path.join(dir, 'new.heic');
    fs.writeFileSync(replacement, await heic(800, 400, 1));
    fs.renameSync(replacement, source);
    expect(await renderThumbnail(source, target)).toEqual({ width: 800, height: 400 });
    expect(await sharp(target).metadata()).toMatchObject({
      format: 'webp',
      width: 512,
      height: 256,
    });
    expect(convert).toHaveBeenCalledTimes(2);
    for (const [, temp] of convert.mock.calls) expect(fs.existsSync(temp)).toBe(false);
    expect(fs.readdirSync(dir).sort()).toEqual(['image.heic', 'thumb.webp']);
  });
});

it('never sends an unreadable file to ImageIO based on its extension', async () => {
  const dir = tempDir();
  const source = path.join(dir, 'bad.heic');
  const target = path.join(dir, 'thumb.webp');
  const convert = vi.spyOn(imageIo, 'writeHevcPreview');
  fs.writeFileSync(source, 'not an image');
  await expect(renderThumbnail(source, target)).rejects.toThrow();
  expect(convert).not.toHaveBeenCalled();
  expect(fs.existsSync(target)).toBe(false);
});
