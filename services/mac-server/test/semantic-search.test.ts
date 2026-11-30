import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { SemanticModelStatus } from '@qiu-creator/contracts';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import {
  normalize,
  type Embedder,
  type SemanticModelManifest,
} from '../src/assets/semantic/embedder.js';
import { SIGLIP2_MANIFEST } from '../src/assets/semantic/model-manifest.js';
import { urlAllowed } from '../src/assets/semantic/model-network.js';
import { framesMs } from '../src/assets/semantic/semantic-index.js';
import { openDatabase, runMigrations } from '../src/db/database.js';
import { ASSET_SEMANTIC_VECTORS_ROLLBACK_SQL, migrations } from '../src/db/migrations.js';
import { fixedPower, parsePmset } from '../src/power/power-source.js';
import { mp4Bytes, pngBytes } from './fixtures.js';
import {
  authHeaders,
  makeTempHome,
  startTestServer,
  type StartOptions,
  type TestServer,
} from './helpers.js';

/**
 * QC-143 語意搜尋 with a fake embedder: an image's vector is its average
 * colour, a text's is the colour it names. No model, no network.
 */

const servers: TestServer[] = [];
const closers: (() => Promise<void>)[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const c of closers.splice(0)) await c();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const COLOURS: Record<string, [number, number, number]> = {
  紅: [1, 0, 0],
  红: [1, 0, 0],
  綠: [0, 1, 0],
  藍: [0, 0, 1],
  sunset: [1, 0.5, 0],
};

