import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { createClient, type CreatorHubClient } from '../../packages/api-client/src/index.js';
import { loadWorkMediaBundle } from '../../apps/mobile/src/lib/workMedia.js';
import { countArticles, assistantIntent } from '../../apps/mobile/src/lib/assistant.js';
import { searchTools, toolLabels } from '../../apps/mobile/src/lib/creatorTools.js';
import { LOCALES, translate } from '../../packages/i18n/src/index.js';
import { createWorksFeed } from '../../apps/mobile/src/lib/worksFeed.js';
import { homeRequest } from '../../apps/mobile/src/lib/homeChat.js';
import { ok, streamed } from '../../services/mac-server/test/fake-ai.js';
import { exifPhotoBytes, pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test as base, type Desktop } from '../fixtures/desktop.js';

// QC-251: each case pairs a fresh iOS client with the fixture's isolated Mac.
// Seed and cross-check on the Mac, exercise the assistant with device permissions.
const test = base.extend<{ client: CreatorHubClient }>({
  client: async ({ desktop }, use) => {
    const { baseUrl, client: mac } = desktop.backend;
    const { code } = await mac.devices.createPairCode();
    const paired = await createClient({ baseUrl, token: '' }).devices.pair({
      code,
      device_name: 'QC-251 iPhone',
      platform: 'ios',
    });
    await use(createClient({ baseUrl, token: paired.token }));
  },
});

async function enableFakeAI({ backend }: Desktop) {
  const mac = backend.client;
  await mac.ai.setKey('anthropic', 'fake-anthropic-key');
  await mac.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
}

test('長文按專案分頁，65 篇不重複、不漏列，排除回收站與其他類型', async ({ desktop, client }) => {
  const mac = desktop.backend.client;
  const travel = await mac.projects.create({ name: '旅行' });
  const cooking = await mac.projects.create({ name: '料理' });
  const expected: string[] = [];
  for (let i = 1; i <= 64; i++) {
    const work = await mac.works.create({
      title: `旅行筆記 ${String(i)}`,
      type: 'article',
      project_ids: [travel.id],
    });
    expected.push(work.id);
  }
  const other = await mac.works.create({ title: '旅行筆記 1', project_ids: [cooking.id] });
  const trashed = await mac.works.create({ title: '旅行筆記 0', project_ids: [travel.id] });
  await mac.works.trash(trashed.id, { base_revision: trashed.current_revision_id });
  for (const type of ['video', 'image'] as const) {
    await mac.works.create({ title: '旅行筆記 1', type, project_ids: [travel.id] });
  }

  for (const bound of [false, true]) {
    expect(assistantIntent('你好', bound, false)).toBe('greeting');
    expect(assistantIntent('我目前有几篇文章？', bound, false)).toBe('library');
  }
  expect(await countArticles(client, '我目前有几篇文章？')).toMatchObject({ total: 65 });
  expect(await countArticles(client, '「旅行」專案有幾篇文章？')).toMatchObject({
    total: 64,
    project: { id: travel.id },
  });
  expect(await countArticles(client, '旅行有幾篇文章？')).toEqual(
    await countArticles(client, '「旅行」專案有幾篇文章？'),
  );
  expect(await countArticles(client, '不存在的專案有幾篇文章？')).toBeNull();
  const articles = { type: 'article', scope: 'active', limit: 60 } as const;
  const travelOnly = { ...articles, project_id: travel.id };
  for (const [query, ids] of [
    [articles, [...expected, other.id]],
    [travelOnly, expected],
  ] as const) {
    const first = await client.works.list(query);
    expect(first.total).toBe(ids.length);
    expect(first.items).toHaveLength(60);
    if (!first.next_cursor) throw new Error('Missing cursor after the first 60 articles');
    const last = await client.works.list({ ...query, cursor: first.next_cursor });
    expect(last).toMatchObject({ total: ids.length, next_cursor: null });
    expect(last.items).toHaveLength(ids.length - 60);
    expect([...first.items, ...last.items].map((item) => item.id).sort()).toEqual([...ids].sort());
  }
  const matches = await client.works.list({ ...travelOnly, q: '旅行筆記 64' });
  expect(matches.items.map((item) => item.id)).toEqual([expected.at(-1)]);
  const separate = await client.works.list({ ...articles, project_id: cooking.id });
  expect(separate.items.map((item) => item.id)).toEqual([other.id]);
  const trash = await client.works.list({ ...travelOnly, scope: 'trash' });
  expect(trash.items.map((item) => item.id)).toEqual([trashed.id]);
});

