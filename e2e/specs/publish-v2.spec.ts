import { mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { APP_ID, APP_SECRET, CF_TOKEN } from '../../services/mac-server/test/fake-publishing.js';
import type { Platform } from '../../packages/contracts/src/index.js';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { showStage } from '../fixtures/side.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M5: 發布 in v2 (PT-20261130-003 V-06; M0 feature map E9 to E13),
 * against a fake Claude (CREATORHUB_HOME is temporary): the platform tabs go
 * across the work; 發布檢查 lists the chosen platform's items with why and
 * 去修改 (to 適配, the field focused); a 摘要 past 草稿箱's 120 blocks only
 * that delivery and AI 縮短 beside it fixes it; a platform without a
 * delivery says it is preview only. QC-215: the check is a chip in the preview's toolbar that
 * opens a popover (no column), the blockers are also said beside the delivery button, and the
 * status bar names no platform.
 */

const json = (value: unknown) => ok('anthropic', JSON.stringify(value));
const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const platforms = (page: Page): Locator =>
  pane(page).locator('.v2-platbar').getByRole('tablist', { name: '平台' });
const check = (page: Page): Locator => page.getByRole('region', { name: '發布檢查' });
const chip = (page: Page): Locator =>
  pane(page).locator('.v2-stage').getByRole('button', { name: '打開發布檢查' });
/** The check is a popover from the toolbar's chip (QC-215): open it unless it is open. */
async function openCheck(page: Page): Promise<void> {
  if ((await check(page).count()) === 0) await chip(page).click();
  await expect(check(page)).toBeVisible();
}
const row = (page: Page, id: string): Locator => check(page).locator(`[data-item="${id}"]`);
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });

