/**
 * QC-142 search benchmark: 5,000 assets with realistic text in every source
 * (names, tags, notes, AI prompts, works, camera, OCR text, video summaries,
 * Markdown), indexed, then each query run many times through the service
 * and over HTTP. Prints p50/p95/max per query, and indexing time.
 *
 *   tsx scripts/bench-asset-search.ts [--assets 5000] [--runs 40]
 *
 * Uses a throwaway CREATORHUB_HOME; never the user's data. Target: p95 < 100 ms.
 */
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ListAssetsQuery } from '@qiu-creator/contracts';
import { buildServer } from '../src/server.js';

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(name);
  const v = i === -1 ? undefined : Number(process.argv[i + 1]);
  return v === undefined || Number.isNaN(v) ? fallback : v;
}

const N = arg('--assets', 5000);
const RUNS = arg('--runs', 40);

// A fixed pseudo-random sequence, so every run indexes the same library.
let seed = 42;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
const words = (xs: readonly string[], n: number) =>
  Array.from({ length: n }, () => pick(xs)).join('');

const PLACES = [
  '京都',
  '大阪',
  '東京',
  '上海',
  '杭州',
  '成都',
  '台北',
  '香港',
  '首爾',
  '曼谷',
  '巴黎',
  '紐約',
];
const THINGS = [
  '紅葉',
  '櫻花',
  '寺廟',
  '夜景',
  '咖啡',
  '拉麵',
  '海邊',
  '日落',
  '老街',
  '市場',
  '山路',
  '雪景',
  '花園',
  '書店',
];
const FILLER = [
  '今天',
  '我們',
  '走到',
  '一個',
  '很安靜的',
  '地方',
  '看見',
  '許多',
  '人在',
  '拍照',
  '然後',
  '吃了',
  '午餐',
  '天氣',
  '晴朗',
  '，',
  '。',
];
const CAMERAS = [
  'Canon EOS R5',
  'SONY ILCE-7M4',
  'Apple iPhone 16 Pro',
  'FUJIFILM X-T5',
  'NIKON Z 6_2',
];