test('同名建稿與對話重送只寫一次，新請求可另建同名稿，AI 寫入可復原', async ({
  desktop,
  client,
}) => {
  const { backend, upstream } = desktop;
  const mac = backend.client;
  await enableFakeAI(desktop);
  const project = await mac.projects.create({ name: '旅行' });
  const input = {
    type: 'article' as const,
    title: '京都散步',
    source: 'ios-app',
    markdown: '',
    project_ids: [project.id],
  };
  const key = { idempotencyKey: 'qc251-create-first' };
  const first = await client.works.create(input, key);
  const second = await client.works.create(input, { idempotencyKey: 'qc251-create-second' });
  expect(second.id).not.toBe(first.id);
  const replay = await client.works.create(input, key);
  expect(replay.id).toBe(first.id);
  await expect(client.works.create({ ...input, title: '別篇' }, key)).rejects.toMatchObject({
    status: 422,
    code: 'idempotency_key_reused',
  });
  const drafts = await mac.works.list({ project_id: project.id });
  expect(drafts.items.map((item) => item.id).sort()).toEqual([first.id, second.id].sort());

  const markdown = '沿著鴨川，一路走到下鴨神社。';
  upstream.script(
    'anthropic',
    streamed('anthropic', { chunks: ['已寫入。'], tool: { text: markdown } }),
  );
  const message = {
    text: `寫一段京都散步的開場：${markdown}`,
    target: { kind: 'body', scope: 'full' },
    base_revision: replay.current_revision_id,
    idempotency_key: 'qc251-first-message',
    provider: 'anthropic',
  } as const;
  const sent = await client.conversation.send(replay.id, message);
  await backend.ai.drain();
  const resent = await client.conversation.send(replay.id, message);
  expect(resent.assistant.id).toBe(sent.assistant.id);
  const written = await mac.works.get(first.id);
  expect(written.markdown).toBe(`${markdown}\n`);
  const thread = await client.conversation.list(first.id);
  expect(thread.items).toMatchObject([
    { id: sent.author.id, text: message.text },
    {
      id: sent.assistant.id,
      status: 'done',
      result: {
        kind: 'body',
        revision_id: written.current_revision_id,
        before_revision: first.current_revision_id,
        restorable: true,
      },
    },
  ]);
  expect(upstream.for('anthropic')).toHaveLength(1);
  expect((await mac.works.revisions(first.id)).items).toMatchObject([
    {
      source: 'ai_accepted',
      ai_job_id: sent.job?.id,
      parent_revision_id: first.current_revision_id,
    },
    { source: 'create', revision_id: first.current_revision_id },
  ]);
  expect((await mac.works.get(second.id)).markdown).toBe('');
  expect((await client.conversation.list(second.id)).items).toEqual([]);
  await client.works.restore(first.id, first.current_revision_id, {
    base_revision: written.current_revision_id,
  });
  expect((await mac.works.get(first.id)).markdown).toBe('');
});

test('Mac 已改稿時，裝置用舊版本插圖、移到回收站或復原都回 409 並保留新稿', async ({
  desktop,
  client,
}) => {
  const mac = desktop.backend.client;
  const work = await mac.works.create({ title: '京都', markdown: '原稿' });
  const open = await client.works.get(work.id);
  const base = { base_revision: open.current_revision_id };
  const latest = await mac.works.patch(work.id, { ...base, markdown: 'Mac 新稿' });
  const conflict = {
    status: 409,
    code: 'revision_conflict',
    currentRevision: latest.current_revision_id,
  };
  const match = { ifMatch: open.current_revision_id };
  const { asset } = await client.assets.upload({ data: await pngBytes(), filename: 'river.png' });
  const { src } = await client.works.attachMedia(work.id, asset.id);
  await expect(
    client.works.patch(
      work.id,
      { ...base, markdown: `${open.markdown}\n\n![河岸](${src})\n` },
      match,
    ),
  ).rejects.toMatchObject(conflict);
  await expect(client.works.trash(work.id, base, match)).rejects.toMatchObject(conflict);
  await expect(client.works.restore(work.id, work.current_revision_id, base)).rejects.toMatchObject(
    conflict,
  );
  expect((await mac.works.list()).items.map((item) => item.id)).toEqual([work.id]);
  expect(await mac.works.get(work.id)).toMatchObject({
    markdown: latest.markdown,
    current_revision_id: latest.current_revision_id,
  });
  expect((await mac.works.revisions(work.id)).items).toHaveLength(2);
});

