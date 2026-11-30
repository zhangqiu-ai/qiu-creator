/**
 * QC-143 vector search benchmark with a fake model: 5,000 assets (85%
 * images with one vector, 15% videos with three key-frame vectors) of the
 * real model's width (768 floats), then 語意相近 with a text query, 找相似,
 * and the bare nearest-neighbour scan, each many times. The fake embedder
 * returns a fixed random vector instantly, so this measures the service's
 * own work (cache, scan, filters, SQL), not the model.
 *
 *   tsx scripts/bench-semantic-search.ts [--assets 5000] [--runs 40]
 *
 * Uses a throwaway CREATORHUB_HOME; never the user's data. Target: p95 < 100 ms.
 */
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  normalize,
  type Embedder,
  type SemanticModelManifest,
} from '../src/assets/semantic/embedder.js';
import { fixedPower } from '../src/power/power-source.js';
import { buildServer } from '../src/server.js';

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(name);
  const v = i === -1 ? undefined : Number(process.argv[i + 1]);
  return v === undefined || Number.isNaN(v) ? fallback : v;
}

const N = arg('--assets', 5000);
const RUNS = arg('--runs', 40);
const DIM = 768;

let seed = 7;
const rand = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const vector = () => normalize(Float32Array.from({ length: DIM }, () => rand() - 0.5));

const file = Buffer.from('fake');
const manifest: SemanticModelManifest = {
  id: 'bench-fake-768',
  name: 'bench',
  sources: [{ id: 'official', name: 'bench', baseUrl: 'https://example.invalid' }],
  allowedHosts: ['example.invalid'],
  license: 'MIT',
  licenseUrl: 'https://example.invalid',
  dim: DIM,
  runtime: 'fake',
  files: [
    {
      name: 'model.bin',
      bytes: file.length,
      sha256: createHash('sha256').update(file).digest('hex'),
    },
  ],
  textThreshold: 0,
};

const fake: Embedder = {
  modelId: manifest.id,
  dim: DIM,
  embedImage: () => Promise.resolve(vector()),
  embedText: () => Promise.resolve(vector()),
  close: () => Promise.resolve(),
};

async function main(): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorhub-bench-sem-'));
  // A verified "download", so the store is ready without the network.
  const dir = path.join(home, 'models', manifest.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'model.bin'), file);
  fs.writeFileSync(path.join(dir, 'ready.json'), '{}');
  const server = await buildServer({
    config: { home, token: 'bench-token-0123456789abcdef' },
    ffprobe: null,
    ffmpeg: null,
    backups: { schedule: false },
    jobs: { start: false },
    ai: { start: false },
    assetSearch: { ocr: null, start: false },
    semantic: {
      manifest,
      factory: () => Promise.resolve(fake),
      power: fixedPower('ac'),
      start: false,
    },
  });
  const { db } = server;
  try {
    const t0 = performance.now();
    const ids: string[] = [];
    const insertAsset = db.prepare(
      `INSERT INTO assets (id, kind, path, sha256, mime_type, bytes, origin, created_at, original_name, revision)
       VALUES (?, ?, ?, ?, ?, 1, 'upload', ?, ?, 1)`,
    );
    const insertVector = db.prepare(
      'INSERT INTO asset_vectors (asset_id, frame, model_id, vector) VALUES (?, ?, ?, ?)',
    );
    const done = db.prepare(
      "UPDATE asset_semantic SET status = 'ready', model_id = ?, dirty = 0, indexed_at = ? WHERE asset_id = ?",
    );
    let vectors = 0;
    db.transaction(() => {
      for (let i = 0; i < N; i += 1) {
        const id = randomUUID();
        ids.push(id);
        const video = rand() < 0.15;
        insertAsset.run(
          id,
          video ? 'video' : 'image',
          `library/assets/${id}/x`,
          createHash('sha256').update(id).digest('hex'),
          video ? 'video/mp4' : 'image/jpeg',
          new Date(Date.now() - i * 60_000).toISOString(),
          `IMG_${String(i)}.jpg`,
        );
        for (let f = 0; f < (video ? 3 : 1); f += 1) {
          const v = vector();
          insertVector.run(id, f * 1000, manifest.id, Buffer.from(v.buffer));
          vectors += 1;
        }
        done.run(manifest.id, new Date().toISOString(), id);
      }
    })();
    await server.assets.search.drain();
    const seeded = performance.now() - t0;
    const semantic = server.assets.semantic;
    if (semantic === null) throw new Error('no semantic index');
    const t1 = performance.now();
    await semantic.nearText('warm the cache');
    const cacheMs = performance.now() - t1;

    const measure = async (label: string, fn: () => Promise<unknown>) => {
      for (let i = 0; i < 3; i += 1) await fn();
      const times: number[] = [];
      for (let i = 0; i < RUNS; i += 1) {
        const t = performance.now();
        await fn();
        times.push(performance.now() - t);
      }
      times.sort((a, b) => a - b);
      const p = (x: number) => times[Math.min(times.length - 1, Math.floor(x * times.length))] ?? 0;
      return { label, p50: p(0.5), p95: p(0.95), max: times[times.length - 1] ?? 0 };
    };
    // Each run a new query text, so the text-vector cache does not help.
    let n = 0;
    const rows = [
      await measure('最近鄰掃描（nearText，不含篩選）', () =>
        semantic.nearText(`q${String((n += 1))}`),
      ),
      await measure('搜尋＋語意相近（searchList, q, limit 50, semantic 12）', () =>
        server.assets.searchList({ q: `海邊${String((n += 1))}`, limit: 50 }),
      ),
      await measure('語意相近＋篩選（kind=image, created_from）', () =>
        server.assets.searchList({
          q: `日落${String((n += 1))}`,
          kind: 'image',
          created_from: '2020-01-01',
        }),
      ),
      await measure('語意相近＋窄篩選（kind=video，約 15%）', () =>
        server.assets.searchList({ q: `影片${String((n += 1))}`, kind: 'video' }),
      ),
      await measure('找相似（similar, limit 50）', () =>
        server.assets.similar(ids[Math.floor(rand() * ids.length)] ?? '', { limit: 50 }),
      ),
    ];
    const worst = Math.max(...rows.map((r) => r.p95));
    process.stdout.write(
      [
        `assets: ${String(N)}, vectors: ${String(vectors)} × ${String(DIM)} float32, runs per query: ${String(RUNS)}`,
        `seed: ${seeded.toFixed(0)} ms, first load of all vectors into memory: ${cacheMs.toFixed(0)} ms`,
        '',
        '| 查詢 | p50 ms | p95 ms | max ms |',
        '| --- | ---: | ---: | ---: |',
        ...rows.map(
          (r) => `| ${r.label} | ${r.p50.toFixed(1)} | ${r.p95.toFixed(1)} | ${r.max.toFixed(1)} |`,
        ),
        '',
        `worst p95: ${worst.toFixed(1)} ms — target < 100 ms: ${worst < 100 ? 'PASS' : 'FAIL'}`,
        '',
      ].join('\n'),
    );
  } finally {
    await server.app.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

await main();
