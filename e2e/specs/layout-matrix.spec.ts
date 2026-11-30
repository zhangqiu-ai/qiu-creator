import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { translate, type MessageKey } from '../../packages/i18n/src/index.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle, shootViolations, type LayoutViolation } from '../fixtures/layout.js';

/*
 * QC-159: the automatic layout check (DESIGN.md「自適應收合」「驗收」).
 * Every page, at 760／1024／1280／1440／1728 wide, with the left sidebar open
 * and closed (and, in the editors, the right sidebar on each tab and closed),
 * in 繁體中文, 简体中文 and English, filled with content that pushes the
 * layout: a very long title, 12 tags, a very long project and group name,
 * long file names and a long prompt name.
 *
 * A violation fails the test unless e2e/layout-exceptions.json lists it with
 * the task that fixes it. That list may only shrink: fix a page, then remove
 * its entries. QC_LAYOUT_REPORT=<dir> also writes every violation found
 * (exceptions included) as JSON with screenshots, for the first-round list.
 */

type Lang = 'zh-Hant' | 'zh-Hans' | 'en';
const LANGS: readonly Lang[] = ['zh-Hant', 'zh-Hans', 'en'];
const WIDTHS = [760, 1024, 1280, 1440, 1728] as const;
const HEIGHT = 900;
const CLIP = fileURLToPath(new URL('../fixtures/media/portrait-8s.webm', import.meta.url));

const LONG_TITLE =
  '我把十坪書房改成剪輯室之後的第一百八十天：光線、聲音、線材、椅子與那些沒人告訴你的取捨，一篇寫給想在家做影片的人的超長完整紀錄（含清單）';
const LONG_PROJECT = '2026 秋冬穿搭與通勤系列企劃：從東京、首爾到台北的街頭觀察與十二週實作紀錄';
const LONG_GROUP = '第一季：十二週的街頭觀察、拍攝清單與每週回顧（含幕後花絮與讀者問答）';
const TAGS = [
  '剪輯室',
  '居家工作室',
  '聲學處理',
  '燈光',
  '色溫',
  '桌面配置',
  '線材整理',
  '人體工學椅',
  '影片製作',
  '創作者日常',
  '半年心得',
  '器材清單',
];

interface Exception {
  page: string;
  key: string;
  task: string;
  note?: string;
}
const EXCEPTIONS: readonly Exception[] = (
  JSON.parse(
    readFileSync(fileURLToPath(new URL('../layout-exceptions.json', import.meta.url)), 'utf8'),
  ) as { exceptions: Exception[] }
).exceptions;

const t = (lang: Lang, key: MessageKey): string => translate(lang, key);
const exact = (name: string) => ({ name, exact: true });
const mainNav = (page: Page, lang: Lang): Locator =>
  page.getByRole('navigation', exact(t(lang, 'shell.mainNav')));
const controls = (page: Page, lang: Lang): Locator =>
  page.getByRole('group', exact(t(lang, 'shell.windowControls')));

/** Seed the content that pushes the layout. Returns the works' titles by kind. */
async function seed(desktop: Parameters<Parameters<typeof test>[2]>[0]['desktop']) {
  const c = desktop.backend.client;
  const project = await c.projects.create({ name: LONG_PROJECT, color: 3 });
  await c.projects.create({ name: '京都旅行', color: 2 });
  await c.projects.create({ name: 'One-person meals: a very long English project name', color: 5 });
  const group = await c.projects.createGroup(project.id, { name: LONG_GROUP, ordered: true });

  const images: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const res = await c.assets.upload({
      data: await pngBytes(
        800,
        1000,
        ['#9E4428', '#3E4A57', '#7A6A58', '#A86522', '#5E4130', '#93332A'][i] ?? '#888',
      ),
      filename: `京都紅葉季-嵐山竹林小徑與天龍寺庭園-清晨六點的光線-${String(i + 1).padStart(2, '0')}-final-export-v3.png`,
    });
    images.push(res.asset.id);
  }
  const clip = (
    await c.assets.upload({
      data: readFileSync(CLIP),
      filename: 'a-very-long-video-file-name-for-the-kitchen-session-take-07-final.webm',
    })
  ).asset;
  desktop.backend.db
    .prepare('UPDATE assets SET duration = 8, width = 360, height = 640 WHERE id = ?')
    .run(clip.id);

  const body = [
    `# ${LONG_TITLE}`,
    '',
    '今年三月，我把十坪的書房改成剪輯室。原本以為只是換張桌子、多買兩個螢幕，結果半年下來，改動最多的反而是光。',
    '',
    `![封面](asset:${images[0] ?? ''})`,
    '',
    '參考連結：https://example.com/a/very/long/url/without/any/spaces/that/should/never/push/the/page/sideways/at/all/2026/11/30',
    '',
    ...Array.from(
      { length: 12 },
      (_, i) => `## 第 ${String(i + 1)} 段\n\n白天的採光太強，螢幕上的顏色每個小時都在變。`,
    ),
  ].join('\n');
  const article = await c.works.create({
    title: LONG_TITLE,
    markdown: body,
    tags: TAGS,
    status: 'in_review',
    project_ids: [project.id],
    source: 'mac-app',
  });
  const imagePost = await c.works.create({
    title: `【貼圖】${LONG_TITLE}`,
    type: 'image',
    tags: TAGS,
    project_ids: [project.id],
    source: 'mac-app',
  });
  await c.works.patch(imagePost.id, {
    base_revision: imagePost.current_revision_id,
    images,
    cover: { asset_id: images[0] ?? '' },
    description: '這是一段很長的描述。'.repeat(20),
  });
  const video = await c.works.create({
    title: `【視頻】${LONG_TITLE}`,
    type: 'video',
    tags: TAGS,
    project_ids: [project.id],
    source: 'mac-app',
  });
  await c.works.patch(video.id, {
    base_revision: video.current_revision_id,
    video_asset_id: clip.id,
  });
  await c.projects.assignGroup(project.id, {
    group_id: group.id,
    work_ids: [article.id, imagePost.id],
  });
  for (let i = 0; i < 9; i += 1) {
    await c.works.create({
      title: `${String(i + 1)}. ${LONG_TITLE.slice(0, 20 + i * 8)}`,
      tags: TAGS.slice(0, 3 + i),
      project_ids: i % 2 === 0 ? [project.id] : [],
      source: 'mac-app',
    });
  }
  const trashed = await c.works.create({ title: `回收站裡的 ${LONG_TITLE}`, source: 'mac-app' });
  await c.works.trash(trashed.id, { base_revision: trashed.current_revision_id });
  await c.ai.prompts.create({
    name: '把整篇文章改寫成適合小紅書的口吻並保留所有段落標題與清單格式（超長名稱）',
    content: '請把下面的文字改寫：{選取}',
    scene: 'selection',
  });
  return {
    project: LONG_PROJECT,
    article: article.title,
    imagePost: imagePost.title,
    video: video.title,
  };
}

