import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { fail, ok } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-268 (PT-20261216-001): 發布's checklist above the conversation, put right by AI where it
 * stands, against local fakes (CREATORHUB_HOME is temporary): one item, all of them, taken back
 * one by one or together; an item that failed; no AI; offline.
 */

const json = (value: unknown) => ok('anthropic', JSON.stringify(value));
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const list = (page: Page): Locator =>
  pane(page).locator('.side').getByRole('region', { name: '發布檢查' });
const row = (page: Page, item: string): Locator => list(page).locator(`[data-item="${item}"]`);
const chip = (page: Page): Locator =>
  pane(page).locator('.v2-stage').getByRole('button', { name: '打開發布檢查' });
const tab = (page: Page, name: RegExp): Locator =>
  pane(page).getByRole('tablist', { name: '平台' }).getByRole('tab', { name });
const line = (page: Page): Locator => list(page).getByRole('status').first();

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

async function agree({ backend }: Desktop): Promise<void> {
  await backend.client.ai.setKey('anthropic', 'fake-anthropic-key');
  await backend.client.ai.consent(
    'anthropic',
    backend.ai.providerStatus('anthropic').notice.version,
  );
}

async function openPublish(page: Page, title: string, platform: RegExp): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(pane(page)).toHaveAttribute('data-mode', /create|adapt/);
  await page.keyboard.press('Alt+Meta+Digit3');
  await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
  await tab(page, platform).click();
  await chip(page).click();
  await expect(list(page)).toBeFocused();
}

test('v2 發布檢查：逐項就地修、一次修好、逐項撤銷與全部撤銷（QC-268）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const work = await c.works.create({
    title: '阳台番茄全记录！从播种到第一批红果的过程',
    markdown: '今年春天，我在六平米的阳台上种了四棵番茄。光照比肥料重要，搭架要趁早。',
    source: 'mac-app',
  });
  await openPublish(page, '阳台番茄全记录', /視頻號/);

  await test.step('每一項說出缺什麼或填了什麼；沒有圖片的封面不給按鈕', async () => {
    await expect(row(page, 'title')).toContainText('超出');
    await expect(row(page, 'title')).toContainText('阳台番茄全记录');
    await expect(row(page, 'summary')).toContainText('還沒填');
    await expect(row(page, 'cover')).toContainText('還沒有圖片可以選');
    await expect(row(page, 'cover').getByRole('button', { name: /AI/ })).toHaveCount(0);
    await expect(line(page)).toContainText('都是建議，不填也能繼續');
    await expect(chip(page)).toHaveText('還差 4 項');
  });

  await test.step('只修一項：寫好就變綠，晶片少一項，別的沒動', async () => {
    upstream.script('anthropic', json({ wechat_channels: { tags: ['番茄', '阳台'] } }));
    await row(page, 'tags').getByRole('button', { name: 'AI 填充' }).click();
    await expect(row(page, 'tags')).toHaveAttribute('data-level', 'ok');
    await expect(row(page, 'tags')).toContainText('#番茄 #阳台');
    await expect(chip(page)).toHaveText('還差 3 項');
    await row(page, 'tags').getByRole('button', { name: '撤銷標籤' }).click();
    await expect(row(page, 'tags')).toContainText('還沒填');
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_channels')).tags)
      .toEqual([]);
  });

  await test.step('⌥⌘E：和適配同一個視窗，從清單的按鈕打開；一次修好', async () => {
    // Shortening goes on its own, after the empty fields.
    upstream.script(
      'anthropic',
      json({ wechat_channels: { summary: '四棵番茄的夏天。', tags: ['番茄'] } }),
      json({ wechat_channels: { title: '阳台番茄一百天' } }),
    );
    await page.keyboard.press('Alt+Meta+KeyE');
    const plan = page.getByRole('dialog', { name: 'AI 補齊' });
    await expect(plan).toBeVisible();
    await plan.getByRole('button', { name: /^開始填/ }).click();
    await expect(line(page)).toContainText('AI 填好 3 項');
    for (const item of ['title', 'summary', 'tags'])
      await expect(row(page, item)).toHaveAttribute('data-level', 'ok');
    await expect(chip(page)).toHaveText('還差 1 項');
    await expect(tab(page, /視頻號/)).toContainText('缺封面');
  });

  await test.step('全部撤銷：回到原來的樣子', async () => {
    await list(page).getByRole('button', { name: '全部撤銷' }).click();
    await expect(row(page, 'title')).toContainText('超出');
    await expect(row(page, 'summary')).toContainText('還沒填');
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_channels')).summary)
      .toBeNull();
  });
});

