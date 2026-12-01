import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';

/*
 * QC-165: a blank article had two `.qc-md-editor__content` elements in its tab.
 * It was one editor: MDXEditor also gave the class to the placeholder it renders
 * while the document is empty. One content area (the editable one) per work, and
 * one revision per edit, in the v1 and v2 shells. QC165_SHOTS=<dir> saves shots.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC165_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.mouse.move(0, 450);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

for (const shell of ['v1', 'v2'] as const) {
  test(`空白文章只有一個內容區，每次編輯只存一版（QC-165，${shell}）`, async ({ desktop }) => {
    const { page, backend } = desktop;
    const { works } = backend.client;
    const nav = page.getByRole('navigation', { name: '主導航' });
    const pane = page.locator('.tab-pane:not([hidden])');
    const content = pane.locator('.qc-md-editor__content');
    const oneSurface = async (): Promise<void> => {
      await expect(content).toHaveCount(1);
      await expect(content).toHaveAttribute('contenteditable', 'true');
      await expect(content).toHaveAttribute('data-lexical-editor', 'true');
      // The page's text styles are still on it: v2's reading column is 780 wide (QC-161 M3).
      await expect(content).toHaveCSS('max-width', shell === 'v1' ? '680px' : '780px');
    };
    const newArticle = async (): Promise<void> => {
      // ⌘N is the library's own shortcut in v1.
      await nav
        .getByRole('button', { name: /^全部作品/ })
        .first()
        .click();
      await expect(page.getByRole('main', { name: '作品庫' })).toBeVisible();
      await page.keyboard.press('Meta+n');
      await page
        .getByRole('menu', { name: '新建作品' })
        .getByRole('menuitem', { name: '文章' })
        .click();
      await expect(page.getByRole('menu', { name: '新建作品' })).toHaveCount(0);
    };

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(nav).toBeVisible();
    if (shell === 'v2') {
      await page.evaluate("window.creatorhub.setShell('v2')").catch(() => undefined);
      await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
      await expect(nav).toBeVisible();
    }

    await newArticle();
    await expect(pane.locator('[data-lexical-editor]')).toBeVisible();
    await shot(page, `${shell}-blank`);
    await oneSurface();
    const [work] = (await works.list()).items;
    if (work === undefined) throw new Error('the new article was not created');
    const revisions = async (): Promise<number> => (await works.revisions(work.id)).items.length;
    const markdown = async (): Promise<string> => (await works.get(work.id)).markdown.trim();
    expect(await revisions()).toBe(1);

    await content.click();
    await page.keyboard.type('hello');
    await expect.poll(markdown).toBe('hello');
    await oneSurface();
    await page.keyboard.press('Meta+a');
    await page.keyboard.press('Backspace');
    await expect.poll(markdown).toBe('');
    await oneSurface();
    // Longer than the autosave delay: nothing else is written after each edit's save.
    await page.waitForTimeout(2000);
    expect(await revisions()).toBe(3);
    await expect(page.getByText('版本衝突')).toHaveCount(0);

    // A second blank article: every open tab keeps exactly one, also after a reload.
    await newArticle();
    await expect(page.locator('.tab-pane')).toHaveCount(2);
    await oneSurface();
    for (const each of await page.locator('.tab-pane').all())
      await expect(each.locator('.qc-md-editor__content')).toHaveCount(1);
    await page.reload();
    await oneSurface();
    expect(await revisions()).toBe(3);
  });
}
