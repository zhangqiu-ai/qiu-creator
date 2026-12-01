import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle, shootViolations, type LayoutViolation } from '../fixtures/layout.js';

/** The DOM members these checks read (the e2e project has no DOM types). */
interface El {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  scrollWidth: number;
  clientWidth: number;
  getAttribute: (name: string) => string | null;
  getBoundingClientRect: () => { top: number };
}

/*
 * QC-161 M2 width and pressure matrix (DESIGN.md 驗收): the v2 shell at
 * 760, 1024, 1280, 1440 and 1728, sidebar open and closed, with a very long
 * title, a long project name and 12 tags, in three languages and dark.
 * Screenshots only, for the delivery's matrix; not part of the e2e suite
 * (run with e2e/baseline/playwright.config.ts and QC161_BATCH=m2-1 etc.).
 * The App runs in the background with a temporary CREATORHUB_HOME.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const batch = process.env['QC161_BATCH'] ?? 'm2';
const OUT = path.join(here, '..', '..', 'docs', 'evidence', 'qc161-m2', 'matrix', batch);

const LONG_TITLE =
  '阳台种番茄的第一个夏天：从一粒种子到二十斤果实，选种、育苗、搭架、授粉与病虫害防治的完整记录';
const LONG_PROJECT = '阳台种菜与城市小空间园艺实验记录（二〇二六年春夏季）';
const TAGS = [
  '阳台种菜',
  '番茄',
  '新手园艺',
  '城市生活',
  '育苗',
  '夏日记录',
  '有机种植',
  '搭架',
  '授粉',
  '病虫害',
  '小空间',
  '收获',
];

const nav = (page: Page): Locator =>
  page.getByRole('navigation', { name: /^(主導航|主导航|Main navigation)$/ });

test(`M2 matrix ${batch}`, async ({ desktop }) => {
  test.setTimeout(600_000);
  const { page, backend } = desktop;
  const c = backend.client;
  const project = await c.projects.create({ name: LONG_PROJECT });
  await c.works.create({
    title: LONG_TITLE,
    markdown: `# ${LONG_TITLE}\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n`,
    source: 'mac-app',
    project_ids: [project.id],
    tags: TAGS,
  });
  await c.works.create({
    title: '周末腌一坛泡菜',
    markdown: '# 周末腌一坛泡菜\n',
    source: 'mac-app',
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  // Switching reloads the window, which ends this evaluation.
  await page.evaluate("window.creatorhub.setShell('v2')").catch(() => undefined);
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
  await expect(nav(page)).toBeVisible();

  const shots: string[] = [];
  const shoot = async (name: string) => {
    mkdirSync(OUT, { recursive: true });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    shots.push(name);
  };
  const library = async () => {
    await nav(page)
      .getByRole('button', { name: /^(全部作品|All posts)/ })
      .first()
      .click();
  };
  const editor = async () => {
    await library();
    await page
      .locator('main')
      .getByRole('button', { name: /阳台种番茄/ })
      .first()
      .click();
    await expect(page.locator('.tab-pane:not([hidden]) .qc-md-editor__content')).toBeVisible();
  };
  const about = async () => {
    // M2-3 on: 設定 is in the workspace menu at the sidebar's foot.
    const foot = nav(page).locator('.v2-sb__foot');
    if ((await foot.count()) > 0) {
      await foot.getByRole('button', { name: /^(工作區選單|工作区菜单|Workspace menu)$/ }).click();
      await page.getByRole('menuitem', { name: /^(設定|设置|Settings)/ }).click();
    } else {
      await nav(page)
        .getByRole('button', { name: /^(設定|设置|Settings)$/ })
        .click();
    }
    await page
      .getByRole('navigation', { name: /設定分類|设置分类|Settings/ })
      .getByRole('button', { name: /^(關於|关于|About)$/ })
      .click();
  };

  // 元件總覽 (M2-2 on): the gallery's sections at each width, checked by the
  // QC-159 layout checker as well as shot.
  const found: { shot: string; violations: LayoutViolation[] }[] = [];
  const gallery = async (tag: string) => {
    await about();
    const open = page.getByRole('button', {
      name: /^(開啟元件總覽|打开组件总览|Open components)$/,
    });
    if ((await open.count()) === 0) return;
    await open.click();
    const body = page.locator('.ui-sheet__body');
    await expect(body).toBeVisible();
    const height = await body.evaluate((n) => (n as unknown as El).scrollHeight);
    const view = await body.evaluate((n) => (n as unknown as El).clientHeight);
    for (let i = 0, top = 0; top < height; i += 1, top += view - 40) {
      await body.evaluate((n, y) => {
        (n as unknown as El).scrollTop = y;
      }, top);
      await settle(page);
      const name = `${tag}-gallery-${String(i + 1)}`;
      const violations = await checkLayout(page);
      found.push({ shot: name, violations });
      if (violations.length > 0)
        await shootViolations(page, violations, path.join(OUT, `${name}-violations.png`));
      await shoot(name);
    }
    await page.keyboard.press('Escape');
    await expect(body).toBeHidden();
  };

  for (const width of [760, 1024, 1280, 1440, 1728]) {
    await page.setViewportSize({ width, height: 900 });
    await library();
    await shoot(`${String(width)}-library`);
    await editor();
    await shoot(`${String(width)}-editor`);
    await about();
    await shoot(`${String(width)}-about`);
    await gallery(String(width));
  }

  // Sidebar closed (where it can be: below 900 it is the icon rail anyway).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press('Control+Meta+KeyS');
  await editor();
  await shoot('1440-editor-sidebar-closed');
  await page.keyboard.press('Control+Meta+KeyS');

  // Dark.
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const width of [760, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await editor();
    await shoot(`${String(width)}-editor-dark`);
    await about();
    await shoot(`${String(width)}-about-dark`);
    await gallery(`${String(width)}-dark`);
  }
  await page.emulateMedia({ colorScheme: 'light' });

  // The other two languages.
  for (const lang of ['en', 'zh-Hans'] as const) {
    await page.evaluate(`window.creatorhub.setLanguage('${lang}')`);
    for (const width of [760, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await library();
      await shoot(`${String(width)}-library-${lang}`);
      await editor();
      await shoot(`${String(width)}-editor-${lang}`);
      await gallery(`${String(width)}-${lang}`);
    }
  }
  await page.evaluate("window.creatorhub.setLanguage('zh-Hant')");
  writeFileSync(path.join(OUT, 'layout-check.json'), `${JSON.stringify(found, null, 2)}\n`);
  expect(shots.length).toBeGreaterThan(20);
});