class FakeEmbedder implements Embedder {
  readonly dim = 4;
  readonly images: string[] = [];
  constructor(readonly modelId: string) {}
  async embedImage(file: string): Promise<Float32Array> {
    this.images.push(file);
    const { data } = await sharp(file)
      .resize(1, 1)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return normalize(
      Float32Array.from([(data[0] ?? 0) / 255, (data[1] ?? 0) / 255, (data[2] ?? 0) / 255, 0.05]),
    );
  }
  embedText(text: string): Promise<Float32Array> {
    const hit = Object.entries(COLOURS).find(([k]) => text.includes(k))?.[1] ?? [0.3, 0.3, 0.3];
    return Promise.resolve(normalize(Float32Array.from([...hit, 0.05])));
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

/** A tiny "model": two files served by a local server that supports Range. */
async function modelServer(
  options: { slow?: boolean; corrupt?: boolean; dropFirst?: boolean } = {},
) {
  let dropped = false;
  const files: Record<string, Buffer> = {
    'onnx/model.bin': Buffer.alloc(64 * 1024, 7),
    'tokenizer.json': Buffer.from('{"fake":true}'),
  };
  const requests: { url: string; range: string | undefined }[] = [];
  const server = http.createServer((req, res) => {
    const name = (req.url ?? '').replace(/^\/m\//, '');
    const body = files[name];
    requests.push({ url: name, range: req.headers.range });
    if (body === undefined) {
      res.writeHead(404).end();
      return;
    }
    const served = options.corrupt === true ? Buffer.alloc(body.length, 1) : body;
    const m = /bytes=(\d+)-/.exec(req.headers.range ?? '');
    const from = m === null ? 0 : Number(m[1]);
    res.writeHead(m === null ? 200 : 206, {
      'content-length': String(served.length - from),
      ...(m === null
        ? {}
        : {
            'content-range': `bytes ${String(from)}-${String(served.length - 1)}/${String(served.length)}`,
          }),
    });
    const rest = served.subarray(from);
    if (options.dropFirst === true && !dropped && name === 'onnx/model.bin') {
      // The connection drops halfway through, as a long download over Wi-Fi can.
      dropped = true;
      res.write(rest.subarray(0, 8192));
      setTimeout(() => res.destroy(), 20);
      return;
    }
    if (options.slow !== true) {
      res.end(rest);
      return;
    }
    let i = 0;
    const timer = setInterval(() => {
      if (res.destroyed) {
        clearInterval(timer);
        return;
      }
      res.write(rest.subarray(i, i + 1024));
      i += 1024;
      if (i >= rest.length) {
        clearInterval(timer);
        res.end();
      }
    }, 5);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  );
  const port = (server.address() as AddressInfo).port;
  const manifest: SemanticModelManifest = {
    id: `fake-model-${randomUUID().slice(0, 8)}`,
    name: 'Fake colour model',
    sources: [{ id: 'mirror', name: 'Fake mirror', baseUrl: `http://127.0.0.1:${String(port)}/m` }],
    allowedHosts: ['127.0.0.1'],
    license: 'MIT',
    licenseUrl: 'https://example.invalid/license',
    dim: 4,
    runtime: 'fake',
    files: Object.entries(files).map(([name, b]) => ({
      name,
      bytes: b.length,
      sha256: createHash('sha256').update(b).digest('hex'),
    })),
    textThreshold: 0.5,
  };
  return { manifest, requests };
}

async function start(
  extra: StartOptions = {},
  serverOptions: Parameters<typeof modelServer>[0] = {},
  patch: Partial<SemanticModelManifest> = {},
) {
  const served = await modelServer(serverOptions);
  const manifest = { ...served.manifest, ...patch };
  const requests = served.requests;
  const embedders: FakeEmbedder[] = [];
  const s = await startTestServer({
    ...extra,
    semantic: {
      manifest,
      factory: (_dir, m) => {
        const e = new FakeEmbedder(m.id);
        embedders.push(e);
        return Promise.resolve(e);
      },
      power: fixedPower('ac'),
      pollMs: 20,
      ...extra.semantic,
    },
  });
  servers.push(s);
  return { s, manifest, requests, embedders };
}

async function until(
  s: TestServer,
  ok: (st: SemanticModelStatus) => boolean,
): Promise<SemanticModelStatus> {
  for (let i = 0; i < 400; i += 1) {
    const st = await s.client.assets.semanticModel.status();
    if (ok(st)) return st;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('model state not reached');
}

async function ready(s: TestServer) {
  await s.client.assets.semanticModel.download();
  return until(s, (st) => st.state === 'ready');
}

async function upload(s: TestServer, name: string, color: string) {
  return (await s.client.assets.upload({ filename: name, data: await pngBytes(24, 24, color) }))
    .asset;
}

async function indexed(s: TestServer) {
  await s.assets.search.drain();
  await s.assets.semantic?.drain();
}

describe('semantic model download (QC-143)', () => {
  it('downloads only when the owner asks, verifies, and can be deleted', async () => {
    const { s, manifest } = await start();
    const before = await s.client.assets.semanticModel.status();
    expect(before).toMatchObject({
      state: 'not_downloaded',
      bytes_done: 0,
      bytes_total: manifest.files.reduce((n, f) => n + f.bytes, 0),
      runtime_available: true,
      model: {
        id: manifest.id,
        license: 'MIT',
        source_url: manifest.sources[0]?.baseUrl,
        sources: [{ id: 'mirror', name: 'Fake mirror', url: manifest.sources[0]?.baseUrl }],
        dim: 4,
      },
      network: { proxy: { mode: 'direct', unsupported: null }, source: null, attempts: [] },
    });
    expect(before.model.directory).toBe(path.join(s.home, 'models', manifest.id));
    // Agents cannot start it.
    const agent = s.tokens.create({ name: 'agent', scopes: ['read', 'write'] });
    for (const [method, url] of [
      ['POST', '/api/v1/assets/semantic-model/download'],
      ['POST', '/api/v1/assets/semantic-model/pause'],
      ['DELETE', '/api/v1/assets/semantic-model'],
    ] as const) {
      const res = await fetch(`${s.baseUrl}${url}`, {
        method,
        headers: { authorization: `Bearer ${agent.secret}`, 'content-type': 'application/json' },
        body: method === 'DELETE' ? undefined : '{}',
      });
      expect(res.status).toBe(403);
    }
    const read = await fetch(`${s.baseUrl}/api/v1/assets/semantic-model`, {
      headers: { authorization: `Bearer ${agent.secret}` },
    });
    expect(read.status).toBe(200);
    const done = await ready(s);
    expect(done).toMatchObject({ state: 'ready', bytes_done: done.bytes_total, error: null });
    expect(fs.existsSync(path.join(done.model.directory, 'onnx', 'model.bin'))).toBe(true);
    const events = s.feed.since(0).filter((e) => e.action === 'semantic_model.changed');
    expect(events.map((e) => e.data['state'])).toEqual(['downloading', 'verifying', 'ready']);
    const removed = await s.client.assets.semanticModel.remove();
    expect(removed.state).toBe('not_downloaded');
    expect(fs.existsSync(done.model.directory)).toBe(false);
  });

  it('pauses and resumes with a Range request', async () => {
    const { s, requests } = await start({}, { slow: true });
    await s.client.assets.semanticModel.download();
    await until(s, (st) => st.bytes_done > 4096);
    const paused = await s.client.assets.semanticModel.pause();
    expect(paused.state).toBe('paused');
    expect(paused.bytes_done).toBeGreaterThan(0);
    expect(paused.bytes_done).toBeLessThan(paused.bytes_total);
    await s.client.assets.semanticModel.download();
    await until(s, (st) => st.state === 'ready');
    const resumed = requests.filter((r) => r.url === 'onnx/model.bin');
    expect(resumed.length).toBe(2);
    expect(resumed[1]?.range).toMatch(/^bytes=\d+-$/);
  });

  it('retries a dropped download from where it stopped', async () => {
    const { s, requests } = await start({ semantic: { retryDelaysMs: [10] } }, { dropFirst: true });
    await s.client.assets.semanticModel.download();
    const done = await until(s, (st) => st.state === 'ready' || st.state === 'failed');
    expect(done.state).toBe('ready');
    const model = requests.filter((r) => r.url === 'onnx/model.bin');
    expect(model.map((r) => r.range)).toEqual([undefined, 'bytes=8192-']);
  });

  it('a wrong checksum fails, removes every bad file, and one more download succeeds', async () => {
    // The server reads `corrupt` per request: every file is wrong, then all are right.
    const server = { corrupt: true };
    const { s, manifest, requests } = await start({}, server);
    await s.client.assets.semanticModel.download();
    const failed = await until(s, (st) => st.state === 'failed');
    expect(failed.error?.code).toBe('checksum_mismatch');
    // Every file that did not match is named, and none of them is kept.
    for (const f of manifest.files) expect(failed.error?.message).toContain(f.name);
    expect(failed.bytes_done).toBe(0);
    const dir = failed.model.directory;
    for (const f of manifest.files) {
      expect(fs.existsSync(path.join(dir, f.name))).toBe(false);
      expect(fs.existsSync(path.join(dir, `${f.name}.part`))).toBe(false);
    }
    server.corrupt = false;
    const before = requests.length;
    await s.client.assets.semanticModel.download();
    const done = await until(s, (st) => st.state === 'ready' || st.state === 'failed');
    expect(done).toMatchObject({ state: 'ready', error: null });
    // Every file was fetched again, from the start.
    expect(
      requests
        .slice(before)
        .map((r) => [r.url, r.range])
        .sort(),
    ).toEqual(manifest.files.map((f) => [f.name, undefined]).sort());
  });

  it('a finished file whose size is wrong is fetched again, not trusted', async () => {
    // A home that outlives the first server (a restart).
    const home = makeTempHome();
    dirs.push(home);
    const { s, manifest, requests } = await start({ home });
    await ready(s);
    const dir = (await s.client.assets.semanticModel.status()).model.directory;
    const first = manifest.files[0];
    if (first === undefined) throw new Error('no files');
    // Cut short on disk after it was verified (a disk or copy error), and restart.
    fs.truncateSync(path.join(dir, first.name), 10);
    await s.close();
    servers.splice(servers.indexOf(s), 1);
    const again = await startTestServer({
      home,
      semantic: {
        manifest,
        factory: (_dir, m) => Promise.resolve(new FakeEmbedder(m.id)),
        power: fixedPower('ac'),
      },
    });
    servers.push(again);
    expect((await again.client.assets.semanticModel.status()).state).not.toBe('ready');
    const before = requests.length;
    await again.client.assets.semanticModel.download();
    const done = await until(again, (st) => st.state === 'ready' || st.state === 'failed');
    expect(done.state).toBe('ready');
    expect(requests.slice(before).map((r) => r.url)).toEqual([first.name]);
  });

  it('reports a build without the runtime, and only allows https sources', async () => {
    const { s } = await start({ semantic: { factory: null } });
    expect((await s.client.assets.semanticModel.status()).runtime_available).toBe(false);
    const hosts = SIGLIP2_MANIFEST.allowedHosts;
    expect(urlAllowed('https://huggingface.co/x', hosts)).toBe(true);
    expect(urlAllowed('http://huggingface.co/x', hosts)).toBe(false);
    expect(urlAllowed('https://example.com/x', hosts)).toBe(false);
    expect(urlAllowed('file:///etc/passwd', hosts)).toBe(false);
    // The default model: pinned revision, sha256 per file, the mirror first (QC-150).
    expect(SIGLIP2_MANIFEST.sources.map((src) => src.id)).toEqual(['mirror', 'official']);
    expect(SIGLIP2_MANIFEST.sources[1]?.baseUrl).toMatch(
      /^https:\/\/huggingface\.co\/onnx-community\/.+\/resolve\/[0-9a-f]{40}$/,
    );
    expect(SIGLIP2_MANIFEST.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true);
  });
});

describe('semantic search (QC-143)', () => {
  it('is unavailable until the model is ready, then fills 語意相近 without repeating 符合', async () => {
    const { s } = await start();
    const red = await upload(s, 'a.png', '#ee1111');
    const named = await upload(s, '紅色招牌.png', '#dd2222');
    await upload(s, 'b.png', '#11ee11');
    await upload(s, 'c.png', '#1111ee');
    await s.assets.search.drain();
    const before = await s.client.assets.list({ q: '紅色' });
    expect(before.semantic).toEqual({ items: [], status: 'unavailable' });
    expect(before.index?.semantic).toMatchObject({ state: 'unavailable', pending: 0, total: 4 });
    await ready(s);
    await indexed(s);
    const res = await s.client.assets.list({ q: '紅色' });
    // 紅色招牌 matched by name; the other red picture is 語意相近; green and blue are below the threshold.
    expect(res.items.map((i) => i.id)).toEqual([named.id]);
    expect(res.semantic?.status).toBe('ready');
    expect(res.semantic?.items.map((i) => i.asset_id)).toEqual([red.id]);
    expect(res.semantic?.items[0]?.score).toBeGreaterThan(0.9);
    expect(res.semantic?.items[0]?.asset.id).toBe(red.id);
    expect(res.index?.semantic).toMatchObject({ state: 'idle', pending: 0, indexed: 4, total: 4 });
    expect(res.index?.power).toBe('ac');
    // 繁簡 are the model's business: the fake knows both.
    expect(
      (await s.client.assets.list({ q: '红色' })).semantic?.items.map((i) => i.asset_id),
    ).toEqual([red.id]);
    // Filters apply; semantic_limit 0 turns it off; 回收站 never.
    expect((await s.client.assets.list({ q: '紅色', kind: 'video' })).semantic?.items).toEqual([]);
    expect((await s.client.assets.list({ q: '紅色', semantic_limit: 0 })).semantic?.items).toEqual(
      [],
    );
    await s.client.assets.trash(red.id);
    expect((await s.client.assets.list({ q: '紅色' })).semantic?.items).toEqual([]);
    expect((await s.client.assets.list({ q: '紅色', scope: 'trash' })).semantic?.items).toEqual([]);
    // Without q nothing changes.
    expect((await s.client.assets.list({})).semantic).toBeUndefined();
  });

  it("leaves out results far below the query's best (textMargin)", async () => {
    const { s } = await start({}, {}, { textThreshold: 0.1, textMargin: 0.05 });
    const red = await upload(s, 'a.png', '#ff0000');
    await upload(s, 'b.png', '#ff9900');
    await ready(s);
    await indexed(s);
    // Orange is close to red but more than 0.05 below the best.
    expect(
      (await s.client.assets.list({ q: '紅' })).semantic?.items.map((i) => i.asset_id),
    ).toEqual([red.id]);
  });

  it('finds similar pictures, best first, never the asset itself', async () => {
    const { s } = await start();
    const red = await upload(s, 'a.png', '#ff0000');
    const orange = await upload(s, 'b.png', '#ff6600');
    const blue = await upload(s, 'c.png', '#0000ff');
    const notMedia = (
      await s.client.assets.upload({ filename: 'n.md', data: Buffer.from('# 紅\n') })
    ).asset;
    const none = await s.client.assets.similar(red.id);
    expect(none).toEqual({ asset_id: red.id, items: [], status: 'unavailable' });
    await ready(s);
    await indexed(s);
    const sim = await s.client.assets.similar(red.id);
    expect(sim.status).toBe('ready');
    expect(sim.items.map((i) => i.asset_id)).toEqual([orange.id, blue.id]);
    expect(sim.items[0]?.score).toBeGreaterThan(sim.items[1]?.score ?? 1);
    expect(sim.items.map((i) => i.asset_id)).not.toContain(notMedia.id);
    expect((await s.client.assets.similar(red.id, { limit: 1 })).items).toHaveLength(1);
    const md = await s.client.assets.similar(notMedia.id);
    expect(md.items).toEqual([]);
    const missing = await fetch(`${s.baseUrl}/api/v1/assets/${randomUUID()}/similar`, {
      headers: authHeaders(),
    });
    expect(missing.status).toBe(404);
  });

  it('indexes new and changed files in the background, and videos by key frames', async () => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-ffmpeg-'));
    dirs.push(bin);
    const frame = path.join(bin, 'frame.png');
    fs.writeFileSync(frame, await pngBytes(16, 16, '#00ff00'));
    const ffmpeg = path.join(bin, 'ffmpeg');
    fs.writeFileSync(ffmpeg, `#!/bin/sh\nfor last; do :; done\ncp '${frame}' "$last"\n`, {
      mode: 0o755,
    });
    const { s, embedders } = await start({ ffmpeg });
    await ready(s);
    const green = await upload(s, 'g.png', '#00ee00');
    const video = (await s.client.assets.upload({ filename: 'clip.mp4', data: mp4Bytes() })).asset;
    await indexed(s);
    const vectors = s.db
      .prepare<[string], { frame: number }>(
        'SELECT frame FROM asset_vectors WHERE asset_id = ? ORDER BY frame',
      )
      .all(video.id);
    // Unknown length (no ffprobe in tests): one frame at 1 s.
    expect(vectors.map((v) => v.frame)).toEqual([1000]);
    expect(framesMs(20)).toEqual([2000, 10_000, 18_000]);
    expect((await s.client.assets.similar(green.id)).items.map((i) => i.asset_id)).toEqual([
      video.id,
    ]);
    // A changed file is embedded again; an unrelated edit is not.
    const count = embedders[0]?.images.length ?? 0;
    await s.client.assets.update(green.id, { base_revision: 1, note: '只是備註' });
    await indexed(s);
    expect(embedders[0]?.images.length).toBe(count);
    s.db.prepare('UPDATE assets SET sha256 = ? WHERE id = ?').run('0'.repeat(64), green.id);
    await indexed(s);
    expect(embedders[0]?.images.length).toBe(count + 1);
  });

  it('slows down on battery and never stops', async () => {
    const power = fixedPower('battery');
    const { s } = await start({ semantic: { power, batteryPauseMs: 60_000 } });
    await ready(s);
    await upload(s, 'a.png', '#123456');
    await upload(s, 'b.png', '#654321');
    await s.assets.search.drain();
    // One asset, then a long rest: the second waits.
    for (let i = 0; i < 200 && (s.assets.semantic?.status().indexed ?? 0) < 1; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    await new Promise((r) => setTimeout(r, 100));
    expect(s.assets.semantic?.status()).toMatchObject({
      indexed: 1,
      pending: 1,
      state: 'indexing',
    });
    expect((await s.client.assets.searchIndex()).power).toBe('battery');
    power.set('ac');
    s.assets.semantic?.kick();
    for (let i = 0; i < 200 && (s.assets.semantic?.status().pending ?? 1) > 0; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(s.assets.semantic?.status()).toMatchObject({ indexed: 2, pending: 0 });
  });

  it('deleting the model deletes the vectors; a new download indexes again', async () => {
    const { s } = await start();
    await ready(s);
    await upload(s, 'a.png', '#ff0000');
    await indexed(s);
    expect(s.db.prepare('SELECT count(*) AS n FROM asset_vectors').get()).toEqual({ n: 1 });
    await s.client.assets.semanticModel.remove();
    expect(s.db.prepare('SELECT count(*) AS n FROM asset_vectors').get()).toEqual({ n: 0 });
    expect((await s.client.assets.searchIndex()).semantic).toMatchObject({
      state: 'unavailable',
      indexed: 0,
    });
    await ready(s);
    await indexed(s);
    expect(s.db.prepare('SELECT count(*) AS n FROM asset_vectors').get()).toEqual({ n: 1 });
  });

  it('reads pmset', () => {
    expect(
      parsePmset("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged;"),
    ).toBe('ac');
    expect(parsePmset("Now drawing from 'Battery Power'\n")).toBe('battery');
    expect(parsePmset('')).toBe('unknown');
  });
});

describe('migration 0030 rollback', () => {
  it('drops the vectors and their queue only, and re-applies', () => {
    const home = makeTempHome();
    dirs.push(home);
    const upTo = migrations.filter((m) => m.id <= '0030');
    const db = openDatabase(path.join(home, 'db.sqlite'), upTo);
    try {
      db.exec(
        `INSERT INTO assets (id, kind, path, sha256, mime_type, bytes, origin, created_at)
         VALUES ('a1', 'image', 'x.png', 'h', 'image/png', 1, 'upload', '2026-01-01T00:00:00Z')`,
      );
      expect(db.prepare('SELECT dirty FROM asset_semantic WHERE asset_id = ?').get('a1')).toEqual({
        dirty: 1,
      });
      db.exec(ASSET_SEMANTIC_VECTORS_ROLLBACK_SQL);
      const tables = db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE name LIKE 'asset_semantic%' OR name = 'asset_vectors'",
        )
        .all();
      expect(tables).toEqual([]);
      expect(db.prepare('SELECT count(*) AS n FROM asset_search').get()).toEqual({ n: 1 });
      expect(runMigrations(db, upTo)).toEqual(['0030']);
      expect(db.prepare('SELECT dirty FROM asset_semantic WHERE asset_id = ?').get('a1')).toEqual({
        dirty: 1,
      });
    } finally {
      db.close();
    }
  });
});
