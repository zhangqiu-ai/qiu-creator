import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AssetListItem, ListAssetsQuery } from '@qiu-creator/contracts';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { buildOcr } from '../scripts/build-ocr.js';
import { snippet } from '../src/assets/asset-search-index.js';
import { openDatabase, runMigrations } from '../src/db/database.js';
import { ASSET_SEARCH_INDEX_ROLLBACK_SQL, migrations } from '../src/db/migrations.js';
import { VisionOcr, type OcrRecognizer } from '../src/media/ocr.js';
import { mp4Bytes, pngBytes } from './fixtures.js';
import { authHeaders, makeTempHome, startTestServer, type TestServer } from './helpers.js';

/** QC-142 素材庫搜尋: every source, pinyin, incremental updates, rebuild, filters, hit reasons. */

const servers: TestServer[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** Recognizes the text a test put on file for each picture's sha256. */
class FakeOcr implements OcrRecognizer {
  readonly seen: string[] = [];
  constructor(private readonly text: (file: string) => string[] | Error) {}
  recognize(file: string): Promise<string[]> {
    this.seen.push(file);
    const out = this.text(file);
    return out instanceof Error ? Promise.reject(out) : Promise.resolve(out);
  }
}

async function start(ocr: OcrRecognizer | null = null) {
  const s = await startTestServer({ assetSearch: { ocr } });
  servers.push(s);
  return s;
}

async function upload(s: TestServer, filename: string, data: Buffer) {
  return (await s.client.assets.upload({ filename, data })).asset;
}

async function search(s: TestServer, q: string, extra: ListAssetsQuery = {}) {
  await s.assets.search.drain();
  return s.client.assets.list({ q, ...extra });
}

const ids = (items: { id: string }[]) => items.map((i) => i.id);
const fields = (item: AssetListItem | undefined) => item?.matches?.map((m) => m.field);

/** A JPEG with EXIF: capture time, camera and a GPS position. */
async function photo(color = '#336699'): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 48, channels: 3, background: color } })
    .jpeg()
    .withExif({
      IFD0: { Make: 'Canon', Model: 'Canon EOS R5', DateTime: '2026:10:02 09:00:00' },
      IFD2: { DateTimeOriginal: '2026:10:01 08:30:15' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '35/1 0/1 4049/100' },
    })
    .toBuffer();
}

