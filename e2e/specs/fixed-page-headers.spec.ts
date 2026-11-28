import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-122: page headers stay put; only the content under them scrolls, and the
 * scrollbar starts below the header. Once the content has moved under the
 * header a thin line appears at the header's foot; back at the top it goes.
 * Project group headings (QC-114) stick just below the fixed header. A narrow
 * window wraps the header without covering the content.
 * Set QC122_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC122_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc122-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });

/**
 * Marks the element that scrolls the page's content (`data-e2e-scroller`):
 * the tallest scrolling box inside the visible page, found by what scrolls,
 * not by class names.
 */
async function markScroller(page: Page): Promise<Locator> {
  await page.evaluate(`(() => {
    for (const el of document.querySelectorAll('[data-e2e-scroller]')) el.removeAttribute('data-e2e-scroller');
    const main = [...document.querySelectorAll('main.page')].find((m) => m.offsetParent !== null);
    const all = [main, ...main.querySelectorAll('*')].filter((el) => {
      const s = getComputedStyle(el);
      return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 4;
    });
    all.sort((a, b) => b.clientHeight - a.clientHeight);
    if (all[0] === undefined) throw new Error('nothing scrolls');
    all[0].setAttribute('data-e2e-scroller', '');
  })()`);
  return page.locator('[data-e2e-scroller]');
}

const scrollTo = (page: Page, where: 'top' | 'bottom') =>
  page.evaluate(
    `(() => { const el = document.querySelector('[data-e2e-scroller]'); el.scrollTop = ${where === 'top' ? '0' : 'el.scrollHeight'}; })()`,
  );

/** The header's box must not move while the content scrolls, and the content starts below it. */
async function expectPinned(page: Page, header: Locator, name: string): Promise<void> {
  const scroller = await markScroller(page);
  const before = await header.boundingBox();
  if (before === null) throw new Error('header not visible');
  await scrollTo(page, 'bottom');
  await expect
    .poll(() => page.evaluate<number>("document.querySelector('[data-e2e-scroller]').scrollTop"))
    .toBeGreaterThan(100);
  await shot(page, `${name}-bottom`);
  const after = await header.boundingBox();
  expect(after).toEqual(before);
  await expect(header).toBeInViewport({ ratio: 1 });
  // The scrollbar starts below the header: the scrolling box does not reach under it.
  const box = await scroller.boundingBox();
  expect(box?.y ?? 0).toBeGreaterThanOrEqual(before.y + before.height - 0.5);
  // The line at the header's foot shows while content is under it, and goes at the top.
  await expect(scroller).toHaveAttribute('data-scrolled', 'true');
  await scrollTo(page, 'top');
  await expect(scroller).toHaveAttribute('data-scrolled', 'false');
}

async function seedWorks(
  page: Page,
  c: Parameters<Parameters<typeof test>[2]>[0]['desktop']['backend']['client'],
  n: number,
) {
  for (let i = 0; i < n; i++) {
    await c.works.create({
      title: `散步筆記 ${String(i + 1).padStart(2, '0')}`,
      markdown: `# 散步筆記 ${String(i + 1)}\n\n今天走了一段路。\n`,
      source: 'mac-app',
    });
  }
  await page.reload();
}

test('全部作品與設定：頁首固定，捲到底仍在原位，分隔線隨捲動出現', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1200, height: 700 });
  await seedWorks(page, backend.client, 30);

  await test.step('全部作品', async () => {
    await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
    const header = page.locator('main.page > header.page__header');
    await expect(page.locator('.wcard')).toHaveCount(30);
    await expectPinned(page, header, 'library');
    // ⌘F still finds the search box in the fixed header.
    await page.keyboard.press('Meta+f');
    await expect(header.getByRole('searchbox')).toBeFocused();
    await page.keyboard.press('Escape');
  });

  await test.step('設定', async () => {
    // A short window, so the AI 服務 page is longer than the space under the header.
    await page.setViewportSize({ width: 1200, height: 460 });
    await nav(page).getByRole('button', { name: '設定', exact: true }).click();
    const header = page.locator('main.page > header.page__header');
    await expect(header).toContainText('設定');
    await page
      .getByRole('navigation', { name: '設定分類' })
      .getByRole('button', { name: /^AI 服務/ })
      .click();
    await expectPinned(page, header, 'settings');
  });

  await test.step('窄視窗：頁首換行也不蓋住內容', async () => {
    await page.setViewportSize({ width: 720, height: 700 });
    await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
    const header = page.locator('main.page > header.page__header');
    const first = page.locator('.wcard').first();
    await expect(first).toBeVisible();
    const h = await header.boundingBox();
    const scroller = await markScroller(page);
    const s = await scroller.boundingBox();
    expect(s?.y ?? 0).toBeGreaterThanOrEqual((h?.y ?? 0) + (h?.height ?? 0) - 0.5);
    const card = await first.boundingBox();
    expect(card?.y ?? 0).toBeGreaterThanOrEqual((h?.y ?? 0) + (h?.height ?? 0));
    await shot(page, 'narrow');
    await expectPinned(page, header, 'narrow-library');
  });
});

