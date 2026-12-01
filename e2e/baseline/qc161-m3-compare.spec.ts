import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-161 M3: screenshots of the v2 text and inspectors with the content of
 * PT-20261130-003 V-01, V-02, the 檢查器 board and the collapse board ③, for
 * docs/evidence/qc161-m3/compare. Not part of the suite: run with
 * e2e/baseline/playwright.config.ts. The App runs in the background with a
 * temporary CREATORHUB_HOME. QC161_M3_SHOTS picks the folder.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC161_M3_SHOTS'] ??
  path.join(here, '..', '..', 'docs', 'evidence', 'qc161-m3', 'shots');

const PROJECTS: readonly [string, number][] = [
  ['阳台种菜', 3],
  ['城市散步', 5],
  ['家常早餐', 4],
  ['器材修理', 0],
  ['读书笔记', 7],
];
const TABS = ['阳台种番茄的第一个夏天', '京都红叶季五日散步路线', '手冲咖啡入门：五个变量'];

const nav = (page: Page) => page.getByRole('navigation', { name: '主導航' });

test('M3 text and inspector shots', async ({ desktop }) => {
  test.setTimeout(300_000);
  const { page, backend } = desktop;
  const c = backend.client;
  const ids: string[] = [];
  for (const [name, color] of PROJECTS) ids.push((await c.projects.create({ name, color })).id);
  const picture = (
    await c.assets.upload({ data: await pngBytes(1336, 400, '#B5442E'), filename: 'tomato.png' })
  ).asset;
  const body = (src: string) =>
    [
      '今年春天，我在六平米的阳台上种了四棵番茄。最开始只是想试试，没想到一个夏天收了二十斤。',
      '这篇把选种、育苗、搭架和授粉的过程整理出来，每一步我都踩过坑。先说结论：光照比肥料重要，搭架要趁早。',
      `![番茄](${src})`,
      '## 选种：别贪心，先种两个品种',
      '三月中旬播种，用的是育苗块和一个旧鞋盒。第七天出芽，第二十天移进大盆。阳台朝南，每天能晒到六个小时。',
      '',
    ].join('\n\n');
  for (const [i, title] of TABS.entries()) {
    const work = await c.works.create({
      title,
      markdown: '',
      source: 'mac-app',
      project_ids: [ids[i] ?? ''],
      tags: ['种植', '2026 夏天'],
    });
    // The picture as the editor inserts one: attached to the work, written with the src it gives.
    const { src } = await c.works.attachMedia(work.id, picture.id);
    await c.works.patch(work.id, { base_revision: work.current_revision_id, markdown: body(src) });
  }

  mkdirSync(OUT, { recursive: true });
  const shot = async (
    name: string,
    clip?: { x: number; y: number; width: number; height: number },
  ) => {
    await page.mouse.move(600, 860);
    await page.evaluate('document.activeElement && document.activeElement.blur()');
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `m3-${name}.png`), ...(clip ? { clip } : {}) });
  };
  const pane = () => page.locator('.tab-pane:not([hidden])');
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
  await expect(pane().locator('.qc-md-editor__content img').first()).toBeVisible();

  // V-01: 創作, the inspector closed.
  await inspect(null);
  await shot('v01-1440');
  // 屬性 (檢查器 board).
  await inspect('props');
  await shot('inspector-props', { x: 1440 - 400, y: 44, width: 400, height: 856 });
  await shot('v01-props-1440');
  await inspect(null);
  // The toolbar row at the collapse board's widths (③): the inspector open, then narrower windows.
  const bar = () => pane().locator('.v2-edtb');
  const strip = async (name: string) => {
    const box = await bar().boundingBox();
    if (box === null) throw new Error('no toolbar');
    await shot(`toolbar-${name}`, { x: box.x, y: box.y, width: box.width, height: box.height });
  };
  await strip('1440');
  for (const [w, h] of [
    [1024, 768],
    [900, 700],
    [760, 640],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await strip(String(w));
    await shot(`v07-${String(w)}-create`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // QC-162: a title of three lines and more on 小紅書's 刷到時 card (two lines and an ellipsis, nothing cut).
  const long =
    '阳台种番茄的第一个夏天：从一粒种子到二十斤果实，选种、育苗、搭架、授粉与病虫害防治的完整记录';
  await c.works.create({ title: long, markdown: '今年春天。\n', source: 'mac-app' });
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: long }).first().click();
  await expect(pane().locator('.v2-modebar__title')).toHaveText(long);
  await pane().getByRole('radio', { name: '發布' }).click();
  await expect(pane()).toHaveAttribute('data-mode', 'publish');
  const card = pane().locator('.v2-stage .ph-mine').first();
  await expect(card).toBeVisible();
  await page.waitForTimeout(500);
  const cardBox = await card.boundingBox();
  if (cardBox === null) throw new Error('no card');
  await shot('qc162-card', {
    x: cardBox.x - 8,
    y: cardBox.y - 8,
    width: cardBox.width + 16,
    height: cardBox.height + 16,
  });
  await pane().getByRole('radio', { name: '創作' }).click();
  await page
    .getByRole('tablist', { name: '已開啟的作品' })
    .getByRole('tab', { name: new RegExp(TABS[0] ?? '') })
    .first()
    .click();
  // Dark.
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('v01-1440-dark');
  await page.emulateMedia({ colorScheme: 'light' });
});
