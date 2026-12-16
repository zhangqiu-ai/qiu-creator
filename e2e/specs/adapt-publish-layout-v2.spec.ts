import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-215: 適配 and 發布 are two columns, the workspace and the inspector (v2).
 * 適配 is the platform's 發布資料 as a form (label left, field right) under a strip of field
 * tools; the original is a read-only reference opened from 查看原稿. 發布 is the preview alone: the
 * check is a chip in its toolbar that opens a popover, and 「N 項阻塞」 stays beside the
 * delivery button. The status bar names no platform in any stage. With the inspector open the
 * columns do not overlap (1280 and 1440 wide).
 * QC215_SHOTS=<dir> saves the matrix (1280 and 1440, light and dark) for the side-by-side.
 */

const BODY = [
  '今年春天，我在六平米的阳台上种了四棵番茄。最开始只是想试试，没想到一个夏天收了二十斤。',
  '这篇把选种、育苗、搭架和授粉的过程整理出来，每一步我都踩过坑。先说结论：光照比肥料重要，搭架要趁早。',
].join('\n\n');

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const stage = (page: Page): Locator => pane(page).locator('.v2-stage');
const platforms = (page: Page): Locator =>
  pane(page).locator('.v2-platbar').getByRole('tablist', { name: '平台' });
const tools = (page: Page): Locator => stage(page).getByRole('toolbar', { name: '平台欄位工具' });
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });
const modebar = (page: Page): Locator => pane(page).locator('.v2-modebar');
const inspector = (page: Page): Locator => pane(page).locator('.side');

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC215_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

