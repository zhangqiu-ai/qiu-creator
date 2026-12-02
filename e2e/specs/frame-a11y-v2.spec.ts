import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-187 (shell v2): three gaps found by the v2 parity pass.
 * 1. A page change that does not go through the sidebar (素材庫's 匯入任務, AI 工作台's
 *    Prompt 庫, …) puts the focus on the new page's title, as the sidebar's does.
 * 2. While a dialog is up (and a full-screen viewer: the same rule, not run here), the sidebar's resize handle is out of
 *    reach: not seen, not focused, and Tab never lands on it (QC-130).
 * 3. Double-clicking the sidebar's handle puts the width back to the default.
 */

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const handle = (page: Page): Locator => page.getByRole('separator', { name: '調整側欄寬度' });

const focused = (page: Page) =>
  page.evaluate<{ tag: string; text: string }>(`(() => {
    const el = document.activeElement;
    return { tag: el.tagName, text: el.textContent.trim() };
  })()`);

test.beforeEach(async ({ desktop }) => {
  await desktop.page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(desktop.page);
});

test('不經過側欄換頁：匯入任務、Prompt 庫之後，標題取得焦點（QC-187）', async ({ desktop }) => {
  const { page } = desktop;
  const title = (name: string) =>
    expect
      .poll(() => focused(page))
      .toMatchObject({ tag: 'H1', text: expect.stringContaining(name) });

  await test.step('素材庫頁首的「匯入任務」', async () => {
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    await title('素材庫');
    await page.getByRole('button', { name: '匯入任務', exact: true }).click();
    await title('匯入任務');
  });

  await test.step('AI 工作台的「Prompt 庫」', async () => {
    await nav(page).getByRole('button', { name: 'AI 工作台', exact: true }).click();
    await title('AI 工作台');
    await page.getByRole('button', { name: 'Prompt 庫', exact: true }).click();
    await title('Prompt');
  });
});

test('對話框打開時，側欄拖曳把手不可見、不可聚焦（QC-187）', async ({ desktop }) => {
  const { page, backend } = desktop;
  await backend.client.projects.create({ name: '創作助手', color: 2 });
  await page.reload();
  const sep = handle(page);
  const state = () =>
    page.evaluate<{ visibility: string; focused: boolean }>(`(() => {
      const el = document.querySelector('.v2-frame__handle');
      return { visibility: getComputedStyle(el).visibility, focused: document.activeElement === el };
    })()`);

  await test.step('沒有對話框：看得到，也能聚焦', async () => {
    expect((await state()).visibility).toBe('visible');
    await sep.focus();
    expect((await state()).focused).toBe(true);
    await page.evaluate(`document.activeElement.blur()`);
  });

  await test.step('開一個對話框（項目設定）：把手不見，聚焦不到，Tab 也不會落在它', async () => {
    await nav(page).locator('[data-project-row]', { hasText: '創作助手' }).click();
    await expect(page.locator('.page__title')).toHaveText('創作助手');
    // Without moving the pointer or the focus, as a shortcut would.
    await page.getByRole('button', { name: '項目選項' }).dispatchEvent('click');
    await page.getByRole('menuitem', { name: '項目設定…' }).dispatchEvent('click');
    await expect(page.getByRole('dialog', { name: /^項目設定/ })).toBeVisible();
    await expect.poll(async () => (await state()).visibility).toBe('hidden');
    await page.evaluate(`document.querySelector('.v2-frame__handle').focus()`);
    expect((await state()).focused).toBe(false);
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press(i % 4 === 3 ? 'Shift+Tab' : 'Tab');
      expect((await state()).focused).toBe(false);
    }
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /^項目設定/ })).toHaveCount(0);
    await expect.poll(async () => (await state()).visibility).toBe('visible');
  });
});

test('雙擊側欄把手：寬度回到預設（QC-187）', async ({ desktop }) => {
  const { page } = desktop;
  const sidebarWidth = () =>
    page.evaluate<number>(
      `Math.round(document.querySelector('.v2-frame__side').getBoundingClientRect().width)`,
    );
  const start = await sidebarWidth();
  expect(start).toBe(208);

  const sep = handle(page);
  await sep.focus();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
  await expect.poll(sidebarWidth).toBeGreaterThan(start + 30);
  // The width is read out, not only a share of the window.
  await expect(sep).toHaveAttribute('aria-valuetext', /\d/);

  await sep.dblclick();
  await expect.poll(sidebarWidth).toBe(208);
  // And it is what is remembered.
  await page.reload();
  expect(await sidebarWidth()).toBe(208);
});
