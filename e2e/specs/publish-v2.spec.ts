import { mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { APP_ID, APP_SECRET, CF_TOKEN } from '../../services/mac-server/test/fake-publishing.js';
import type { Platform } from '../../packages/contracts/src/index.js';
import { streamed } from '../../services/mac-server/test/fake-ai.js';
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

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const platforms = (page: Page): Locator =>
  pane(page).locator('.v2-platbar').getByRole('tablist', { name: '平台' });
const check = (page: Page): Locator => pane(page).locator('.side .yj-chk').last();
const chip = (page: Page): Locator =>
  pane(page).locator('.v2-stage').getByRole('button', { name: '打開發布檢查' });
/** The check chip opens 頁間 and runs /檢查發布 (QC-216). */
async function openCheck(page: Page): Promise<void> {
  const before = await pane(page).locator('.side .yj-chk').count();
  await chip(page).click();
  await expect(pane(page).locator('.side .yj-chk')).toHaveCount(before + 1);
  await expect(check(page)).toBeVisible();
}
const row = (page: Page, text: string | RegExp): Locator =>
  check(page).locator('.yj-chkl__r').filter({ hasText: text });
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

  await test.step('平台列橫跨工作區；發布檢查結果卡在頁間、摘要超長是阻塞，只擋草稿箱', async () => {
    await expect(platforms(page).getByRole('tab')).toHaveCount(4);
    await platforms(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
    await openCheck(page);
    await expect(check(page)).toContainText('公眾號發布檢查');
    await expect(row(page, '摘要')).toContainText('超出 11 字');
    await expect(row(page, '摘要')).toContainText('會擋住傳到草稿箱');
    await expect(check(page)).toContainText('項阻塞');
    // No account, nothing sent or copied: no empty band above preview (M6).
    await expect(pane(page).locator('.v2-deliver__status')).toBeHidden();
    // QC-223: check chip shows the counts; mode bar has no redundant blocker pill; status bar names no platform.
    await expect(chip(page)).toContainText(/\d+ 項建議 · [1-9] 項阻塞/);
    await expect(pane(page).locator('.v2-modebar')).not.toContainText(/項阻塞/);
    await expect(status(page)).not.toContainText('公眾號');
  });

  await test.step('卡片提供「幫我縮到 120 字內」；縮好後卡片即時重算不再阻塞', async () => {
    upstream.script(
      'anthropic',
      streamed('anthropic', { chunks: ['六平米阳台，四棵番茄，二十斤。'] }),
    );
    await check(page).getByRole('button', { name: '幫我縮到 120 字內' }).click();
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_mp')).summary)
      .toBe('六平米阳台，四棵番茄，二十斤。');
    await expect(check(page)).toContainText('摘要');
    await expect(check(page)).not.toContainText('超出 11 字');
  });

  await test.step('去修改：跳到適配，那一欄取得焦點', async () => {
    await expect(row(page, '標籤')).toBeVisible();
    await row(page, '標籤').getByRole('button', { name: '去修改' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(
      pane(page).locator('.v2-stage').getByRole('textbox', { name: '輸入標籤' }),
    ).toBeFocused();
    await page.keyboard.press('Alt+Meta+Digit3');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
  });

  await test.step('起草留下的【待補充】擋住發布，寫出幾處；只有去修改，沒有 AI 修復', async () => {
    const before = (await c.variants.get(work.id, 'wechat_mp')).summary;
    await patch('wechat_mp', { summary: '番茄【待补充：几棵】，收了【待補充：幾斤】。' });
    await openCheck(page);
    await expect(row(page, '摘要')).toContainText('還有 2 處待補充 · 補上才能發布');
    // The other one is the account, not connected yet.
    await expect(check(page)).toContainText('2 項阻塞');
    await expect(check(page).getByRole('button', { name: /幫我/ })).toHaveCount(0);
    if (process.env['QC_SHOT'] !== undefined)
      await page.screenshot({ path: process.env['QC_SHOT'] });
    await row(page, '摘要').getByRole('button', { name: '去修改' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await page.keyboard.press('Alt+Meta+Digit3');
    await patch('wechat_mp', { summary: before });
    await expect(pane(page).locator('.side .yj-chk').last()).not.toContainText('待補充');
  });

  await test.step('沒有交付的平台說只有預覽，並可在頁間檢查', async () => {
    await platforms(page)
      .getByRole('tab', { name: /小紅書/ })
      .click();
    await expect(pane(page).locator('.v2-modebar__deliver')).toContainText('這個平台目前只有預覽');
    await openCheck(page);
    await expect(check(page)).toContainText('小紅書發布檢查');
    await expect(row(page, '摘要')).toHaveCount(0);
  });

  await test.step('窄寬也一樣：晶片打開頁間結果卡；沒有獨立的檢查欄', async () => {
    await platforms(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
    await page.setViewportSize({ width: 760, height: 640 });
    await expect(pane(page).locator('.v2-glance--checklist')).toHaveCount(0);
    await openCheck(page);
    await expect(check(page)).toContainText('公眾號發布檢查');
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
  const wxCard = pane(page).locator('.v2-wx-card');

  await test.step('草稿箱帳號在清單裡；傳到草稿箱卡片與手機並排，先說明再開確認單；⇧⌘D 也開', async () => {
    await openCheck(page);
    await expect(check(page)).toContainText('草稿箱');
    await expect(check(page)).toContainText('符合');
    // QC-223 / QC-224: WeChat draft card sits beside the phone preview (per-stage progress animates while sending).
    await expect(wxCard).toBeVisible();
    await expect(wxCard).toContainText('草稿箱：還沒傳過');
    const primary = await wxCard.getByRole('button', { name: '傳到草稿箱' }).evaluate(
      (n) =>
        (
          globalThis as unknown as {
            getComputedStyle: (e: unknown) => { backgroundColor: string };
          }
        ).getComputedStyle(n).backgroundColor,
    );
    expect(primary).not.toBe('rgba(0, 0, 0, 0)');
    expect(primary).not.toBe('rgb(255, 255, 255)');
    await wxCard.getByRole('button', { name: '傳到草稿箱' }).click();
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
    const more = wxCard.getByRole('button', { name: '更多交付動作' });
    await more.click();
    await page.getByRole('menuitem', { name: /複製到公眾號/ }).click();
    const intro = page.getByRole('dialog', { name: '第一次複製到公眾號' });
    await intro.getByRole('button', { name: '複製', exact: true }).click();
    await expect(wxCard.locator('.v2-wx-card__acts').getByRole('status')).toHaveText('已複製');
    await expect.poll(async () => (await clipboard(app))?.html ?? '').toContain('六平米');
    await more.click();
    await page.getByRole('menuitem', { name: '複製圖片…' }).click();
    await expect(pane(page).getByRole('region', { name: '1 張圖片要在後台補上' })).toBeVisible();
    await more.click();
    await page.getByRole('menuitem', { name: '全部匯出…' }).click();
    await expect(wxCard).toContainText('1');
  });

  await test.step('更多：返回適配；沒有交付的平台在模式列說只有預覽', async () => {
    await wxCard.getByRole('button', { name: '更多交付動作' }).click();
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
    await expect(pane(page).locator('.v2-wx-card')).toContainText('傳到草稿箱');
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
    await chip(page).click();
    const dlg = page.getByRole('region', { name: '發布檢查' });
    await expect(dlg).toContainText('這個平台目前只有預覽');
    await expect(dlg.locator('[data-item="title"]')).toBeVisible();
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