test('v2 發布檢查：貼圖的描述寫回作品；沒寫成的就地重試（QC-268）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const picture = (
    await c.assets.upload({ data: await pngBytes(900, 1200, '#B5442E'), filename: 'tomato.png' })
  ).asset;
  const work = await c.works.create({ title: '阳台收成', type: 'image', source: 'mac-app' });
  await c.works.patch(work.id, { base_revision: work.current_revision_id, images: [picture.id] });
  await openPublish(page, '阳台收成', /小紅書/);

  await test.step('服務不接受：原來的內容沒動，重試後寫進作品的描述', async () => {
    await expect(row(page, 'summary')).toContainText('描述');
    upstream.script('anthropic', fail('anthropic', 400, 'bad'));
    await row(page, 'summary').getByRole('button', { name: 'AI 填充' }).click();
    await expect(
      list(page)
        .getByRole('button', { name: /重試|繼續填/ })
        .first(),
    ).toBeVisible();
    expect((await c.works.get(work.id)).description ?? '').toBe('');
    upstream.script('anthropic', json({ work: { description: '第一批红了的番茄。' } }));
    await list(page)
      .getByRole('button', { name: /重試|繼續填/ })
      .first()
      .click();
    await expect(row(page, 'summary')).toContainText('第一批红了的番茄。');
    await expect
      .poll(async () => (await c.works.get(work.id)).description)
      .toBe('第一批红了的番茄。');
  });
});

test('v2 發布檢查：沒設定 AI 與斷線時說明原因，清單照樣看得到（QC-268）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  await backend.client.works.create({
    title: '周末腌一坛泡菜',
    markdown: '萝卜切条，盐水没过。',
    source: 'mac-app',
  });
  await openPublish(page, '周末腌一坛泡菜', /抖音/);
  await expect(list(page)).toContainText('還沒設定 AI');
  await expect(list(page).getByRole('button', { name: '前往設定' })).toBeVisible();
  await expect(row(page, 'tags').getByRole('button', { name: 'AI 填充' })).toBeDisabled();
  await expect(row(page, 'title')).toContainText('周末腌一坛泡菜');
});

test('v2 發布檢查：封面是視頻的一格時，清單裡看得到那一格（QC-268）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  const c = backend.client;
  const clip = (
    await c.assets.upload({
      data: readFileSync(
        fileURLToPath(new URL('../fixtures/media/portrait-8s.webm', import.meta.url)),
      ),
      filename: 'tomato.webm',
    })
  ).asset;
  const work = await c.works.create({ title: '阳台番茄收获记', type: 'video', source: 'mac-app' });
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    video_asset_id: clip.id,
  });
  await c.variants.patch(work.id, 'douyin', { base_revision: 0, cover: { time_seconds: 0.5 } });
  await openPublish(page, '阳台番茄收获记', /抖音/);
  const frame = row(page, 'cover').getByRole('img', { name: /封面/ });
  await expect(frame).toHaveAttribute('src', /^data:image\/jpeg/);
});

