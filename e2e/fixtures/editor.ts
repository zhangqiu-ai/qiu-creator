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

/**
 * An AI action on the selection (潤色, 擴寫, 縮寫, 語氣, 配圖…): v1 has them on the
 * floating 「AI 工具」 bar, v2 under its 「問 AI」 (QC-161 M3, V-02). Returns the
 * button, so a spec can also check it is there or disabled before pressing it.
 */
export async function aiAction(page: Page, name: string): Promise<Locator> {
  const bar = page.getByRole('toolbar', { name: 'AI 工具' });
  const direct = bar.getByRole('button', { name, exact: true });
  if ((await shellOf(page)) === 'v1') return direct;
  // v2 in source mode (its upright bar) has the actions on the bar itself; the bar shows
  // first, then what is on it decides.
  await expect(bar).toBeVisible();
  if ((await direct.count()) > 0) return direct;
  const ask = page.getByRole('toolbar', { name: '問 AI' });
  if ((await ask.count()) === 0)
    await bar.getByRole('button', { name: '問 AI', exact: true }).click();
  // 問 AI lists Prompt as 「Prompt…」 (it opens the picker).
  return name === 'Prompt'
    ? ask.getByRole('button', { name: /^Prompt…/ })
    : ask.getByRole('button', { name, exact: true });
}

/**
 * After an AI write in source mode (no diff over the Markdown, QC-123): what it
 * changed, as the AI panel lists it. v1: the panel's 改寫 tab, its written
 * hunks; v2 (QC-161 M3): the AI inspector, open by itself, its 「已寫入正文」
 * card with what was put in.
 */
export async function expectWrittenListed(page: Page): Promise<Locator> {
  const panel = page.getByRole('complementary', { name: 'AI' });
  if ((await shellOf(page)) === 'v1') {
    await expect(panel.getByRole('tab', { name: '改寫' })).toHaveAttribute('aria-selected', 'true');
    await expect(panel.locator('.ai__hunk--written').first()).toBeVisible();
    return panel;
  }
  await expect(
    page
      .locator('.tab-pane:not([hidden])')
      .getByRole('group', { name: '作品列' })
      .getByRole('toolbar', { name: '檢查器' })
      .getByRole('button', { name: 'AI', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  const card = panel.getByRole('status', { name: '已寫入正文' });
  await expect(card.locator('ins').first()).toBeVisible();
  return card;
}
