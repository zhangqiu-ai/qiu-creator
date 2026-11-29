import { describe, expect, it } from 'vitest';
import {
  COPY_MAX_EDGE,
  copyPicture,
  isAnimated,
  isCopyPicture,
  sipsToPng,
  sniffImage,
  type Bitmap,
  type CopyDeps,
} from '../src/main/copy-image.js';

/* 37×23 pictures, one per format the library accepts (made with sharp). */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAACUAAAAXCAYAAACMLIalAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAMElEQVR4nO3OsQkAMAwEsd9/aWeKFAcqXGlLys6AMqAMKAPKgDKgDCgDyoAyoD6gHv8x1IgsJaAdAAAAAElFTkSuQmCC';

const OTHERS = {
  webp: 'UklGRkYAAABXRUJQVlA4IDoAAAAwAwCdASolABcAPm02l0ikIyIhJWgAgA2JZwB2AABX74bgAP7tzt//jebzWzj//+Wf+f3xd6MAAAAA',
  gif: 'R0lGODlhJQAXAIAAAExpcaNFLyH5BAUAAAAALAAAAAAlABcAAAIbjI+py+0Po5y02ouz3rz7D4biSJbmiabqyo4FADs=',
  avif: 'AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAACYAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAACUAAAAXAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAubWRhdBIACgk4FSSzSAhoNIAyFxlCYwTAADQAAKxQwBOJJhyfOeBCcx7A',
  heic: 'AAAAGGZ0eXBoZWljAAAAAGhlaWNtaWYxAAAB7G1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAABppcmVmAAAAAAAAAA5jZHNjAAIAAQABAAABD2lwcnAAAADtaXBjbwAAABNjb2xybmNseAACAAIABoAAAAAMY2xsaQDLAEAAAAAUaXNwZQAAAAAAAAAmAAAAGAAAAChjbGFwAAAAJQAAAAEAAAAXAAAAAf/AAAAAgAAA/8AAAACAAAAAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAI0IBAQNwAAADALAAAAMAAAMAHqAUIEHB9CuIe5FlU3AgIGAIogABAAlEAcBhcshAUyQAAAAaaXBtYQAAAAAAAAABAAEHgQIDBoeEhQAAACxpbG9jAAAAAEQAAAIAAQAAAAEAAAJgAAAAagACAAAAAQAAAhQAAABMAAAAAW1kYXQAAAAAAAAAxgAAAAZFeGlmAABNTQAqAAAACAADARoABQAAAAEAAAAyARsABQAAAAEAAAA6ASgAAwAAAAEAAgAAAAAAAAAAABkAAAABAAAAGQAAAAEAAABmKAGvo8yAKrT/+4//+rYstx6vKnbQCV56/xP8iH2+6KOnKlhklKYHklrZlBQfWDfyQdOWvwe8Gicy5I3x0vblk9o50rBwNyf80/C08ZfH+tCWibg3LOJ5P+afhaeMvj/Wg8QYoaTY',
} as const;

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SERVICE = { baseUrl: 'http://127.0.0.1:7420', token: 'test-token' };

const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'));
const ascii = (text: string) => [...Buffer.from(text, 'latin1')];

/** A GIF with `frames` 1×1 frames. */
function gif(frames: number): Uint8Array {
  const frame = [
    ...[0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00],
    ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x00],
    ...[0x02, 0x02, 0x44, 0x01, 0x00],
  ];
  return new Uint8Array([
    ...ascii('GIF89a'),
    ...[1, 0, 1, 0, 0x80, 0, 0],
    ...[0, 0, 0, 255, 255, 255],
    ...Array.from({ length: frames }, () => frame).flat(),
    0x3b,
  ]);
}

const webp = (animated: boolean) =>
  new Uint8Array([
    ...ascii('RIFF'),
    ...[22, 0, 0, 0],
    ...ascii('WEBPVP8X'),
    ...[10, 0, 0, 0],
    animated ? 0x02 : 0x00,
    ...[0, 0, 0, 0, 0, 0, 0, 0, 0],
  ]);

const ftyp = (major: string, ...compatible: string[]) => {
  const body = [...ascii('ftyp'), ...ascii(major), 0, 0, 0, 0, ...compatible.flatMap(ascii)];
  return new Uint8Array([0, 0, 0, body.length + 4, ...body]);
};

