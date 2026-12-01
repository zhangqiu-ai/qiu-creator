import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';

/*
 * QC-161: the v2 sidebar keeps its width when the window passes through the
 * narrow rail (under 900 px) and back. Found by the QC-159 v2 layout matrix:
 * after the sidebar is folded and opened again, a narrow window and a wide one
 * leave it at 180 (the drag minimum) instead of the width it had.
 *
 * Expected to fail until QC-161 M2-4 fixes it; then drop test.fail.
 */

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const toggle = (page: Page): Locator =>
  page
    .getByRole('group', { name: '視窗控制' })
    .getByRole('button', { name: /^(展開側欄|收起側欄)$/ });
const side = (page: Page): Locator => page.locator('.v2-frame__side');
const width = async (page: Page): Promise<number> => (await side(page).boundingBox())?.width ?? 0;

async function toV2(page: Page): Promise<void> {
  await expect(nav(page)).toBeVisible();
  // Switching reloads the window, which ends this evaluation.
  await page.evaluate("window.creatorhub.setShell('v2')").catch(() => undefined);
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
  await expect(nav(page)).toBeVisible();
}

async function expectWidth(page: Page, px: number): Promise<void> {
  await expect.poll(async () => Math.round(await width(page))).toBe(px);
}

/** Drag the handle between the sidebar and the page to `px`. */
async function dragTo(page: Page, px: number): Promise<void> {
  const box = await page.locator('.v2-frame__handle').boundingBox();
  if (box === null) throw new Error('v2 sidebar handle is not on screen');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + px - (await width(page)), y, { steps: 5 });
  await page.mouse.up();
  await expectWidth(page, px);
}

/** Fold the sidebar and open it again, then a narrow window and back. */
async function foldNarrowWiden(page: Page, px: number): Promise<void> {
  await toggle(page).click();
  await expect(toggle(page)).toHaveAccessibleName('展開側欄');
  await expectWidth(page, 52);
  await toggle(page).click();
  await expect(toggle(page)).toHaveAccessibleName('收起側欄');
  await expectWidth(page, px);
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(toggle(page)).toBeDisabled();
  await expectWidth(page, 52);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(toggle(page)).toHaveAccessibleName('收起側欄');
  await expectWidth(page, px);
}

test.describe('QC-161 v2 sidebar width through a narrow window', () => {
  test.fail(true, 'QC-161 M2-4: the width falls to 180 after fold, narrow and widen');

  test('the default 208 comes back', async ({ desktop }) => {
    const { page } = desktop;
    await page.setViewportSize({ width: 1440, height: 900 });
    await toV2(page);
    await expectWidth(page, 208);
    await foldNarrowWiden(page, 208);
  });

  test('a dragged width comes back', async ({ desktop }) => {
    const { page } = desktop;
    await page.setViewportSize({ width: 1440, height: 900 });
    await toV2(page);
    await dragTo(page, 280);
    await foldNarrowWiden(page, 280);
  });
});
