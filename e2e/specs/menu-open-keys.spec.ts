import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-154: a menu opened from the keyboard keeps a ↓ pressed at once. The App
 * used to move the focus one frame after opening, which took the ↓ back, and ↩
 * then picked the item the menu had opened on: the old theme (the menu stayed
 * open), 文章 instead of 貼圖, and so on. Menus of choices still open on the one
 * in use.
 */

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

/**
 * Open the menu of `trigger` (a selector) from the keyboard and press ↓ at once,
 * before the next frame, as quick fingers or a busy window do; then say what has
 * the focus two frames later.
 */
const openThenDown = (page: Page, trigger: string): Promise<string> =>
  page.evaluate<string>(`(async () => {
    const button = document.querySelector(${JSON.stringify(trigger)});
    button.focus();
    const press = (el, key) =>
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const landed = new Promise((done) => {
      const watch = (e) => {
        if (!e.target.matches('[role^="menuitem"]')) return;
        document.removeEventListener('focusin', watch, true);
        done();
      };
      document.addEventListener('focusin', watch, true);
    });
    // ↓ opens it, as ↩ does (a synthetic ↩ would make no click on a button).
    press(button, 'ArrowDown');
    await landed;
    // What the App queued for this turn runs first: no key can arrive in between.
    for (let i = 0; i < 20; i += 1) await null;
    press(document.activeElement, 'ArrowDown');
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return document.activeElement.textContent;
  })()`);

/** The e2e code has no DOM types. */
interface Markable {
  setAttribute: (name: string, value: string) => void;
}

/** The only open menu; some are named by their button. */
const menu = (page: Page): Locator => page.getByRole('menu');

async function closed(page: Page): Promise<void> {
  await expect(menu(page)).toHaveCount(0);
}

test('鍵盤打開選單就按 ↓：新建、插入、排版主題、縮放都照按的走', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1600, height: 960 });
  await backend.client.works.create({
    title: '選單鍵盤',
    markdown: '# 選單鍵盤\n\n第一段。\n',
    source: 'mac-app',
  });
  await page.reload();
  await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();

  await test.step('作品庫「新建」：第二項', async () => {
    expect(
      await openThenDown(page, 'main .page__header [aria-haspopup="menu"].btn--primary'),
    ).toMatch(/^貼圖/);
    await page.keyboard.press('Escape');
    await closed(page);
  });

  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: /選單鍵盤/ })
    .click();
  await expect(pane(page).locator('.qc-md-editor__content')).toContainText('第一段');

  await test.step('編輯器「插入」：第二項', async () => {
    const insert = pane(page).getByRole('button', { name: '插入', exact: true });
    await insert.focus();
    await page.keyboard.press('Enter');
    const items = menu(page).getByRole('menuitem');
    await expect(items.first()).toBeFocused();
    const second = (await items.nth(1).textContent()) ?? '';
    await page.keyboard.press('Escape');
    await closed(page);
    // Marked so that the page script below can find it.
    await insert.evaluate((el) => {
      (el as unknown as Markable).setAttribute('data-qc-trigger', 'insert');
    });
    expect(await openThenDown(page, '[data-qc-trigger="insert"]')).toBe(second);
    await page.keyboard.press('Escape');
    await closed(page);
  });

  await showSideTab(page, '預覽');
  const split = pane(page).locator('#preview-panel');
  await split.getByRole('tab', { name: /公眾號/ }).click();
  await split.locator('.pv-stage__screens').getByRole('tab', { name: '正文' }).click();
  const themeButton = split.getByRole('button', { name: /^排版主題：/ });
  await expect(themeButton).toHaveAccessibleName('排版主題：素箋');
  const choice = (name: string) =>
    menu(page).getByRole('menuitemradio', { name: new RegExp(`^${name}`) });

  await test.step('排版主題：打開、↓、↩ 套用下一套', async () => {
    expect(await openThenDown(page, '.tab-pane:not([hidden]) .wx-theme')).toMatch(/^清單/);
    await expect(choice('清單')).toBeFocused();
    await page.keyboard.press('Enter');
    await closed(page);
    await expect(themeButton).toHaveAccessibleName('排版主題：清單');
  });

  await test.step('再打開（鍵盤與滑鼠）停在目前這一套', async () => {
    await themeButton.focus();
    await page.keyboard.press('Enter');
    await expect(choice('清單')).toBeFocused();
    await page.keyboard.press('Escape');
    await closed(page);
    await themeButton.click();
    await expect(choice('清單')).toBeFocused();
    await page.keyboard.press('Escape');
    await closed(page);
  });

  await test.step('縮放：照按的走，再打開停在目前的', async () => {
    const zoom = split.locator('.pv-zoom__val');
    expect(await openThenDown(page, '.tab-pane:not([hidden]) .pv-zoom__val')).toMatch(/^適應寬度/);
    await page.keyboard.press('Enter');
    await closed(page);
    await expect(zoom).toContainText('適應寬度');
    await zoom.click();
    await expect(choice('適應寬度')).toBeFocused();
    await page.keyboard.press('Escape');
    await closed(page);
  });
});