test('AI 依過期版本改寫時保留衝突內容，不覆寫 Mac 新稿', async ({ desktop, client }) => {
  const { backend, upstream } = desktop;
  const mac = backend.client;
  await enableFakeAI(desktop);
  const work = await client.works.create({ title: '散步', markdown: '早晨。' });
  const latest = await mac.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: '傍晚的河岸。',
  });
  const candidate = '清晨的河岸。';
  upstream.script(
    'anthropic',
    // The words alone do not settle it: the model is asked first.
    ok('anthropic', '{"change_now":"yes"}'),
    streamed('anthropic', { chunks: ['好。'], tool: { text: candidate } }),
  );
  const sent = await client.conversation.send(work.id, {
    text: '加上地點',
    target: { kind: 'body', scope: 'full' },
    base_revision: work.current_revision_id,
    idempotency_key: 'qc251-stale-edit',
    provider: 'anthropic',
  });
  await backend.ai.drain();
  const thread = await client.conversation.list(work.id);
  expect(thread.items.at(-1)).toMatchObject({
    id: sent.assistant.id,
    status: 'conflict',
    conflict: { candidate, current_revision: latest.current_revision_id },
  });
  expect(await mac.works.get(work.id)).toMatchObject({
    current_revision_id: latest.current_revision_id,
    markdown: latest.markdown,
  });
  expect((await mac.works.revisions(work.id)).items).toHaveLength(2);
});

test('素材第二頁的第 61 張圖可讀縮圖、插入原稿並由 Mac 開啟', async ({ desktop, client }) => {
  const mac = desktop.backend.client;
  const original = await pngBytes(64, 48);
  const oldest = await mac.assets.upload({ data: original, filename: 'river.png' });
  for (let i = 1; i <= 60; i++) {
    await mac.assets.upload({
      data: await pngBytes(64 + i, 48),
      filename: `photo-${String(i)}.png`,
    });
  }
  const query = { kind: 'image', limit: 60 } as const;
  const first = await client.assets.list(query);
  expect(first.total).toBe(61);
  expect(first.items).toHaveLength(60);
  expect(first.items.map((item) => item.id)).not.toContain(oldest.asset.id);
  const next = await client.assets.list({ ...query, offset: first.items.length });
  expect(next.items).toMatchObject([{ id: oldest.asset.id, original_name: 'river.png' }]);
  const [image] = next.items;
  if (!image) throw new Error('Missing image on the second page');
  const signed = await client.media.signedAssetUrls({
    variant: 'thumbnail',
    asset_ids: [image.id],
  });
  const [thumb] = signed.items;
  if (!thumb) throw new Error('Missing signed thumbnail');
  const thumbnail = await fetch(client.media.absoluteUrl(thumb.url));
  expect(thumbnail.status).toBe(200);
  expect(thumbnail.headers.get('content-type')).toBe('image/webp');
  expect((await thumbnail.arrayBuffer()).byteLength).toBeGreaterThan(0);

  const work = await client.works.create({ title: '河岸', markdown: '散步。' });
  const { src } = await client.works.attachMedia(work.id, image.id);
  await client.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: `${work.markdown}\n\n![河岸](${src})\n`,
  });
  const strip = await loadWorkMediaBundle(client, await client.works.get(work.id), []);
  expect(strip.assets.map((item) => item.assetId)).toEqual([image.id]);
  expect(strip.resolveMarkdownImage(src).url).toBeTruthy();
  const [media] = (await mac.works.media(work.id)).items;
  expect(media).toMatchObject({ src, status: 'resolved', mime_type: 'image/png' });
  if (!media?.url) throw new Error('Missing signed work media');
  const response = await fetch(mac.media.absoluteUrl(media.url));
  expect(response.status).toBe(200);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(original);
});

test('相簿上傳依內容辨識 HEIC 與已轉成 JPEG 的同名照片，簽名原檔可讀', async ({ client }) => {
  // A 64x48 synthetic PNG encoded with macOS sips -s format heic.
  const heic = await readFile(new URL('../fixtures/media/qc251.heic', import.meta.url));
  const filename = 'IMG_0251.HEIC';
  const { asset } = await client.assets.upload({ data: heic, filename });
  expect(asset).toMatchObject({ kind: 'image', mime_type: 'image/heic', bytes: heic.length });
  if (process.platform === 'darwin') {
    const heicPreview = await client.assets.thumbnail(asset.id);
    expect(Buffer.from(heicPreview).toString('ascii', 8, 12)).toBe('WEBP');
  }
  const jpeg = await client.assets.upload({ data: await exifPhotoBytes(), filename });
  expect(jpeg.asset).toMatchObject({ kind: 'image', mime_type: 'image/jpeg' });
  const thumbnail = await client.assets.thumbnail(jpeg.asset.id);
  expect(thumbnail.byteLength).toBeGreaterThan(0);
  const images = await client.assets.list({ kind: 'image' });
  expect(images.items.map((item) => item.id).sort()).toEqual([asset.id, jpeg.asset.id].sort());
  const [signed] = (
    await client.media.signedAssetUrls({ asset_ids: [asset.id], variant: 'stream' })
  ).items;
  if (!signed) throw new Error('Missing signed HEIC original');
  const response = await fetch(client.media.absoluteUrl(signed.url));
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/heic');
  expect(Buffer.from(await response.arrayBuffer())).toEqual(heic);
});

