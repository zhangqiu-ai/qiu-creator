import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pngBytes } from '../../../services/mac-server/test/fixtures.js';
import {
  startTestServer,
  TEST_TOKEN,
  type TestServer,
} from '../../../services/mac-server/test/helpers.js';
import { prepareDraftMaterial, type DraftMaterial } from '../src/main/draft-material.js';
import type { DraftRequest } from '../src/shared/draft-browser.js';

describe('material for the embedded browser, against a local Mac service', () => {
  let server: TestServer;
  let prepared: DraftMaterial | undefined;

  beforeEach(async () => {
    server = await startTestServer();
    vi.stubEnv('CREATORHUB_TOKEN', TEST_TOKEN);
    vi.stubEnv('TMPDIR', server.home);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await prepared?.dispose();
    prepared = undefined;
    await server.close();
  });

  async function image(color: string) {
    const data = await pngBytes(30, 40, color);
    const { asset } = await server.client.assets.upload({ filename: 'private-photo.png', data });
    return { data, id: asset.id };
  }

  async function request(
    workId: string,
    platform: DraftRequest['platform'],
  ): Promise<DraftRequest> {
    const work = await server.client.works.get(workId);
    const variant = await server.client.variants.get(workId, platform);
    return {
      workId,
      platform,
      workRevision: work.current_revision_id,
      variantRevision: variant.revision,
    };
  }

  it('uses only visible images, in variant order, with the platform text and a private temporary directory', async () => {
    const c = server.client;
    const [a, b, hidden] = await Promise.all(['#ffaa00', '#112233', '#aabbcc'].map(image));
    if (!a || !b || !hidden) throw new Error('fixture');
    const work = await c.works.create({
      title: '作品',
      type: 'image',
      description: '第一行\n第二行',
    });
    await c.works.patch(work.id, {
      base_revision: work.current_revision_id,
      images: [hidden.id, a.id, b.id],
    });
    const variant = await c.variants.patch(work.id, 'xiaohongshu', {
      base_revision: 0,
      title: '貼圖版',
      images: [b.id, a.id],
      tags: ['午後'],
    });
    const req = await request(work.id, 'xiaohongshu');
    prepared = await prepareDraftMaterial(server, req);
    expect(prepared).toMatchObject({
      title: '貼圖版',
      body: '第一行\n第二行',
      tags: ['午後'],
      video: null,
    });
    expect(prepared.images.map((file) => readFileSync(file))).toEqual([b.data, a.data]);
    expect(prepared.cover).toBe(prepared.images[0]);
    const dir = path.dirname(prepared.cover ?? '');
    expect(readdirSync(dir).sort()).toEqual(['01.png', '02.png']);
    expect(statSync(dir).mode & 0o077).toBe(0);
    for (const file of prepared.images) expect(statSync(file).mode & 0o077).toBe(0);
    await c.variants.patch(work.id, 'xiaohongshu', {
      base_revision: variant.revision,
      title: '又改了',
    });
    await expect(prepared.verify()).rejects.toThrow('revision');
    await expect(prepareDraftMaterial(server, req)).rejects.toThrow('revision');
    await prepared.dispose();
    expect(existsSync(dir)).toBe(false);
  });

  it('keeps WeChat captions and inline images at their positions, without exposing local paths or signed URLs', async () => {
    const c = server.client;
    const work = await c.works.create({ title: '散步' });
    const a = await image('#99aaaa');
    const b = await image('#cc3322');
    const first = (await c.works.attachMedia(work.id, a.id)).src;
    const second = (await c.works.attachMedia(work.id, b.id)).src;
    const saved = await c.works.patch(work.id, {
      base_revision: (await c.works.get(work.id)).current_revision_id,
      markdown: `# 散步\n\n**開頭**\n\n![](${first})\n\n中間\n\n![](${second})\n\n結尾`,
    });
    await c.variants.patch(work.id, 'wechat_mp', {
      base_revision: 0,
      title: '散步筆記',
      summary: '週末',
      cover: { asset_id: b.id },
    });
    const req = await request(work.id, 'wechat_mp');
    prepared = await prepareDraftMaterial(server, req);
    expect(prepared).toMatchObject({
      title: '散步筆記',
      summary: '週末',
      body: '開頭\n\n中間\n\n結尾',
    });
    expect(prepared.images.map((file) => readFileSync(file))).toEqual([a.data, b.data]);
    expect(prepared.blocks).toEqual([
      { text: '開頭' },
      { image: prepared.images[0] },
      { text: '中間' },
      { image: prepared.images[1] },
      { text: '結尾' },
    ]);
    expect(prepared.cover).toBe(prepared.images[1]);
    expect(prepared.html).toContain('<strong');
    expect(prepared.html).toContain('<img data-qc-image="0"');
    expect(prepared.html).not.toMatch(/src=|private-photo|signed|localhost|127\.0\.0\.1/);
    await c.works.patch(work.id, {
      base_revision: saved.current_revision_id,
      markdown: '不同的版本',
    });
    await expect(prepared.verify()).rejects.toThrow('revision');
  });

  it('uses the resolved caption and image order for an article mapped to a Xiaohongshu post', async () => {
    const c = server.client;
    const work = await c.works.create({ title: '標題' });
    const pic = await image('#00ff00');
    const { src } = await c.works.attachMedia(work.id, pic.id);
    await c.works.patch(work.id, {
      base_revision: (await c.works.get(work.id)).current_revision_id,
      markdown: `# 標題\n\n**本文**\n\n![](${src})`,
    });
    prepared = await prepareDraftMaterial(server, await request(work.id, 'xiaohongshu'));
    expect(prepared.body).toBe('本文');
    expect(prepared.images.map((file) => readFileSync(file))).toEqual([pic.data]);
  });

  it('never follows a remote Markdown target and cleans a partially prepared article', async () => {
    const c = server.client;
    const work = await c.works.create({ title: '有外連' });
    const { src } = await c.works.attachMedia(work.id, (await image('#ab1234')).id);
    await c.works.patch(work.id, {
      base_revision: (await c.works.get(work.id)).current_revision_id,
      markdown: `開頭\n\n![](${src})\n\n![](https://external.invalid/x.png)`,
    });
    const req = await request(work.id, 'wechat_mp');
    const original = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      if (typeof input !== 'string' || !input.startsWith(server.baseUrl + '/'))
        throw new Error('unexpected destination');
      return original(input, init);
    });
    await expect(prepareDraftMaterial(server, req)).rejects.toThrow('unsupported');
    expect(
      spy.mock.calls.every(
        ([url]) => typeof url === 'string' && url.startsWith(server.baseUrl + '/'),
      ),
    ).toBe(true);
    expect(readdirSync(server.home).filter((name) => name.startsWith('qc-draft-'))).toEqual([]);
  });

  it('refuses a switched image, excessive bytes, or a cancelled job without keeping any temporary files', async () => {
    const c = server.client;
    const pic = await image('#ab1234');
    const work = await c.works.create({ title: '受保護的原圖', type: 'image' });
    await c.works.patch(work.id, { base_revision: work.current_revision_id, images: [pic.id] });
    const req = await request(work.id, 'xiaohongshu');
    const original = globalThis.fetch;
    let body = new Uint8Array(pic.data.length);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (input === server.baseUrl + '/api/v1/assets/' + pic.id + '/stream')
        return new Response(body, { headers: { 'content-type': 'image/png' } });
      return original(input, init);
    });
    await expect(prepareDraftMaterial(server, req)).rejects.toThrow('material');
    body = new Uint8Array([...pic.data, 0]);
    await expect(prepareDraftMaterial(server, req)).rejects.toThrow('limits');
    body = new Uint8Array(pic.data);
    body[12] = 0;
    await expect(prepareDraftMaterial(server, req)).rejects.toThrow('revision');
    await expect(prepareDraftMaterial(server, req, AbortSignal.abort())).rejects.toThrow(
      'material',
    );
    expect(readdirSync(server.home).filter((name) => name.startsWith('qc-draft-'))).toEqual([]);
  });

  it('rejects wrong versions, unsupported formats, missing media and oversized batches', async () => {
    const c = server.client;
    const work = await c.works.create({ title: '文章', markdown: '內容' });
    const req = await request(work.id, 'xiaohongshu');
    await expect(
      prepareDraftMaterial(server, { ...req, workRevision: randomUUID() }),
    ).rejects.toThrow('revision');
    await expect(prepareDraftMaterial(server, req)).rejects.toThrow('missing-image');
    const video = await c.works.create({ title: '影片', type: 'video' });
    await expect(
      prepareDraftMaterial(server, await request(video.id, 'xiaohongshu')),
    ).rejects.toThrow('unsupported');
    const huge = await c.works.create({
      title: '圖太多',
      markdown: '![](assets/a.png)\n\n'.repeat(65),
    });
    await expect(prepareDraftMaterial(server, await request(huge.id, 'wechat_mp'))).rejects.toThrow(
      'limits',
    );
    await expect(
      prepareDraftMaterial({ ...server, baseUrl: 'https://external.invalid' }, req),
    ).rejects.toThrow('material');
  });
});