test('v2 發布：平台列、發布檢查、去修改、摘要超長只擋草稿箱與 AI 縮短（QC-161 M5）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const picture = (
    await c.assets.upload({ data: await pngBytes(1336, 600, '#B5442E'), filename: 'tomato.png' })
  ).asset;
  const work = await c.works.create({
    title: '阳台种番茄的第一个夏天',
    markdown: '',
    source: 'mac-app',
  });
  const { src } = await c.works.attachMedia(work.id, picture.id);
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: `今年春天，我在六平米的阳台上种了四棵番茄。\n\n![番茄](${src})\n`,
  });
  const patch = async (platform: Platform, input: object) => {
    const v = await c.variants.get(work.id, platform);
    await c.variants.patch(work.id, platform, { base_revision: v.revision, ...input });
  };
  await patch('wechat_mp', { summary: `${'番茄'.repeat(65)}。`, cover: { asset_id: picture.id } });

  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
  await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();
  await page.keyboard.press('Alt+Meta+Digit3');
  await expect(pane(page)).toHaveAttribute('data-mode', 'publish');

  await test.step('平台列橫跨工作區；發布檢查逐項、摘要超長是阻塞，只擋草稿箱', async () => {
    await expect(platforms(page).getByRole('tab')).toHaveCount(4);
    await platforms(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
    await openCheck(page);
    await expect(check(page)).toContainText('微信公眾號');
    await expect(row(page, 'title')).toHaveAttribute('data-level', 'ok');
    await expect(row(page, 'summary')).toHaveAttribute('data-level', 'blocking');
    await expect(row(page, 'summary')).toContainText('超出 11 字');
    await expect(row(page, 'summary')).toContainText('會擋住傳到草稿箱');
    await expect(check(page).getByRole('status')).toContainText('項阻塞');
    // No account, nothing sent or copied: no empty band above 發布檢查 (M6).
    await expect(pane(page).locator('.v2-deliver__status')).toBeHidden();
    await expect(check(page)).toContainText('傳到草稿箱：建立或更新一份公眾號草稿，不發表');
    // The chip and the mode bar say the same counts; the status bar names no platform.
    await expect(chip(page)).toContainText(/\d+ 項建議 · [1-9] 項阻塞/);
    await expect(pane(page).locator('.v2-modebar')).toContainText(/[1-9] 項阻塞/);
    await expect(status(page)).not.toContainText('公眾號');
  });

  await test.step('AI 縮短就在阻塞那一列旁邊；縮好後不再阻塞', async () => {
    upstream.script('anthropic', json({ summary: '六平米阳台，四棵番茄，二十斤。' }));
    await row(page, 'summary').getByRole('button', { name: 'AI 縮短' }).click();
    await expect(row(page, 'summary')).toHaveAttribute('data-level', 'ok');
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_mp')).summary)
      .toBe('六平米阳台，四棵番茄，二十斤。');
  });

  await test.step('去修改：跳到適配，那一欄取得焦點', async () => {
    await openCheck(page);
    await expect(row(page, 'tags')).toHaveAttribute('data-level', 'suggestion');
    await row(page, 'tags').getByRole('button', { name: '去修改標籤' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(
      pane(page).locator('.v2-stage').getByRole('textbox', { name: '輸入標籤' }),
    ).toBeFocused();
    await page.keyboard.press('Alt+Meta+Digit3');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
  });

  await test.step('沒有交付的平台說只有預覽', async () => {
    await platforms(page)
      .getByRole('tab', { name: /小紅書/ })
      .click();
    await openCheck(page);
    await expect(check(page)).toContainText('小紅書');
    await expect(check(page)).toContainText('這個平台目前只有預覽');
    await expect(row(page, 'summary')).toHaveCount(0);
  });

  await test.step('窄寬也一樣：晶片打開同一個發布檢查；沒有獨立的檢查欄', async () => {
    await page.keyboard.press('Escape');
    await platforms(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
    await page.setViewportSize({ width: 760, height: 640 });
    await expect(pane(page).locator('.v2-glance--checklist')).toHaveCount(0);
    await chip(page).click();
    await expect(check(page).locator('[data-item="title"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(check(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
  });
});

interface E2eClipboard {
  html?: string;
  text?: string;
}
async function clipboard(app: ElectronApplication): Promise<E2eClipboard | null> {
  return app.evaluate(() => {
    const g = globalThis as { qcE2e?: { clipboard: E2eClipboard | null } };
    return g.qcE2e?.clipboard ?? null;
  });
}
async function e2eSet(
  app: ElectronApplication,
  patch: { clipboardFails?: boolean; folder?: string | null; clipboard?: null },
): Promise<void> {
  await app.evaluate((_electron, p) => {
    const g = globalThis as { qcE2e?: Record<string, unknown> };
    g.qcE2e = { ...(g.qcE2e ?? {}), ...p };
  }, patch);
}

test('v2 發布的交付：傳到草稿箱在模式列（狀態和 v1 同一個元件）、更多裡的複製、複製圖片、全部匯出、返回適配（QC-161 M5）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, app, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const conn = await c.publishing.connect({ api_token: CF_TOKEN });
  await c.publishing.deploy({ connection_id: conn.id, app_id: APP_ID, app_secret: APP_SECRET });
  const picture = (
    await c.assets.upload({ data: await pngBytes(1336, 600, '#B5442E'), filename: 'tomato.png' })
  ).asset;
  const work = await c.works.create({ title: '阳台种番茄', markdown: '', source: 'mac-app' });
  const { src } = await c.works.attachMedia(work.id, picture.id);
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: `今年春天，我在六平米的阳台上种了四棵番茄。\n\n![番茄](${src})\n`,
  });
  const v = await c.variants.get(work.id, 'wechat_mp');
  await c.variants.patch(work.id, 'wechat_mp', {
    base_revision: v.revision,
    cover: { asset_id: picture.id },
  });
  // A second article, also left in 發布: ⇧⌘D must answer for the work in front only.
  const other = await c.works.create({
    title: '京都红叶季',
    markdown: '红叶季的五日散步路线。',
    source: 'mac-app',
  });
  const ov = await c.variants.get(other.id, 'wechat_mp');
  await c.variants.patch(other.id, 'wechat_mp', {
    base_revision: ov.revision,
    cover: { asset_id: picture.id },
  });
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'qc161-m5-out-')));
  await e2eSet(app, { folder, clipboard: null, clipboardFails: false });

  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
  await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();
  await page.keyboard.press('Alt+Meta+Digit3');
  await platforms(page)
    .getByRole('tab', { name: /公眾號/ })
    .click();
  const deliver = pane(page).locator('.v2-modebar__deliver');

  await test.step('草稿箱帳號在清單裡；傳到草稿箱是模式列的主按鈕，先說明再開確認單；⇧⌘D 也開', async () => {
    await openCheck(page);
    await expect(row(page, 'account')).toHaveAttribute('data-level', 'ok');
    await page.keyboard.press('Escape');
    // With an account, v1's line says where drafts go and what was sent (the empty band is test 1's).
    await expect(pane(page).locator('.v2-deliver__status')).toContainText('草稿箱：還沒傳過');
    // The mode bar's primary, as dark as 查看發布預覽 in 適配 (M6).
    const primary = await deliver.getByRole('button', { name: '傳到草稿箱' }).evaluate(
      (n) =>
        (
          globalThis as unknown as {
            getComputedStyle: (e: unknown) => { backgroundColor: string };
          }
        ).getComputedStyle(n).backgroundColor,
    );
    expect(primary).not.toBe('rgba(0, 0, 0, 0)');
    expect(primary).not.toBe('rgb(255, 255, 255)');
    await deliver.getByRole('button', { name: '傳到草稿箱' }).click();
    const intro = page.getByRole('dialog', { name: '第一次傳到草稿箱' });
    await intro.getByRole('checkbox', { name: '我知道了，之後不再說明' }).check();
    await intro.getByRole('button', { name: '繼續' }).click();
    const sheet = page.getByRole('dialog', { name: '傳到草稿箱', exact: true });
    await expect(sheet.getByRole('textbox', { name: '標題' })).toHaveValue('阳台种番茄');
    await sheet.getByRole('button', { name: '取消' }).click();
    await expect(sheet).toHaveCount(0);
    await pane(page)
      .locator('.v2-platbar')
      .getByRole('tab', { name: /公眾號/ })
      .focus();
    await page.keyboard.press('Meta+Shift+KeyD');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: '取消' }).click();
  });

  await test.step('更多：複製到公眾號（第一次說明，只寫本機剪貼簿）、複製圖片、全部匯出', async () => {
    const more = deliver.getByRole('button', { name: '更多交付動作' });
    await more.click();
    await page.getByRole('menuitem', { name: /複製到公眾號/ }).click();
    const intro = page.getByRole('dialog', { name: '第一次複製到公眾號' });
    await intro.getByRole('button', { name: '複製', exact: true }).click();
    await expect(deliver.getByRole('status')).toHaveText('已複製');
    await expect.poll(async () => (await clipboard(app))?.html ?? '').toContain('六平米');
    await more.click();
    await page.getByRole('menuitem', { name: '複製圖片…' }).click();
    await expect(pane(page).getByRole('region', { name: '1 張圖片要在後台補上' })).toBeVisible();
    await more.click();
    await page.getByRole('menuitem', { name: '全部匯出…' }).click();
    await expect(pane(page).locator('.v2-deliver__status')).toContainText('1');
  });

  await test.step('更多：返回適配；沒有交付的平台在模式列說只有預覽', async () => {
    await deliver.getByRole('button', { name: '更多交付動作' }).click();
    await page.getByRole('menuitem', { name: '返回適配' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await page.keyboard.press('Alt+Meta+Digit3');
    await platforms(page).getByRole('tab', { name: /抖音/ }).click();
    await expect(deliver).toContainText('這個平台目前只有預覽');
  });

  await test.step('兩件作品都在發布：⇧⌘D 只打開前面那件的確認單', async () => {
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: '京都红叶季' }).first().click();
    await expect(pane(page).locator('main.editor')).toBeVisible();
    await showStage(page, 'publish');
    await platforms(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
    await expect(pane(page).locator('.v2-modebar__deliver')).toContainText('傳到草稿箱');
    // The first work is still in 發布, in a tab behind this one.
    await expect(page.locator('.tab-pane[hidden][data-mode="publish"]')).toHaveCount(1);
    await platforms(page)
      .getByRole('tab', { name: /公眾號/ })
      .focus();
    await page.keyboard.press('Meta+Shift+KeyD');
    const sheets = page.getByRole('dialog', { name: '傳到草稿箱', exact: true });
    await expect(sheets).toHaveCount(1);
    await expect(sheets.getByRole('textbox', { name: '標題' })).toHaveValue('京都红叶季');
    await sheets.getByRole('button', { name: '取消' }).click();
  });
});

