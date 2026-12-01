import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';

/*
 * QC-161 M2-3: screenshots of the v2 frame with the content of the prototype's
 * boards 03 (sidebar) and V-01 (the creation mode at 1440 × 900), for the
 * side-by-side in docs/evidence/qc161-m2/compare. Not part of the suite: run
 * with e2e/baseline/playwright.config.ts. The App runs in the background with
 * a temporary CREATORHUB_HOME.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '..', '..', 'docs', 'evidence', 'qc161-m2', 'shots');

const PROJECTS: readonly [string, number][] = [
  ['阳台种菜', 3],
  ['城市散步', 5],
  ['家常早餐', 4],
  ['器材修理', 0],
  ['读书笔记', 7],
];
const TABS = ['阳台种番茄的第一个夏天', '京都红叶季五日散步路线', '手冲咖啡入门：五个变量'];

const nav = (page: Page) => page.getByRole('navigation', { name: '主導航' });

test('M2-3 frame shots', async ({ desktop }) => {
  test.setTimeout(300_000);
  const { page, backend } = desktop;
  const c = backend.client;
  const ids: string[] = [];
  for (const [name, color] of PROJECTS) ids.push((await c.projects.create({ name, color })).id);
  for (const [i, title] of TABS.entries())
    await c.works.create({
      title,
      markdown: `# ${title}\n\n今年春天，我在六平米的阳台上种了四棵番茄。最开始只是想试试，没想到一个夏天收了二十斤。\n`,
      source: 'mac-app',
      project_ids: [ids[i] ?? ''],
    });
  for (let i = 0; i < 5; i += 1)
    await c.works.create({ title: `未分类草稿 ${String(i + 1)}`, markdown: '', source: 'mac-app' });

  mkdirSync(OUT, { recursive: true });
  const shot = async (
    name: string,
    clip?: { x: number; y: number; width: number; height: number },
  ) => {
    await page.mouse.move(700, 600);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `m2-3-${name}.png`), ...(clip ? { clip } : {}) });
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(nav(page)).toBeVisible();
  await page.evaluate("window.creatorhub.setShell('v2')").catch(() => undefined);
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
  await expect(nav(page)).toBeVisible();

  // V-01: the three works open, the first in front, 阳台种菜 selected.
  for (const title of TABS) {
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
    await expect(page.locator('.tab-pane:not([hidden])')).toHaveCount(1);
  }
  await page
    .getByRole('tablist', { name: '已開啟的作品' })
    .getByRole('tab', { name: new RegExp(TABS[0] ?? '') })
    .click();
  await shot('v01-1440');
  await shot('topbar-1440', { x: 0, y: 0, width: 1440, height: 44 });
  await shot('sidebar-open', { x: 0, y: 0, width: 210, height: 900 });

  // 03 ②: 項目 folded.
  await nav(page).locator('.sb-proj__toggle').click();
  await shot('sidebar-folded', { x: 0, y: 0, width: 210, height: 900 });
  await nav(page).locator('.sb-proj__toggle').click();

  // 03 ④: the workspace menu.
  await nav(page).locator('.v2-sb__foot').getByRole('button', { name: '工作區選單' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({
    path: path.join(OUT, 'm2-3-sidebar-menu.png'),
    clip: { x: 0, y: 0, width: 420, height: 900 },
  });
  await page.keyboard.press('Escape');

  // 03 ③: the rail.
  await page.keyboard.press('Control+Meta+s');
  await expect
    .poll(async () => Math.round((await page.locator('.v2-frame__side').boundingBox())?.width ?? 0))
    .toBe(52);
  await shot('sidebar-rail', { x: 0, y: 0, width: 420, height: 900 });
  await page.keyboard.press('Control+Meta+s');

  // Dark.
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('v01-1440-dark');
  await page.emulateMedia({ colorScheme: 'light' });
});
