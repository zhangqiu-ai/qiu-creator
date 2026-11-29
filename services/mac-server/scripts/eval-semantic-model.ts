/**
 * QC-143 real-model check (user consent 2026-11-29, via 開發總監): download
 * the default model through the product's own flow (Range resume, sha256),
 * then measure on a folder of test pictures — never the user's library:
 * top-1 / top-3 hits for simplified Chinese, traditional Chinese and English
 * descriptions, embedding time per picture and per query, cold load time,
 * peak memory, the score gap behind the text threshold, and 找相似 samples.
 *
 *   EVAL_HOME=<scratch dir> EVAL_IMAGES=<folder> tsx scripts/eval-semantic-model.ts
 *
 * EVAL_HOME keeps the download between runs (delete it afterwards). Prints
 * Markdown for docs/evidence/qc143-real-model-eval.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalize } from '../src/assets/semantic/embedder.js';
import { fixedPower } from '../src/power/power-source.js';
import { buildServer } from '../src/server.js';

const home = process.env['EVAL_HOME'];
const images = process.env['EVAL_IMAGES'];
if (home === undefined || images === undefined) throw new Error('set EVAL_HOME and EVAL_IMAGES');

type Lang = 'zh-Hans' | 'zh-Hant' | 'en';
interface Query {
  category: string;
  text: Record<Lang, string>;
  /** Image file names (without extension) that count as a hit. */
  expect: string[];
}

