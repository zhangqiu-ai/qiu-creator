import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { showStage } from '../fixtures/side.js';

/*
 * QC-179: every way back to editing from the platform preview. 刷到時 and 正文
 * are read-only phones: their 編輯標題, 編輯封面, 編輯話題, 在原稿編輯 and
 * 在原稿標出第 N 字 go back to the field or to the text. In v2 the fields are
 * 適配's and the text is 創作's, both hidden in 發布 where the preview is: each
 * entry first switches the mode, then puts the focus (and the selection) where
 * it belongs once that is on screen.
 */

const TITLE = '我把書房改成剪輯室：半年後的取捨';
const LONG = '字'.repeat(1100);

/** These specs stay in the shell they start in: QC_SHELL=v2 is the v2 lane. */
const V2 = process.env['QC_SHELL'] === 'v2';

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const split = (page: Page): Locator => pane(page).locator('#preview-panel');
const screenTabs = (page: Page): Locator =>
  V2 ? pane(page).locator('.v2-stage') : split(page).locator('.pv-stage__screens');
const phone = (page: Page, screen: 'feed' | 'body'): Locator =>
  split(page).locator(`.pv-page:not([inert]) [data-screen="${screen}"]`);

/** The field card the focus is in (title, summary, cover, tags), or null. */
async function focusedField(page: Page): Promise<string | null> {
  return page.evaluate<string | null>(
    `document.activeElement?.closest('[data-field]')?.getAttribute('data-field') ?? null`,
  );
}

/** The paragraph of the visual editor the caret is in. */
async function caretParagraph(page: Page): Promise<string> {
  return page.evaluate<string>(
    `(() => { const n = getSelection()?.anchorNode; const el = n && (n.nodeType === 3 ? n.parentElement : n); return el?.closest('p')?.textContent ?? ''; })()`,
  );
}

async function openScreen(page: Page, screen: '刷到時' | '正文'): Promise<void> {
  if (V2) await showStage(page, 'publish');
  await screenTabs(page).getByRole('tab', { name: screen }).click();
}

test('預覽的每個回原稿入口：編輯標題、封面、話題、在原稿編輯、在原稿標出第 1000 字（QC-179）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1600, height: 960 });
  const work = await c.works.create({
    title: TITLE,
    markdown: `# ${TITLE}\n\n第一段，說說今年三月的事。\n\n第二段，說說光。\n\n${LONG}\n\n尾段。\n`,
    source: 'mac-app',
    tags: ['書房', '剪輯'],
  });
  const asset = await c.assets.upload({
    data: await pngBytes(600, 800, '#9E4428'),
    filename: 'cover.png',
  });
  const src = (await c.works.attachMedia(work.id, asset.asset.id)).src;
  const fresh = await c.works.get(work.id);
  await c.works.patch(work.id, {
    base_revision: fresh.current_revision_id,
    markdown: fresh.markdown.replace('第二段，說說光。', `第二段，說說光。\n\n![](${src})`),
  });
  await page.reload();
  await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: /書房改成剪輯室/ })
    .click();
  await expect(content(page)).toContainText('第一段');

  await test.step('刷到時：編輯標題 → 標題欄聚焦', async () => {
    await openScreen(page, '刷到時');
    await phone(page, 'feed').getByRole('button', { name: '編輯標題' }).click();
    if (V2) await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect.poll(() => focusedField(page)).toBe('title');
  });

  await test.step('刷到時：編輯封面 → 封面欄聚焦', async () => {
    await openScreen(page, '刷到時');
    await phone(page, 'feed').getByRole('button', { name: '編輯封面' }).click();
    if (V2) await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect.poll(() => focusedField(page)).toBe('cover');
  });

  await test.step('正文：編輯標題、編輯話題', async () => {
    await openScreen(page, '正文');
    await phone(page, 'body').getByRole('button', { name: '編輯標題' }).click();
    if (V2) await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect.poll(() => focusedField(page)).toBe('title');
    await openScreen(page, '正文');
    await phone(page, 'body').getByRole('button', { name: '編輯話題' }).click();
    if (V2) await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect.poll(() => focusedField(page)).toBe('tags');
  });

  await test.step('正文：在原稿編輯 → 原稿聚焦，游標在目前那段', async () => {
    await openScreen(page, '正文');
    await phone(page, 'body')
      .getByRole('button', { name: /在原稿編輯/ })
      .click();
    if (V2) await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await expect(content(page)).toBeFocused();
    await expect(content(page)).toBeVisible();
    expect(await caretParagraph(page)).not.toBe('');
  });

  await test.step('正文：在原稿標出第 1000 字 → 原稿聚焦，游標在超出的那一段', async () => {
    await openScreen(page, '正文');
    await phone(page, 'body')
      .getByRole('button', { name: /在原稿標出第 1,?000 字/ })
      .click();
    if (V2) await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await expect(content(page)).toBeFocused();
    expect(await caretParagraph(page)).toContain('字字字');
  });
});
