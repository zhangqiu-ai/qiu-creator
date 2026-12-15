import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { shellOf } from '../fixtures/nav.js';
import { openPlatformScreen, platformTabs, screens } from '../fixtures/preview.js';
import { showSideTab, showStage } from '../fixtures/side.js';
import { aiImagesPanel, showAiImages } from '../fixtures/yejian.js';

/*
 * QC-145 複製圖片: wherever a picture shows, a right-click offers 複製圖片 and
 * ⌘C copies the one in hand; the viewers also have a button. Text is still
 * copied as text. The main process writes to the fake clipboard
 * (`qcE2e.clipboard`, QC-136), never the system one. ⌘C is sent as a DOM key
 * event, so that nothing could reach the real clipboard even if the App did
 * not take it. Each picture has its own size, which tells which was copied.
 * QC145_SHOTS=<dir> saves screenshots.
 */

const CLIP = fileURLToPath(new URL('../fixtures/media/portrait-8s.webm', import.meta.url));
/** 37×23 WebP: a format the system clipboard writer cannot read as it is. */
const WEBP =
  'UklGRkYAAABXRUJQVlA4IDoAAAAwAwCdASolABcAPm02l0ikIyIhJWgAgA2JZwB2AABX74bgAP7tzt//jebzWzj//+Wf+f3xd6MAAAAA';
/** Two frames of 1×1: a moving picture. */
const GIF = Buffer.from([
  ...Buffer.from('GIF89a'),
  ...[1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255],
  ...[0, 1].flatMap((color) => [
    ...[0x21, 0xf9, 0x04, 0x00, 0x32, 0x00, 0x00, 0x00],
    ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x00],
    ...[0x02, 0x02, color === 0 ? 0x44 : 0x4c, 0x01, 0x00],
  ]),
  0x3b,
]);

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC145_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc145-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const feedback = (page: Page): Locator => page.locator('[data-image-copy]');
const menuItem = (page: Page): Locator => page.getByRole('menuitem', { name: /^複製圖片/ });

interface Size {
  width: number;
  height: number;
}

const copied = (app: ElectronApplication): Promise<Size | null> =>
  app.evaluate(() => {
    const g = globalThis as { qcE2e?: { clipboard: { image?: Size } | null } };
    return g.qcE2e?.clipboard?.image ?? null;
  });

async function reset(app: ElectronApplication, clipboardFails = false): Promise<void> {
  await app.evaluate((_, fails) => {
    const g = globalThis as { qcE2e?: Record<string, unknown> };
    g.qcE2e = { ...(g.qcE2e ?? {}), clipboard: null, clipboardFails: fails };
  }, clipboardFails);
}

/** ⌘C where the focus is; true when the App took it for a picture. */
const commandC = (page: Page): Promise<boolean> =>
  page.evaluate<boolean>(`(() => {
    const event = new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', metaKey: true, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(event);
    return event.defaultPrevented;
  })()`);

/** Do `act`, then expect that picture on the clipboard and 已複製 beside it. */
async function copies(app: ElectronApplication, page: Page, size: Size, act: () => Promise<void>) {
  await reset(app);
  await expect(feedback(page)).toBeHidden({ timeout: 6000 });
  await act();
  await expect.poll(() => copied(app)).toEqual(size);
  await expect(feedback(page)).toContainText('已複製');
}

const byMenu = (page: Page, target: Locator) => async () => {
  await target.click({ button: 'right' });
  await menuItem(page).click();
};

/** Right-click the spot where the picture is, whatever lies over it. */
const byMenuOver = (page: Page, picture: Locator) => async () => {
  await picture.scrollIntoViewIfNeeded();
  const at = await picture.boundingBox();
  if (at === null) throw new Error('no box');
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2, { button: 'right' });
  await menuItem(page).click();
};

const byKey = (page: Page) => async () => {
  expect(await commandC(page)).toBe(true);
};

async function openWork(page: Page, title: RegExp) {
  await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: title })
    .click();
}

