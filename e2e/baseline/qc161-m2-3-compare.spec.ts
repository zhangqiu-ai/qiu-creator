import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { createClient } from '../../packages/api-client/src/index.js';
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
  // Board 03's numbers: 2 Agent proposals, 1 failed import, 8 in 回收站.
  const agent = backend.tokens.create({ name: 'Claude Code', scopes: ['read', 'propose'] });
  const ac = createClient({ baseUrl: backend.baseUrl, token: agent.secret });
  for (const [i, title] of ['周末腌一坛泡菜', '一人食：15 分钟番茄牛腩饭'].entries()) {
    const w = await c.works.create({
      title,
      markdown: `# ${title}\n\n正文。\n`,
      source: 'mac-app',
    });
    await ac.proposals.create(
      w.id,
      {
        base_revision: w.current_revision_id,
        markdown: `# ${title}\n\n正文，补一句。\n`,
        note: '补一句',
      },
      { idempotencyKey: `m2-3-proposal-${String(i)}` },
    );
  }
  const at = new Date().toISOString();
  backend.db
    .prepare(
      `INSERT INTO import_jobs (id, method, status, progress, retry_count, created_at, updated_at,
         url, error_code, error, created_by)
       VALUES (?, 'url', 'failed', 0, 0, ?, ?, 'https://media.example.com/clip.mp4', 'timeout', 'timed out after 60 s', 'owner')`,
    )
    .run(randomUUID(), at, at);
  for (let i = 0; i < 8; i += 1) {
    const w = await c.works.create({
      title: `旧稿 ${String(i + 1)}`,
      markdown: '',
      source: 'mac-app',
    });
    await c.works.trash(w.id, { base_revision: w.current_revision_id });
  }

  mkdirSync(OUT, { recursive: true });
  const shot = async (
    name: string,
    clip?: { x: number; y: number; width: number; height: number },
  ) => {
    await page.mouse.move(700, 600);
    // A menu closed with Esc hands keyboard focus back to its button, ring and all
    // (right for the keyboard); the comparison is of the resting state.
    await page.evaluate('document.activeElement && document.activeElement.blur()');
    await expect(page.locator(':focus-visible')).toHaveCount(0);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `m2-3-${name}.png`), ...(clip ? { clip } : {}) });
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  // The jobs written straight into the database: read them on a fresh load.
  await page.reload();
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

  // 03 ④ with the service down: the menu's red 重新檢查 row and the red status at the foot.
  await backend.close();
  await expect(nav(page).locator('.sb__svc--bad')).toBeVisible({ timeout: 15_000 });
  // A pointer press first, so the menu opens as if clicked (no keyboard focus ring).
  await page.mouse.click(900, 600);
  await nav(page).locator('.v2-sb__foot').getByRole('button', { name: '工作區選單' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({
    path: path.join(OUT, 'm2-3-sidebar-menu-down.png'),
    clip: { x: 0, y: 0, width: 420, height: 900 },
  });
  await page.keyboard.press('Escape');
});
