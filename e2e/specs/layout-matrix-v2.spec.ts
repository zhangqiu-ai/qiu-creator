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
 * QC-161 M2-3: the automatic layout check for shell v2 (QC-159's matrix).
 * Every page, at 760／1024／1280／1440／1728 wide, with the left sidebar open
 * and closed (and, in the editors, each mode with its inspectors open or closed),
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

/**
 * QC-161 M2-4: two dozen more projects (v2 only, so v1's matrix keeps its
 * data): the sidebar's project list scrolls on its own and the rail shows one
 * 「項目」 button, so 工具 stays in sight however many there are.
 */
async function manyProjects(desktop: Parameters<typeof seedStress>[0]): Promise<void> {
  for (let i = 0; i < 22; i += 1)
    await desktop.backend.client.projects.create({
      name: `壓力項目 ${String(i + 1).padStart(2, '0')}：一個名字很長的項目用來撐開側欄`,
      color: i % 8,
    });
}

type Mode = 'create' | 'adapt' | 'publish';
type Inspector = 'ai' | 'history' | 'assets' | 'props' | 'glance';

/** QC-161 M2-4: put the visible work in a mode with ⌥⌘1–3 (the mode bar's switch follows). */
async function setMode(page: Page, mode: Mode): Promise<boolean> {
  const n = mode === 'create' ? 1 : mode === 'adapt' ? 2 : 3;
  await page.keyboard.press(`Alt+Meta+Digit${String(n)}`);
  await expect(page.locator('.tab-pane:not([hidden])')).toHaveAttribute('data-mode', mode);
  await settle(page);
  return true;
}

/** An inspector open (or none), from the mode bar. False when this editor has no such one. */
async function setInspector(page: Page, which: Inspector | null): Promise<boolean> {
  const bar = page.locator('.tab-pane:not([hidden]) .v2-modebar');
  await expect(bar).toBeVisible();
  const open = bar.locator('[data-inspector][aria-pressed="true"]');
  if (which === null) {
    if ((await open.count()) > 0) await open.first().click();
    await expect(open).toHaveCount(0);
    await settle(page);
    return true;
  }
  const button = bar.locator(`[data-inspector="${which}"]`);
  if ((await button.count()) === 0) return false;
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await settle(page);
  return true;
}

for (const lang of LANGS) {
  test(`版面檢查 v2：作品庫、素材、工具與設定頁（${lang}）`, async ({ desktop }) => {
    test.setTimeout(600_000);
    const titles = await seedStress(desktop);
    await manyProjects(desktop);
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
      await setLeft(page, lang, true);
      await p.open();
      await settle(page);
      await sweep(page, { page: p.name, lang, out }, leftOpenClosed, found);
    }
    await verdict(found, `v2-pages-${lang}`, 'v2');
  });

  test(`版面檢查 v2：文章、貼圖、視頻編輯頁與右側邊欄（${lang}）`, async ({ desktop }) => {
    test.setTimeout(600_000);
    const titles = await seedStress(desktop);
    await manyProjects(desktop);
    const page = await setLanguage(desktop, lang);
    await page.reload();
    const out = reportDir();
    const found: Found[] = [];
    const inspectors: Inspector[] = ['ai', 'history', 'assets', 'props', 'glance'];
    const variants = [
      ...inspectors.map((which) => ({
        name: `L開-創作-R${which}`,
        apply: async () =>
          (await setLeft(page, lang, true)) &&
          (await setMode(page, 'create')) &&
          (await setInspector(page, which)),
      })),
      {
        name: 'L開-創作-R關',
        apply: async () =>
          (await setLeft(page, lang, true)) &&
          (await setMode(page, 'create')) &&
          (await setInspector(page, null)),
      },
      {
        name: 'L關-創作-Rai',
        apply: async () =>
          (await setLeft(page, lang, false)) &&
          (await setMode(page, 'create')) &&
          (await setInspector(page, 'ai')),
      },
      ...(['adapt', 'publish'] as const).flatMap((mode) => [
        {
          name: `L開-${mode}`,
          apply: async () =>
            (await setLeft(page, lang, true)) &&
            (await setMode(page, mode)) &&
            (await setInspector(page, null)),
        },
        {
          name: `L關-${mode}-Rglance`,
          apply: async () =>
            (await setLeft(page, lang, false)) &&
            (await setMode(page, mode)) &&
            (await setInspector(page, 'glance')),
        },
      ]),
    ];
    for (const [name, title] of [
      ['editor-article', titles.article],
      ['editor-image', titles.imagePost],
      ['editor-video', titles.video],
    ] as const) {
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
      await sweep(page, { page: name, lang, out }, variants, found);
    }
    await verdict(found, `v2-editors-${lang}`, 'v2');
  });
}
