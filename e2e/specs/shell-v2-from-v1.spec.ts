import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { SHELL } from '../fixtures/layout-matrix.js';
import { seedStress } from '../fixtures/layout-stress.js';
import { PACKAGED, expectSwitchRefused } from '../fixtures/shell.js';

/*
 * QC-161: shell v2 started on a profile v1 has used. The first v2 trial on
 * real data spun in a render loop: 發布資料's cover crop box gave itself a new
 * crop on every render (its picture size was a new object each time), so it
 * re-rendered for ever while it was on screen; in v2 it is on screen in 適配
 * and, with v1's preview left on 發布資料, mounted from the start. The fixture
 * fails any spec where React loops (desktop.ts, commit counter); this one
 * walks the path: v1 with tabs open and its preview on 發布資料, then v2 from
 * a cold start on those tabs, each mode, a narrow window. Nothing is written
 * to the service meanwhile. On the packaged app (always v1) the v1 steps
 * still run; the switch is refused and nothing is written (QC-126).
 */

// It starts in v1 and switches; a run that starts every window in v2 cannot.
test.skip(SHELL === 'v2', 'starts in v1; run without QC_SHELL=v2');

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

async function open(page: Page, title: string): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page
    .locator('.card-grid .wcard')
    .filter({ has: page.getByText(title, { exact: true }) })
    .first()
    .click();
  await expect(pane(page)).toBeVisible();
}

/** Long enough for a loop to show: the counter needs a second of commits. */
const idle = (page: Page) => page.waitForTimeout(2_000);

test('v2 從 v1 用過的狀態啟動：分頁、發布資料、三種模式，不會無限重繪也不寫入（QC-161）', async ({
  desktop,
}) => {
  test.setTimeout(180_000);
  const titles = await seedStress(desktop);
  const c = desktop.backend.client;
  const works = (await c.works.list({ limit: 50 })).items;
  // Every revision of every work and platform version: the loop must not have written anything.
  const stored = async () =>
    Promise.all(
      works.map(async (w) => ({
        work: (await c.works.revisions(w.id)).items.length,
        variants: (await c.variants.list(w.id)).items.map(
          (v) => `${v.platform}:${String(v.revision)}`,
        ),
      })),
    );
  const before = await stored();
  let { page } = desktop;
  await page.setViewportSize({ width: 1280, height: 820 });

  await test.step('v1：開三種作品的分頁，最後是貼圖，預覽停在發布資料（有封面裁切框）', async () => {
    await expect(page.locator('html')).not.toHaveAttribute('data-shell');
    await open(page, titles.article);
    await open(page, titles.video);
    await open(page, titles.imagePost);
    const preview = pane(page).locator('#preview-panel');
    await preview.getByRole('tab', { name: '發布資料' }).click();
    await expect(preview.getByRole('region', { name: '發布資料' })).toBeVisible();
    await expect(preview.locator('.pd-crop:not(.pd-crop--loading)').first()).toBeVisible();
    await idle(page);
  });

  if (PACKAGED)
    await test.step('打包版：要求切到 v2 會被拒絕，留在 v1', async () => {
      await expectSwitchRefused(page);
      await idle(page);
    });
  else {
    await test.step('切到 v2 後冷啟動：恢復同樣的分頁', async () => {
      await page.evaluate("window.creatorhub.setShell('v2')").catch(() => undefined);
      await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
      ({ page } = await desktop.relaunch());
      await page.setViewportSize({ width: 1280, height: 820 });
      await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
      await expect(pane(page).getByRole('group', { name: '作品列' })).toBeVisible();
      await idle(page);
    });

    await test.step('適配（發布資料在主區）、發布、創作，再到窄視窗', async () => {
      await page.keyboard.press('Alt+Meta+Digit2');
      await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
      await expect(pane(page).locator('.pd-crop:not(.pd-crop--loading)').first()).toBeVisible();
      await idle(page);
      await page.keyboard.press('Alt+Meta+Digit3');
      await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
      await idle(page);
      await page.keyboard.press('Alt+Meta+Digit1');
      await expect(pane(page)).toHaveAttribute('data-mode', 'create');
      await idle(page);
      await page.keyboard.press('Alt+Meta+Digit2');
      await page.setViewportSize({ width: 760, height: 640 });
      await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
      await idle(page);
    });
  }

  await test.step('服務端沒有多出任何作品或平台版本的修訂', async () => {
    expect(await stored()).toEqual(before);
  });
});
