import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-130: the column resize handles stay under dialogs and the full-window
 * viewers. Under a modal they are not seen, not hovered and not focused; the
 * sidebar's own popovers are covered too, while toasts stay on top.
 * Set QC130_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

const CLIP = fileURLToPath(new URL('../fixtures/media/portrait-8s.webm', import.meta.url));

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC130_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc130-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const sideHandle = (page: Page) => page.getByRole('separator', { name: '調整側欄寬度' });

/** What a locator's element looks like to the person: its own visibility, and its line. */
const lineOf = async (page: Page, selector: string) =>
  page.evaluate<{ visibility: string; line: string; focused: boolean }>(
    `(() => {
      const el = document.querySelector('${selector}');
      const style = getComputedStyle(el);
      return {
        visibility: style.visibility,
        line: getComputedStyle(el, '::after').backgroundColor,
        focused: document.activeElement === el,
      };
    })()`,
  );

/**
 * Of a grid of points over `selector`'s box, those where something outside
 * `layer` is on top.
 */
const intruders = async (page: Page, selector: string, layer: string, inset = 1) =>
  page.evaluate<string[]>(
    `(() => {
      const box = document.querySelector('${selector}').getBoundingClientRect();
      const found = new Set();
      for (let i = 0; i <= 60; i += 1) {
        for (let j = 0; j <= 40; j += 1) {
          const x = box.left + ${String(inset)} + ((box.width - ${String(2 * inset)}) * i) / 60;
          const y = box.top + ${String(inset)} + ((box.height - ${String(2 * inset)}) * j) / 40;
          const top = document.elementFromPoint(x, y);
          if (top !== null && top.closest('${layer}') === null)
            found.add(String(top.className) || top.tagName);
        }
      }
      return [...found];
    })()`,
  );

/** The elements on top along a handle's vertical line, top to bottom. */
const alongHandle = async (page: Page, x: number, layer: string) =>
  page.evaluate<string[]>(
    `(() => {
      const found = new Set();
      for (let y = 1; y < innerHeight; y += 6) {
        for (let dx = -3; dx <= 3; dx += 1) {
          const top = document.elementFromPoint(${String(x)} + dx, y);
          if (top !== null && top.closest('${layer}') === null && top.closest('.toast-stack') === null)
            found.add(String(top.className) || top.tagName);
        }
      }
      return [...found];
    })()`,
  );

const CLEAR = /^(rgba\(0, 0, 0, 0\)|transparent)$/;

async function centerX(target: Locator): Promise<number> {
  const b = await target.boundingBox();
  if (b === null) throw new Error('not visible');
  return b.x + b.width / 2;
}

/** Keyboard focus (so `:focus-visible` shows the line) and the pointer resting on the handle. */
async function hoverAndFocus(page: Page, handle: Locator): Promise<void> {
  await page.keyboard.press('Shift');
  await handle.focus();
  const b = await handle.boundingBox();
  if (b === null) throw new Error('no handle');
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
}

/** The handle is out of reach: unseen, unfocusable, and Tab never lands on it. */
async function expectUnreachable(page: Page, handle: string): Promise<void> {
  await expect.poll(async () => (await lineOf(page, handle)).visibility).toBe('hidden');
  await page.evaluate(`document.querySelector('${handle}').focus()`);
  expect((await lineOf(page, handle)).focused).toBe(false);
  for (let i = 0; i < 25; i += 1) {
    await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
    expect((await lineOf(page, handle)).focused).toBe(false);
  }
}

