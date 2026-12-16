import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../../../../../e2e/fixtures/desktop.js';
import { goTo } from '../../../../../e2e/fixtures/nav.js';
import { switchToV2 } from '../../../../../e2e/fixtures/shell.js';
import { collapseSide, showSideTab, showStage } from '../../../../../e2e/fixtures/side.js';
import { seedAiWorks, VIDEO_TITLE } from './ai-seed.js';
import { snapshot } from './snapshot.js';

/*
 * QC-268: 創作, 適配 and 發布 as the app has them today (hidden window, temp CREATORHUB_HOME, fake
 * AI, a made-up video), for the prototype html/ai/ to start from and to be compared with.
 *
 * Writes html/app-snapshots/ai-*.js and docs/evidence/qc268/app/*.png.
 * Run: npx playwright test -c docs/design/prototype/html/tools/playwright.config.ts ai-capture
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../../..');
const shotDir = path.join(repo, 'docs/evidence/qc268/app');
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

test('QC-268 capture 創作, 適配, 發布 for the AI prototype', async ({ desktop }) => {
  test.setTimeout(420_000);
  await mkdir(shotDir, { recursive: true });
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await seedAiWorks(desktop);

  await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
  await switchToV2(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  const capture = async (name: string) => {
    await page.mouse.move(620, 884);
    await page.waitForTimeout(900);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(shotDir, `${name}-${theme}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.waitForTimeout(300);
    await snapshot(page, `ai-${name}`, {
      assets: {
        thumbnail: (id) => c.assets.thumbnail(id),
        get: (id) => c.assets.get(id),
      },
    });
  };
  const open = async (title: string) => {
    await goTo(page, '全部作品');
    await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
    await expect(pane(page)).toBeVisible();
    await page.waitForTimeout(700);
  };
  const platform = async (name: RegExp) => {
    await pane(page).locator('.v2-platbar').getByRole('tab', { name }).click();
    await page.waitForTimeout(500);
  };

  /** 發布's check chip: opens the AI panel with the checklist. */
  const check = async () => {
    await pane(page).locator('.v2-checkchip').click();
    await expect(pane(page).locator('.yj-chk').last()).toBeVisible();
    await page.waitForTimeout(400);
  };

  // video: 創作 before the analysis, then with it, then 適配 and 發布
  await open(VIDEO_TITLE);
  await expect(pane(page).locator('main.vw video.vw__video')).toBeVisible();
  await showSideTab(page, 'AI');
  await expect(pane(page).locator('.vw__strip img')).toHaveCount(8, { timeout: 30_000 });
  await capture('create-video-new');
  const ai = pane(page).locator('section.side').getByRole('complementary', { name: 'AI 理解' });
  await ai.getByRole('button', { name: '分析視頻' }).click();
  const dialog = page.getByRole('dialog', { name: /Google/ });
  await page.waitForTimeout(400);
  await capture('create-video-ask');
  await dialog.getByRole('checkbox', { name: /我了解視頻會上傳到/ }).check();
  await dialog.getByRole('button', { name: /同意並上傳|上傳並分析/ }).click();
  await expect(ai.getByRole('heading', { name: '標題建議' })).toBeVisible();
  await capture('create-video');
  await pane(page).locator('.post__desc').scrollIntoViewIfNeeded();
  await capture('create-video-text');
  await showStage(page, 'adapt');
  await platform(/視頻號/);
  await showSideTab(page, 'AI');
  await expect(pane(page).locator('.pd-strip img')).toHaveCount(8, { timeout: 30_000 });
  await capture('adapt-video');
  await showStage(page, 'publish');
  await platform(/視頻號/);
  await collapseSide(page);
  await capture('publish-video');
  // a video's checklist is a dialog today; an article's is a card in the AI conversation
  await pane(page).locator('.v2-checkchip').click();
  await expect(page.getByRole('dialog', { name: '發布檢查' })).toBeVisible();
  await capture('publish-video-check');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '發布檢查' })).toBeHidden();

  // article
  await open('阳台种番茄的第一个夏天');
  await showSideTab(page, 'AI');
  await capture('create-article');
  await showStage(page, 'adapt');
  await platform(/小紅書/);
  await collapseSide(page);
  await capture('adapt-article');
  await platform(/公眾號/);
  await capture('adapt-wx');
  await showStage(page, 'publish');
  await platform(/公眾號/);
  await capture('publish-wx');
  await check();
  await capture('publish-wx-check');

  // the two that start empty
  await open('周末腌一坛泡菜');
  await showSideTab(page, 'AI');
  await capture('create-empty');
  // (an image post has no AI tab in the side panel today)
  await open('阳台收成');
  await capture('create-image');
  await showStage(page, 'adapt');
  await platform(/小紅書/);
  await collapseSide(page);
  await capture('adapt-image');
  await showStage(page, 'publish');
  await platform(/小紅書/);
  await capture('publish-image');
  await pane(page).locator('.v2-checkchip').click();
  await expect(page.getByRole('dialog', { name: '發布檢查' })).toBeVisible();
  await capture('publish-image-check');
});
