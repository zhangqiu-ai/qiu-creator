import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';

/*
 * QC-164: after a reload or a quit only some of the open tabs came back. Every
 * change of the tabs waited 300 ms before it was saved, so a work opened just
 * before was lost. Opening, switching and closing are now saved at once. No step
 * here waits for the save: the page is reloaded (or the app quit) right after.
 * QC164_SHOTS=<dir> saves what came back after the first reload.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC164_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
  await page.mouse.move(0, 450);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const tabs = (page: Page): Locator =>
  page.getByRole('tablist', { name: '已開啟的作品' }).getByRole('tab');
const titles = (page: Page): Promise<string[]> => tabs(page).locator('.tab__title').allInnerTexts();
const selected = (page: Page): Locator =>
  page.getByRole('tablist', { name: '已開啟的作品' }).getByRole('tab', { selected: true });

async function openWork(page: Page, title: string): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(selected(page)).toContainText(title);
}

for (const shell of ['v1', 'v2'] as const) {
  test(`剛開、剛切、剛關的分頁，重新載入和重開 App 後都在（QC-164，${shell}）`, async ({
    desktop,
  }) => {
    const { backend } = desktop;
    let { page } = desktop;
    const all = ['分頁甲', '分頁乙', '分頁丙'];
    for (const title of all)
      await backend.client.works.create({ title, markdown: '內容\n', source: 'mac-app' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(nav(page)).toBeVisible();
    if (shell === 'v2') {
      await page.evaluate("window.creatorhub.setShell('v2')").catch(() => undefined);
      await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
      await expect(nav(page)).toBeVisible();
    }
    await page.reload();

    for (const title of all) await openWork(page, title);
    await page.reload();
    await shot(page, `${shell}-after-reload`);
    await expect(tabs(page)).toHaveCount(3);
    expect(await titles(page)).toEqual(all);
    await expect(selected(page)).toContainText('分頁丙');

    // Switching and closing, then straight away a reload.
    await tabs(page).filter({ hasText: '分頁甲' }).click();
    await expect(selected(page)).toContainText('分頁甲');
    await page.reload();
    await expect(selected(page)).toContainText('分頁甲');
    await expect(tabs(page)).toHaveCount(3);
    await page.getByRole('button', { name: '關閉「分頁乙」' }).click();
    await expect(tabs(page)).toHaveCount(2);
    await page.reload();
    await expect(tabs(page)).toHaveCount(2);
    expect(await titles(page)).toEqual(['分頁甲', '分頁丙']);

    // The same for quitting the app right after opening a work.
    await openWork(page, '分頁乙');
    ({ page } = await desktop.relaunch());
    await expect(tabs(page)).toHaveCount(3);
    expect(await titles(page)).toEqual(['分頁甲', '分頁丙', '分頁乙']);
    await expect(selected(page)).toContainText('分頁乙');
  });
}