test('v2 適配與發布兩欄：發布資料表單、查看原稿、欄位工具；預覽與檢查彈出層；側欄不蓋欄位（QC-215）', async ({
  desktop,
}) => {
  test.setTimeout(240_000);
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const picture = (
    await c.assets.upload({ data: await pngBytes(1336, 600, '#B5442E'), filename: 'tomato.png' })
  ).asset;
  const work = await c.works.create({
    title: '阳台种番茄的第一个夏天',
    markdown: BODY,
    source: 'mac-app',
    tags: ['阳台种菜', '番茄'],
  });
  const { src } = await c.works.attachMedia(work.id, picture.id);
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: `${BODY}\n\n![番茄](${src})\n`,
  });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
  await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();

  await test.step('適配：表單在中央，原稿收起；欄位工具跟著聚焦的欄位', async () => {
    await page.keyboard.press('Alt+Meta+Digit2');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(stage(page).getByRole('heading', { name: '發布資料' })).toBeVisible();
    await expect(pane(page).locator('main')).toBeHidden();
    // The form fills the work: the stage starts at the left edge, the original is not a column.
    await expect
      .poll(async () => {
        const box = await stage(page).boundingBox();
        const area = await modebar(page).boundingBox();
        return box === null || area === null ? null : box.x - area.x;
      })
      .toBe(0);
    await expect(stage(page).getByRole('region', { name: '標題', exact: true })).toBeVisible();
    await expect(stage(page).locator('.pd-bodyrow')).toContainText('跟隨原稿');
    await stage(page).getByRole('textbox', { name: '標題' }).click();
    await expect(tools(page)).toContainText('標題');
    await expect(tools(page).getByRole('combobox', { name: '標題來源' })).toBeVisible();
    await stage(page).getByRole('textbox', { name: '輸入標籤' }).click();
    await expect(tools(page)).toContainText('標籤');
    await expect(tools(page).getByRole('button', { name: '同步到其他平台' })).toBeVisible();
    await shot(page, 'adapt-1440-light');
  });

  await test.step('封面來源切換：選中分頁有明確高亮底色與字重（QC-226）', async () => {
    const cover = stage(page).getByRole('region', { name: '封面', exact: true });
    const sourceTabs = cover.getByRole('tablist', { name: '封面來源' });
    const bodyTab = sourceTabs.getByRole('tab', { name: '正文圖片' });
    const aiTab = sourceTabs.getByRole('tab', { name: 'AI 生成' });
    await expect(sourceTabs.getByRole('tab')).toHaveCount(4);
    await expect(bodyTab).toHaveAttribute('aria-selected', 'true');
    await expect(aiTab).toHaveAttribute('aria-selected', 'false');

    const tabStyle = (loc: Locator) =>
      loc.evaluate((el) => {
        const w = globalThis as unknown as {
          getComputedStyle: (e: unknown) => { backgroundColor: string; fontWeight: string };
        };
        const s = w.getComputedStyle(el);
        return { bg: s.backgroundColor, weight: Number(s.fontWeight) };
      });

    await expect
      .poll(async () => {
        const active = await tabStyle(bodyTab);
        const inactive = await tabStyle(aiTab);
        return (
          active.bg !== 'rgba(0, 0, 0, 0)' &&
          active.bg !== inactive.bg &&
          active.weight >= 600 &&
          inactive.weight < 600
        );
      })
      .toBe(true);

    await aiTab.click();
    await expect(aiTab).toHaveAttribute('aria-selected', 'true');
    await expect(bodyTab).toHaveAttribute('aria-selected', 'false');
    await expect
      .poll(async () => {
        const active = await tabStyle(aiTab);
        const inactive = await tabStyle(bodyTab);
        return (
          active.bg !== 'rgba(0, 0, 0, 0)' &&
          active.bg !== inactive.bg &&
          active.weight >= 600 &&
          inactive.weight < 600
        );
      })
      .toBe(true);

    await bodyTab.click();
    await expect(bodyTab).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('查看原稿：唯讀的原稿參考蓋在表單右緣，收起回到表單', async () => {
    await stage(page).getByRole('button', { name: '查看原稿' }).click();
    await expect(pane(page).locator('main')).toBeVisible();
    await expect(pane(page).locator('.qc-md-editor__content')).toHaveAttribute(
      'contenteditable',
      'false',
    );
    await shot(page, 'adapt-ref-1440-light');
    await pane(page)
      .getByRole('group', { name: '原稿參考 · 唯讀' })
      .getByRole('button', { name: '收起原稿' })
      .click();
    await expect(pane(page).locator('main')).toBeHidden();
  });

  await test.step('側欄打開：兩欄不重疊（1440 與 1280 寬）', async () => {
    await page.getByRole('button', { name: '側邊欄' }).click();
    await expect(inspector(page)).toBeVisible();
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(async () => {
          const s = await stage(page).boundingBox();
          const i = await inspector(page).boundingBox();
          return s === null || i === null ? null : Math.round(s.x + s.width) <= Math.round(i.x);
        })
        .toBe(true);
      await shot(page, `adapt-${String(width)}-side`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('發布：只有預覽；檢查是工具列上的晶片，打開側邊欄的清單', async () => {
    await page.keyboard.press('Alt+Meta+Digit3');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
    await expect(pane(page).locator('.v2-glance--checklist')).toHaveCount(0);
    await expect(pane(page).locator('main')).toBeHidden();
    const chip = stage(page).getByRole('button', { name: '打開發布檢查' });
    await expect(chip).toContainText(/還差 \d 項/);
    await platforms(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
    await expect(chip).toHaveAttribute('data-tone', 'block');
    // QC-223: no redundant blocker pill in the top mode bar; WeChat draft card sits beside the phone.
    await expect(modebar(page).getByRole('button', { name: /還差/ })).toHaveCount(0);
    await expect(stage(page).locator('.v2-wx-card')).toBeVisible();
    await shot(page, 'publish-wx-blocked-1440-light');
    await chip.click();
    const chk = inspector(page).getByRole('region', { name: '發布檢查' });
    await expect(chk).toBeVisible();
    await expect(chk).toContainText('公眾號發布檢查');
    await expect(chk).toContainText('連接帳號');
    await shot(page, 'publish-wx-check-1440-light');
    // No platform mark in the status bar, in any stage.
    for (const name of ['小紅書', '公眾號', '抖音', '視頻號'])
      await expect(status(page)).not.toContainText(name);
    await expect(status(page).locator('[data-platform-icon]')).toHaveCount(0);
    await platforms(page)
      .getByRole('tab', { name: /小紅書/ })
      .click();
    await expect(stage(page).locator('.v2-wx-card')).toHaveCount(0);
    await shot(page, 'publish-1440-light');
  });

  for (const scheme of ['dark', 'light'] as const) {
    for (const width of [1440, 1280]) {
      await test.step(`影像：${scheme} ${String(width)}`, async () => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
        await page.keyboard.press('Alt+Meta+Digit2');
        await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
        await shot(page, `adapt-${String(width)}-${scheme}`);
        await page.keyboard.press('Alt+Meta+Digit3');
        await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
        await shot(page, `publish-${String(width)}-${scheme}`);
      });
    }
  }
});