function bitmap(width: number, height: number): Bitmap {
  return {
    isEmpty: () => width === 0,
    getSize: () => ({ width, height }),
    resize: (to) => {
      if (to.width !== undefined) return bitmap(to.width, Math.round((height * to.width) / width));
      const h = to.height ?? height;
      return bitmap(Math.round((width * h) / height), h);
    },
    toPNG: () => Buffer.alloc(1),
  };
}

interface Seen {
  requests: { url: string; authorization: string | null }[];
  converted: string[];
  written: { width: number; height: number }[];
}

function deps(
  over: Partial<CopyDeps> & { respond?: (url: string) => Response; size?: [number, number] } = {},
): { deps: CopyDeps; seen: Seen } {
  const seen: Seen = { requests: [], converted: [], written: [] };
  const [width, height] = over.size ?? [37, 23];
  return {
    seen,
    deps: {
      service: SERVICE,
      fetcher: (url, init) => {
        seen.requests.push({
          url,
          authorization: new Headers(init.headers).get('authorization'),
        });
        return Promise.resolve(
          over.respond?.(url) ??
            new Response(bytes(PNG), { headers: { 'content-type': 'image/png' } }),
        );
      },
      decode: () => bitmap(width, height),
      convert: (_data, format) => {
        seen.converted.push(format);
        return Promise.resolve(bytes(PNG));
      },
      write: (image) => {
        seen.written.push(image.getSize());
        return Promise.resolve();
      },
      ...over,
    },
  };
}

describe('what may be copied', () => {
  it('takes an asset id, a URL or bytes, and nothing else', () => {
    expect(isCopyPicture({ assetId: ID })).toBe(true);
    expect(isCopyPicture({ url: 'http://127.0.0.1:7420/x' })).toBe(true);
    expect(isCopyPicture({ data: new Uint8Array(3) })).toBe(true);
    expect(isCopyPicture({ assetId: '../works' })).toBe(false);
    expect(isCopyPicture({ url: 7 })).toBe(false);
    expect(isCopyPicture({ path: '/etc/passwd' })).toBe(false);
    expect(isCopyPicture(null)).toBe(false);
  });

  it('knows each image format by its first bytes', () => {
    expect(sniffImage(bytes(PNG))).toBe('png');
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('jpeg');
    expect(sniffImage(gif(1))).toBe('gif');
    expect(sniffImage(webp(false))).toBe('webp');
    expect(sniffImage(ftyp('heic', 'mif1'))).toBe('heic');
    expect(sniffImage(ftyp('avif', 'mif1'))).toBe('avif');
    expect(sniffImage(ftyp('mif1', 'avif', 'miaf'))).toBe('avif');
    expect(sniffImage(ftyp('isom', 'mp42'))).toBeNull();
    expect(sniffImage(new Uint8Array(ascii('<svg xmlns="x"/>')))).toBeNull();
  });

  it('tells a moving picture from a still one', () => {
    expect(isAnimated(gif(1), 'gif')).toBe(false);
    expect(isAnimated(gif(3), 'gif')).toBe(true);
    expect(isAnimated(webp(false), 'webp')).toBe(false);
    expect(isAnimated(webp(true), 'webp')).toBe(true);
    expect(isAnimated(bytes(PNG), 'png')).toBe(false);
  });
});