async function main(): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorhub-bench-'));
  const token = 'bench-token-0123456789abcdef';
  const server = await buildServer({
    config: { home, token },
    ffprobe: null,
    ffmpeg: null,
    backups: { schedule: false },
    jobs: { start: false },
    ai: { start: false },
    assetSearch: { ocr: null, start: false },
  });
  const { db } = server;
  try {
    // ---- Seed ----------------------------------------------------------------
    const t0 = performance.now();
    const now = Date.now();
    const insertAsset = db.prepare(
      `INSERT INTO assets (id, kind, path, sha256, mime_type, bytes, origin, created_at, original_name,
         display_name, tags, note, alt_text, camera, taken_at, revision)
       VALUES (?, ?, ?, ?, ?, 1, 'upload', ?, ?, ?, ?, ?, NULL, ?, ?, 1)`,
    );
    const insertAi = db.prepare(
      `INSERT INTO asset_ai_sources (asset_id, job_id, candidate_index, work_id, provider, model, prompt,
         purpose, platform, aspect_ratio, generated_at)
       VALUES (?, ?, 0, NULL, 'openai', 'gpt-image-2', ?, ?, ?, '3:4', ?)`,
    );
    const insertWork = db.prepare(
      `INSERT INTO works (id, title, type, status, source, storage_mode, source_path, current_revision_id,
         created_at, updated_at)
       VALUES (?, ?, 'article', 'drafting', 'app', 'managed', ?, 'bench', ?, ?)`,
    );
    const link = db.prepare(
      'INSERT OR IGNORE INTO work_assets (work_id, asset_id, role, position) VALUES (?, ?, ?, 0)',
    );
    const assetIds: string[] = [];
    const ocrText = new Map<string, string>();
    db.transaction(() => {
      for (let i = 0; i < N; i += 1) {
        const id = randomUUID();
        assetIds.push(id);
        const r = rand();
        const kind = r < 0.8 ? 'image' : r < 0.93 ? 'video' : 'markdown';
        const place = pick(PLACES);
        const thing = pick(THINGS);
        const ext = kind === 'image' ? 'jpg' : kind === 'video' ? 'mp4' : 'md';
        const name =
          rand() < 0.5 ? `IMG_${String(1000 + i)}.${ext}` : `${place}${thing}_${String(i)}.${ext}`;
        insertAsset.run(
          id,
          kind,
          `library/assets/${id}/${name}`,
          createHash('sha256').update(id).digest('hex'),
          kind === 'image' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'text/markdown',
          new Date(now - i * 3_600_000).toISOString(),
          name,
          rand() < 0.2 ? `${place}的${thing}` : null,
          JSON.stringify(rand() < 0.6 ? [place, thing] : []),
          rand() < 0.3 ? words(FILLER, 12) + thing : null,
          kind === 'image' && rand() < 0.7 ? pick(CAMERAS) : null,
          kind === 'image' && rand() < 0.7
            ? new Date(now - i * 7_200_000).toISOString().slice(0, 19)
            : null,
        );
        if (kind === 'image' && rand() < 0.25) {
          insertAi.run(
            id,
            randomUUID(),
            `${place}的${thing}，${words(FILLER, 20)}，水彩風格，柔和光線`,
            rand() < 0.5 ? 'cover' : 'image',
            pick(['xiaohongshu', 'wechat_mp', 'douyin', null]),
            new Date().toISOString(),
          );
        }
        if (kind === 'image' && rand() < 0.6)
          ocrText.set(id, `${place}${thing} ${words(FILLER, 40)} OPEN 10:00-22:00`);
      }
      for (let w = 0; w < 1500; w += 1) {
        const workId = randomUUID();
        const t = new Date().toISOString();
        insertWork.run(
          workId,
          `${pick(PLACES)}${pick(THINGS)}的一天 ${String(w)}`,
          `works/${workId}.md`,
          t,
          t,
        );
        for (let k = 0; k < 3; k += 1) link.run(workId, pick(assetIds), k === 0 ? 'cover' : 'body');
      }
    })();
    // Text the indexer reads from files or OCR, written straight into the index's source table.
    const seeded = performance.now() - t0;
    const t1 = performance.now();
    await server.assets.search.drain();
    // OCR text and file text as the indexer would have stored them (no files or Vision here).
    const setText = db.prepare(
      `UPDATE asset_search SET ocr = coalesce(?, ocr), text = coalesce(?, text),
         ocr_status = CASE WHEN ? IS NULL THEN ocr_status ELSE 'ready' END WHERE asset_id = ?`,
    );
    const setFts = db.prepare(
      `UPDATE assets_fts SET ocr = search_fold(coalesce(?, ocr)), text = search_fold(coalesce(?, text))
       WHERE rowid = (SELECT rowid FROM asset_search WHERE asset_id = ?)`,
    );
    const docs = new Set(assetIds.slice(-300));
    db.transaction(() => {
      for (const id of assetIds) {
        const ocr = ocrText.get(id) ?? null;
        const text = docs.has(id) ? words(FILLER, 1500) + '富士山登山' : null;
        if (ocr === null && text === null) continue;
        setText.run(ocr, text, ocr, id);
        setFts.run(ocr, text, id);
      }
    })();
    const indexed = performance.now() - t1;

    // ---- Queries -------------------------------------------------------------
    const queries: [string, ListAssetsQuery][] = [
      ['3+ 字（FTS）京都紅葉', { q: '京都紅葉' }],
      ['2 字（掃描）紅葉', { q: '紅葉' }],
      ['1 字（掃描）海', { q: '海' }],
      ['拼音 jd', { q: 'jd' }],
      ['拼音 jingdu', { q: 'jingdu' }],
      ['英文 canon', { q: 'canon' }],
      ['圖中文字 OPEN 10:00', { q: 'OPEN 10:00' }],
      ['長文 富士山登山', { q: '富士山登山' }],
      ['沒有結果', { q: '不存在的詞語' }],
      ['篩選 AI＋q', { q: '水彩', ai_generated: 'true' }],
      ['篩選 拍攝時間＋q', { q: '京都', taken_from: '2026-01-01' }],
      ['篩選 被引用＋q', { q: '京都', referenced: 'true' }],
      ['沒有 q（最新）', {}],
      ['facets（沒有 q）', { facets: 'true' }],
      ['facets＋q 京都', { q: '京都', facets: 'true' }],
      ['facets＋q 1 字 海＋AI 模型', { q: '海', facets: 'true', ai_model: 'gpt-image-2' }],
    ];
    const rows: string[] = [];
    let worst = 0;
    for (const [label, q] of queries) {
      for (let i = 0; i < 3; i += 1) server.assets.list(q); // warm up
      const times: number[] = [];
      let total = 0;
      for (let i = 0; i < RUNS; i += 1) {
        const t = performance.now();
        total = server.assets.list(q).total;
        times.push(performance.now() - t);
      }
      times.sort((a, b) => a - b);
      const p = (x: number) => times[Math.min(times.length - 1, Math.floor(x * times.length))] ?? 0;
      worst = Math.max(worst, p(0.95));
      rows.push(
        `| ${label} | ${String(total)} | ${p(0.5).toFixed(1)} | ${p(0.95).toFixed(1)} | ${(times[times.length - 1] ?? 0).toFixed(1)} |`,
      );
    }
    // Over HTTP too (Fastify, JSON, auth): what the app sees.
    const http: number[] = [];
    for (let i = 0; i < RUNS; i += 1) {
      const t = performance.now();
      const res = await server.app.inject({
        method: 'GET',
        url: `/api/v1/assets?q=${encodeURIComponent('京都紅葉')}&limit=50`,
        headers: { authorization: `Bearer ${token}` },
      });
      if (res.statusCode !== 200) throw new Error(`HTTP ${String(res.statusCode)}`);
      http.push(performance.now() - t);
    }
    http.sort((a, b) => a - b);
    const hp95 = http[Math.floor(0.95 * http.length)] ?? 0;
    const status = server.assets.search.status();
    process.stdout.write(
      [
        `assets: ${String(N)} (indexed ${String(status.indexed)}), works: 1500, runs per query: ${String(RUNS)}`,
        `seed: ${seeded.toFixed(0)} ms, index: ${indexed.toFixed(0)} ms (${((indexed / N) * 1000).toFixed(0)} µs per asset)`,
        '',
        '| 查詢 | 命中數 | p50 ms | p95 ms | max ms |',
        '| --- | ---: | ---: | ---: | ---: |',
        ...rows,
        '',
        `HTTP（京都紅葉, limit 50）: p95 ${hp95.toFixed(1)} ms`,
        `worst p95 (service): ${worst.toFixed(1)} ms — target < 100 ms: ${worst < 100 ? 'PASS' : 'FAIL'}`,
        '',
      ].join('\n'),
    );
  } finally {
    await server.app.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

await main();
