import { createClient } from '../../packages/api-client/src/index.js';
import { expect, type Locator, type Page } from '@playwright/test';
import { translate, type MessageKey } from '../../packages/i18n/src/index.js';
import { test, type Desktop } from '../fixtures/desktop.js';
import { settle } from '../fixtures/layout.js';
import {
  HEIGHT,
  LANGS,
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
 * editors, each mode with its inspectors open or closed),
 * in 繁體中文, 简体中文 and English, filled with content that pushes the
 * layout: a very long title, 12 tags, a very long project and group name,
 * long file names and a long prompt name.
 *
 * Shell v2 has no exception list: every violation fails. Each test starts
 * v2 itself from cold (the saved switch, as 設定 › 關於 does), so the matrix
 * runs in the v1 lanes beside shell v1's specs (QC-126), the packaged app
 * included (QC-161 M7). v2's sidebar has no 匯入任務 or Prompt: they are reached from
 * 素材庫 and AI 工作台, 回收站 from 作品 and 設定 from the sidebar's foot (QC-180).
 *
 * The pages come in three groups and the editors one by one, a test each,
 * so the matrix spreads over the workers (QC-126); a group walks its pages
 * in the order they had in one test.
 */

/** One test per group of pages (walked in this order) and per editor. */
const PAGE_GROUPS: Record<string, readonly string[]> = {
  library: ['library-grid', 'library-list', 'project', 'trash'],
  tools: ['assets', 'imports', 'ai-workbench', 'prompts', 'proposals'],
  settings: Array.from({ length: 9 }, (_, i) => `settings-${String(i + 1)}`),
};
const EDITORS = ['editor-article', 'editor-image', 'editor-video'] as const;

/** The app in `lang`, started cold in shell v2. */
async function startV2(desktop: Desktop, lang: Lang): Promise<Page> {
  const page = await setLanguage(desktop, lang, 'v2');
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
  return page;
}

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

/**
 * QC-161 M6 batch 3: a waiting Agent proposal with a long agent name and note,
 * so Agent 提案 is checked with something in it.
 */
async function stressProposal(
  desktop: Parameters<typeof seedStress>[0],
  title: string,
): Promise<void> {
  const { backend } = desktop;
  const agent = createClient({
    baseUrl: backend.baseUrl,
    token: backend.tokens.create({
      name: '一個名字很長的寫作助手（負責京都系列的路線與交通查核）',
      scopes: ['read', 'propose'],
    }).secret,
  });
  const work = (await agent.works.list({ limit: 50 })).items.find((w) => w.title === title);
  if (work === undefined) throw new Error('no stress work');
  const full = await agent.works.get(work.id);
  await agent.proposals.create(
    full.id,
    {
      base_revision: full.current_revision_id,
      markdown: `${full.markdown}\n\n补一段：渡月桥的傍晚，从岚山站走到中之岛公园大约十二分钟。`,
      note: '补上第三天傍晚的路线，顺便把渡月桥、竹林小径和常寂光寺的开放时间与门票价格都查清楚',
    },
    { idempotencyKey: 'layout-matrix-v2-proposal' },
  );
}

type Mode = 'create' | 'adapt' | 'publish';
type Inspector = 'ai' | 'history' | 'assets' | 'props' | 'glance';

/**
 * QC-161 M2-4: put the visible work in a mode with ⌥⌘1–3 (the mode bar's switch follows).
 * QC-197: the key opens the stage fan for 900 ms (a timer, not an animation settle() can see):
 * the page is checked once the fan has opened and closed again.
 */
