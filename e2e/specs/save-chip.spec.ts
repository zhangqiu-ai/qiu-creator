import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';

/*
 * QC-071: the save chip says nothing while everything is saved. 未儲存 shows
 * faintly while typing, 已儲存 for about 2 s after a save and then goes; a
 * conflict stays on screen and can be clicked. The words beside the chip
 * never move. QC071_SHOTS=<dir> saves the screenshots.
 */

/*
 * QC-161: in shell v2 (QC_SHELL=v2) saving is said in the status bar (and the top
 * bar), and it stays (decision 2026-12-02: the approved prototype replaces QC-071's
 * rule there; v1 keeps it); a conflict there offers 對照 (QC-161 M3, C3).
 */
const V2 = process.env['QC_SHELL'] === 'v2';

const pane = (page: Page) => page.locator('.tab-pane:not([hidden])');
/** v2: the status bar's saving state. */
const statusSave = (page: Page) =>
  pane(page).getByRole('contentinfo', { name: '狀態列' }).locator('.ui-save');
const chip = (page: Page) => pane(page).locator('.save-status .save-chip');
const words = (page: Page) => pane(page).locator('.editor__words');

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC071_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc071-${name}.png`) });
}

/**
 * v2 (decision 2026-12-02, prototype PT-20261130-003 V-01): 已儲存 stays in the top
 * bar and the status bar. Opening a saved work says 已儲存; typing leaves it and it
 * comes back with the time; the word count beside it never moves.
 */
async function savedStaysInV2(page: Page): Promise<void> {
  const top = page.getByRole('group', { name: '儲存狀態' }).locator('.ui-save');
  const count = pane(page)
    .getByRole('contentinfo', { name: '狀態列' })
    .locator('.num')
    .filter({ hasText: /字/ });
  await expect(statusSave(page)).toHaveAttribute('data-state', 'saved');
  await expect(statusSave(page)).toContainText('已儲存');
  await expect(top).toHaveAttribute('data-state', 'saved');
  await expect(count).toBeVisible();
  const before = await count.boundingBox();
  await shot(page, '01-idle');

  const editor = pane(page).locator('[contenteditable="true"]').first();
  await editor.click();
  await page.keyboard.type('早晨的竹林。');
  await expect(editor).toContainText('早晨的竹林。');
  await expect(statusSave(page)).not.toHaveAttribute('data-state', 'saved');
  await expect(statusSave(page)).toHaveAttribute('data-state', 'saved', { timeout: 10_000 });
  await expect(statusSave(page).locator('.ui-save__at')).toHaveText(/^\d{1,2}:\d{2}$/);
  await expect(top).toHaveAttribute('data-state', 'saved');
  await shot(page, '02-saved');
  // A while later it is still there, and the word count has not moved.
  await page.waitForTimeout(2_500);
  await expect(statusSave(page)).toHaveAttribute('data-state', 'saved');
  await shot(page, '03-stays');
  expect((await count.boundingBox())?.x).toBe(before?.x);
}

test('平常不顯示；存好後短暫「已儲存」再消失；字數不跳動', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await backend.client.works.create({ title: '京都散步', markdown: '# 京都\n', source: 'mac-app' });
  await page.reload();
  await page.locator('.card-grid .wcard', { hasText: '京都散步' }).click();
  if (V2) {
    await savedStaysInV2(page);
    return;
  }
  await expect(words(page)).toBeVisible();
  // Opening a saved work: nothing about saving.
  await expect(chip(page)).toHaveCount(0);
  await shot(page, '01-idle');

  await pane(page).locator('[contenteditable="true"]').first().click();
  await page.keyboard.type('早晨的竹林。');
  await expect(chip(page)).toHaveText('已儲存', { timeout: 10_000 });
  await shot(page, '02-saved');
  const withChip = await words(page).boundingBox();

  // About 2 s later it is gone, and the words are still where they were.
  await expect(chip(page)).toHaveCount(0, { timeout: 6_000 });
  await shot(page, '03-gone');
  expect((await words(page).boundingBox())?.x).toBe(withChip?.x);
});

test('衝突時持續顯示，點擊可開啟處理', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  const created = await backend.client.works.create({
    title: '衝突作品',
    markdown: '# 衝突\n',
    source: 'mac-app',
  });
  await page.reload();
  await page.locator('.card-grid .wcard', { hasText: '衝突作品' }).click();
  await expect(V2 ? statusSave(page) : words(page)).toBeVisible();
  // Another writer changes the work while unsaved edits are waiting, so the autosave gets a 409.
  await pane(page).locator('[contenteditable="true"]').first().click();
  await page.keyboard.type('我的修改');
  await backend.client.works.patch(created.id, {
    base_revision: created.current_revision_id,
    markdown: '# 衝突\n別處的修改\n',
  });
  // Unsaved edits plus a newer revision: autosave pauses; 比對並合併 starts the conflict flow.
  await pane(page).getByRole('button', { name: '比對並合併' }).click();
  if (V2) {
    await expect(statusSave(page)).toHaveAttribute('data-state', 'conflict');
    await expect(statusSave(page)).toContainText('衝突');
    await shot(page, '04-conflict');
    // It does not go away by itself, and 對照 beside it is a button the user can press.
    await page.waitForTimeout(2_500);
    await expect(statusSave(page)).toHaveAttribute('data-state', 'conflict');
    await expect(statusSave(page).getByRole('button', { name: '對照' })).toBeVisible();
    return;
  }
  await expect(chip(page)).toHaveText('衝突');
  await expect(chip(page)).toHaveClass(/save-chip--alert/);
  await shot(page, '04-conflict');
  // It does not go away by itself, and it is a button the user can press.
  await page.waitForTimeout(2_500);
  await expect(chip(page)).toHaveText('衝突');
  await expect(chip(page)).toHaveAttribute('role', 'button');
});
