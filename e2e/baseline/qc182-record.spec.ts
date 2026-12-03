import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { startScreencast } from '../fixtures/screencast.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showStage } from '../fixtures/side.js';

/*
 * QC-182 evidence: each group of docs/qc161/motion-v2.md recorded at normal
 * speed, with full motion and with Reduce Motion, plus a quarter-speed pass of
 * the moves rule 1 is about (sidebar, inspector, mode). Not part of the suite:
 *
 *   QC_E2E_MOTION=on QC182_VIDEO=<dir> pnpm exec playwright test \
 *     --config=e2e/baseline/playwright.config.ts qc182-record
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC182_VIDEO'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc182', 'video');

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const bar = (page: Page): Locator => pane(page).getByRole('group', { name: '作品列' });
const inspector = (page: Page, name: string): Locator =>
  bar(page).getByRole('toolbar', { name: '檢查器' }).getByRole('button', { name, exact: true });
const stage = (page: Page): Locator => pane(page).locator('.v2-stage');
const platforms = (page: Page): Locator =>
  pane(page).locator('.v2-platbar').getByRole('tablist', { name: '平台' });

const BODY =
  '# 阳台种番茄的第一个夏天\n\n今年春天，我在六平米的阳台上种了四棵番茄。三月中旬播种，第七天出芽。\n\n阳台朝南，每天能晒到六个小时。\n';

async function openWork(page: Page, title: string): Promise<void> {
  await goTo(page, '全部作品');
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(bar(page)).toBeVisible();
}

const pause = (page: Page, ms = 700) => page.waitForTimeout(ms);

/** Every group, as a person would go through it; `slow` keeps to the rule-1 moves. */
async function groups(
  page: Page,
  record: (name: string, run: () => Promise<void>) => Promise<void>,
) {
  await record('A-modes', async () => {
    for (const mode of ['adapt', 'publish', 'create'] as const) {
      await showStage(page, mode);
      await pause(page);
    }
  });
  await record('B-inspector', async () => {
    for (const name of ['AI', '歷史', '屬性', '發布快覽']) {
      await inspector(page, name).click();
      await pause(page);
    }
    // B8: wider by dragging its edge, then a double-click puts it back.
    const handle = pane(page).locator('.side [role="separator"]').first();
    const box = await handle.boundingBox();
    if (box !== null) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x - 120, box.y + box.height / 2, { steps: 8 });
      await page.mouse.up();
      await pause(page, 400);
      await handle.dblclick();
      await pause(page);
    }
    await inspector(page, '發布快覽').click();
    await pause(page);
  });
  await record('C-sidebar', async () => {
    await page.keyboard.press('Control+Meta+s');
    await pause(page);
    await page.keyboard.press('Control+Meta+s');
    await pause(page);
    const fold = nav(page).getByRole('button', { name: '收合或展開項目' });
    await fold.click();
    await pause(page);
    await fold.click();
    await pause(page);
  });
  await record('D-E-tabs-pages', async () => {
    await openWork(page, '京都红叶季');
    await pause(page);
    await page.keyboard.press('Meta+w');
    await pause(page);
    for (const place of ['素材庫', 'AI 工作台', '全部作品'] as const) {
      await goTo(page, place);
      await pause(page, 500);
    }
  });
  await record('F-search', async () => {
    await nav(page).getByRole('button', { name: '搜尋', exact: true }).click();
    await pause(page, 500);
    for (const ch of '番茄') {
      await page.keyboard.type(ch);
      await pause(page, 120);
    }
    await pause(page);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await pause(page, 400);
    await page.keyboard.type('无此作品');
    await pause(page);
    await page.keyboard.press('Escape');
    await pause(page, 400);
    await page.keyboard.press('Meta+k');
    await pause(page);
    await page.keyboard.press('Escape');
    await pause(page);
  });
  await record('G-H-adapt-publish', async () => {
    await openWork(page, '阳台种番茄');
    await showStage(page, 'adapt');
    await pause(page);
    for (const name of [/公眾號/, /抖音/, /小紅書/]) {
      await platforms(page).getByRole('tab', { name }).click();
      await pause(page, 500);
    }
    await pane(page).getByRole('button', { name: '同步到其他平台' }).click();
    await pause(page);
    await page.keyboard.press('Escape');
    await pause(page, 500);
    await showStage(page, 'publish');
    await pause(page);
    for (const screen of ['正文', '刷到時']) {
      await stage(page).getByRole('tab', { name: screen }).click();
      await pause(page, 500);
    }
    await showStage(page, 'create');
    await pause(page);
  });
  await record('I-general', async () => {
    await page.keyboard.press('Meta+n');
    await pause(page);
    await page.keyboard.press('Escape');
    await pause(page, 400);
    const card = page.locator('.card-grid .wcard').first();
    await goTo(page, '全部作品');
    await card.hover();
    await pause(page, 400);
    await page.mouse.move(700, 120);
    await pause(page, 400);
    await goTo(page, '回收站');
    await pause(page);
    await goTo(page, '全部作品');
    await pause(page);
  });
}

test('QC-182 recordings', async ({ desktop }) => {
  test.skip(process.env['QC_E2E_MOTION'] !== 'on', 'records with QC_E2E_MOTION=on');
  test.setTimeout(900_000);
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
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await openWork(page, '阳台种番茄');

  for (const motion of ['full', 'reduced'] as const) {
    await page.emulateMedia({ reducedMotion: motion === 'full' ? 'no-preference' : 'reduce' });
    await openWork(page, '阳台种番茄');
    await groups(page, async (name, run) => {
      const stop = await startScreencast(page, OUT, `${name}-${motion}`);
      await run();
      test.info().annotations.push({ type: 'video', description: await stop() });
    });
  }

  // Rule 1 at a quarter of the speed: widths land at once, only transform and opacity move.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openWork(page, '阳台种番茄');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.25 });
  const stop = await startScreencast(page, OUT, 'rule1-slow');
  await page.keyboard.press('Control+Meta+s');
  await pause(page, 2000);
  await page.keyboard.press('Control+Meta+s');
  await pause(page, 2000);
  await inspector(page, 'AI').click();
  await pause(page, 2000);
  await inspector(page, 'AI').click();
  await pause(page, 2000);
  await showStage(page, 'adapt');
  await pause(page, 2000);
  await showStage(page, 'create');
  await pause(page, 2000);
  test.info().annotations.push({ type: 'video', description: await stop() });
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
});