async function setMode(page: Page, mode: Mode): Promise<boolean> {
  const n = mode === 'create' ? 1 : mode === 'adapt' ? 2 : 3;
  const sw = page.locator('.tab-pane:not([hidden]) .v2-stage-sw');
  await page.keyboard.press(`Alt+Meta+Digit${String(n)}`);
  await expect(page.locator('.tab-pane:not([hidden])')).toHaveAttribute('data-mode', mode);
  await expect(sw).toHaveAttribute('data-open', '');
  await expect(sw).not.toHaveAttribute('data-open', '');
  await settle(page);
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

/**
 * QC-161 M2-4 (qc-test review): in 適配 and 發布 every column the mode lays
 * out is there, wider than nothing and not empty. QC-215: the work area is the stage alone
 * (適配's form, 發布's preview), whatever the width; the original and the check are not columns.
 */
async function expectColumns(page: Page, mode: 'adapt' | 'publish'): Promise<void> {
  const pane = page.locator('.tab-pane:not([hidden])');
  // QC-215: the work area is the stage alone (the form, or the preview); the inspector is the other column.
  const columns = ['.v2-stage'];
  for (const sel of columns) {
    const col = pane.locator(`> ${sel}`);
    await expect(col, `${mode} ${sel}`).toBeVisible();
    expect((await col.boundingBox())?.width ?? 0, `${mode} ${sel} width`).toBeGreaterThan(0);
    expect((await col.innerText()).trim(), `${mode} ${sel} content`).not.toBe('');
  }
}

/**
 * An inspector open (or none): QC-191's one 側邊欄 toggle in the mode bar, then the tab in the
 * sidebar's head (found by its id, whatever the language). False when this editor has no such one.
 */
async function setInspector(page: Page, which: Inspector | null): Promise<boolean> {
  const pane = page.locator('.tab-pane:not([hidden])');
  const toggle = page.locator('.v2-top__end .v2-modebar__side');
  await expect(toggle).toBeVisible();
  if (which === null) {
    if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await settle(page);
    return true;
  }
  const tab = pane.locator(`section.side .side__tab[id$="-${which}"]`);
  if ((await tab.count()) === 0) return false;
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await settle(page);
  return true;
}

for (const lang of LANGS) {
  for (const [group, names] of Object.entries(PAGE_GROUPS))
    test(`版面檢查 v2：${group} 頁（${lang}）`, async ({ desktop }) => {
      test.setTimeout(600_000);
      const titles = await seedStress(desktop);
      await manyProjects(desktop);
      if (group === 'tools') await stressProposal(desktop, titles.article);
      const page = await startV2(desktop, lang);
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
      /** QC-180: 設定 is the button at the sidebar's foot. */
      const settings = () =>
        mainNav(page, lang)
          .locator('.v2-sb__foot')
          .getByRole('button', exact(t(lang, 'shell.navSettings')))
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
          // QC-180: 回收站 is the last row of 作品.
          open: () => nav('shell.navTrash').click(),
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
        { name: 'proposals', open: () => nav('agents.nav').click() },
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
            await settings();
            await page.locator('.set-nav__item').nth(i).click();
          },
        });

      const mine = names.map((name) => pages.find((p) => p.name === name));
      for (const p of mine) {
        if (p === undefined) throw new Error(`no page in group ${group}`);
        await page.setViewportSize({ width: 1440, height: HEIGHT });
        await setSidebar(page, lang, SIDEBAR);
        await p.open();
        await settle(page);
        await sweep(page, { page: p.name, lang, out }, leftOpenClosed, found, V2_SIZES);
      }
      await verdict(found, `v2-pages-${group}-${lang}`, 'v2');
    });

  for (const editor of EDITORS)
    test(`版面檢查 v2：${editor} 與右側邊欄（${lang}）`, async ({ desktop }) => {
      test.setTimeout(600_000);
      const titles = await seedStress(desktop);
      await manyProjects(desktop);
      const page = await startV2(desktop, lang);
      await page.reload();
      const out = reportDir();
      const found: Found[] = [];
      const inspectors: Inspector[] = ['ai', 'history', 'assets', 'props', 'glance'];
      const variants = [
        ...inspectors.map((which) => ({
          name: `L開-創作-R${which}`,
          apply: async () =>
            (await setSidebar(page, lang, SIDEBAR)) &&
            (await setMode(page, 'create')) &&
            (await setInspector(page, which)),
        })),
        {
          name: 'L窄-創作-Rai',
          apply: async () =>
            (await setSidebar(page, lang, SIDEBAR_MIN)) &&
            (await setMode(page, 'create')) &&
            (await setInspector(page, 'ai')),
        },
        {
          name: 'L寬-創作-Rai',
          apply: async () =>
            (await setSidebar(page, lang, SIDEBAR_MAX)) &&
            (await setMode(page, 'create')) &&
            (await setInspector(page, 'ai')),
        },
        {
          name: 'L開-創作-R關',
          apply: async () =>
            (await setSidebar(page, lang, SIDEBAR)) &&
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
            apply: async () => {
              if (!(await setSidebar(page, lang, SIDEBAR))) return false;
              await setMode(page, mode);
              await setInspector(page, null);
              await expectColumns(page, mode);
              return true;
            },
          },
          {
            name: `L開-${mode}-Rai`,
            apply: async () => {
              if (!(await setSidebar(page, lang, SIDEBAR))) return false;
              await setMode(page, mode);
              if (!(await setInspector(page, 'ai'))) return false;
              await expectColumns(page, mode);
              return true;
            },
          },
          {
            name: `L關-${mode}-Rglance`,
            apply: async () => {
              if (!(await setLeft(page, lang, false))) return false;
              await setMode(page, mode);
              await setInspector(page, 'glance');
              await expectColumns(page, mode);
              return true;
            },
          },
        ]),
      ];
      const title = {
        'editor-article': titles.article,
        'editor-image': titles.imagePost,
        'editor-video': titles.video,
      }[editor];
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
      await sweep(page, { page: editor, lang, out }, variants, found, V2_SIZES);
      await verdict(found, `v2-${editor}-${lang}`, 'v2');
    });
}
