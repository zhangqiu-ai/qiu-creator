import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';

/*
 * QC-161 M2-4: screenshots of the v2 work frame (the three modes, the
 * inspectors, the drawer, narrow windows, dark) with the content of the
 * prototype's boards 06 and V-01 to V-09, for docs/evidence/qc161-m2/compare. Not part of the suite: run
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

test('M2-4 work frame shots', async ({ desktop }) => {
  test.setTimeout(300_000);
  const { page, backend } = desktop;
  const c = backend.client;
  const ids: string[] = [];
  for (const [name, color] of PROJECTS) ids.push((await c.projects.create({ name, color })).id);
  const BODY =
    '今年春天，我在六平米的阳台上种了四棵番茄。最开始只是想试试，没想到一个夏天收了二十斤。\n\n这篇把选种、育苗、搭架和授粉的过程整理出来，每一步我都踩过坑。先说结论：光照比肥料重要，搭架要趁早。\n\n## 选种：别贪心，先种两个品种\n\n三月中旬播种，用的是育苗块和一个旧鞋盒。第七天出芽，第二十天移进大盆。阳台朝南，每天能晒到六个小时。\n';
  for (const [i, title] of TABS.entries())
    await c.works.create({
      title,
      markdown: `# ${title}\n\n${BODY}`,
      source: 'mac-app',
      project_ids: [ids[i] ?? ''],
      tags: ['阳台种菜', '番茄', '新手园艺', '城市生活'],
    });

  mkdirSync(OUT, { recursive: true });
  const shot = async (
    name: string,
    clip?: { x: number; y: number; width: number; height: number },
  ) => {
    await page.mouse.move(600, 700);
    await page.evaluate('document.activeElement && document.activeElement.blur()');
    await expect(page.locator(':focus-visible')).toHaveCount(0);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `m2-4-${name}.png`), ...(clip ? { clip } : {}) });
  };
  const pane = () => page.locator('.tab-pane:not([hidden])');
  const mode = async (n: 1 | 2 | 3) => {
    await page.keyboard.press(`Alt+Meta+Digit${String(n)}`);
    await expect(pane()).toHaveAttribute('data-mode', ['create', 'adapt', 'publish'][n - 1] ?? '');
  };
  const inspect = async (which: string | null) => {
    const bar = pane().locator('.v2-modebar');
    const on = bar.locator('[data-inspector][aria-pressed="true"]');
    if ((await on.count()) > 0) await on.first().click();
    if (which !== null) await bar.locator(`[data-inspector="${which}"]`).click();
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(nav(page)).toBeVisible();
  await page.evaluate("window.creatorhub.setShell('v2')").catch(() => undefined);
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
  await expect(nav(page)).toBeVisible();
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

  // V-01, V-02 and the inspectors of board 06.
  await mode(1);
  await inspect(null);
  await shot('v01-1440');
  await inspect('ai');
  await shot('v02-1440');
  for (const which of ['history', 'assets', 'props', 'glance']) {
    await inspect(which);
    await shot(`inspector-${which}`, { x: 1440 - 400, y: 44, width: 400, height: 856 });
  }
  await inspect(null);
  // V-03 on 公眾號, V-06.
  await mode(2);
  await pane()
    .locator('.v2-stage')
    .getByRole('tab', { name: /公眾號/ })
    .click();
  await shot('v03-1440');
  await mode(3);
  await shot('v06-1440');
  await pane().locator('.v2-stage').getByRole('tab', { name: '正文' }).click();
  await shot('v06-body-1440');
  // V-08: sidebar collapsed, the inspector as a drawer over 適配.
  await mode(2);
  await page.keyboard.press('Control+Meta+s');
  await inspect('glance');
  await shot('v08-1440');
  await inspect(null);
  await page.keyboard.press('Control+Meta+s');
  // V-07: narrow windows.
  await mode(1);
  await page.setViewportSize({ width: 1024, height: 768 });
  await shot('v07-1024-create');
  await mode(2);
  await shot('v07-1024-adapt');
  await page.setViewportSize({ width: 760, height: 640 });
  await shot('v07-760-adapt');
  await mode(3);
  await shot('v07-760-publish');
  // Dark (V-09).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await mode(1);
  await shot('v01-1440-dark');
  await mode(2);
  await shot('v03-1440-dark');
  await mode(3);
  await shot('v06-1440-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await mode(1);
});