test('素材庫：頁首與分類列固定，多選工具列也固定', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1200, height: 700 });
  for (let i = 0; i < 36; i++) {
    await backend.client.assets.upload({
      // Each file differs: identical bytes are stored once.
      data: await pngBytes(320 + i, 240, i % 2 === 0 ? '#3E4A57' : '#9E4428'),
      filename: `walk-${String(i + 1).padStart(2, '0')}.png`,
    });
  }
  await page.reload();
  await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
  await expect(page.locator('.atile')).toHaveCount(36);
  const header = page.locator('main.page .page__header');
  const kinds = page.getByRole('group', { name: '類型', exact: true });
  await expectPinned(page, header, 'assets');
  const k = await kinds.boundingBox();
  await scrollTo(page, 'bottom');
  expect(await kinds.boundingBox()).toEqual(k);

  // ⌘-click picks: the header turns into the action bar and stays where it was.
  await page
    .locator('.atile')
    .last()
    .click({ modifiers: ['Meta'] });
  await expect(header).toHaveClass(/page__header--picking/);
  await expect(header).toBeInViewport({ ratio: 1 });
  await shot(page, 'assets-picking');
  await page.keyboard.press('Escape');
});

test('項目頁：頁首固定，分組標題停在頁首下方', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1200, height: 700 });
  const project = await c.projects.create({ name: '城市散步', color: 3 });
  const ids: string[] = [];
  for (let i = 0; i < 24; i++) {
    const w = await c.works.create({
      title: `街角 ${String(i + 1).padStart(2, '0')}`,
      markdown: '',
      source: 'mac-app',
      project_ids: [project.id],
    });
    ids.push(w.id);
  }
  const north = await c.projects.createGroup(project.id, { name: '北區' });
  await c.projects.assignGroup(project.id, { work_ids: ids.slice(0, 12), group_id: north.id });
  const south = await c.projects.createGroup(project.id, { name: '南區' });
  await c.projects.assignGroup(project.id, { work_ids: ids.slice(12), group_id: south.id });
  await page.reload();
  await nav(page).locator('[data-project-row]', { hasText: '城市散步' }).click();
  await expect(page.locator('.page__title')).toHaveText('城市散步');
  const header = page.locator('main.page > header.page__header');
  await expect(page.locator('.wcard')).toHaveCount(24);

  // Half way into 北區: its heading sticks right under the header, fully visible.
  await markScroller(page);
  const head = page.locator('section.pgroup', { hasText: '北區' }).locator('.pgroup__head');
  const h = await header.boundingBox();
  // Page-side code as a string: the e2e project has no DOM types.
  await page.evaluate(`(() => {
    const el = document.querySelector('[data-e2e-scroller]');
    const sec = [...el.querySelectorAll('section.pgroup')].find((s) => s.textContent.includes('北區'));
    el.scrollTop += sec.getBoundingClientRect().top - el.getBoundingClientRect().top + 200;
  })()`);
  await shot(page, 'project-sticky');
  const g = await head.boundingBox();
  const bottom = (h?.y ?? 0) + (h?.height ?? 0);
  expect(g?.y ?? 0).toBeGreaterThanOrEqual(bottom - 0.5);
  expect(g?.y ?? 0).toBeLessThanOrEqual(bottom + 2);
  await expect(head).toBeInViewport({ ratio: 1 });

  await expectPinned(page, header, 'project');
});