test('素材庫：卡片、檢視器、大圖預覽的右鍵、⌘C 與按鈕；格式轉換、限制與失敗', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, app, backend } = desktop;
  const c = backend.client;
  await c.assets.upload({ data: await pngBytes(1200, 800, '#9E4428'), filename: 'wide.png' });
  await c.assets.upload({ data: Buffer.from(WEBP, 'base64'), filename: 'small.webp' });
  await c.assets.upload({ data: GIF, filename: 'moving.gif' });
  await c.assets.upload({ data: readFileSync(CLIP), filename: 'clip.webm' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
  const tile = (name: string) => page.locator('button.atile', { hasText: name });
  // Thumbnails are made in the background.
  for (const name of ['wide.png', 'small.webp', 'moving.gif'])
    await expect(tile(name).locator('img')).toBeVisible({ timeout: 20_000 });
  const wide = { width: 1200, height: 800 };

  await test.step('卡片右鍵：複製原圖（不是縮圖），原地「已複製」，不跳提示列', async () => {
    await tile('wide.png').locator('img').click({ button: 'right' });
    await expect(menuItem(page)).toContainText('⌘C');
    await shot(page, '01-tile-menu');
    await page.keyboard.press('Escape');
    await copies(app, page, wide, byMenu(page, tile('wide.png').locator('img')));
    await expect(feedback(page)).toHaveText('已複製');
    await expect(page.locator('[data-toast]')).toHaveCount(0);
    await shot(page, '02-tile-copied');
    await expect(feedback(page)).toBeHidden({ timeout: 4000 });
  });

  await test.step('聚焦卡片按 ⌘C；WebP 轉成 PNG 後複製', async () => {
    await tile('small.webp').focus();
    await copies(app, page, { width: 37, height: 23 }, byKey(page));
  });

  await test.step('動圖只複製第一幀，並說明', async () => {
    await tile('moving.gif').focus();
    await copies(app, page, { width: 1, height: 1 }, byKey(page));
    await expect(feedback(page)).toContainText('動圖只複製第一幀');
  });

  await test.step('視頻卡片：複製卡片上的畫面', async () => {
    await expect(tile('clip.webm').locator('img')).toBeVisible({ timeout: 20_000 });
    await reset(app);
    await tile('clip.webm').locator('img').click({ button: 'right' });
    await menuItem(page).click();
    await expect.poll(() => copied(app)).not.toBeNull();
    await expect(feedback(page)).toContainText('已複製');
  });

  await test.step('剪貼簿寫入失敗：原地說明原因', async () => {
    await reset(app, true);
    await tile('wide.png').focus();
    expect(await commandC(page)).toBe(true);
    await expect(feedback(page)).toHaveText('沒有複製：剪貼簿寫入失敗，請再試一次');
    expect(await copied(app)).toBeNull();
    await shot(page, '03-failed');
    await reset(app);
  });

  await test.step('輸入框裡的 ⌘C 還是複製文字', async () => {
    await reset(app);
    await page.getByRole('searchbox').first().focus();
    expect(await commandC(page)).toBe(false);
    expect(await copied(app)).toBeNull();
  });

  await test.step('檢視器：按鈕、⌘C、右鍵、膠卷縮圖', async () => {
    await tile('wide.png').click();
    const viewer = page.getByRole('region', { name: /^素材檢視：/ });
    const main = viewer.locator('img[data-copy-main]');
    await expect(main).toBeVisible();
    await copies(app, page, wide, () => viewer.getByRole('button', { name: '複製圖片' }).click());
    await shot(page, '04-viewer-button');
    await page.evaluate('document.activeElement?.blur()');
    await copies(app, page, wide, byKey(page));
    await copies(app, page, wide, byMenu(page, main));
    await copies(
      app,
      page,
      { width: 37, height: 23 },
      byMenu(page, viewer.getByRole('button', { name: 'small.webp' }).locator('img')),
    );
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
  });

  await test.step('大圖預覽：按鈕、⌘C、右鍵；複製後預覽還開著', async () => {
    await tile('wide.png').focus();
    await page.keyboard.press(' ');
    const preview = page.getByRole('dialog', { name: /大圖預覽/ });
    await expect(preview.locator('img[data-original="true"]')).toBeVisible({ timeout: 10_000 });
    await copies(app, page, wide, () => preview.getByRole('button', { name: '複製圖片' }).click());
    await shot(page, '05-lightbox-button');
    await copies(app, page, wide, byKey(page));
    await preview.locator('img[data-copy-main]').click({ button: 'right' });
    await shot(page, '06-lightbox-menu');
    await copies(app, page, wide, () => menuItem(page).click());
    await expect(preview).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
  });
});

