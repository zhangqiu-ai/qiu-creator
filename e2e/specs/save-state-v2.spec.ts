import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-196 (decision 2026-12-04): a work's save state is said once, in the status bar; the top
 * bar has none. The status bar says it in 創作, 適配 and 發布, so a save that failed or a
 * conflict is seen wherever the work is, with 重試 and 對照 there; the top bar's tabs stay
 * where they were, with nothing left where 已儲存 was.
 */

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const top = (page: Page): Locator => page.locator('header.v2-top');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });

const STAGES = [
  ['create', 'Alt+Meta+Digit1'],
  ['adapt', 'Alt+Meta+Digit2'],
  ['publish', 'Alt+Meta+Digit3'],
] as const;

async function stage(page: Page, key: string, mode: string): Promise<void> {
  await status(page).click();
  await page.keyboard.press(key);
  await expect(pane(page)).toHaveAttribute('data-mode', mode);
}

async function library(page: Page): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
}

async function open(page: Page, title: string): Promise<void> {
  await library(page);
  await page
    .locator('.card-grid .wcard')
    .filter({ has: page.getByText(title, { exact: true }) })
    .first()
    .click();
  await expect(content(page)).toBeVisible();
}

/** The one save state in the window: in this work's status bar, none in the top bar. */
async function oneSaveState(page: Page, text: string | RegExp): Promise<void> {
  await expect(top(page).locator('.ui-save')).toHaveCount(0);
  await expect(top(page).getByRole('group', { name: '儲存狀態' })).toHaveCount(0);
  await expect(page.locator('.ui-save:visible')).toHaveCount(1);
  await expect(status(page).locator('.ui-save')).toHaveCount(1);
  await expect(status(page).locator('.ui-save')).toContainText(text);
}

test('v2 儲存狀態只在狀態列：三個階段都有，頂列沒有；分頁不動（QC-196）', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await c.works.create({
    title: '阳台番茄',
    markdown: '# 阳台番茄\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n',
    source: 'mac-app',
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await open(page, '阳台番茄');
  for (const [mode, key] of STAGES) {
    await stage(page, key, mode);
    await oneSaveState(page, '已儲存');
  }
  await stage(page, 'Alt+Meta+Digit1', 'create');
  // Typing leaves 已儲存 and it comes back, in the status bar only.
  await content(page).locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type('早晨的竹林。');
  await expect(status(page).locator('.ui-save')).not.toHaveAttribute('data-state', 'saved');
  await expect(top(page).locator('.ui-save')).toHaveCount(0);
  await expect(status(page).locator('.ui-save')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  });
  await oneSaveState(page, /已儲存\s*\d{1,2}:\d{2}/);

  // Where 已儲存 was, nothing: no save chip in the top bar; the tabs start at the same x/y/height
  // on both pages. The browser and inspector are grouped at the right edge (QC-217).
  const end = top(page).locator('.v2-top__end');
  await expect(end).toHaveCount(1);
  const globe = end.getByRole('button', { name: '開啟瀏覽器', exact: true });
  const inspector = end.locator('#v2-top-end .v2-modebar__side');
  await expect(globe).toBeVisible();
  await expect(inspector).toBeVisible();
  const left = await globe.boundingBox();
  const right = await inspector.boundingBox();
  if (!left || !right) throw Error('missing browser or inspector control');
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  const tabsOn = await top(page).locator('.v2-top__tabs').boundingBox();
  const endOn = await end.boundingBox();
  const lastOn = await page.evaluate<number>(
    `Math.max(...[...document.querySelector('header.v2-top').children]
      .filter((c) => c.getBoundingClientRect().width > 0 && getComputedStyle(c).position !== 'absolute')
      .map((c) => c.getBoundingClientRect().right))`,
  );
  await library(page);
  await expect(top(page).locator('.v2-top__tabs')).toBeVisible();
  const tabsOff = await top(page).locator('.v2-top__tabs').boundingBox();
  expect({ x: tabsOn?.x, y: tabsOn?.y, height: tabsOn?.height }).toEqual({
    x: tabsOff?.x,
    y: tabsOff?.y,
    height: tabsOff?.height,
  });
  expect(lastOn).toBe((endOn?.x ?? 0) + (endOn?.width ?? 0));
});

