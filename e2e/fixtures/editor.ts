import { expect, type Locator, type Page } from '@playwright/test';
import { shellOf } from './nav.js';

/*
 * QC-161 (v2 spec parity, C rows): the editor's own controls, in the shell
 * the window is in. v1 has 插入 and 原始碼／視覺 in the editor's bar; v2 has
 * 插入 in the 格式 toolbar above the text and 視覺／源碼 in the status bar.
 */

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

/** The 插入 menu button of the work in front. */
export async function insertButton(page: Page): Promise<Locator> {
  return (await shellOf(page)) === 'v2'
    ? pane(page).getByRole('toolbar', { name: '格式' }).getByRole('button', { name: /^插入/ })
    : page.getByRole('button', { name: '插入', exact: true });
}

/** Switch the work in front to source (Markdown) or visual editing. */
export async function editMode(page: Page, mode: 'source' | 'visual'): Promise<void> {
  if ((await shellOf(page)) === 'v2') {
    await pane(page)
      .getByRole('contentinfo', { name: '狀態列' })
      .getByRole('radio', { name: mode === 'source' ? '源碼' : '視覺' })
      .click();
  } else {
    await page
      .getByRole('button', { name: mode === 'source' ? '原始碼' : '視覺', exact: true })
      .click();
  }
  await expect(
    pane(page).locator(
      mode === 'source' ? 'textarea.qc-md-editor__source' : '.qc-md-editor__content',
    ),
  ).toBeVisible();
}

/**
 * The caret to the end of its line (QC-170): ⌘→, as a person on a Mac does.
 * macOS's End scrolls instead, so a spec that clicked a line and pressed End
 * only passed when the click happened to land at the end.
 */
export async function toLineEnd(target: Page | Locator): Promise<void> {
  if ('keyboard' in target) await target.keyboard.press('Meta+ArrowRight');
  else await target.press('Meta+ArrowRight');
}
