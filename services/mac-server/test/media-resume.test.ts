import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { mp4Bytes } from './fixtures.js';
import { authHeaders, startTestServer, type TestServer } from './helpers.js';

const servers: TestServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

const MB = 1024 * 1024;
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

async function withVideo() {
  let now = Date.now();
  const s = await startTestServer({ jobs: { pollMs: 5 }, signedUrls: { now: () => now } });
  servers.push(s);
  const data = mp4Bytes(3 * MB + 123);
  const { asset } = await s.client.assets.upload({ filename: 'v.mp4', data });
  const row = s.db
    .prepare<[string], { path: string }>('SELECT path FROM assets WHERE id = ?')
    .get(asset.id);
  const file = path.join(s.home, row?.path ?? '');
  const sign = async (): Promise<string> => {
    const { items } = await s.client.media.signedAssetUrls({ asset_ids: [asset.id] });
    return s.client.media.absoluteUrl(items[0]?.url ?? '');
  };
  const advance = (ms: number): void => {
    now += ms;
  };
  return { s, asset, data, file, sign, advance };
}

describe('resuming a signed download', () => {
  it('puts 1 MB chunks from differently signed links together into the same file', async () => {
    const { data, sign, advance } = await withVideo();
    const chunks: Buffer[] = [];
    const links = new Set<string>();
    let etag: string | null = null;
    for (let at = 0; at < data.length; at += MB) {
      const url = await sign();
      links.add(url);
      const res = await fetch(url, {
        headers: {
          range: `bytes=${String(at)}-${String(at + MB - 1)}`,
          ...(etag === null ? {} : { 'if-range': etag }),
        },
      });
      expect(res.status).toBe(206);
      expect(res.headers.get('etag')).toMatch(/^"[0-9a-f]{32}"$/);
      if (etag !== null) expect(res.headers.get('etag')).toBe(etag);
      etag = res.headers.get('etag');
      chunks.push(Buffer.from(await res.arrayBuffer()));
      advance(60_000);
    }
    expect(chunks).toHaveLength(4);
    expect(links.size).toBe(4);
    expect(sha(Buffer.concat(chunks))).toBe(sha(data));
  });

  it('sends the whole new file when it changed, even with the same size and time', async () => {
    const { data, file, sign } = await withVideo();
    const url = await sign();
    const first = await fetch(url, { headers: { range: 'bytes=0-9' } });
    await first.arrayBuffer();
    const etag = first.headers.get('etag') ?? '';

    const { atime, mtime } = fs.statSync(file);
    const changed = Buffer.from(data);
    changed[data.length - 1] = (data[data.length - 1] ?? 0) ^ 0xff;
    fs.writeFileSync(file, changed);
    fs.utimesSync(file, atime, mtime);

    const res = await fetch(url, { headers: { range: 'bytes=10-19', 'if-range': etag } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-range')).toBeNull();
    expect(res.headers.get('etag')).not.toBe(etag);
    expect(sha(Buffer.from(await res.arrayBuffer()))).toBe(sha(changed));
  });

  it('never trusts a weak tag or a date in If-Range', async () => {
    const { data, sign } = await withVideo();
    const url = await sign();
    const head = await fetch(url, { headers: { range: 'bytes=0-0' } });
    await head.arrayBuffer();
    const etag = head.headers.get('etag') ?? '';
    for (const value of [`W/${etag}`, new Date().toUTCString()]) {
      const res = await fetch(url, { headers: { range: 'bytes=0-9', 'if-range': value } });
      expect(res.status, value).toBe(200);
      expect((await res.arrayBuffer()).byteLength).toBe(data.length);
    }
    // Past the end of an unchanged file is still an error, not a restart.
    const past = await fetch(url, {
      headers: { range: `bytes=${String(data.length)}-`, 'if-range': etag },
    });
    expect(past.status).toBe(416);
    await past.arrayBuffer();
  });

  it('answers 304 to a matching If-None-Match', async () => {
    const { sign } = await withVideo();
    const url = await sign();
    const etag = (await fetch(url, { method: 'HEAD' })).headers.get('etag') ?? '';
    expect(etag).not.toBe('');
    for (const value of [etag, `"x", W/${etag}`, '*']) {
      const res = await fetch(url, { headers: { 'if-none-match': value } });
      expect(res.status, value).toBe(304);
      expect(res.headers.get('etag')).toBe(etag);
      expect(await res.text()).toBe('');
    }
    const other = await fetch(url, { headers: { 'if-none-match': '"x"' } });
    expect(other.status).toBe(200);
    await other.arrayBuffer();
  });

  it('covers the files of a work, and leaves the bearer stream as it was', async () => {
    const { s, asset } = await withVideo();
    const work = await s.client.works.create({ title: 'x', markdown: '![](assets/v.mp4)' });
    const dir = path.join(s.home, 'library/works', work.id, 'assets');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'v.mp4'), mp4Bytes());
    const ref = (await s.client.works.media(work.id)).items[0];
    const url = s.client.media.absoluteUrl(ref?.url ?? '');
    const first = await fetch(url, { headers: { range: 'bytes=0-9' } });
    await first.arrayBuffer();
    const etag = first.headers.get('etag') ?? '';
    const next = await fetch(url, { headers: { range: 'bytes=10-19', 'if-range': etag } });
    expect(next.status).toBe(206);
    expect(Buffer.from(await next.arrayBuffer()).equals(mp4Bytes().subarray(10, 20))).toBe(true);
    const stale = await fetch(url, { headers: { range: 'bytes=10-19', 'if-range': '"old"' } });
    expect(stale.status).toBe(200);
    await stale.arrayBuffer();

    const bearer = await fetch(`${s.baseUrl}/api/v1/assets/${asset.id}/stream`, {
      headers: { ...authHeaders(), range: 'bytes=0-9', 'if-range': '"old"' },
    });
    expect(bearer.status).toBe(206);
    expect(bearer.headers.get('etag')).toBeNull();
    await bearer.arrayBuffer();
  });
});
