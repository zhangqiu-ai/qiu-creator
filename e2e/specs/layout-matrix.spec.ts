import { expect, type Locator, type Page } from '@playwright/test';
import { translate, type MessageKey } from '../../packages/i18n/src/index.js';
import { test } from '../fixtures/desktop.js';
import { settle } from '../fixtures/layout.js';
import {
  HEIGHT,
  LANGS,
  SHELL,
  reportDir,
  sweep,
  verdict,
  type Found,
  type Lang,
} from '../fixtures/layout-matrix.js';
import { seedStress, setLanguage } from '../fixtures/layout-stress.js';

/*
 * QC-159: the automatic layout check (DESIGN.md「自適應收合」「驗收」).
 * Every page, at 760／1024／1280／1440／1728 wide, with the left sidebar open
 * and closed (and, in the editors, the right sidebar on each tab and closed),
 * in 繁體中文, 简体中文 and English, filled with content that pushes the
 * layout: a very long title, 12 tags, a very long project and group name,
 * long file names and a long prompt name.
 *
 * This file drives shell v1 (the shipped one); a violation fails unless
 * e2e/layout-exceptions-v1.json lists it (see fixtures/layout-matrix.ts).
 * The stress content is fixtures/layout-stress.ts, shared with shell v2.
 *
 * The pages come in three groups and the editors one by one, a test each,
 * so the matrix spreads over the workers (QC-126); a group walks its pages
 * in the order they had in one test.
 */

test.skip(SHELL !== 'v1', 'shell v1 layout matrix; shell v2 has its own');

/** One test per group of pages (walked in this order) and per editor. */
const PAGE_GROUPS: Record<string, readonly string[]> = {
  library: ['library-grid', 'library-list', 'project', 'trash'],
  tools: ['assets', 'imports', 'ai-workbench', 'prompts'],
  settings: Array.from({ length: 9 }, (_, i) => `settings-${String(i + 1)}`),
};
const EDITORS = ['editor-article', 'editor-image', 'editor-video'] as const;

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
  for (const [group, names] of Object.entries(PAGE_GROUPS))
    test(`版面檢查 v1：${group} 頁（${lang}）`, async ({ desktop }) => {
      test.setTimeout(600_000);
      const titles = await seedStress(desktop);
      const page = await setLanguage(desktop, lang);
      await page.reload();
      const out = reportDir();
      const found: Found[] = [];
      const leftOpenClosed = [
        { name: 'L開', apply: () => setLeft(page, lang, true) },
        { name: 'L關', apply: () => setLeft(page, lang, false) },
      ];
      const nav = (key: MessageKey) =>
        mainNav(page, lang)
          .getByRole('button', { name: new RegExp(`^${t(lang, key)}`) })
          .first();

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
          open: () =>
            mainNav(page, lang)
              .locator('.sb__foot')
              .getByRole('button', { name: new RegExp(`^${t(lang, 'shell.navTrash')}`) })
              .click(),
        },
        { name: 'assets', open: () => nav('shell.navAssets').click() },
        { name: 'imports', open: () => nav('shell.navImports').click() },
        { name: 'ai-workbench', open: () => nav('shell.navAi').click() },
        { name: 'prompts', open: () => nav('shell.navPrompts').click() },
      ];
      const settingsCount = 9;
      for (let i = 0; i < settingsCount; i += 1)
        pages.push({
          name: `settings-${String(i + 1)}`,
          open: async () => {
            await mainNav(page, lang)
              .locator('.sb__foot')
              .getByRole('button', { name: new RegExp(`^${t(lang, 'shell.navSettings')}`) })
              .click();
            await page.locator('.set-nav__item').nth(i).click();
          },
        });

      const mine = names.map((name) => pages.find((p) => p.name === name));
      for (const p of mine) {
        if (p === undefined) throw new Error(`no page in group ${group}`);
        await page.setViewportSize({ width: 1440, height: HEIGHT });
        await setLeft(page, lang, true);
        await p.open();
        await settle(page);
        await sweep(page, { page: p.name, lang, out }, leftOpenClosed, found);
      }
      await verdict(found, `v1-pages-${group}-${lang}`, 'v1');
    });

  for (const editor of EDITORS)
    test(`版面檢查 v1：${editor} 與右側邊欄（${lang}）`, async ({ desktop }) => {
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
          apply: async () => (await setLeft(page, lang, true)) && (await setRight(page, tab, lang)),
        })),
        {
          name: 'L關-Rpreview',
          apply: async () =>
            (await setLeft(page, lang, false)) &&
            (await setRight(page, 'editorSide.preview', lang)),
        },
        {
          name: 'L開-R關',
          apply: async () =>
            (await setLeft(page, lang, true)) && (await setRight(page, null, lang)),
        },
        {
          name: 'L關-R關',
          apply: async () =>
            (await setLeft(page, lang, false)) && (await setRight(page, null, lang)),
        },
      ];
      const title = {
        'editor-article': titles.article,
        'editor-image': titles.imagePost,
        'editor-video': titles.video,
      }[editor];
      await page.setViewportSize({ width: 1440, height: HEIGHT });
      await setLeft(page, lang, true);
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
      await sweep(page, { page: editor, lang, out }, variants, found);
      await verdict(found, `v1-${editor}-${lang}`, 'v1');
    });
}