const QUERIES: Query[] = [
  {
    category: '人物',
    text: { 'zh-Hans': '一个厨师', 'zh-Hant': '一位廚師', en: 'a chef' },
    expect: ['person-chef'],
  },
  {
    category: '人物',
    text: { 'zh-Hans': '正在跑步的人', 'zh-Hant': '正在慢跑的人', en: 'a person running' },
    expect: ['person-runner'],
  },
  {
    category: '人物',
    text: { 'zh-Hans': '牵着手的情侣', 'zh-Hant': '牽著手的情侶', en: 'a couple holding hands' },
    expect: ['person-couple'],
  },
  {
    category: '介面截圖',
    text: {
      'zh-Hans': '软件界面截图',
      'zh-Hant': '軟體介面截圖',
      en: 'a screenshot of a software app',
    },
    expect: ['screenshot-1', 'screenshot-2', 'screenshot-3', 'screenshot-4'],
  },
  {
    category: '介面截圖',
    text: {
      'zh-Hans': '电脑程序的设置窗口',
      'zh-Hant': '電腦程式的設定視窗',
      en: 'a settings window on a computer',
    },
    expect: ['screenshot-1', 'screenshot-2', 'screenshot-3', 'screenshot-4'],
  },
  {
    category: '食物',
    text: { 'zh-Hans': '一碗拉面', 'zh-Hant': '一碗拉麵', en: 'a bowl of ramen noodles' },
    expect: ['food-ramen'],
  },
  {
    category: '食物',
    text: { 'zh-Hans': '寿司', 'zh-Hant': '壽司', en: 'sushi' },
    expect: ['food-sushi'],
  },
  {
    category: '食物',
    text: { 'zh-Hans': '一片披萨', 'zh-Hant': '一片披薩', en: 'a slice of pizza' },
    expect: ['food-pizza'],
  },
  {
    category: '物件',
    text: { 'zh-Hans': '一把吉他', 'zh-Hant': '一把吉他', en: 'a guitar' },
    expect: ['object-guitar'],
  },
  {
    category: '物件',
    text: { 'zh-Hans': '向日葵', 'zh-Hant': '向日葵', en: 'a sunflower' },
    expect: ['object-sunflower'],
  },
  {
    category: '物件',
    text: { 'zh-Hans': '钢琴', 'zh-Hant': '鋼琴', en: 'a piano' },
    expect: ['object-piano'],
  },
  {
    category: '風景',
    text: { 'zh-Hans': '海边的日落', 'zh-Hant': '海邊的夕陽', en: 'sunset by the sea' },
    expect: ['landscape-sunset', 'landscape-coast', 'landscape-beach'],
  },
  {
    category: '風景',
    text: { 'zh-Hans': '岩石和一棵树', 'zh-Hant': '岩石與一棵樹', en: 'rocks and a lone tree' },
    expect: ['landscape-tree', 'landscape-mountains'],
  },
  {
    category: '風景',
    text: { 'zh-Hans': '海岸线', 'zh-Hant': '海岸線', en: 'a coastline' },
    expect: ['landscape-coast', 'landscape-beach', 'landscape-sunset'],
  },
  {
    category: '文字海報',
    text: { 'zh-Hans': '音乐节海报', 'zh-Hant': '音樂節海報', en: 'a music festival poster' },
    expect: ['poster-music'],
  },
  {
    category: '文字海報',
    text: {
      'zh-Hans': '咖啡买一送一',
      'zh-Hant': '咖啡買一送一',
      en: 'buy one get one free coffee',
    },
    expect: ['poster-coffee'],
  },
  {
    category: '文字海報',
    text: {
      'zh-Hans': '打折促销海报',
      'zh-Hant': '打折促銷海報',
      en: 'a sale poster with discounts',
    },
    expect: ['poster-sale'],
  },
];
const LANGS: Lang[] = ['zh-Hans', 'zh-Hant', 'en'];
const SIMILAR = [
  'object-guitar',
  'landscape-coast',
  'food-ramen',
  'screenshot-1',
  'person-chef',
  'poster-music',
];

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(0)} MB`;
const pct = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;

async function main(): Promise<void> {
  let peakRss = process.memoryUsage().rss;
  const baseRss = peakRss;
  const sampler = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
  }, 20);
  const server = await buildServer({
    config: { home: home ?? '', token: 'eval-token-0123456789abcdef' },
    ffprobe: null,
    ffmpeg: null,
    backups: { schedule: false },
    ai: { start: false },
    assetSearch: { ocr: null, pollMs: 50 },
    semantic: { power: fixedPower('ac'), pollMs: 50 },
  });
  const out: string[] = [];
  try {
    if (server.assets.semantic === null) throw new Error('no semantic index');
    // ---- Download through the product (pause once, resume with Range) ----------------
    const status = () =>
      server.app
        .inject({ method: 'GET', url: '/api/v1/assets/semantic-model', headers: auth() })
        .then((r) =>
          r.json<{
            state: string;
            bytes_done: number;
            bytes_total: number;
            runtime_available: boolean;
            error: unknown;
          }>(),
        );
    const post = (url: string) =>
      server.app.inject({ method: 'POST', url, headers: auth(), payload: {} });
    let st = await status();
    out.push(
      `runtime_available: ${String(st.runtime_available)}; state before: ${st.state} (${mb(st.bytes_done)} / ${mb(st.bytes_total)})`,
    );
    if (st.state !== 'ready') {
      const t0 = performance.now();
      await post('/api/v1/assets/semantic-model/download');
      let paused = false;
      for (;;) {
        await new Promise((r) => setTimeout(r, 500));
        st = await status();
        if (!paused && st.state === 'downloading' && st.bytes_done > 40 * 1024 * 1024) {
          await post('/api/v1/assets/semantic-model/pause');
          const p = await status();
          out.push(`paused at ${mb(p.bytes_done)} (state ${p.state}); resuming`);
          paused = true;
          await post('/api/v1/assets/semantic-model/download');
          continue;
        }
        if (st.state === 'ready' || st.state === 'failed') break;
      }
      out.push(
        `download: ${st.state} in ${((performance.now() - t0) / 1000).toFixed(0)} s, error ${JSON.stringify(st.error)}`,
      );
      if (st.state !== 'ready') throw new Error(`download failed: ${JSON.stringify(st.error)}`);
    }
    // ---- Cold load ------------------------------------------------------------------
    const tl = performance.now();
    const model = await server.semanticModel.load();
    const loadMs = performance.now() - tl;
    if (model === null) throw new Error('model did not load');
    out.push(
      `cold load (both encoders + tokenizer): ${loadMs.toFixed(0)} ms; rss before ${mb(baseRss)}`,
    );

    // ---- Pictures ---------------------------------------------------------------------
    const files = fs
      .readdirSync(images ?? '')
      .filter((f) => /\.(png|jpe?g)$/i.test(f))
      .sort();
    const vec = new Map<string, Float32Array>();
    const imageMs: number[] = [];
    for (const f of files) {
      const t = performance.now();
      const v = normalize(await model.embedImage(path.join(images ?? '', f)));
      imageMs.push(performance.now() - t);
      vec.set(f.replace(/\.[^.]+$/, ''), v);
    }
    const dim = [...vec.values()][0]?.length ?? 0;
    imageMs.sort((a, b) => a - b);

    // ---- Queries ----------------------------------------------------------------------
    const dot = (a: Float32Array, b: Float32Array) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);
    const textMs: number[] = [];
    const rows: string[] = [];
    const hits: Record<Lang, { top1: number; top3: number; n: number }> = {
      'zh-Hans': { top1: 0, top3: 0, n: 0 },
      'zh-Hant': { top1: 0, top3: 0, n: 0 },
      en: { top1: 0, top3: 0, n: 0 },
    };
    const right: number[] = [];
    const wrong: number[] = [];
    for (const q of QUERIES) {
      for (const lang of LANGS) {
        const t = performance.now();
        const tv = normalize(await model.embedText(q.text[lang]));
        textMs.push(performance.now() - t);
        const ranked = [...vec]
          .map(([name, v]) => ({ name, score: dot(tv, v) }))
          .sort((a, b) => b.score - a.score);
        const top1 = q.expect.includes(ranked[0]?.name ?? '');
        const top3 = ranked.slice(0, 3).some((r) => q.expect.includes(r.name));
        const h = hits[lang];
        h.n += 1;
        if (top1) h.top1 += 1;
        if (top3) h.top3 += 1;
        const bestRight = ranked.find((r) => q.expect.includes(r.name));
        const bestWrong = ranked.find((r) => !q.expect.includes(r.name));
        if (bestRight !== undefined) right.push(bestRight.score);
        if (bestWrong !== undefined) wrong.push(bestWrong.score);
        rows.push(
          `| ${q.category} | ${lang} | ${q.text[lang]} | ${top1 ? '✓' : '✗'} | ${top3 ? '✓' : '✗'} | ${ranked
            .slice(0, 3)
            .map((r) => `${r.name} ${r.score.toFixed(3)}`)
            .join('，')} |`,
        );
      }
    }
    textMs.sort((a, b) => a - b);
    right.sort((a, b) => a - b);
    wrong.sort((a, b) => a - b);

    // ---- Through the product: index the pictures, search, find similar -------------------
    for (const f of files) {
      const data = fs.readFileSync(path.join(images ?? '', f));
      const res = await server.app.inject({
        method: 'POST',
        url: `/api/v1/assets/uploads?filename=${encodeURIComponent(f)}`,
        headers: { ...auth(), 'content-type': 'application/octet-stream' },
        payload: data,
      });
      if (res.statusCode >= 300)
        throw new Error(`upload ${f}: ${String(res.statusCode)} ${res.body}`);
    }
    const ti = performance.now();
    await server.assets.search.drain();
    await server.assets.semantic.drain();
    const indexMs = performance.now() - ti;
    const list = server.assets.list({ limit: 200 }).items;
    const idOf = new Map(list.map((a) => [(a.original_name ?? '').replace(/\.[^.]+$/, ''), a.id]));
    const nameOf = new Map([...idOf].map(([n, id]) => [id, n]));
    const productRows: string[] = [];
    for (const q of ['海边的日落', '一碗拉麵', 'a guitar', '音樂節海報']) {
      const r = await server.assets.searchList({ q, semantic_limit: 5 });
      productRows.push(
        `| ${q} | ${r.items.map((i) => nameOf.get(i.id)).join('，') || '—'} | ${
          (r.semantic?.items ?? [])
            .map((i) => `${nameOf.get(i.asset_id) ?? i.asset_id} ${i.score.toFixed(3)}`)
            .join('，') || '—'
        } |`,
      );
    }
    const similarRows: string[] = [];
    for (const name of SIMILAR) {
      const id = idOf.get(name);
      if (id === undefined) continue;
      const r = await server.assets.similar(id, { limit: 3 });
      similarRows.push(
        `| ${name} | ${r.items.map((i) => `${nameOf.get(i.asset_id) ?? ''} ${i.score.toFixed(3)}`).join('，')} |`,
      );
    }
    clearInterval(sampler);
    const total = (l: Lang) =>
      `${String(hits[l].top1)}/${String(hits[l].n)}（${((hits[l].top1 / hits[l].n) * 100).toFixed(0)}%）`;
    const total3 = (l: Lang) =>
      `${String(hits[l].top3)}/${String(hits[l].n)}（${((hits[l].top3 / hits[l].n) * 100).toFixed(0)}%）`;
    out.push(
      '',
      `pictures: ${String(files.length)}, vector dim: ${String(dim)}`,
      `image embedding (CPU): p50 ${pct(imageMs, 0.5).toFixed(0)} ms, p95 ${pct(imageMs, 0.95).toFixed(0)} ms, max ${(imageMs[imageMs.length - 1] ?? 0).toFixed(0)} ms (first one includes warm-up)`,
      `text embedding (CPU): p50 ${pct(textMs, 0.5).toFixed(0)} ms, p95 ${pct(textMs, 0.95).toFixed(0)} ms, max ${(textMs[textMs.length - 1] ?? 0).toFixed(0)} ms`,
      `indexing the ${String(files.length)} pictures through the product (upload → vectors): ${(indexMs / 1000).toFixed(1)} s`,
      `peak rss: ${mb(peakRss)} (before the model: ${mb(baseRss)})`,
      '',
      '| 語言 | top-1 | top-3 |',
      '| --- | --- | --- |',
      ...LANGS.map((l) => `| ${l} | ${total(l)} | ${total3(l)} |`),
      '',
      `best correct score per query: min ${right[0]?.toFixed(3)}, p50 ${pct(right, 0.5).toFixed(3)}, max ${right[right.length - 1]?.toFixed(3)}`,
      `best wrong score per query: min ${wrong[0]?.toFixed(3)}, p50 ${pct(wrong, 0.5).toFixed(3)}, max ${wrong[wrong.length - 1]?.toFixed(3)}`,
      '',
      '| 類別 | 語言 | 查詢 | top-1 | top-3 | 前三名（score） |',
      '| --- | --- | --- | --- | --- | --- |',
      ...rows,
      '',
      '| 產品查詢 | 符合 | 語意相近（score） |',
      '| --- | --- | --- |',
      ...productRows,
      '',
      '| 找相似：參考圖 | 前三名（score） |',
      '| --- | --- |',
      ...similarRows,
    );
    process.stdout.write(`${out.join('\n')}\n`);
  } finally {
    clearInterval(sampler);
    await server.app.close();
  }
}

function auth(): Record<string, string> {
  return { authorization: 'Bearer eval-token-0123456789abcdef' };
}

await main();
