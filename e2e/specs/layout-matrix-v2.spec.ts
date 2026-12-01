import { expect, type Locator, type Page } from '@playwright/test';
import { translate, type MessageKey } from '../../packages/i18n/src/index.js';
import { test } from '../fixtures/desktop.js';
import { settle } from '../fixtures/layout.js';
import {
  HEIGHT,
  LANGS,
  SHELL,
  SHORT_SIZES,
  SIZES,
  reportDir,
  sweep,
  verdict,
  type Found,
  type Lang,
} from '../fixtures/layout-matrix.js';
import { seedStress, setLanguage } from '../fixtures/layout-stress.js';

/*
 * QC-161 M2-3: the automatic layout check for shell v2 (QC-159's matrix).
 * Every page, at 760／1024／1280／1440／1728 wide (900 high) and in the short
 * windows 1024×768 and 760×640, with the left sidebar at 208,
 * dragged to 180 and to 320, and folded to the 52 px rail (and, in the
 * editors, the right sidebar on each tab and closed),
 * in 繁體中文, 简体中文 and English, filled with content that pushes the
 * layout: a very long title, 12 tags, a very long project and group name,
 * long file names and a long prompt name.
 *
 * Shell v2 has no exception list: every violation fails. Run it with
 * QC_SHELL=v2 (the fixture hands it to the App); in the default (v1) run it
 * is skipped. v2's sidebar has no 匯入任務 or Prompt: they are reached from
 * 素材庫 and AI 工作台, and 回收站 and 設定 from the workspace menu.
 */

test.skip(SHELL !== 'v2', 'shell v2 layout matrix; run with QC_SHELL=v2');

/** v2 sidebar widths (apps/mac/src/renderer/shell-v2-prefs.ts): default, and the drag bounds. */
const SIDEBAR = 208;
const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 320;
/** Every width at 900 high, and the short windows of V-07. */
const V2_SIZES = [...SIZES, ...SHORT_SIZES];

const t = (lang: Lang, key: MessageKey): string => translate(lang, key);
const exact = (name: string) => ({ name, exact: true });
const mainNav = (page: Page, lang: Lang): Locator =>
  page.getByRole('navigation', exact(t(lang, 'shell.mainNav')));
const controls = (page: Page, lang: Lang): Locator =>
  page.getByRole('group', exact(t(lang, 'shell.windowControls')));

/**
 * Left sidebar open or a rail. Below the narrow width it is a rail by itself
 * and its button is disabled: then "open" is the same as closed (skipped).
 */
async function setLeft(page: Page, lang: Lang, open: boolean): Promise<boolean> {
  const expand = t(lang, 'shell.expandSidebar');
  const collapse = t(lang, 'shell.collapseSidebar');
  const button = controls(page, lang).getByRole('button', {
    name: new RegExp(`^(${expand}|${collapse})$`),
  });
  await expect(button).toBeVisible();
  // Right after a resize the frame may not have turned into (or out of) the rail yet.
  await settle(page);
  const label = (await button.getAttribute('aria-label')) ?? (await button.innerText());
  const isOpen = label === collapse;
  if (isOpen === open) return true;
  if (await button.isDisabled()) return !open;
  await button.click();
  const target = open ? collapse : expand;
  // A narrow window keeps the rail whatever the setting: then this variant cannot exist.
  const changed = await expect(button)
    .toHaveAccessibleName(target, { timeout: 1_500 })
    .then(() => true)
    .catch(() => false);
  if (!changed) {
    await button.click(); // put the remembered setting back
    return false;
  }
  return true;
}

/**
 * The v2 sidebar open at a given width (208 by default, dragged 180–320), by
 * dragging its handle. False where the sidebar can only be a rail (a narrow
 * window); a width it does not reach fails, so a broken drag is never skipped.
 */
async function setSidebar(page: Page, lang: Lang, width: number): Promise<boolean> {
  if (!(await setLeft(page, lang, true))) return false;
  const side = page.locator('.v2-frame__side');
  const now = async () => (await side.boundingBox())?.width ?? 0;
  await settle(page);
  if (Math.abs((await now()) - width) > 1) {
    const box = await page.locator('.v2-frame__handle').boundingBox();
    if (box === null) throw new Error('v2 sidebar handle is not on screen');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + width - (await now()), y, { steps: 5 });
    await page.mouse.up();
  }
  await expect
    .poll(async () => Math.abs((await now()) - width), { message: `sidebar ${String(width)}` })
    .toBeLessThanOrEqual(1);
  return true;
}

/** Right sidebar of the visible editor: a tab open, or collapsed. False when the tab does not exist here. */
async function setRight(page: Page, tab: MessageKey | null, lang: Lang): Promise<boolean> {
  const side = page.locator('.tab-pane:not([hidden]) section.side');
  await expect(side).toBeVisible();
  // Toggling the left sidebar in a narrow window may fold this one by itself: read it once still.
  await settle(page);
  if (tab === null) {
    const panel = side.locator('.side__panel');
    if (await panel.isVisible()) await side.locator('.side__collapse:visible').first().click();
    await expect(panel).toBeHidden();
    return true;
  }
  const name = new RegExp(`^${t(lang, tab)}`);
  const rail = side.locator('.side__rail').getByRole('button', { name });
  const tabEl = side.getByRole('tab', { name });
  if ((await rail.count()) === 0 && (await tabEl.count()) === 0) return false;
  if (!(await tabEl.isVisible())) await rail.click();
  await tabEl.click();
  await expect(tabEl).toHaveAttribute('aria-selected', 'true');
  return true;
}

