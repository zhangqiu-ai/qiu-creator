import { expect, type Locator, type Page } from '@playwright/test';
import { streamed } from '../../services/mac-server/test/fake-ai.js';
import { showSideTab } from './side.js';

/**
 * QC-209 頁間: v2's side panel AI is the work's conversation. Specs that used
 * the v2 AI inspector's rows (潤色, 縮寫, …) run the same command from 頁間's
 * quick actions or its / list; the reply streams, and a rewrite command's
 * reply is only the new text (no tool call).
 */

/** v2's AI panel in the visible work (v1: the AI panel). */
export function yejian(page: Page): Locator {
  return page
    .locator('.tab-pane:not([hidden])')
    .getByRole('complementary', { name: 'AI，作品 AI 助手' });
}

/** The work's AI panel in either shell: v1's AI 改寫, v2's AI. */
export function aiPanel(page: Page): Locator {
  return page.getByRole('complementary', { name: /^(AI 改寫|AI，作品 AI 助手)$/ });
}

/** The panel holding AI images: v1's AI sidebar, v2's 素材 sidebar (QC-218). */
export function aiImagesPanel(page: Page): Locator {
  return page.locator('.tab-pane:not([hidden]) .v2-assets-side').or(aiPanel(page));
}

/** The AI images view: v1's 圖片 tab; v2: 素材 sidebar tab → AI 配圖 (QC-218). */
export async function showAiImages(page: Page): Promise<void> {
  const panel = aiPanel(page);
  const tab = panel.getByRole('tab', { name: '圖片' });
  if ((await tab.count()) > 0) {
    await tab.click();
    return;
  }
  await showSideTab(page, '素材');
  const seg = page.locator('.tab-pane:not([hidden]) .v2-assets-side__seg');
  await seg.getByRole('radio', { name: 'AI 配圖' }).click();
}

/** Back from the images view: v1's 改寫 tab; v2's AI sidebar tab (QC-218). */
export async function showAiThread(page: Page): Promise<void> {
  const panel = aiPanel(page);
  const tab = panel.getByRole('tab', { name: '改寫' });
  if ((await tab.count()) > 0) await tab.click();
  else await showSideTab(page, 'AI');
}

/** What the fake model answers to a rewrite command: the new text, streamed. */
export function rewriteReply(
  provider: Parameters<typeof streamed>[0],
  text: string,
  extra: { pauseAfter?: number; pauseMs?: number } = {},
) {
  return streamed(provider, { chunks: [text], ...extra });
}

const LABEL = {
  潤色: '/潤色',
  縮寫: '/縮寫',
  擴寫: '/擴寫',
} as const;

/**
 * Run a rewrite command on the round's target (a caret's paragraph, the
 * selection, else the whole text). The whole text asks 「改寫全文？」 first:
 * `confirm` answers it.
 */
export async function yejianRewrite(
  page: Page,
  way: keyof typeof LABEL,
  confirm = true,
): Promise<void> {
  const panel = yejian(page);
  const box = panel.getByRole('textbox', { name: '交代這篇作品' });
  const quick = panel.locator('.yj-qa').getByRole('button', { name: LABEL[way], exact: true });
  if ((await quick.count()) > 0) await quick.click();
  else {
    await box.fill('');
    await box.click();
    await page.keyboard.type(LABEL[way]);
    await page.keyboard.press('Enter');
  }
  const ask = panel.getByRole('alertdialog', { name: '改寫全文確認' });
  if (confirm && (await ask.isVisible()))
    await ask.getByRole('button', { name: /^改寫全文/ }).click();
}

/** The newest card of a body rewrite 頁間 wrote. */
export function yejianWritten(page: Page): Locator {
  return yejian(page).locator('.yj-card[data-result="body"]').last();
}

/** The newest reply has ended (written, answered, stopped or failed). */
export async function yejianSettled(page: Page): Promise<void> {
  await expect(yejian(page).locator('.yj-caret')).toHaveCount(0);
}