test('貼圖：作品卡、圖片格、封面選擇、大圖、各平台模擬預覽', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, app, backend } = desktop;
  const c = backend.client;
  const ids: string[] = [];
  for (const [i, color] of ['#C2410C', '#0F766E', '#1D4ED8'].entries()) {
    const res = await c.assets.upload({
      data: await pngBytes(900 + i * 10, 1200, color),
      filename: `tile-${String(i + 1)}.png`,
    });
    ids.push(res.asset.id);
  }
  const created = await c.works.create({ title: '週末咖啡館', type: 'image', source: 'mac-app' });
  await c.works.patch(created.id, {
    base_revision: created.current_revision_id,
    images: ids,
    cover: { asset_id: ids[0] ?? '' },
  });
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  const first = { width: 900, height: 1200 };
  const second = { width: 910, height: 1200 };
  const card = page.locator('.card-grid .wcard', { hasText: '週末咖啡館' });

  await test.step('作品卡右鍵：原有項目之外多一項「複製圖片」；卡片封面是縮圖，會說明', async () => {
    const cover = card.locator('img.wcard__media');
    await expect(cover).toBeVisible();
    await cover.click({ button: 'right' });
    const items = page.getByRole('menu').getByRole('menuitem');
    await expect(items.last()).toContainText(/刪除|回收站/);
    await shot(page, '07-card-menu');
    await copies(app, page, { width: 384, height: 512 }, () => menuItem(page).click());
    await expect(feedback(page)).toContainText('這裡只能複製縮圖');
    // The text under the cover opens the card menu without the entry.
    await card.locator('.wcard__title').click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(menuItem(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
  });

  await card.click();
  const post = pane(page).locator('main.post');
  const tiles = post.locator('[data-image-tile]');
  await expect(tiles).toHaveCount(3);

  await test.step('圖片格：右鍵與選中後 ⌘C 複製原圖', async () => {
    await copies(app, page, second, byMenu(page, tiles.nth(1).locator('img')));
    await tiles.nth(0).click();
    await expect(tiles.nth(0)).toBeFocused();
    await copies(app, page, first, byKey(page));
    await shot(page, '08-post-tile');
    // ⌫ and the arrows still belong to the strip: nothing was removed.
    await expect(tiles).toHaveCount(3);
  });

  await test.step('雙擊的大圖預覽', async () => {
    await tiles.nth(1).locator('img').dblclick();
    const preview = page.getByRole('dialog', { name: /大圖預覽/ });
    await expect(preview.locator('img[data-copy-main]')).toBeVisible();
    await copies(app, page, second, () =>
      preview.getByRole('button', { name: '複製圖片' }).click(),
    );
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
  });

  await test.step('封面選擇對話框裡右鍵與 ⌘C，對話框不關', async () => {
    await post.getByRole('button', { name: /封面/ }).first().click();
    const dialog = page.getByRole('dialog', { name: /封面/ });
    await expect(dialog).toBeVisible();
    const choice = dialog.getByRole('radio', { name: '第 2 張' });
    await copies(app, page, second, byMenu(page, choice.locator('img')));
    await expect(dialog).toBeVisible();
    await choice.focus();
    await copies(app, page, second, byKey(page));
    await shot(page, '09-cover-dialog');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  await test.step('四個平台的模擬預覽', async () => {
    // v2: 刷到時 · 正文 are 發布's screens (QC-161 M5).
    if ((await shellOf(page)) === 'v2') await showStage(page, 'publish');
    else await showSideTab(page, '預覽');
    const split = pane(page).locator('#preview-panel');
    const platforms = (await platformTabs(page)).getByRole('tab');
    await expect(platforms).toHaveCount(4);
    for (let i = 0; i < 4; i += 1) {
      await platforms.nth(i).click();
      await expect(platforms.nth(i)).toHaveAttribute('aria-selected', 'true');
      // For a 貼圖 only 小紅書's 正文 shows pictures (the others show text); the
      // article spec covers the pictures in the 公眾號 body.
      for (const name of i === 0 ? ['刷到時', '正文'] : ['刷到時']) {
        const screen = (await screens(page)).getByRole('tab', { name });
        await screen.click();
        await expect(screen).toHaveAttribute('aria-selected', 'true');
        const picture = split.locator('.pv-page:not([inert]) [data-screen] img:visible').first();
        await expect(picture, `${String(i)} ${name}`).toBeVisible();
        await reset(app);
        // The strip's thumbnails lie over their pictures, as a person meets them.
        await byMenuOver(page, picture)();
        await expect.poll(async () => (await copied(app))?.height).toBe(1200);
      }
    }
    await shot(page, '10-preview');
  });

  await test.step('發布資料面板：裁切框裡的封面與可選的圖片', async () => {
    // v1: the preview's 發布資料 tab; v2: 適配's own fields (QC-161 M4).
    if ((await shellOf(page)) === 'v2') await showStage(page, 'adapt');
    else await pane(page).locator('#preview-panel').getByRole('tab', { name: '發布資料' }).click();
    const cover = pane(page).getByRole('region', { name: '封面', exact: true });
    const frame = cover.locator('.pd-crops__main img').first();
    await expect(frame).toBeVisible();
    // The crop selection lies over the picture.
    await copies(app, page, first, byMenuOver(page, frame));
    await shot(page, '14-publish-cover');
    await copies(
      app,
      page,
      second,
      byMenu(page, cover.getByRole('button', { name: '第 2 張', exact: true }).locator('img')),
    );
  });
});

test('文章編輯：正文圖片的右鍵與 ⌘C、文字照常複製、封面、插入抽屜、AI 圖片、公眾號排版', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, app, backend, upstream } = desktop;
  const c = backend.client;
  const relay = await c.ai.setKey(
    'new-api',
    'sk-relay-fake-0123456789',
    'https://relay.invalid/v1',
  );
  await c.ai.consent('new-api', relay.notice.version, relay.notice.credential_id ?? '');
  upstream.modelsReply = { body: { data: [{ id: 'gpt-image-1' }] } };
  const work = await c.works.create({
    title: '京都散步',
    markdown: '# 京都散步\n\n第一段寫紅葉。\n',
    source: 'mac-app',
  });
  const attach = async (name: string, data: Buffer) => {
    const asset = await c.assets.upload({ data, filename: name });
    return (await c.works.attachMedia(work.id, asset.asset.id)).src;
  };
  const inline = await attach('inline.png', await pngBytes(640, 360, '#9E4428'));
  const raw = await attach('raw.webp', Buffer.from(WEBP, 'base64'));
  const cover = await attach('cover.png', await pngBytes(800, 340, '#3E5A3A'));
  const fresh = await c.works.get(work.id);
  await c.works.patch(work.id, {
    base_revision: fresh.current_revision_id,
    markdown: `---\ncover: ${cover}\n---\n\n# 京都散步\n\n第一段寫紅葉。\n\n![紅葉](${inline})\n\n第二段寫竹林。\n\n<img src="${raw}" alt="竹林" width="111">\n\n第三段寫鴨川。\n\n$$\\na^2+b^2=c^2\\n$$\n`,
  });
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  await openWork(page, /京都散步/);
  const bodyImage = content(page).locator('img[alt="紅葉"]');
  const rawImage = content(page).locator('img[alt="竹林"]');
  await expect(bodyImage).toBeVisible();
  const inlineSize = { width: 640, height: 360 };
  const rawSize = { width: 37, height: 23 };

  await test.step('游標在文字裡、選取文字：⌘C 不被接走', async () => {
    await content(page).getByText('第一段寫紅葉。').click();
    await reset(app);
    expect(await commandC(page)).toBe(false);
    await content(page).getByText('第二段寫竹林。').click({ clickCount: 3 });
    expect(await page.evaluate<string>('getSelection().toString()')).toContain('第二段');
    expect(await commandC(page)).toBe(false);
    expect(await copied(app)).toBeNull();
  });

  await test.step('選中正文圖片按 ⌘C，或右鍵', async () => {
    await bodyImage.click();
    await expect(bodyImage).toHaveClass(/focusedImage/);
    await copies(app, page, inlineSize, byKey(page));
    await shot(page, '11-body-selected');
    await copies(app, page, inlineSize, byMenu(page, bodyImage));
  });

  await test.step('照原樣保留的 <img> 一樣可以', async () => {
    await rawImage.click();
    await copies(app, page, rawSize, byKey(page));
    await copies(app, page, rawSize, byMenu(page, rawImage));
  });

  await test.step('圖片選過之後把游標放回文字：⌘C 又是文字', async () => {
    await content(page).getByText('第三段寫鴨川。').click();
    await reset(app);
    expect(await commandC(page)).toBe(false);
    expect(await copied(app)).toBeNull();
  });

  await test.step('菜單列的「拷貝」（copy 事件）也複製選中的圖片', async () => {
    await bodyImage.click();
    await copies(app, page, inlineSize, async () => {
      expect(
        await page.evaluate<boolean>(`(() => {
          const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
          document.activeElement.dispatchEvent(event);
          return event.defaultPrevented;
        })()`),
      ).toBe(true);
    });
  });

  await test.step('大圖預覽（雙擊）', async () => {
    await bodyImage.dblclick();
    const preview = page.getByRole('dialog', { name: /大圖預覽/ });
    await expect(preview.locator('img[data-copy-main]')).toBeVisible();
    await copies(app, page, inlineSize, byKey(page));
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
  });

  await test.step('文章頂部的封面：畫面上是卡片縮圖，複製時說明', async () => {
    await copies(
      app,
      page,
      { width: 512, height: 218 },
      byMenu(page, pane(page).locator('.cover-strip img')),
    );
    await expect(feedback(page)).toContainText('這裡只能複製縮圖');
  });

  await test.step('公眾號排版預覽裡的圖片', async () => {
    await openPlatformScreen(page, /公眾號/, '正文');
    const split = pane(page).locator('#preview-panel');
    const picture = split.locator('.pv-page:not([inert]) .ph-wxart img[alt="紅葉"]');
    await expect(picture).toBeVisible({ timeout: 20_000 });
    await copies(app, page, inlineSize, byMenu(page, picture));
    await shot(page, '12-wechat-body');
    // A formula is drawn by the window itself: its pixels are handed over.
    const formula = split.locator('.pv-page:not([inert]) .ph-wxart img[alt="公式 1"]');
    await expect(formula).toBeVisible({ timeout: 20_000 });
    await reset(app);
    await byMenuOver(page, formula)();
    await expect.poll(async () => (await copied(app))?.width ?? 0).toBeGreaterThan(40);
    await expect(feedback(page)).toContainText('已複製');
  });

  await test.step('插入素材抽屜：右鍵與聚焦後 ⌘C，不會插入', async () => {
    const before = (await c.works.get(work.id)).markdown;
    // v2: back from 發布 to 創作, where the text takes the caret.
    if ((await shellOf(page)) === 'v2') await showStage(page, 'create');
    await content(page).getByText('第一段寫紅葉。').click();
    await page.keyboard.press('Meta+Shift+I');
    const drawer = page.getByRole('complementary', { name: '素材抽屜' });
    const option = drawer.getByRole('option', { name: /inline\.png/ });
    await expect(option.locator('img')).toBeVisible();
    await copies(app, page, inlineSize, byMenu(page, option.locator('img')));
    await option.focus();
    await copies(app, page, inlineSize, byKey(page));
    expect((await c.works.get(work.id)).markdown).toBe(before);
  });

  await test.step('AI 圖片分頁：剛生成的與生成記錄', async () => {
    const generated = { width: 320, height: 180 };
    upstream.imageReplies.push({
      body: {
        created: 1,
        data: [{ b64_json: (await pngBytes(320, 180, '#5E7A8A')).toString('base64') }],
      },
    });
    await showSideTab(page, 'AI');
    const panel = aiImagesPanel(page);
    await showAiImages(page);
    await panel.getByRole('textbox', { name: '提示詞' }).fill('書房的暖光');
    await panel.getByRole('radio', { name: '1', exact: true }).click();
    await panel.getByRole('button', { name: /生成 1 張/ }).click();
    // The fake relay lists no price, so the cost is unknown: the send waits for the estimate
    // and then always asks once, whichever of the two came first.
    await page
      .getByRole('dialog', { name: '這次生成的費用無法預估' })
      .getByRole('button', { name: '仍要生成' })
      .click();
    const cell = panel.locator('.ai-img__cell img').first();
    await expect(cell).toBeVisible();
    await copies(app, page, generated, byMenuOver(page, cell));
    await shot(page, '13-ai-image');
    await page.reload();
    await openWork(page, /京都散步/);
    await showSideTab(page, 'AI');
    await showAiImages(page);
    const past = panel.getByRole('region', { name: '這件作品生成過的圖' }).locator('img').first();
    await expect(past).toBeVisible();
    await copies(app, page, generated, byMenuOver(page, past));
  });
});