test('v2 儲存失敗：三個階段的狀態列都說、都能重試（拿掉頂列後不少警示，QC-196）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  const work = await c.works.create({
    title: '儲存失敗三階段',
    markdown: '第一段。\n',
    source: 'mac-app',
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await open(page, '儲存失敗三階段');
  const service = backend.works;
  const patch = service.patch.bind(service);
  let failing = true;
  service.patch = (id, input) => {
    if (failing && id === work.id) throw new Error('disk full');
    return patch(id, input);
  };
  await content(page).locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type('存不進去的句子。');
  for (const [mode, key] of STAGES) {
    await stage(page, key, mode);
    await oneSaveState(page, '儲存失敗');
    await expect(status(page).getByRole('button', { name: '重試', exact: true })).toBeVisible();
  }
  // From 發布, with the text out of sight: 重試 saves it.
  failing = false;
  await status(page).getByRole('button', { name: '重試', exact: true }).click();
  await expect.poll(async () => (await c.works.get(work.id)).markdown).toContain('存不進去的句子');
  await oneSaveState(page, '已儲存');
});

test('v2 版本衝突發生在發布：對照打開在前面，狀態列一直顯示「版本衝突 · 對照」（QC-196）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  const work = await c.works.create({
    title: '衝突三階段',
    markdown: '共同的第一段。\n',
    source: 'mac-app',
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await open(page, '衝突三階段');
  // The first save fails; once in 發布 its 重試 meets another writer's edit and gets a 409, so
  // the conflict comes while 發布 is in front (no timing race with the autosave).
  const service = backend.works;
  const patch = service.patch.bind(service);
  let mode: 'fail' | 'race' | 'pass' = 'fail';
  service.patch = (id, input) => {
    if (id === work.id && mode === 'fail') throw new Error('disk full');
    if (
      id === work.id &&
      mode === 'race' &&
      input.markdown?.includes('我在這個視窗寫的') === true
    ) {
      mode = 'pass';
      const now = service.get(id);
      patch(id, {
        baseRevision: now.current_revision_id,
        markdown: `${now.markdown}\n別處寫的段落。\n`,
      });
    }
    return patch(id, input);
  };
  await content(page).locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type('我在這個視窗寫的');
  await expect(status(page).locator('.ui-save')).toContainText('儲存失敗');
  await stage(page, 'Alt+Meta+Digit3', 'publish');
  mode = 'race';
  await status(page).getByRole('button', { name: '重試', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '版本衝突' });
  await expect(dialog).toBeVisible();
  await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
  await expect(dialog).toContainText('我在這個視窗寫的');
  await expect(dialog).toContainText('別處寫的段落');
  // Behind it, the status bar of 發布 says so, with 對照; the top bar says nothing.
  await expect(status(page).locator('.ui-save')).toHaveAttribute('data-state', 'conflict');
  await expect(status(page).locator('.ui-save')).toContainText('版本衝突');
  await expect(status(page).getByRole('button', { name: '對照' })).toBeVisible();
  await expect(top(page).locator('.ui-save')).toHaveCount(0);
  // Kept both: the conflict is over, and the status bar says 已儲存 again.
  await dialog.getByRole('button', { name: '保留雙方' }).click();
  const resolved = page.getByRole('dialog', { name: '已解決' });
  await resolved.getByRole('button', { name: '返回編輯' }).click();
  await expect(resolved).toBeHidden();
  await expect(status(page).locator('.ui-save')).toHaveAttribute('data-state', 'saved');
});
