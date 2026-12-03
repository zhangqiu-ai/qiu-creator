import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { showStage, sideToggle, stagePill } from '../fixtures/side.js';

/*
 * QC-191 evidence: the App in the states of the prototype's shots (docs/evidence/qc191/shots),
 * the top 430 px of a 1440 or 760 wide window, named as those shots so each can be set beside
 * its prototype frame. The pill's centre against the window's is measured into pill.json.
 * Not part of the suite:
 *
 *   QC_SHELL=v2 QC191_SHOTS=<dir> pnpm exec playwright test --config=e2e/baseline/playwright.config.ts qc191-shots
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC191_SHOTS'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc191', 'app');

const TITLES = [
  '阳台种番茄的第一个夏天',
  '京都红叶季五日散步路线',
  '手冲咖啡入门：五个变量',
  '旧相机修复记',
  '冬日书单十本',
  '一人食：十五分钟牛腩饭',
  '城市散步：沿河的早晨',
  '周末市集采买清单',
];

const measured: Record<string, { pill: number; window: number }> = {};

async function shot(page: Page, name: string, hover = false): Promise<void> {
  if (!hover) await page.mouse.move(700, 400);
  await page.waitForTimeout(500);
  const view = page.viewportSize();
  if (view === null) throw new Error('no viewport');
  const box = (await stagePill(page).count()) > 0 ? await stagePill(page).boundingBox() : null;
  if (box !== null) measured[name] = { pill: box.x + box.width / 2, window: view.width / 2 };
  await page.screenshot({
    path: path.join(OUT, `${name}.png`),
    clip: { x: 0, y: 0, width: view.width, height: 430 },
  });
}

async function openWork(page: Page, title: string): Promise<void> {
  await goTo(page, '全部作品');
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(page.locator('.tab-pane:not([hidden]) .v2-modebar')).toBeVisible();
}

async function hoverPill(page: Page): Promise<void> {
  const box = await stagePill(page).boundingBox();
  if (box === null) throw new Error('no pill');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(stagePill(page)).toHaveAttribute('data-open', '');
}

test('QC-191 shots', async ({ desktop }) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const { page, backend } = desktop;
  const project = await backend.client.projects.create({ name: '阳台种菜', color: 3 });
  for (const title of TITLES)
    await backend.client.works.create({
      title,
      markdown: `# ${title}\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n`,
      source: 'mac-app',
      project_ids: [project.id],
    });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
  for (const title of TITLES.slice(0, 3)) await openWork(page, title);
  await page.locator('.v2-top .tab').filter({ hasText: TITLES[0] }).click();

  await shot(page, '01-平常-1440');
  await hoverPill(page);
  await shot(page, '02-hover展開-1440', true);
  await sideToggle(page).click();
  await shot(page, '11-側邊欄打開-1440');
  await page.locator('.tab-pane:not([hidden]) .side__tab').filter({ hasText: '歷史' }).hover();
  await page.waitForTimeout(900);
  await shot(page, '12-分頁tooltip', true);
  await sideToggle(page).click();
  await showStage(page, 'adapt');
  await sideToggle(page).hover();
  await page.waitForTimeout(900);
  await shot(page, '13-開關tooltip-適配', true);
  await showStage(page, 'create');

  for (const title of TITLES.slice(3)) await openWork(page, title);
  await hoverPill(page);
  await shot(page, '03-分頁很多-展開', true);
  await page.keyboard.press('Control+Meta+s');
  await shot(page, '04-分頁很多-側欄圖示列');
  await page.keyboard.press('Control+Meta+s');
  await goTo(page, '全部作品');
  await shot(page, '07-作品庫不顯示');
  await page.locator('.v2-top .tab').filter({ hasText: TITLES[4] }).click();

  await page.setViewportSize({ width: 760, height: 900 });
  await shot(page, '05-760-分頁很多');
  await showStage(page, 'adapt');
  await hoverPill(page);
  await shot(page, '06-760-hover展開', true);
  await showStage(page, 'publish');
  await sideToggle(page).click();
  await shot(page, '14-760-發布-側邊欄抽屜');
  await sideToggle(page).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '10-深色-760-發布');
  await page.setViewportSize({ width: 1440, height: 900 });
  await showStage(page, 'adapt');
  await hoverPill(page);
  await shot(page, '08-深色-適配展開', true);
  writeFileSync(path.join(OUT, 'pill.json'), `${JSON.stringify(measured, null, 2)}\n`);
});
