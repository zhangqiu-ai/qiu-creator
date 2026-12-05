import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';

/*
 * QC-213: with the caret in the text, double-clicking the work's tab still
 * starts the rename (the field takes the focus and keeps it), and the QC-205
 * rule holds: a first `#` heading reading the old title is renamed with it.
 * QC213_SHOTS=<dir> saves a screenshot.
 */

const works = (page: Page): Locator => page.getByRole('region', { name: '作品', exact: true });
const body = (page: Page): Locator =>
  page.locator('.tab-pane:not([hidden]) .qc-md-editor__content');

test('游標在正文時雙擊分頁改名：欄位拿到焦點、改名成功，H1 同步（QC-213）', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const work = await c.works.create({
    title: '旅行打包清單',
    markdown: '# 旅行打包清單\n\n護照。\n',
    source: 'mac-app',
  });

  await goTo(page, '全部作品');
  await works(page).locator(`[data-work-id="${work.id}"] .wcard__cover`).click();
  await expect(body(page).locator('h1')).toHaveText('旅行打包清單');
  await body(page).getByText('護照。').click();
  await expect(body(page)).toBeFocused();

  const tab = page.locator('.tab--active');
  await tab.locator('.tab__title').dblclick();
  const field = tab.getByRole('textbox', { name: '重新命名「旅行打包清單」' });
  await expect(field).toBeVisible();
  // It stays: nothing (the editor taking its focus back) ends the rename.
  await page.waitForTimeout(400);
  await expect(field).toBeFocused();
  const dir = process.env['QC213_SHOTS'];
  if (dir !== undefined && dir !== '') await page.screenshot({ path: `${dir}/qc213-after.png` });
  await field.fill('出門打包清單');
  await page.keyboard.press('Enter');

  await expect(tab.locator('.tab__title')).toHaveText('出門打包清單');
  await expect(body(page).locator('h1')).toHaveText('出門打包清單');
  await expect.poll(async () => (await c.works.get(work.id)).title).toBe('出門打包清單');
  await expect
    .poll(async () => (await c.works.get(work.id)).markdown)
    .toBe('# 出門打包清單\n\n護照。\n');
});
