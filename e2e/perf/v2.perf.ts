import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M6 batch 3: shell v2 with a large work (about 50,000 characters and
 * 50 images) and a library of 500 works. Not part of the e2e suite (own
 * config, like library.perf.ts):
 *
 *   QC_PERF_OUT=<dir> pnpm exec playwright test --config=e2e/perf/playwright.perf.config.ts v2
 *
 * Each step is timed from the action to what the person waits for, in the
 * test (wall clock, the window hidden as in all e2e, QC-064), with the long
 * tasks (> 50 ms) the page reports meanwhile. Numbers go to <dir>/v2-perf.json
 * (QC_PERF_SHELL=v1: the same steps in shell v1, to <dir>/v1-perf.json).
 */

const WORKS = 500;
const IMAGES = 50;
const PARAGRAPH =
  '今年春天，我在六平米的阳台上种了四棵番茄。三月中旬播种，第七天出芽，第二十天移进大盆。阳台朝南，每天能晒到六个小时，浇水在早上七点前。';

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

const RECORDER = `(() => {
  const w = window;
  if (w.__v2perf) return;
  const s = { tasks: [] };
  w.__v2perf = s;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) s.tasks.push(Math.round(e.duration)); }).observe({ type: 'longtask' });
})()`;

interface Step {
  step: string;
  ms: number;
  longTasks: number[];
}

test('v2 效能：五萬字五十張圖的作品、五百件作品的作品庫', async ({ desktop }) => {
  test.setTimeout(900_000);
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });

  const ids: string[] = [];
  for (let i = 0; i < IMAGES; i += 1) {
    const color = `#${(0x9e4428 + i * 0x0a0b0c).toString(16).slice(-6)}`;
    const up = await c.assets.upload({
      data: await pngBytes(1200, 900, color),
      filename: `photo-${String(i + 1)}.png`,
    });
    ids.push(up.asset.id);
  }
  const blocks: string[] = ['# 阳台番茄全记录', ''];
  let chars = 0;
  let image = 0;
  for (let i = 0; chars < 50_000; i += 1) {
    blocks.push(`## 第 ${String(i + 1)} 节`, '', PARAGRAPH.repeat(4), '');
    chars += PARAGRAPH.length * 4 + 8;
    if (image < IMAGES && i % 3 === 0) {
      blocks.push(`![第 ${String(image + 1)} 张](asset:${ids[image] ?? ''})`, '');
      image += 1;
    }
  }
  while (image < IMAGES) {
    blocks.push(`![第 ${String(image + 1)} 张](asset:${ids[image] ?? ''})`, '');
    image += 1;
  }
  const markdown = blocks.join('\n');
  const big = await c.works.create({
    title: '阳台番茄全记录（大作品）',
    markdown,
    source: 'mac-app',
  });
  for (let i = 0; i < WORKS - 1; i += 1)
    await c.works.create({
      title: `第 ${String(i + 1)} 篇：城市散步与阳台种植笔记`,
      markdown: `${PARAGRAPH}\n`,
      source: 'mac-app',
    });

  await expect(nav(page)).toBeVisible();
  // QC_PERF_SHELL=v1: the same steps in shell v1, for comparison (no modes there).
  const v1 = process.env['QC_PERF_SHELL'] === 'v1';
  if (!v1) await switchToV2(page);
  await page.evaluate(RECORDER);
  const steps: Step[] = [];
  const time = async (step: string, act: () => Promise<void>, done: () => Promise<void>) => {
    await page.evaluate('window.__v2perf.tasks.length = 0');
    const t0 = Date.now();
    await act();
    await done();
    const ms = Date.now() - t0;
    const longTasks = await page.evaluate<number[]>('window.__v2perf.tasks.slice()');
    steps.push({ step, ms, longTasks });
  };

  await time(
    '作品庫：打開（500 件）',
    () =>
      nav(page)
        .getByRole('button', { name: /^全部作品/ })
        .first()
        .click(),
    () => expect(page.locator('.card-grid .wcard').first()).toBeVisible(),
  );
  await time(
    '作品庫：捲到底並載入更多',
    async () => {
      for (let i = 0; i < 12; i += 1) {
        await page.mouse.move(800, 500);
        await page.mouse.wheel(0, 4000);
        await page.waitForTimeout(100);
      }
    },
    () => expect(page.locator('.card-grid .wcard').nth(150)).toBeAttached(),
  );
  const search = page.getByRole('searchbox', { name: /搜尋作品/ });
  await time(
    // ⌘F in both: v2's ⌘K is the one search since QC-180.
    '作品庫：⌘F 到搜尋框',
    () => page.keyboard.press('Meta+f'),
    () => expect(search).toBeFocused(),
  );
  await time(
    '作品庫：搜尋「阳台番茄全记录」',
    () => page.keyboard.type('阳台番茄全记录'),
    () => expect(page.locator('.card-grid .wcard').filter({ hasText: '大作品' })).toHaveCount(1),
  );
  await time(
    '大作品：打開到正文可編輯',
    () => page.locator('.card-grid .wcard').filter({ hasText: '大作品' }).click(),
    () => expect(pane(page).locator('.qc-md-editor__content h2').first()).toBeVisible(),
  );
  await time(
    '大作品：在正文開頭打 40 個字',
    async () => {
      await pane(page).locator('.qc-md-editor__content h2').first().click();
      await page.keyboard.press('End');
      await page.keyboard.type('一二三四五六七八九十'.repeat(4));
    },
    () => expect(pane(page).locator('.qc-md-editor__content h2').first()).toContainText('九十一二'),
  );
  await time(
    '大作品：自動儲存完成',
    () => Promise.resolve(),
    () =>
      expect
        .poll(async () => (await c.works.get(big.id)).markdown.includes('九十一二'), {
          timeout: 30_000,
        })
        .toBe(true),
  );
  if (!v1)
    await time(
      '大作品：切到適配（⌥⌘2）',
      () => page.keyboard.press('Alt+Meta+2'),
      () => expect(pane(page).locator('#preview-panel')).toBeVisible(),
    );
  if (!v1)
    await time(
      '大作品：切到發布（⌥⌘3）',
      () => page.keyboard.press('Alt+Meta+3'),
      () => expect(pane(page).locator('.v2-glance--checklist .pcheck')).toBeVisible(),
    );
  if (!v1)
    await time(
      '大作品：回到創作（⌥⌘1）',
      () => page.keyboard.press('Alt+Meta+1'),
      () => expect(pane(page).locator('.qc-md-editor__content')).toBeVisible(),
    );

  const out = process.env['QC_PERF_OUT'] ?? path.join('tmp', 'perf');
  mkdirSync(out, { recursive: true });
  const report = {
    shell: v1 ? 'v1' : 'v2',
    chars: markdown.length,
    images: IMAGES,
    works: WORKS,
    steps,
  };
  writeFileSync(path.join(out, `${v1 ? 'v1' : 'v2'}-perf.json`), JSON.stringify(report, null, 2));
  console.log(`V2PERF ${JSON.stringify(report)}`);
});
