import { expect, type Locator, type Page } from '@playwright/test';
import { streamed } from '../../services/mac-server/test/fake-ai.js';
import { test, type Desktop } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-216 適配／發布接上頁間 + QC-209 遺留：
 * - 適配欄位聚焦切換頁間目標與快捷動作（標題→/縮短標題、摘要→/縮短摘要、標籤→/補標籤），欄位旁無 AI 按鈕
 * - 發布工具列檢查晶片打開頁間「檢查發布」結果卡（含定位、去修改、幫我縮短、接著討論），並有 /定位正文 快捷動作
 * - 助手回覆中的「第 1 段」可點擊定位到原稿段落
 * - 對話失敗時提供可展開的「技術細節」
 */

const P1 = '今年春天，我在六平米的阳台上种了四棵番茄，本文将完整介绍全部流程。';
const P2 = '三月中旬播种，第七天出芽，第二十天移进大盆。';
const BODY = `${P1}\n\n${P2}\n`;

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const stage = (page: Page): Locator => pane(page).locator('.v2-stage');
const panel = (page: Page): Locator =>
  page.getByRole('complementary', { name: '頁間，作品 AI 助手' });
const input = (page: Page): Locator => panel(page).getByRole('textbox', { name: '交代這篇作品' });
const targetChip = (page: Page): Locator => panel(page).getByRole('button', { name: /^本輪目標/ });

async function openWork(desktop: Desktop) {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const work = await c.works.create({
    title: '阳台种番茄的第一个夏天：从一粒种子到二十斤果实完整记录',
    markdown: BODY,
    source: 'mac-app',
  });
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
  await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();
  await showSideTab(page, 'AI');
  await expect(panel(page)).toBeVisible();
  return { c, work };
}

test('QC-216：適配聚焦切換頁間目標與快捷動作、發布檢查結果卡與 /定位正文', async ({ desktop }) => {
  test.setTimeout(150_000);
  const { page, upstream } = desktop;
  await openWork(desktop);

  await test.step('適配：聚焦各欄即時切換頁間目標與快捷動作，欄位旁不再有 AI 按鈕', async () => {
    await page.keyboard.press('Alt+Meta+Digit2');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(stage(page).getByRole('button', { name: '優化標題' })).toHaveCount(0);
    await expect(stage(page).getByRole('button', { name: /建議與常用/ })).toHaveCount(0);

    await stage(page).getByRole('textbox', { name: '標題' }).click();
    await expect(targetChip(page)).toContainText('小紅書 · 標題');
    await expect(panel(page).getByRole('button', { name: '/縮短標題' })).toBeVisible();

    await stage(page).getByRole('textbox', { name: '輸入標籤' }).click();
    await expect(targetChip(page)).toContainText('小紅書 · 標籤');
    await expect(panel(page).getByRole('button', { name: '/補標籤' })).toBeVisible();

    await pane(page)
      .locator('.v2-platbar')
      .getByRole('tablist', { name: '平台' })
      .getByRole('tab', { name: /公眾號/ })
      .click();
    await stage(page).getByRole('textbox', { name: '摘要' }).click();
    await expect(targetChip(page)).toContainText('公眾號 · 摘要');
    await expect(panel(page).getByRole('button', { name: '/縮短摘要' })).toBeVisible();
  });

  await test.step('發布：檢查晶片在頁間產生結果卡（定位／去修改／縮短／接著討論）與 /定位正文', async () => {
    await page.keyboard.press('Alt+Meta+Digit3');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
    await pane(page)
      .locator('.v2-platbar')
      .getByRole('tablist', { name: '平台' })
      .getByRole('tab', { name: /小紅書/ })
      .click();
    await expect(panel(page).getByRole('button', { name: '/檢查發布' })).toBeVisible();
    await expect(panel(page).getByRole('button', { name: '/定位正文' })).toBeVisible();

    await stage(page).getByRole('button', { name: '打開發布檢查' }).click();
    const card = panel(page).locator('.yj-chk').last();
    await expect(card).toContainText('小紅書發布檢查');
    await expect(card.getByRole('button', { name: '幫我縮到 20 字內' })).toBeVisible();
    await expect(card.getByRole('button', { name: '接著討論' })).toBeVisible();

    await card.getByRole('button', { name: '接著討論' }).click();
    await expect(input(page)).toBeFocused();

    // 幫我縮到 20 字內 writes directly and updates the card.
    upstream.script('anthropic', streamed('anthropic', { chunks: ['阳台种番茄的第一个夏天'] }));
    await card.getByRole('button', { name: '幫我縮到 20 字內' }).click();
    await expect(card.getByRole('button', { name: '幫我縮到 20 字內' })).toHaveCount(0);

    // /定位正文 returns to 創作.
    await panel(page).getByRole('button', { name: '/定位正文' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
  });
});

test('QC-216：助手回覆可點段落定位（第 1 段）與對話失敗技術細節', async ({ desktop }) => {
  test.setTimeout(150_000);
  const { page, upstream } = desktop;
  await openWork(desktop);

  await test.step('助手回覆裡的「第 1 段」是可點按鈕，點擊定位到原稿', async () => {
    upstream.script(
      'anthropic',
      streamed('anthropic', {
        chunks: ['開場第 1 段太像目錄，可以換成陽台上的具體畫面。'],
      }),
    );
    await input(page).fill('開場怎麼改？');
    await input(page).press('Enter');
    const locBtn = panel(page).getByRole('button', { name: '定位到第 1 段' });
    await expect(locBtn).toBeVisible();
    await locBtn.click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await expect(panel(page).locator('.yj-a[data-streaming="true"]')).toHaveCount(0);
  });

  await test.step('對話失敗時提供可展開的技術細節', async () => {
    upstream.script('anthropic', {
      status: 401,
      body: {
        type: 'error',
        error: { type: 'authentication_error', message: 'invalid x-api-key' },
      },
    });
    await input(page).fill('再幫我看第二段');
    await input(page).press('Enter');
    const errRow = panel(page).locator('.yj-srow--err').last();
    await expect(errRow).toBeVisible();
    const details = panel(page).locator('details.tech-details').last();
    await expect(details).toBeVisible();
    await details.locator('summary').click();
    await expect(details).toContainText('401');
  });
});
