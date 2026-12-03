import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { showStage } from '../fixtures/side.js';

/*
 * QC-161 M7 evidence: the same screens in v2 (the default) and, after
 * 設定 › 關於 「使用舊版介面」, in v1, for side-by-side pictures. Run in v2
 * (the fixture says the lane's shell; the default with nothing saved is
 * apps/mac/test/shell.test.ts). Not part of the suite:
 *
 *   QC_SHELL=v2 pnpm exec playwright test --config=e2e/baseline/playwright.config.ts qc161-m7
 *
 * QC161_M7_SHOTS picks the folder.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC161_M7_SHOTS'] ??
  path.join(here, '..', '..', 'docs', 'evidence', 'qc161-m7', 'shots');

const BODY =
  '# 阳台种番茄的第一个夏天\n\n今年春天，我在六平米的阳台上种了四棵番茄。三月中旬播种，第七天出芽，第二十天移进大盆。\n\n阳台朝南，每天能晒到六个小时，浇水在早上七点前。\n';

const nav = (page: Page) => page.getByRole('navigation', { name: '主導航' });
const legacy = (page: Page) => page.getByRole('switch', { name: '使用舊版介面' });

async function shot(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
}

/**
 * 設定 › 關於 down to 「使用舊版介面」: what the packaged app shows. A development run (every
 * e2e build) also has 元件總覽 and the token sample below it, which the packaged app hides
 * (devToolsShown, apps/mac/test/shell.test.ts).
 */
async function shotAbout(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  const row = await page.locator('.set-row:has(#legacy-shell)').boundingBox();
  const view = page.viewportSize();
  if (row === null || view === null) throw new Error('no 使用舊版介面 row');
  await page.screenshot({
    path: path.join(OUT, `${name}.png`),
    clip: { x: 0, y: 0, width: view.width, height: Math.min(view.height, row.y + row.height + 1) },
  });
}

async function about(page: Page): Promise<void> {
  await goTo(page, '設定');
  await page
    .getByRole('navigation', { name: '設定分類' })
    .getByRole('button', { name: '關於' })
    .click();
  await expect(page.getByRole('heading', { name: '關於', level: 1 })).toBeVisible();
}

async function openWork(page: Page): Promise<void> {
  await goTo(page, '全部作品');
  await page
    .locator('.card-grid .wcard, .tbl tr')
    .filter({ hasText: '阳台种番茄' })
    .first()
    .click();
  await expect(page.locator('.qc-md-editor__content').first()).toContainText('六平米');
}

test('QC-161 M7 shots', async ({ desktop }) => {
  test.setTimeout(600_000);
  mkdirSync(OUT, { recursive: true });
  const { page, backend } = desktop;
  const c = backend.client;
  const p = await c.projects.create({ name: '阳台种菜', color: 3 });
  for (const [title, md] of [
    ['阳台种番茄的第一个夏天', BODY],
    ['京都红叶季五日散步路线', '第一天从岚山开始。\n'],
    ['手冲咖啡入门：五个变量', '粉水比、水温、研磨。\n'],
  ] as const)
    await c.works.create({ title, markdown: md, source: 'mac-app', project_ids: [p.id] });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(nav(page)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');

  // v2: the default.
  await goTo(page, '全部作品');
  await shot(page, 'v2-library');
  await openWork(page);
  await shot(page, 'v2-editor');
  await showStage(page, 'adapt');
  await shot(page, 'v2-adapt');
  await showStage(page, 'publish');
  await shot(page, 'v2-publish');
  await showStage(page, 'create');
  await about(page);
  await expect(legacy(page)).not.toBeChecked();
  await shotAbout(page, 'v2-about');

  // 「使用舊版介面」: v1, as it was.
  await legacy(page).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-shell', { timeout: 15_000 });
  await expect(nav(page)).toBeVisible();
  await goTo(page, '全部作品');
  await shot(page, 'v1-library');
  await openWork(page);
  await shot(page, 'v1-editor');
  await about(page);
  await expect(legacy(page)).toBeChecked();
  await shotAbout(page, 'v1-about');

  // And back: off again is v2.
  await legacy(page).click();
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
});