test('v2 發布的手機預覽：平台有自己的描述就顯示它，沒有才顯示作品的（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  const c = backend.client;
  const OWN = '四棵番茄，一个夏天。';
  const picture = (
    await c.assets.upload({ data: await pngBytes(900, 1200, '#B5442E'), filename: 'tomato.png' })
  ).asset;
  const SOURCE = '三月播种，六月收到第一批红番茄。';
  const article = await c.works.create({
    title: '阳台番茄长文',
    markdown: SOURCE,
    source: 'mac-app',
  });
  const post = await c.works.create({ title: '阳台番茄贴图', type: 'image', source: 'mac-app' });
  await c.works.patch(post.id, {
    base_revision: post.current_revision_id,
    description: SOURCE,
    images: [picture.id],
  });
  const video = await c.works.create({
    title: '阳台番茄视频',
    type: 'video',
    description: SOURCE,
    source: 'mac-app',
  });
  for (const w of [article, post, video])
    await c.variants.patch(w.id, 'douyin', { base_revision: 0, summary: OWN });
  await c.variants.patch(article.id, 'wechat_mp', { base_revision: 0, summary: OWN });

  const body = pane(page).locator('.v2-stage [data-screen="body"]');
  const follows = body.getByText('正文跟隨左邊原稿');
  for (const title of ['阳台番茄长文', '阳台番茄贴图', '阳台番茄视频']) {
    await test.step(title, async () => {
      await openPublish(page, title, /抖音/);
      await pane(page).locator('.v2-stage').getByRole('tab', { name: '正文' }).click();
      await expect(body).toContainText(OWN);
      await expect(body).not.toContainText(SOURCE);
      await expect(follows).toHaveCount(0);
      await tab(page, /視頻號/).click();
      await expect(body).toContainText(SOURCE);
      await expect(body).not.toContainText(OWN);
      await expect(follows).toHaveCount(1);
      if (title !== '阳台番茄长文') return;
      // 公眾號's 摘要 is apart from its article.
      await tab(page, /公眾號/).click();
      await expect(body).toContainText(SOURCE);
      await expect(body).not.toContainText(OWN);
    });
  }
});

test('v2 發布檢查：音樂署名放不下時說要自己補（QC-268）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  await agree(desktop);
  await backend.client.works.create({
    title: '竹林散步',
    type: 'video',
    description: `清晨的竹林，人少光也好。\n\n配乐：${'曲'.repeat(990)}`,
    source: 'mac-app',
  });
  await openPublish(page, '竹林散步', /抖音/);
  upstream.script('anthropic', json({ douyin: { summary: '清晨先去竹林。' } }));
  await row(page, 'summary').getByRole('button', { name: 'AI 填充' }).click();
  await expect(row(page, 'summary')).toContainText('清晨先去竹林。');
  await expect(row(page, 'summary')).toContainText('音樂署名沒有附上，請自己補');
});

test('v2 發布檢查：正文比建議長是建議，不算還差；到創作頁縮短（QC-268）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  const c = backend.client;
  const picture = (
    await c.assets.upload({ data: await pngBytes(900, 1200, '#B5442E'), filename: 'tomato.png' })
  ).asset;
  const work = await c.works.create({
    title: '阳台番茄长文',
    markdown: '番茄'.repeat(600),
    source: 'mac-app',
  });
  await c.variants.patch(work.id, 'xiaohongshu', {
    base_revision: 0,
    tags: ['番茄'],
    cover: { asset_id: picture.id },
  });
  await openPublish(page, '阳台番茄长文', /小紅書/);
  await expect(tab(page, /小紅書/)).toContainText('已填好');
  await expect(chip(page)).toHaveText('都填好了 · 1 項建議');
  await expect(line(page)).toContainText('都填好了 · 1 項建議');
  await expect(row(page, 'body')).toContainText('比建議長 200 字，仍可照發');
  await expect(row(page, 'body').getByRole('button', { name: /AI/ })).toHaveCount(0);
  await row(page, 'body').getByRole('button', { name: '去創作頁縮短' }).click();
  await expect(pane(page)).toHaveAttribute('data-mode', 'create');
});