for (const lang of LANGS) {
  test(`版面檢查 v2：作品庫、素材、工具與設定頁（${lang}）`, async ({ desktop }) => {
    test.setTimeout(600_000);
    const titles = await seedStress(desktop);
    const page = await setLanguage(desktop, lang);
    await page.reload();
    const out = reportDir();
    const found: Found[] = [];
    const leftOpenClosed = [
      { name: 'L開', apply: () => setSidebar(page, lang, SIDEBAR) },
      { name: 'L窄', apply: () => setSidebar(page, lang, SIDEBAR_MIN) },
      { name: 'L寬', apply: () => setSidebar(page, lang, SIDEBAR_MAX) },
      { name: 'L關', apply: () => setLeft(page, lang, false) },
    ];
    const nav = (key: MessageKey) =>
      mainNav(page, lang)
        .getByRole('button', { name: new RegExp(`^${t(lang, key)}`) })
        .first();
    /** The workspace menu at the sidebar's foot (回收站, 設定). */
    const workspace = () =>
      mainNav(page, lang)
        .locator('.v2-sb__foot')
        .getByRole('button', exact(t(lang, 'shellV2.workspaceMenu')))
        .click();

    const pages: { name: string; open: () => Promise<void> }[] = [
      { name: 'library-grid', open: () => nav('shell.navAllWorks').click() },
      {
        name: 'library-list',
        open: async () => {
          await nav('shell.navAllWorks').click();
          await page.getByRole('button', exact(t(lang, 'library.viewList'))).click();
        },
      },
      {
        name: 'project',
        open: async () => {
          await page.getByRole('button', exact(t(lang, 'library.viewGrid'))).click();
          await mainNav(page, lang)
            .getByRole('button', { name: new RegExp(titles.project.slice(0, 12)) })
            .first()
            .click();
        },
      },
      {
        name: 'trash',
        open: async () => {
          await workspace();
          await page
            .getByRole('menuitem', { name: new RegExp(`^${t(lang, 'shell.navTrash')}`) })
            .click();
        },
      },
      { name: 'assets', open: () => nav('shell.navAssets').click() },
      {
        name: 'imports',
        open: async () => {
          await nav('shell.navAssets').click();
          await page.getByRole('button', exact(t(lang, 'shellV2.openImports'))).click();
        },
      },
      { name: 'ai-workbench', open: () => nav('shell.navAi').click() },
      {
        name: 'prompts',
        open: async () => {
          await nav('shell.navAi').click();
          await page.getByRole('button', exact(t(lang, 'shellV2.openPrompts'))).click();
        },
      },
    ];
    const settingsCount = 9;
    for (let i = 0; i < settingsCount; i += 1)
      pages.push({
        name: `settings-${String(i + 1)}`,
        open: async () => {
          await workspace();
          await page
            .getByRole('menuitem', { name: new RegExp(`^${t(lang, 'shell.navSettings')}`) })
            .click();
          await page.locator('.set-nav__item').nth(i).click();
        },
      });

    for (const p of pages) {
      await page.setViewportSize({ width: 1440, height: HEIGHT });
      await setSidebar(page, lang, SIDEBAR);
      await p.open();
      await settle(page);
      await sweep(page, { page: p.name, lang, out }, leftOpenClosed, found, V2_SIZES);
    }
    await verdict(found, `v2-pages-${lang}`, 'v2');
  });

  test(`版面檢查 v2：文章、貼圖、視頻編輯頁與右側邊欄（${lang}）`, async ({ desktop }) => {
    test.setTimeout(600_000);
    const titles = await seedStress(desktop);
    const page = await setLanguage(desktop, lang);
    await page.reload();
    const out = reportDir();
    const found: Found[] = [];
    const tabs: MessageKey[] = [
      'editorSide.preview',
      'editorSide.ai',
      'editorSide.history',
      'editorSide.assets',
    ];
    const variants = [
      ...tabs.map((tab) => ({
        name: `L開-R${tab.split('.')[1] ?? ''}`,
        apply: async () =>
          (await setSidebar(page, lang, SIDEBAR)) && (await setRight(page, tab, lang)),
      })),
      {
        name: 'L寬-Rpreview',
        apply: async () =>
          (await setSidebar(page, lang, SIDEBAR_MAX)) &&
          (await setRight(page, 'editorSide.preview', lang)),
      },
      {
        name: 'L窄-Rpreview',
        apply: async () =>
          (await setSidebar(page, lang, SIDEBAR_MIN)) &&
          (await setRight(page, 'editorSide.preview', lang)),
      },
      {
        name: 'L關-Rpreview',
        apply: async () =>
          (await setLeft(page, lang, false)) && (await setRight(page, 'editorSide.preview', lang)),
      },
      {
        name: 'L開-R關',
        apply: async () =>
          (await setSidebar(page, lang, SIDEBAR)) && (await setRight(page, null, lang)),
      },
      {
        name: 'L關-R關',
        apply: async () => (await setLeft(page, lang, false)) && (await setRight(page, null, lang)),
      },
    ];
    for (const [name, title] of [
      ['editor-article', titles.article],
      ['editor-image', titles.imagePost],
      ['editor-video', titles.video],
    ] as const) {
      await page.setViewportSize({ width: 1440, height: HEIGHT });
      await setSidebar(page, lang, SIDEBAR);
      await mainNav(page, lang)
        .getByRole('button', { name: new RegExp(`^${t(lang, 'shell.navAllWorks')}`) })
        .first()
        .click();
      await page
        .locator('.card-grid .wcard')
        .filter({ has: page.getByText(title, { exact: true }) })
        .first()
        .click();
      await settle(page);
      await sweep(page, { page: name, lang, out }, variants, found, V2_SIZES);
    }
    await verdict(found, `v2-editors-${lang}`, 'v2');
  });
}
