import { expect, type Locator, type Page } from '@playwright/test';
import { streamed } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-268 (PT-20261216-001): a 貼圖 work in 適配. Its side panel has the work's conversation, with
 * questions about pictures to start from; the 正文 row says where 小紅書's text comes from and
 * leads to 創作 when there is none. AI is a local fake.
 */

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const panel = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'AI，作品 AI 助手' });
const tab = (page: Page, name: RegExp): Locator =>
  pane(page).getByRole('tablist', { name: '平台' }).getByRole('tab', { name });

test('v2 適配貼圖：AI 分頁用同一個對話、正文列說明描述從哪來（QC-268）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const images: string[] = [];
  for (const color of ['#B5442E', '#2E7A3C'])
    images.push(
      (await c.assets.upload({ data: await pngBytes(600, 800, color), filename: `${color}.png` }))
        .asset.id,
    );
  const work = await c.works.create({ title: '阳台收成', type: 'image', source: 'mac-app' });
  await c.works.patch(work.id, { base_revision: work.current_revision_id, images });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台收成' }).first().click();
  const description = pane(page).getByRole('textbox', { name: '描述' });
  await expect(description).toBeVisible();
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  const row = pane(page).locator('.pd-bodyrow');

  await test.step('正文列：小紅書沒有描述欄，去創作寫；公眾號有自己的摘要欄就沒有這列', async () => {
    await expect(tab(page, /小紅書/)).toContainText('缺標籤');
    await tab(page, /公眾號/).click();
    await expect(tab(page, /公眾號/)).toContainText('差 2 項');
    await expect(row).toHaveCount(0);
    await tab(page, /小紅書/).click();
    await expect(row).toContainText('原稿還沒有描述');
    await row.getByRole('button', { name: '去創作寫' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await expect(description).toBeFocused();
    await page.keyboard.type('三月播种，六月底收成。');
    await page.keyboard.press('Alt+Meta+Digit2');
    await expect(row).toContainText(/跟隨原稿的描述 · 11 字/);
  });

  await test.step('AI 分頁：圖片相關的範例問題，送出後留在同一個對話', async () => {
    await showSideTab(page, 'AI');
    await expect(panel(page).getByRole('button', { name: '這幾張圖怎麼排順序？' })).toBeVisible();
    upstream.script('anthropic', streamed('anthropic', { chunks: ['第一張放成熟的番茄。'] }));
    await panel(page).getByRole('button', { name: '哪一張當封面比較好？' }).click();
    await expect(panel(page)).toContainText('第一張放成熟的番茄。');
    const kept = await c.conversation.list(work.id);
    expect(kept.items.map((m) => m.role).sort()).toEqual(['assistant', 'author']);
  });

  await test.step('換到創作再回來，對話還在', async () => {
    await page.keyboard.press('Alt+Meta+Digit1');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await page.keyboard.press('Alt+Meta+Digit2');
    await expect(panel(page)).toContainText('第一張放成熟的番茄。');
  });
});
