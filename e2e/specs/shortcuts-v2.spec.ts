import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { PACKAGED, V2_NOT_PACKAGED, switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M6 batch 3: the v2 shortcuts in DESIGN.md's table that no other spec
 * presses: ⌘/ (視覺／源碼), ⌥⌘E (AI 智能完善 in 適配) and ⇧⌘U (貼圖's 加入圖片);
 * ⇧⌘D is publish-v2's. Each is pressed with the keyboard and its effect
 * checked; nothing is clicked for it.
 */

test.skip(PACKAGED, V2_NOT_PACKAGED);

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });

test('v2 快捷鍵：⌘/、⌥⌘E、⇧⌘U（QC-161 M6 第三批）', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await backend.client.ai.setKey('anthropic', 'fake-anthropic-key');
  await backend.client.ai.consent(
    'anthropic',
    backend.ai.providerStatus('anthropic').notice.version,
  );
  await backend.client.works.create({
    title: '京都红叶季五日散步路线',
    markdown: '京都红叶季五日散步路线\n\n第一天从岚山开始。\n',
    source: 'mac-app',
  });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '京都红叶季' }).click();
  await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();

  await test.step('⌘/：視覺與源碼互換', async () => {
    await pane(page).locator('.qc-md-editor__content').click();
    await page.keyboard.press('Meta+/');
    await expect(status(page).getByRole('radio', { name: '源碼' })).toBeChecked();
    await page.keyboard.press('Meta+/');
    await expect(status(page).getByRole('radio', { name: '視覺' })).toBeChecked();
  });

  await test.step('⌥⌘E：在適配打開 AI 智能完善（第一次先說明）', async () => {
    await page.keyboard.press('Alt+Meta+2');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await page.keyboard.press('Alt+Meta+E');
    const intro = page.getByRole('dialog', { name: '第一次用 AI 智能完善' });
    await expect(intro).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(intro).toHaveCount(0);
  });

  await test.step('⇧⌘U：貼圖的加入圖片打開選檔', async () => {
    await page.keyboard.press('Alt+Meta+1');
    await page.keyboard.press('Meta+n');
    await page
      .getByRole('menu', { name: '新建作品' })
      .getByRole('menuitem', { name: '貼圖' })
      .click();
    const picker = pane(page).locator('input[type="file"]').first();
    await expect(picker).toBeAttached();
    // The system's file dialog is not opened in tests: the click on the picker is what counts.
    await picker.evaluate((el) => {
      const input = el as unknown as {
        addEventListener: (type: string, fn: (e: { preventDefault: () => void }) => void) => void;
        dataset: Record<string, string>;
      };
      input.addEventListener('click', (e) => {
        e.preventDefault();
        input.dataset['picked'] = 'yes';
      });
    });
    await page.keyboard.press('Meta+Shift+U');
    await expect(picker).toHaveAttribute('data-picked', 'yes');
  });
});