test('v2 貼圖與視頻的發布：預覽兩個畫面、發布檢查、平台只有預覽（QC-161 M5）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const images: string[] = [];
  for (const color of ['#9E4428', '#3E4A57'])
    images.push(
      (await c.assets.upload({ data: await pngBytes(800, 1000, color), filename: `${color}.png` }))
        .asset.id,
    );
  const post = await c.works.create({ title: '周末拍的早餐', type: 'image', source: 'mac-app' });
  await c.works.patch(post.id, {
    base_revision: post.current_revision_id,
    description: '三片吐司，一杯咖啡。',
    images,
    cover: { asset_id: images[0] ?? '' },
  });
  await c.works.create({ title: '厨房一镜到底', type: 'video', source: 'mac-app' });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  for (const [title, count] of [
    ['周末拍的早餐', 4],
    ['厨房一镜到底', 2],
  ] as const) {
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
    await expect(pane(page).locator('main.editor')).toBeVisible();
    await showStage(page, 'publish');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
    await expect(platforms(page).getByRole('tab')).toHaveCount(count);
    await platforms(page).getByRole('tab').first().click();
    await openCheck(page);
    await expect(check(page)).toContainText('這個平台目前只有預覽');
    await expect(row(page, 'title')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pane(page).locator('.v2-modebar__deliver')).toContainText('這個平台目前只有預覽');
    const stage = pane(page).locator('.v2-stage');
    for (const screen of ['刷到時', '正文']) {
      await stage.getByRole('tab', { name: screen }).click();
      await expect(stage.getByRole('tab', { name: screen })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(stage.locator('.pv-phone')).toBeVisible();
    }
  }
});
