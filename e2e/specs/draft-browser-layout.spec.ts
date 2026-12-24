import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { translate, type MessageKey } from '../../packages/i18n/src/index.js';
import { drawnPng } from '../../services/mac-server/test/fixtures.js';
import { test, type Desktop } from '../fixtures/desktop.js';
import { checkLayout, settle } from '../fixtures/layout.js';
import { LANGS, SIZES, type Lang } from '../fixtures/layout-matrix.js';
import { LONG_PROJECT, LONG_TITLE, setLanguage, TAGS } from '../fixtures/layout-stress.js';
import { switchToV2 } from '../fixtures/shell.js';

const shots = process.env['QC_M4_LAYOUT_SHOTS'];
const prototype = new URL('../../docs/design/prototype/html/m4/', import.meta.url);

async function inspect(page: Page, label: string) {
  await page.mouse.move(1, 1);
  await settle(page);
  const violations = await checkLayout(page);
  if (shots && process.env['QC_E2E_MOTION'] !== 'on' && process.env['QC_E2E_LANE'] !== 'v1') {
    await mkdir(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, label + '.png'), scale: 'css' });
  }
  expect
    .soft(
      violations.map((v) => [v.key, v.detail]),
      label,
    )
    .toEqual([]);
}

async function start(desktop: Desktop, lang: Lang, title: string, rail: boolean) {
  const page = await setLanguage(desktop, lang);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await switchToV2(page);
  const exact = (key: MessageKey) => ({ name: translate(lang, key), exact: true });
  const nav = page.getByRole('navigation', exact('shell.mainNav'));
  await nav
    .getByRole('button', { name: new RegExp('^' + translate(lang, 'shell.navAllWorks')) })
    .first()
    .click();
  await page.getByText(title, { exact: true }).first().click();
  const show = page.getByRole('button', exact('draftBrowser.open'));
  const panel = page.getByRole('complementary', exact('draftBrowser.panel'));
  await expect(show).toBeVisible();
  if (rail) {
    const controls = page.getByRole('group', exact('shell.windowControls'));
    await controls.getByRole('button', exact('shell.collapseSidebar')).click();
    await expect(controls.getByRole('button', exact('shell.expandSidebar'))).toBeEnabled();
  }
  const open = async () => {
    await show.click();
    await expect(
      panel.getByLabel(translate(lang, 'draftBrowser.search'), { exact: true }),
    ).toBeVisible();
    for (const key of ['wechat_mp', 'xiaohongshu', 'close'] as const)
      await expect(panel.getByRole('button', exact(`draftBrowser.${key}`))).toBeInViewport({
        ratio: 0.99,
      });
  };
  const close = async () => {
    await panel.getByRole('button', exact('draftBrowser.close')).click();
    await expect(panel).toBeHidden();
    await expect(show).toBeInViewport({ ratio: 0.99 });
  };
  return { page, open, close };
}

test('瀏覽器首頁 · 原型示例與展寬後恢復', async ({ desktop }) => {
  const c = desktop.backend.client;
  const project = await c.projects.create({ name: '陽台種菜', color: 3 });
  await c.projects.create({ name: '京都旅行', color: 2 });
  await c.projects.create({ name: '廚房實驗', color: 5 });
  const title = '陽台上的第一碗小番茄';
  const work = await c.works.create({
    title,
    type: 'image',
    tags: ['陽台種菜', '番茄', '收成日記'],
    project_ids: [project.id],
    source: 'mac-app',
  });
  const images: string[] = [];
  for (const name of [
    '../tools/seed-media/tomato.jpg',
    'sprout.svg',
    'basket.svg',
    '../tools/seed-media/jar.jpg',
  ]) {
    const file = await readFile(new URL(name, prototype));
    const svg = name.endsWith('.svg');
    const data = svg ? await drawnPng(file.toString()) : file;
    images.push(
      (await c.assets.upload({ data, filename: path.basename(name).replace('.svg', '.png') })).asset
        .id,
    );
  }
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    images,
    description: '三月埋下的種子，今天終於紅了。\n早上七點摘下第一碗，留了兩顆，等晚點拌進沙拉。',
  });
  const { page, open, close } = await start(desktop, 'zh-Hant', title, false);
  await open();
  const panel = page.getByRole('complementary', { name: '瀏覽器側欄' });
  await inspect(page, 'ready-1440');
  await panel.getByRole('button', { name: '展寬瀏覽器' }).click();
  await inspect(page, 'wide-1440');
  await panel.getByRole('button', { name: '恢復大小' }).click();
  await close();
});

for (const lang of LANGS)
  for (const rail of [true, false]) {
    const left = rail ? 'rail' : 'expanded';
    test(`瀏覽器首頁 · 五種寬度與深淺色 · ${lang} · ${left}`, async ({ desktop }) => {
      const c = desktop.backend.client;
      const project = await c.projects.create({ name: LONG_PROJECT, color: 3 });
      await c.works.create({
        title: LONG_TITLE,
        markdown: '第一段。\n\n第二段。',
        tags: TAGS,
        project_ids: [project.id],
        source: 'mac-app',
      });
      const { page, open, close } = await start(desktop, lang, LONG_TITLE, rail);
      for (const { width, height } of SIZES) {
        await page.setViewportSize({ width, height });
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme });
          const label = `${lang}-${left}-${width}-${colorScheme}`;
          await inspect(page, label + '-closed');
          await open();
          await inspect(page, label + '-open');
          await close();
        }
      }
    });
  }