test('手機首頁可連續討論，重送不重複計費，作品和共用 Bot 分開', async ({ desktop, client }) => {
  const { upstream } = desktop;
  await enableFakeAI(desktop);
  const model = { provider: 'anthropic', model: 'claude-opus-5-5' } as const;
  const baseline = await countArticles(client, '有幾篇文章？');
  const bot = await client.bot.list();
  const memory = { memory_mode: 'normal', session_id: crypto.randomUUID() } as const;
  const conversation = { channel: 'home', session_id: memory.session_id } as const;
  const answer = (reply: string) =>
    ok(
      'anthropic',
      JSON.stringify({
        action: 'answer',
        title: '',
        markdown: '',
        reply,
        prepare: false,
        watch: false,
        platforms: [],
      }),
    );
  const first = homeRequest('給我一個短文題目', memory, model, 'zh-Hant', 'home-question-1');
  upstream.script('anthropic', answer('雨水花園'));
  const send = () => client.bot.send(first.input);
  const job = await send();
  await expect
    .poll(async () => (await client.bot.list(conversation)).items)
    .toMatchObject([{ id: job.id, status: 'succeeded', work_id: null, reply: '雨水花園' }]);
  expect((await send()).id).toBe(job.id);
  const follow = homeRequest('縮成兩個字', memory, model, 'zh-Hant', 'home-question-2');
  upstream.script('anthropic', answer('雨園'));
  const second = await client.bot.send(follow.input);
  await expect
    .poll(async () => (await client.bot.list(conversation)).items)
    .toMatchObject([
      { id: job.id, status: 'succeeded', work_id: null, reply: '雨水花園' },
      { id: second.id, status: 'succeeded', work_id: null, reply: '雨園' },
    ]);
  expect(upstream.for('anthropic')).toHaveLength(2);
  expect(JSON.stringify(upstream.for('anthropic')[1])).toContain('雨水花園');
  expect(await countArticles(client, '有幾篇文章？')).toEqual(baseline);
  expect((await client.bot.list()).items).toEqual(bot.items);
});

test('三種語言的空白頁提示能在工具中找到對應操作', () => {
  for (const locale of LOCALES) {
    const tools = toolLabels[locale];
    for (const [key, target] of [
      ['mobile.botPickVideoEmpty', 'add-asset'],
      ['mobile.worksEmptyDisconnectedDesc', 'connection'],
    ] as const) {
      const hint = translate(locale, key);
      expect(hint).toContain(translate(locale, 'mobile.tabTools'));
      expect(hint).toContain(tools[target]);
      expect(searchTools(tools[target]).submit).toBe(target);
    }
    expect(translate(locale, 'mobile.headerSettings')).toBe(tools.settings);
  }
});

test('手機保留閱讀位置，回到頂部時同步解除定位並顯示最新作品', async ({ desktop, client }) => {
  const mac = desktop.backend.client;
  const project = await mac.projects.create({ name: '閱讀位置' });
  const add = (title: string) =>
    mac.works.create({ title, type: 'article', project_ids: [project.id] });
  const feed = createWorksFeed(
    (query) => client.works.list(query),
    () => client.projects.list(),
    { project_id: project.id, type: 'article' },
    'updated_at',
  );
  const first = await add('河岸的光');
  await feed.refresh();
  expect(feed.snapshot().items[0]?.id).toBe(first.id);
  feed.setAway(true);
  const next = await add('橋下的風');
  await feed.refresh();
  expect(feed.snapshot()).toMatchObject({ away: true, notice: 'new', items: [{ id: first.id }] });
  const frames: Array<{ away: boolean; firstId: string | undefined }> = [];
  const stop = feed.subscribe(() => {
    const { away, items } = feed.snapshot();
    frames.push({ away, firstId: items[0]?.id });
  });
  feed.reveal();
  stop();
  expect(frames).toEqual([{ away: false, firstId: next.id }]);
  expect(feed.snapshot().notice).toBeNull();
  const latest = await add('傍晚的船');
  await feed.refresh();
  expect(feed.snapshot().away).toBe(false);
  expect(feed.snapshot().items.map((item) => item.id)).toEqual([latest.id, next.id, first.id]);
});