test('對話框打開時，側欄拖曳把手在遮罩下面且不可互動（QC-130）', async ({ desktop }) => {
  const { page, backend } = desktop;
  // Narrow enough that the dialog lies across the sidebar's right edge, as reported.
  await page.setViewportSize({ width: 960, height: 760 });
  const made = await backend.client.projects.create({ name: '創作助手', color: 2 });
  await backend.client.works.create({
    title: '嵐山篇',
    markdown: '',
    source: 'mac-app',
    project_ids: [made.id],
  });
  await page.reload();
  await nav(page).locator('[data-project-row]', { hasText: '創作助手' }).click();
  await expect(page.locator('.page__title')).toHaveText('創作助手');
  const handle = sideHandle(page);

  await test.step('沒有對話框時：hover 與鍵盤聚焦都出現藍線', async () => {
    await hoverAndFocus(page, handle);
    await expect.poll(async () => (await lineOf(page, '.sb__handle')).line).not.toMatch(CLEAR);
    await shot(page, '01-handle-line');
  });
  const x = await centerX(handle);

  const openSettings = async () => {
    // Without moving the pointer or the focus, as a shortcut would.
    await page.getByRole('button', { name: '項目選項' }).dispatchEvent('click');
    await page.getByRole('menuitem', { name: '項目設定…' }).dispatchEvent('click');
    await expect(page.getByRole('dialog', { name: /^項目設定/ })).toBeVisible();
  };

  await test.step('項目設定對話框：藍線不見，把手上面是遮罩與對話框', async () => {
    await openSettings();
    const dialog = await page.getByRole('dialog').boundingBox();
    expect(dialog?.x ?? 9999).toBeLessThan(x);
    expect((dialog?.x ?? 0) + (dialog?.width ?? 0)).toBeGreaterThan(x);
    await shot(page, '02-dialog');
    expect(await alongHandle(page, x, '.scrim')).toEqual([]);
    expect(await intruders(page, '[role="dialog"]', '.scrim')).toEqual([]);
    await expectUnreachable(page, '.sb__handle');
  });

  await test.step('關掉對話框：把手回來，焦點回到原處，照常 hover', async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(async () => (await lineOf(page, '.sb__handle')).visibility).toBe('visible');
    await hoverAndFocus(page, handle);
    await expect.poll(async () => (await lineOf(page, '.sb__handle')).line).not.toMatch(CLEAR);
  });

  await test.step('側欄的服務浮層也在遮罩下面', async () => {
    // QC-141: the service status is a line at the foot of the sidebar.
    await page.locator('.sb__dot').first().hover();
    await expect(page.locator('.sb__pop')).toBeVisible();
    await openSettings();
    expect(await intruders(page, '.scrim', '.scrim')).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  await test.step('提示仍在對話框上面', async () => {
    await page.locator('.wcard', { hasText: '嵐山篇' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: '改狀態' }).hover();
    await page.getByRole('menuitemradio', { name: '待審核' }).click();
    const toast = page.locator('.toast-stack .toast');
    await expect(toast).toBeVisible();
    // The pointer holds the countdown while the dialog opens.
    await toast.hover();
    await openSettings();
    await expect(toast).toBeVisible();
    // Inside the toast's rounded corners.
    expect(await intruders(page, '.toast-stack .toast', '.toast-stack', 6)).toEqual([]);
    await shot(page, '06-toast-over-dialog');
  });
});

test('編輯頁：對話框與大圖預覽打開時，兩個拖曳把手都碰不到（QC-130）', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1280, height: 800 });
  const c = backend.client;
  const project = await c.projects.create({ name: '創作助手', color: 2 });
  const asset = (
    await c.assets.upload({ data: await pngBytes(640, 400, '#3B4A5A'), filename: 'photo.png' })
  ).asset;
  const work = await c.works.create({
    title: '嵐山篇',
    markdown: '',
    source: 'mac-app',
    project_ids: [project.id],
  });
  const { src } = await c.works.attachMedia(work.id, asset.id);
  const fresh = await c.works.get(work.id);
  await c.works.patch(work.id, {
    base_revision: fresh.current_revision_id,
    markdown: `# 嵐山篇\n\n![](${src})\n\n正文。\n`,
  });
  await page.reload();
  await page.locator('.wcard', { hasText: '嵐山篇' }).dblclick();
  const editorHandle = page.getByRole('separator', { name: '調整側邊欄寬度' });
  await expect(editorHandle).toBeVisible();

  await test.step('編輯側欄把手聚焦時打開項目設定', async () => {
    await hoverAndFocus(page, editorHandle);
    await expect(editorHandle).toHaveCSS('background-image', /gradient/);
    const x = await centerX(editorHandle);
    await shot(page, '03-editor-handle-line');
    await nav(page)
      .locator('[data-project-row]', { hasText: '創作助手' })
      .dispatchEvent('contextmenu');
    await page.getByRole('menuitem', { name: '項目設定…' }).dispatchEvent('click');
    await expect(page.getByRole('dialog', { name: /^項目設定/ })).toBeVisible();
    await shot(page, '04-editor-dialog');
    expect(await alongHandle(page, x, '.scrim')).toEqual([]);
    await expectUnreachable(page, '.side__resize');
    await expectUnreachable(page, '.sb__handle');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  await test.step('內文圖片的大圖預覽蓋住整個視窗，把手碰不到', async () => {
    await hoverAndFocus(page, editorHandle);
    const x = await centerX(editorHandle);
    const sidebarX = await centerX(sideHandle(page));
    const picture = page.locator('.tab-pane:not([hidden]) .qc-md-editor__content img').first();
    await picture.dblclick();
    await expect(page.getByRole('dialog', { name: /大圖預覽/ })).toBeVisible();
    await shot(page, '05-editor-lightbox');
    expect(await alongHandle(page, x, '.lightbox')).toEqual([]);
    expect(await alongHandle(page, sidebarX, '.lightbox')).toEqual([]);
    await expectUnreachable(page, '.side__resize');
    await expectUnreachable(page, '.sb__handle');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(async () => (await lineOf(page, '.side__resize')).visibility).toBe('visible');
  });
});

test('視頻全螢幕時側欄把手不能聚焦（QC-130）', async ({ desktop }) => {
  const { page, backend } = desktop;
  await backend.client.assets.upload({ data: readFileSync(CLIP), filename: 'clip.webm' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
  await page.locator('.atile', { hasText: 'clip.webm' }).click();
  const video = page.locator('video.aview__video');
  await expect(video).toBeVisible();
  await video.evaluate((v) =>
    (v as unknown as { requestFullscreen(): Promise<void> }).requestFullscreen(),
  );
  await expect.poll(() => page.evaluate<boolean>('document.fullscreenElement !== null')).toBe(true);
  await expectUnreachable(page, '.sb__handle');
  await page.evaluate('document.exitFullscreen()');
  await expect.poll(() => page.evaluate<boolean>('document.fullscreenElement === null')).toBe(true);
  await expect.poll(async () => (await lineOf(page, '.sb__handle')).visibility).toBe('visible');
});