describe('asset search index (QC-142)', () => {
  it('finds each source and says where: name, tags, note, AI prompt, work, camera, file text', async () => {
    const s = await start();
    const named = await upload(s, '京都紅葉.png', await pngBytes(40, 30, '#aa0000'));
    const tagged = await upload(s, 'a.png', await pngBytes(40, 30, '#00aa00'));
    await s.client.assets.update(tagged.id, {
      base_revision: tagged.revision ?? 1,
      tags: ['嵐山'],
      note: '清晨在渡月橋拍的',
    });
    const ai = await upload(s, 'b.png', await pngBytes(40, 30, '#0000aa'));
    s.assets.recordAiSource(ai.id, {
      job_id: randomUUID(),
      candidate_index: 0,
      work_id: null,
      provider: 'openai',
      model: 'gpt-image-2',
      prompt: '一隻橘貓坐在窗邊，水彩風格',
      purpose: 'cover',
      platform: 'xiaohongshu',
      aspect_ratio: '3:4',
      generated_at: new Date().toISOString(),
    });
    const linked = await upload(s, 'c.png', await pngBytes(40, 30, '#aaaa00'));
    const work = await s.client.works.create({ title: '大阪美食地圖', markdown: '# 大阪\n' });
    await s.client.workAssets.link(work.id, { asset_id: linked.id, role: 'body' });
    const shot = await upload(s, 'd.jpg', await photo());
    const md = await upload(
      s,
      'notes.md',
      Buffer.from('# 筆記\n\n這是一份關於富士山登山路線的筆記。\n'),
    );

    const name = await search(s, '紅葉');
    expect(ids(name.items)).toEqual([named.id]);
    expect(name.items[0]?.matches).toEqual([
      { field: 'name', snippet: '京都紅葉.png', highlights: [{ start: 2, end: 4 }] },
    ]);
    expect(fields((await search(s, '嵐山')).items[0])).toEqual(['tags']);
    expect(fields((await search(s, '渡月橋')).items[0])).toEqual(['note']);
    const prompt = await search(s, '橘貓');
    expect(ids(prompt.items)).toEqual([ai.id]);
    expect(prompt.items[0]?.matches?.[0]).toMatchObject({
      field: 'ai_prompt',
      snippet: '一隻橘貓坐在窗邊，水彩風格',
    });
    expect(ids((await search(s, 'gpt-image')).items)).toEqual([ai.id]);
    expect(fields((await search(s, '封面')).items[0])).toEqual(['ai_meta']);
    const byWork = await search(s, '美食');
    expect(ids(byWork.items)).toEqual([linked.id]);
    expect(byWork.items[0]?.matches).toEqual([
      {
        field: 'work',
        snippet: '大阪美食地圖',
        highlights: [{ start: 2, end: 4 }],
        work_id: work.id,
      },
    ]);
    const camera = await search(s, 'EOS');
    expect(ids(camera.items)).toEqual([shot.id]);
    expect(camera.items[0]).toMatchObject({
      camera: 'Canon EOS R5',
      taken_at: '2026-10-01T08:30:15',
    });
    expect(ids((await search(s, '富士山')).items)).toEqual([md.id]);
    expect(fields((await search(s, '富士山')).items[0])).toEqual(['text']);
    // 繁簡 and full-width fold: 简体 finds 繁體, ＥＯＳ finds EOS.
    expect(ids((await search(s, '红叶')).items)).toEqual([named.id]);
    expect(ids((await search(s, 'ＥＯＳ')).items)).toEqual([shot.id]);
    // Short queries (1–2 characters) scan the folded columns instead of the trigram index.
    expect(ids((await search(s, '橘')).items)).toEqual([ai.id]);
    // The search reports its index; QC-143's group says there is no model yet.
    expect(name.index).toMatchObject({ state: 'idle', pending: 0, ocr_available: false });
    expect(name.semantic).toEqual({ items: [], status: 'unavailable' });
  });

  it('finds files in a mounted folder by their folder path', async () => {
    const s = await start();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-mount-'));
    dirs.push(root);
    fs.mkdirSync(path.join(root, '旅行相簿', '京都'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '旅行相簿', '京都', 'a.png'),
      await pngBytes(30, 30, '#101010'),
    );
    fs.writeFileSync(path.join(root, '旅行相簿', '京都', '遊記.md'), '# 遊記\n\n![](a.png)\n');
    const mount = await s.client.mounts.create({ path: root });
    await s.jobs.drain();
    await s.mounts.ready(mount.id);
    // A mounted folder's pictures become assets when the work that shows them is opened.
    const work = (await s.client.works.list({})).items[0];
    await s.client.works.media(work?.id ?? '');
    const hit = await search(s, '旅行相簿');
    expect(hit.total).toBe(1);
    expect(hit.items[0]?.matches?.[0]).toMatchObject({ field: 'path' });
    expect(hit.items[0]?.matches?.[0]?.snippet).toContain('旅行相簿/京都/a.png');
  });

  it('matches names, tags and work titles as pinyin, prompts only from four letters', async () => {
    const s = await start();
    const a = await upload(s, '京都.png', await pngBytes(30, 30, '#111111'));
    const b = await upload(s, 'x.png', await pngBytes(30, 30, '#222222'));
    s.assets.recordAiSource(b.id, {
      job_id: randomUUID(),
      candidate_index: 0,
      work_id: null,
      provider: 'openai',
      model: 'm',
      prompt: '京都的寺廟',
      purpose: 'image',
      platform: null,
      aspect_ratio: '1:1',
      generated_at: new Date().toISOString(),
    });
    const jd = await search(s, 'jd');
    expect(ids(jd.items)).toEqual([a.id]);
    expect(jd.items[0]?.matches?.[0]).toEqual({
      field: 'name',
      snippet: '京都.png',
      highlights: [{ start: 0, end: 2 }],
    });
    expect(ids((await search(s, 'jingdu')).items).sort()).toEqual([a.id, b.id].sort());
  });

  it('keeps up with changes: renames, tags, works linked, unlinked and renamed', async () => {
    const s = await start();
    const asset = await upload(s, '舊名字.png', await pngBytes(30, 30, '#333333'));
    expect(ids((await search(s, '舊名字')).items)).toEqual([asset.id]);
    const renamed = await s.client.assets.update(asset.id, {
      base_revision: 1,
      display_name: '新的名字',
    });
    // Until the indexer gets to it, the new name already matches; afterwards the old one is gone.
    expect(ids((await s.client.assets.list({ q: '新的名字' })).items)).toEqual([asset.id]);
    expect(ids((await search(s, '新的名字')).items)).toEqual([asset.id]);
    expect(fields((await search(s, '舊名字')).items[0])).toEqual(['name']);
    await s.client.assets.update(asset.id, {
      base_revision: renamed.revision ?? 2,
      display_name: null,
    });
    const work = await s.client.works.create({ title: '秋天的旅行', markdown: '# x\n' });
    await s.client.workAssets.link(work.id, { asset_id: asset.id, role: 'body' });
    expect(ids((await search(s, '秋天的旅行')).items)).toEqual([asset.id]);
    const w = await s.client.works.get(work.id);
    await s.client.works.patch(work.id, {
      base_revision: w.current_revision_id,
      title: '冬天的旅行',
    });
    expect(ids((await search(s, '冬天的旅行')).items)).toEqual([asset.id]);
    expect(ids((await search(s, '秋天的旅行')).items)).toEqual([]);
    await s.client.workAssets.unlink(work.id, asset.id, 'body');
    expect(ids((await search(s, '冬天的旅行')).items)).toEqual([]);
  });

  it('finds a video by its understanding summary', async () => {
    const s = await start();
    const video = await s.assets.ingest(writeTemp(mp4Bytes()), 'clip.mp4');
    const id = randomUUID();
    const now = new Date().toISOString();
    s.db
      .prepare(
        `INSERT INTO ai_jobs (id, model, action, status, task, created_at, updated_at)
         VALUES (?, 'gemini', 'video_understanding', 'running', ?, ?, ?)`,
      )
      .run(id, JSON.stringify({ type: 'video_understanding', asset_id: video.asset.id }), now, now);
    expect(ids((await search(s, '海邊日落')).items)).toEqual([]);
    s.db.prepare("UPDATE ai_jobs SET status = 'succeeded', result = ? WHERE id = ?").run(
      JSON.stringify({
        text: '',
        json: {
          type: 'video_understanding',
          summary: '一段海邊日落的縮時攝影。',
          key_moments: [
            { time_seconds: 3, label: '開始', description: '漁船回港', needs_verification: true },
          ],
        },
      }),
      id,
    );
    expect(fields((await search(s, '海邊日落')).items[0])).toEqual(['video_summary']);
    expect(ids((await search(s, '漁船')).items)).toEqual([video.asset.id]);
  });

  it('recognizes text in pictures in the background, and says when it cannot', async () => {
    // Keyed by file name (set before the upload: the indexer runs in the background).
    const texts = new Map<string, string[] | Error>();
    const ocr = new FakeOcr((file) => [...texts].find(([p]) => file.endsWith(p))?.[1] ?? []);
    const s = await start(ocr);
    texts.set('/sign.png', ['京都駅 Kyoto Station', '出口 Exit']);
    texts.set('/broken.png', new Error('Vision failed'));
    const sign = await upload(s, 'sign.png', await pngBytes(50, 50, '#444444'));
    const broken = await upload(s, 'broken.png', await pngBytes(50, 50, '#555555'));
    const hit = await search(s, 'Kyoto Station');
    expect(ids(hit.items)).toEqual([sign.id]);
    expect(hit.items[0]?.matches?.[0]).toEqual({
      field: 'ocr',
      snippet: '京都駅 Kyoto Station\n出口 Exit',
      highlights: [{ start: 4, end: 17 }],
    });
    const status = await s.client.assets.searchIndex();
    expect(status).toMatchObject({ ocr_available: true, ocr_pending: 0, state: 'idle', total: 2 });
    const states = s.db
      .prepare<[], { asset_id: string; ocr_status: string }>(
        'SELECT asset_id, ocr_status FROM asset_search',
      )
      .all();
    expect(Object.fromEntries(states.map((r) => [r.asset_id, r.ocr_status]))).toEqual({
      [sign.id]: 'ready',
      [broken.id]: 'failed',
    });
    // Changing the note does not run recognition again; the file did not change.
    const before = ocr.seen.length;
    await s.client.assets.update(sign.id, { base_revision: 1, note: '車站' });
    await s.assets.search.drain();
    expect(ocr.seen.length).toBe(before);
    expect(ids((await search(s, 'Kyoto')).items)).toEqual([sign.id]);
  });

  it("shows a picture's text on the asset, and recognizes it again on request (QC-142 前端)", async () => {
    let reads = 0;
    const ocr = new FakeOcr(() => {
      reads += 1;
      return [`第 ${String(reads)} 次`];
    });
    const s = await start(ocr);
    const pic = await upload(s, 'menu.png', await pngBytes(30, 30, '#202020'));
    const doc = await upload(s, 'a.md', Buffer.from('# a\n'));
    await s.assets.search.drain();
    expect(await s.client.assets.get(pic.id)).toMatchObject({
      ocr_text: '第 1 次',
      ocr_status: 'ready',
    });
    expect(await s.client.assets.get(doc.id)).toMatchObject({ ocr_text: null, ocr_status: 'none' });
    // Lists stay lean.
    expect((await s.client.assets.list({})).items[0]?.ocr_text).toBeUndefined();
    const again = await s.client.assets.recognizeText(pic.id);
    expect(again.ocr_status).toBe('pending');
    await s.assets.search.drain();
    expect(await s.client.assets.get(pic.id)).toMatchObject({
      ocr_text: '第 2 次',
      ocr_status: 'ready',
    });
    const updates = s.feed
      .since(0)
      .filter(
        (e) => e.action === 'asset.updated' && e.entity_id === pic.id && 'ocr_status' in e.data,
      );
    expect(updates.map((e) => e.data['ocr_status'])).toEqual(['ready', 'pending', 'ready']);
    const notImage = await fetch(`${s.baseUrl}/api/v1/assets/${doc.id}/ocr`, {
      method: 'POST',
      headers: authHeaders({ 'content-type': 'application/json' }),
      body: '{}',
    });
    expect(notImage.status).toBe(400);
    const agent = s.tokens.create({ name: 'agent', scopes: ['read', 'write'] });
    const denied = await fetch(`${s.baseUrl}/api/v1/assets/${pic.id}/ocr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${agent.secret}`, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(denied.status).toBe(403);
  });

  it('filters AI images by model, purpose and platform, and by text, note and tags', async () => {
    const texts = new Map<string, string[]>([['/sign.png', ['出口']]]);
    const ocr = new FakeOcr((file) => [...texts].find(([p]) => file.endsWith(p))?.[1] ?? []);
    const s = await start(ocr);
    const source = (model: string, purpose: 'image' | 'cover', platform: 'xiaohongshu' | null) => ({
      job_id: randomUUID(),
      candidate_index: 0,
      work_id: null,
      provider: 'openai',
      model,
      prompt: 'p',
      purpose,
      platform,
      aspect_ratio: '1:1',
      generated_at: new Date().toISOString(),
    });
    const a = await upload(s, 'a.png', await pngBytes(30, 30, '#303030'));
    const b = await upload(s, 'b.png', await pngBytes(30, 30, '#313131'));
    s.assets.recordAiSource(a.id, source('gpt-image-2', 'cover', 'xiaohongshu'));
    s.assets.recordAiSource(b.id, source('imagen-4', 'image', null));
    const sign = await upload(s, 'sign.png', await pngBytes(30, 30, '#323232'));
    const noted = await upload(s, 'n.png', await pngBytes(30, 30, '#333333'));
    await s.client.assets.update(noted.id, { base_revision: 1, note: '備註', tags: ['標籤'] });
    await s.assets.search.drain();
    const list = async (q: ListAssetsQuery) => ids((await s.client.assets.list(q)).items).sort();
    expect(await list({ ai_model: 'gpt-image-2' })).toEqual([a.id]);
    expect(await list({ ai_purpose: 'image' })).toEqual([b.id]);
    expect(await list({ ai_platform: 'xiaohongshu' })).toEqual([a.id]);
    expect(await list({ ai_model: 'imagen-4', ai_purpose: 'cover' })).toEqual([]);
    expect(await list({ has_ocr: 'true' })).toEqual([sign.id]);
    expect((await list({ has_ocr: 'false' })).length).toBe(3);
    expect(await list({ has_note: 'true' })).toEqual([noted.id]);
    expect(await list({ has_tags: 'true' })).toEqual([noted.id]);
    expect((await list({ has_tags: 'false' })).length).toBe(3);
    // Facets: each group counts against the other filters, not its own.
    const all = (await s.client.assets.list({ facets: 'true' })).facets;
    expect(all).toEqual({
      ai_generated: 2,
      ai_model: [
        { value: 'gpt-image-2', count: 1 },
        { value: 'imagen-4', count: 1 },
      ],
      ai_purpose: [
        { value: 'cover', count: 1 },
        { value: 'image', count: 1 },
      ],
      ai_platform: [{ value: 'xiaohongshu', count: 1 }],
      has_ocr: 1,
      has_note: 1,
      has_tags: 1,
    });
    const picked = await s.client.assets.list({ facets: 'true', ai_model: 'gpt-image-2' });
    expect(ids(picked.items)).toEqual([a.id]);
    expect(picked.facets?.ai_model.map((m) => m.value)).toEqual(['gpt-image-2', 'imagen-4']);
    expect(picked.facets).toMatchObject({ ai_purpose: [{ value: 'cover', count: 1 }], has_ocr: 0 });
    expect((await s.client.assets.list({ facets: 'true', has_ocr: 'true' })).facets).toMatchObject({
      ai_generated: 0,
      has_ocr: 1,
    });
    expect((await s.client.assets.list({})).facets).toBeUndefined();
  });

  it('without a recognizer, images wait as unavailable and search the rest', async () => {
    const s = await start(null);
    const a = await upload(s, '招牌.png', await pngBytes(30, 30, '#666666'));
    expect(ids((await search(s, '招牌')).items)).toEqual([a.id]);
    expect(await s.client.assets.searchIndex()).toMatchObject({
      ocr_available: false,
      ocr_pending: 0,
    });
    const row = s.db
      .prepare<[string], { ocr_status: string }>(
        'SELECT ocr_status FROM asset_search WHERE asset_id = ?',
      )
      .get(a.id);
    expect(row?.ocr_status).toBe('unavailable');
  });

  it('filters by AI, kind, time added, capture time and use', async () => {
    const s = await start();
    const plain = await upload(s, '花.png', await pngBytes(30, 30, '#777777'));
    const made = await upload(s, '花 AI.png', await pngBytes(30, 30, '#888888'));
    s.assets.recordAiSource(made.id, {
      job_id: randomUUID(),
      candidate_index: 0,
      work_id: null,
      provider: 'openai',
      model: 'm',
      prompt: '花',
      purpose: 'image',
      platform: null,
      aspect_ratio: '1:1',
      generated_at: new Date().toISOString(),
    });
    const shot = await upload(s, '花 photo.jpg', await photo('#999999'));
    const work = await s.client.works.create({ title: 'W', markdown: '# W\n' });
    await s.client.workAssets.link(work.id, { asset_id: plain.id, role: 'body' });
    const all = await search(s, '花');
    expect(all.total).toBe(3);
    expect(ids((await search(s, '花', { ai_generated: 'true' })).items)).toEqual([made.id]);
    expect(ids((await search(s, '花', { referenced: 'true' })).items)).toEqual([plain.id]);
    expect(ids((await search(s, '花', { referenced: 'false' })).items).sort()).toEqual(
      [made.id, shot.id].sort(),
    );
    expect(
      ids((await search(s, '花', { taken_from: '2026-10-01', taken_to: '2026-10-01' })).items),
    ).toEqual([shot.id]);
    expect(ids((await search(s, '花', { taken_from: '2026-10-02' })).items)).toEqual([]);
    expect(
      ids(
        (
          await search(s, '花', {
            taken_from: '2026-10-01T08:30:00',
            taken_to: '2026-10-01T08:31:00',
          })
        ).items,
      ),
    ).toEqual([shot.id]);
    const today = new Date();
    const day = `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    expect((await search(s, '花', { created_from: day, created_to: day })).total).toBe(3);
    expect((await search(s, '花', { created_to: '2020-01-01' })).total).toBe(0);
    expect((await s.client.assets.list({ kind: 'image', referenced: 'true' })).total).toBe(1);
    // Without q nothing changes: no matches, no index, newest first.
    const plainList = await s.client.assets.list({});
    expect(plainList.items[0]?.matches).toBeUndefined();
    expect(plainList.index).toBeUndefined();
    const bad = await fetch(`${s.baseUrl}/api/v1/assets?taken_from=yesterday`, {
      headers: authHeaders(),
    });
    expect(bad.status).toBe(400);
  });

  it('ranks a name hit above a hit in other text, unless sorted newest', async () => {
    const s = await start();
    const inNote = await upload(s, 'x.png', await pngBytes(30, 30, '#121212'));
    await s.client.assets.update(inNote.id, { base_revision: 1, note: '有一隻海鷗' });
    const inName = await upload(s, '海鷗.png', await pngBytes(30, 30, '#131313'));
    // inName is newer, so check the other way round too.
    expect(ids((await search(s, '海鷗')).items)).toEqual([inName.id, inNote.id]);
    const third = await upload(s, 'y.png', await pngBytes(30, 30, '#141414'));
    await s.client.assets.update(third.id, { base_revision: 1, note: '海鷗' });
    expect(ids((await search(s, '海鷗')).items)).toEqual([inName.id, third.id, inNote.id]);
    expect(ids((await search(s, '海鷗', { sort: 'newest' })).items)).toEqual([
      third.id,
      inName.id,
      inNote.id,
    ]);
  });

  it('never stores or returns GPS', async () => {
    const s = await start();
    const shot = await upload(s, 'shot.jpg', await photo('#151515'));
    await s.assets.search.drain();
    const got = await s.client.assets.get(shot.id);
    expect(got).toMatchObject({ camera: 'Canon EOS R5', taken_at: '2026-10-01T08:30:15' });
    const raw = await fetch(`${s.baseUrl}/api/v1/assets/${shot.id}`, { headers: authHeaders() });
    const body = await raw.text();
    expect(body).not.toMatch(/gps|latitude|40\.49/i);
    const row = s.db
      .prepare<[string], Record<string, unknown>>('SELECT * FROM asset_search WHERE asset_id = ?')
      .get(shot.id);
    expect(JSON.stringify(row)).not.toMatch(/gps|latitude|40\.49/i);
    expect((await search(s, '40.49')).total).toBe(0);
  });

  it('rebuilds in the background; only the owner may start it', async () => {
    const s = await start();
    const a = await upload(s, '重建測試.png', await pngBytes(30, 30, '#161616'));
    await s.assets.search.drain();
    s.db.exec('DELETE FROM assets_fts');
    s.db.exec('UPDATE asset_search SET dirty = 0');
    expect(ids((await search(s, '重建測試')).items)).toEqual([]);
    const started = await s.client.assets.rebuildSearchIndex();
    expect(started).toMatchObject({ state: 'rebuilding', pending: 1, rebuilt_at: null });
    expect(ids((await search(s, '重建測試')).items)).toEqual([a.id]);
    const done = await s.client.assets.searchIndex();
    expect(done.state).toBe('idle');
    expect(done.rebuilt_at).not.toBeNull();
    const agent = s.tokens.create({ name: 'agent', scopes: ['read', 'write'] });
    const res = await fetch(`${s.baseUrl}/api/v1/assets/search-index/rebuild`, {
      method: 'POST',
      headers: { authorization: `Bearer ${agent.secret}`, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(403);
    const read = await fetch(`${s.baseUrl}/api/v1/assets/search-index`, {
      headers: { authorization: `Bearer ${agent.secret}` },
    });
    expect(read.status).toBe(200);
  });

  it('cuts long text into a snippet around the hit, highlights inside it', () => {
    const text = `${'前'.repeat(100)}目標${'後'.repeat(100)}`;
    const out = snippet(text, [{ start: 100, end: 102 }]);
    expect(out.snippet.startsWith('…')).toBe(true);
    expect(out.snippet.endsWith('…')).toBe(true);
    expect(Array.from(out.snippet).length).toBe(82);
    const h = out.highlights[0];
    expect(out.snippet.slice(h?.start, h?.end)).toBe('目標');
    const emoji = snippet('😀😀京都', [{ start: 4, end: 6 }]);
    expect(emoji.snippet.slice(emoji.highlights[0]?.start, emoji.highlights[0]?.end)).toBe('京都');
  });
});

describe('migration 0029 rollback', () => {
  it('drops the index and the EXIF columns only, and re-applies', () => {
    const home = makeTempHome();
    dirs.push(home);
    const upTo = migrations.filter((m) => m.id <= '0029');
    const db = openDatabase(path.join(home, 'db.sqlite'), upTo);
    try {
      db.exec(
        `INSERT INTO assets (id, kind, path, sha256, mime_type, bytes, origin, created_at)
         VALUES ('a1', 'image', 'x.png', 'h', 'image/png', 1, 'upload', '2026-01-01T00:00:00Z')`,
      );
      expect(db.prepare('SELECT dirty FROM asset_search WHERE asset_id = ?').get('a1')).toEqual({
        dirty: 1,
      });
      db.exec(ASSET_SEARCH_INDEX_ROLLBACK_SQL);
      const cols = db
        .prepare<[], { name: string }>('PRAGMA table_info(assets)')
        .all()
        .map((c) => c.name);
      expect(cols).not.toContain('taken_at');
      expect(cols).not.toContain('camera');
      expect(cols).toContain('note');
      const tables = db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE name LIKE 'asset_search%' OR name LIKE 'assets_fts%'",
        )
        .all();
      expect(tables).toEqual([]);
      expect(runMigrations(db, upTo)).toEqual(['0029']);
      // Existing assets are queued again.
      expect(db.prepare('SELECT dirty FROM asset_search WHERE asset_id = ?').get('a1')).toEqual({
        dirty: 1,
      });
    } finally {
      db.close();
    }
  });
});

// The real Vision helper: macOS only, compiled from native/ocr/main.swift.
describe.runIf(process.platform === 'darwin')('qc-ocr on this Mac (macOS Vision)', () => {
  it('reads Chinese and English from the fixed sample picture', { timeout: 120_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-ocr-'));
    dirs.push(dir);
    const binary = buildOcr(path.join(dir, 'qc-ocr'));
    const lines = await new VisionOcr(binary).recognize(
      path.join(import.meta.dirname, 'support', 'ocr-sample.png'),
    );
    const text = lines.join('\n');
    expect(text).toContain('京都');
    expect(text).toContain('QIU CREATOR');
  });
});

function writeTemp(data: Buffer): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-asset-'));
  dirs.push(dir);
  const file = path.join(dir, 'upload.bin');
  fs.writeFileSync(file, data);
  return file;
}