describe('copy a picture', () => {
  it('reads the original of a library asset with the token', async () => {
    const t = deps();
    expect(await copyPicture({ assetId: ID }, t.deps)).toEqual({ ok: true, notes: [] });
    expect(t.seen.requests).toEqual([
      { url: `${SERVICE.baseUrl}/api/v1/assets/${ID}/stream`, authorization: 'Bearer test-token' },
    ]);
    expect(t.seen.written).toEqual([{ width: 37, height: 23 }]);
  });

  it('copies the thumbnail of an asset that is not a picture, and says so', async () => {
    const t = deps({
      respond: (url) =>
        url.endsWith('/stream')
          ? new Response('video', { headers: { 'content-type': 'video/mp4' } })
          : new Response(webp(false), { headers: { 'content-type': 'image/webp' } }),
    });
    expect(await copyPicture({ assetId: ID }, t.deps)).toEqual({ ok: true, notes: ['thumbnail'] });
    expect(t.seen.requests.map((r) => r.url.split('/').at(-1))).toEqual(['stream', 'thumbnail']);
    expect(t.seen.converted).toEqual(['webp']);
  });

  it('says a card cover is a thumbnail', async () => {
    const t = deps();
    const url = `${SERVICE.baseUrl}/media/v1/works/${ID}/thumbnail?exp=1&p=a&sig=b&v=2`;
    expect(await copyPicture({ url }, t.deps)).toEqual({ ok: true, notes: ['thumbnail'] });
    // The signed URL carries its own access; the token is not added to it.
    expect(t.seen.requests).toEqual([{ url, authorization: null }]);
  });

  it('never fetches anything outside the service', async () => {
    const t = deps();
    for (const url of ['https://example.com/a.png', 'file:///etc/passwd', 'nonsense'])
      expect(await copyPicture({ url }, t.deps)).toEqual({ ok: false, reason: 'unavailable' });
    expect(t.seen.requests).toEqual([]);
  });

  it('converts what the clipboard writer cannot read, and warns that motion is lost', async () => {
    const t = deps();
    expect(await copyPicture({ data: gif(2) }, t.deps)).toEqual({ ok: true, notes: ['still'] });
    expect(await copyPicture({ data: ftyp('heic') }, t.deps)).toEqual({ ok: true, notes: [] });
    expect(t.seen.converted).toEqual(['gif', 'heic']);
  });

  it('scales a very large picture down to the longest edge, and says so', async () => {
    const t = deps({ size: [COPY_MAX_EDGE * 2, 1000] });
    expect(await copyPicture({ data: bytes(PNG) }, t.deps)).toEqual({
      ok: true,
      notes: ['scaled'],
    });
    expect(t.seen.written).toEqual([{ width: COPY_MAX_EDGE, height: 500 }]);
    const tall = deps({ size: [1000, COPY_MAX_EDGE * 2] });
    await copyPicture({ data: bytes(PNG) }, tall.deps);
    expect(tall.seen.written).toEqual([{ width: 500, height: COPY_MAX_EDGE }]);
  });

  it('says why nothing was copied', async () => {
    const big = deps({
      respond: () =>
        new Response('x', {
          headers: { 'content-type': 'image/png', 'content-length': String(65 * 1024 * 1024) },
        }),
    });
    expect(await copyPicture({ assetId: ID }, big.deps)).toEqual({
      ok: false,
      reason: 'too_large',
    });
    const gone = deps({ respond: () => new Response('no', { status: 404 }) });
    expect(await copyPicture({ assetId: ID }, gone.deps)).toEqual({
      ok: false,
      reason: 'unavailable',
    });
    const off = deps({ service: null });
    expect(await copyPicture({ assetId: ID }, off.deps)).toEqual({
      ok: false,
      reason: 'unavailable',
    });
    const odd = deps();
    expect(await copyPicture({ data: new Uint8Array([1, 2, 3]) }, odd.deps)).toEqual({
      ok: false,
      reason: 'unreadable',
    });
    const broken = deps({ convert: () => Promise.reject(new Error('sips failed')) });
    expect(await copyPicture({ data: gif(1) }, broken.deps)).toEqual({
      ok: false,
      reason: 'unreadable',
    });
    const held = deps({ write: () => Promise.reject(new Error('refused')) });
    expect(await copyPicture({ data: bytes(PNG) }, held.deps)).toEqual({
      ok: false,
      reason: 'clipboard',
    });
    for (const t of [big, gone, off, odd, broken]) expect(t.seen.written).toEqual([]);
  });
});

describe.runIf(process.platform === 'darwin')('sips', () => {
  const size = (png: Uint8Array) => {
    const b = Buffer.from(png);
    expect(sniffImage(png)).toBe('png');
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };

  it('turns WebP, GIF, AVIF and HEIC into PNG', async () => {
    for (const [format, data] of Object.entries(OTHERS))
      expect(size(await sipsToPng(bytes(data), format as keyof typeof OTHERS))).toEqual([37, 23]);
  });

  it('refuses a damaged file', async () => {
    await expect(sipsToPng(webp(false), 'webp')).rejects.toThrow();
  });
});