async function setLanguage(
  desktop: Parameters<Parameters<typeof test>[2]>[0]['desktop'],
  lang: Lang,
): Promise<Page> {
  if (lang === 'zh-Hant') return desktop.page;
  const file = path.join(desktop.profile, 'preferences.json');
  const prefs = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  await writeFile(file, `${JSON.stringify({ ...prefs, language: lang })}\n`);
  return (await desktop.relaunch()).page;
}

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
  if (tab === null) {
    const collapse = side.locator('.side__collapse');
    if (await collapse.isVisible()) await collapse.click();
    await expect(side.locator('.side__panel')).toBeHidden();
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

interface Found extends LayoutViolation {
  page: string;
  lang: Lang;
  width: number;
  variant: string;
  shot?: string;
}

/** Walk the widths and variants for the page as it is now; collect what breaks. */
async function sweep(
  page: Page,
  info: { page: string; lang: Lang; out: string },
  variants: readonly { name: string; apply: () => Promise<boolean> }[],
  found: Found[],
): Promise<void> {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: HEIGHT });
    for (const v of variants) {
      if (!(await v.apply())) continue;
      await settle(page);
      const list = await checkLayout(page);
      const fresh = list.filter((x) => !found.some((f) => f.page === info.page && f.key === x.key));
      let shot: string | undefined;
      if (fresh.length > 0 && process.env['QC_LAYOUT_REPORT']) {
        shot = path.join(info.out, `${info.page}-${info.lang}-${String(width)}-${v.name}.png`);
        await shootViolations(page, fresh, shot);
      }
      for (const x of list)
        found.push({ ...x, page: info.page, lang: info.lang, width, variant: v.name, shot });
    }
  }
}

/** Fail on what the exception list does not cover; write the report when asked. */
async function verdict(found: readonly Found[], name: string): Promise<void> {
  const dir = process.env['QC_LAYOUT_REPORT'];
  if (dir) await writeFile(path.join(dir, `${name}.json`), `${JSON.stringify(found, null, 2)}\n`);
  const allowed = (f: Found) => EXCEPTIONS.some((e) => e.page === f.page && e.key === f.key);
  const fresh = new Map<string, Found>();
  for (const f of found)
    if (!allowed(f) && !fresh.has(`${f.page} ${f.key}`)) fresh.set(`${f.page} ${f.key}`, f);
  const lines = [...fresh.values()].map(
    (f) => `${f.page} @${String(f.width)} ${f.variant} ${f.lang}: ${f.detail}\n    key: ${f.key}`,
  );
  expect(lines, '版面違規（不在 e2e/layout-exceptions.json）').toEqual([]);
}

const reportDir = (): string => process.env['QC_LAYOUT_REPORT'] ?? '';

for (const lang of LANGS) {
  test(`版面檢查：作品庫、素材、工具與設定頁（${lang}）`, async ({ desktop }) => {
    test.setTimeout(600_000);
    const titles = await seed(desktop);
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

    for (const p of pages) {
      await page.setViewportSize({ width: 1440, height: HEIGHT });
      await setLeft(page, lang, true);
      await p.open();
      await settle(page);
      await sweep(page, { page: p.name, lang, out }, leftOpenClosed, found);
    }
    await verdict(found, `pages-${lang}`);
  });

  test(`版面檢查：文章、貼圖、視頻編輯頁與右側邊欄（${lang}）`, async ({ desktop }) => {
    test.setTimeout(600_000);
    const titles = await seed(desktop);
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
          (await setLeft(page, lang, false)) && (await setRight(page, 'editorSide.preview', lang)),
      },
      {
        name: 'L開-R關',
        apply: async () => (await setLeft(page, lang, true)) && (await setRight(page, null, lang)),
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
    await verdict(found, `editors-${lang}`);
  });
}
