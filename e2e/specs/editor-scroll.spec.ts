import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { test } from '../fixtures/desktop.js';
import { editMode } from '../fixtures/editor.js';
import { showSideTab } from '../fixtures/side.js';
import { rewriteReply, yejianRewrite, yejianWritten } from '../fixtures/yejian.js';

/*
 * QC-040: scrolling the editor must never slide the toolbar, the AI tabs or
 * the page header over the text. The text and the AI panel scroll on their
 * own; the editor body itself never scrolls.
 * Set QC040_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

const WORK_TITLE = '長文捲動測試';
const PARAGRAPH =
  '在信息時代，標題的結構對內容呈現很重要。層級劃分幫助讀者理解主題，並有序地獲取信息。清單讓重點更突出，適合用在報告和建議書裡。';
const ORIGINAL = Array.from(
  { length: 24 },
  (_, i) => `## 第 ${String(i + 1)} 節\n\n${PARAGRAPH}\n`,
).join('\n');
// Every sentence changes, so the candidate has dozens of hunks: far taller than the window.
const CANDIDATE = ORIGINAL.replaceAll('。', '，並且讓段落讀起來更加順暢自然。');

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

async function box(page: Page, selector: string): Promise<Box> {
  const b = await page.locator(selector).first().boundingBox();
  if (b === null) throw new Error(`${selector} is not rendered`);
  return { top: b.y, bottom: b.y + b.height, left: b.x, right: b.x + b.width };
}

/** The checks that failed before QC-040, for the current mode and window size. */
/** This spec stays in the shell it starts in (QC_SHELL=v2 is the v2 lane, QC-161). */
const V2 = process.env['QC_SHELL'] === 'v2';
/** What scrolls in the AI panel: v1's sidebar panel, v2's AI inspector (QC-161 M3). */
const PANEL = V2 ? '.tab-pane:not([hidden]) .yj-thread' : '.panel.ai';

async function expectNothingCovered(page: Page, label: string): Promise<void> {
  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  // The body never scrolls: only the text and the panel do.
  // Page-side code as strings: the e2e project has no DOM types.
  const bodyScrollTop = await page.evaluate<number>(
    "document.querySelector('.editor__body').scrollTop",
  );
  expect(bodyScrollTop, label).toBe(0);

  if (V2) {
    // v2: the 格式 toolbar sits above the text column; nothing is drawn over the text.
    const doc = await box(page, '.tab-pane:not([hidden]) .editor__doc');
    const bar = await box(page, '.tab-pane:not([hidden]) [role="toolbar"][aria-label="格式"]');
    expect(doc.top, `${label}: text below the toolbar`).toBeGreaterThanOrEqual(bar.bottom - 1);
    expect(doc.bottom, label).toBeLessThanOrEqual(viewport.height + 1);
    const x = (doc.left + doc.right) / 2;
    const under = await page.evaluate<boolean>(
      `document.elementFromPoint(${String(x)}, ${String(doc.top + 24)})?.closest('.editor__doc') != null`,
    );
    expect(under, `${label}: the top of the text column is the text`).toBe(true);
    if (await page.locator(PANEL).isVisible()) {
      const p = await box(page, PANEL);
      const side = await box(page, '.tab-pane:not([hidden]) section.side');
      expect(p.top, `${label}: inspector inside the sidebar`).toBeGreaterThanOrEqual(side.top - 1);
      expect(p.bottom, `${label}: inspector inside the window`).toBeLessThanOrEqual(
        viewport.height + 1,
      );
    }
    return;
  }
  const body = await box(page, '.editor__body');
  const doc = await box(page, '.editor__doc');
  const meta = await box(page, '.editor__meta');
  // The text column starts under the header and the meta row, inside the window.
  expect(doc.top, label).toBeGreaterThanOrEqual(meta.bottom - 1);
  expect(doc.top, label).toBeGreaterThanOrEqual(body.top - 1);
  expect(doc.bottom, label).toBeLessThanOrEqual(viewport.height + 1);

  // The topmost thing visible in the text column is the toolbar (visual) or
  // the source editor, never text drawn above the column.
  const visualToolbar = page.locator('.editor__doc [role="toolbar"]');
  if (await visualToolbar.isVisible()) {
    const toolbar = await box(page, '.editor__doc [role="toolbar"]');
    expect(toolbar.top, `${label}: toolbar in view`).toBeGreaterThanOrEqual(doc.top - 1);
    expect(toolbar.bottom, `${label}: toolbar in view`).toBeLessThanOrEqual(doc.bottom);
    // Just under the toolbar is the text, not the toolbar or something above it.
    const x = (toolbar.left + toolbar.right) / 2;
    const y = toolbar.bottom + 24;
    const under = await page.evaluate<boolean>(
      `document.elementFromPoint(${String(x)}, ${String(y)})?.closest('.qc-md-editor__content') != null`,
    );
    expect(under, `${label}: text starts below the toolbar`).toBe(true);
  }

  const panel = page.locator('.panel.ai');
  if (await panel.isVisible()) {
    const p = await box(page, '.panel.ai');
    const tabs = await box(page, '.ai__tabs');
    // QC-085: the panel is in the sidebar, under its tab bar.
    const sideBody = await box(page, '.tab-pane:not([hidden]) .side__body');
    expect(p.top, `${label}: panel inside the sidebar`).toBeGreaterThanOrEqual(sideBody.top - 1);
    expect(p.bottom, `${label}: panel inside the window`).toBeLessThanOrEqual(viewport.height + 1);
    expect(tabs.top, `${label}: AI tabs pinned`).toBeGreaterThanOrEqual(p.top - 1);
    expect(tabs.bottom, `${label}: AI tabs pinned`).toBeLessThanOrEqual(p.bottom);
  }
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC040_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc040-${name}.png`) });
}

async function wheel(page: Page, selector: string, deltaY: number): Promise<void> {
  const b = await box(page, selector);
  await page.mouse.move((b.left + b.right) / 2, Math.min(b.bottom - 20, b.top + 200));
  for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, deltaY / 6);
  await page.waitForTimeout(150);
}

test('捲動正文與 AI 面板時，工具列與分頁列不會蓋住內容', async ({ desktop }) => {
  const { page, backend, upstream } = desktop;
  await backend.client.works.create({ title: WORK_TITLE, markdown: ORIGINAL });
  await backend.client.ai.setKey('anthropic', 'fake-anthropic-key');
  const { notice } = backend.ai.providerStatus('anthropic');
  await backend.client.ai.consent('anthropic', notice.version);
  // v2's 頁間 (QC-209) streams its reply: a rewrite command's reply is the new text.
  upstream.script(
    'anthropic',
    V2 ? rewriteReply('anthropic', CANDIDATE) : ok('anthropic', CANDIDATE),
  );

  await page.setViewportSize({ width: 1440, height: 900 });
  const nav = page.getByRole('navigation', { name: '主導航' });
  await nav.getByRole('button', { name: '全部作品', exact: true }).click();
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: new RegExp(WORK_TITLE) })
    .click();
  // QC-085: the AI panel is a tab of the editor sidebar, which opens on 預覽.
  await showSideTab(page, 'AI');
  const panel = page.getByRole('complementary', { name: 'AI 改寫' });
  // The whole text: v1's 改寫全文; v2's /潤色 with nothing selected and its 改寫全文 confirm.
  if (V2) await yejianRewrite(page, '潤色');
  else await panel.getByRole('button', { name: '改寫全文', exact: true }).click();
  // QC-123: written at once; the panel lists what changed.
  await expect(
    V2 ? yejianWritten(page).locator('ins').first() : panel.locator('.ai__hunk--written').first(),
  ).toBeVisible();

  await test.step('視覺模式：捲動正文與面板', async () => {
    await wheel(page, '.editor__doc', 1800);
    await wheel(page, PANEL, 1500);
    await shot(page, 'visual-scrolled');
    await expectNothingCovered(page, 'visual');
    // The panel scrolls far enough to show the last change it lists.
    await wheel(page, PANEL, 20_000);
    const p = await box(page, PANEL);
    const last = await box(
      page,
      V2 ? `${PANEL} .yj-thread__in > :last-child` : '.ai__hunk--written >> nth=-1',
    );
    expect(last.bottom).toBeLessThanOrEqual(p.bottom + 1);
    await expectNothingCovered(page, 'visual, panel at the end');
  });

  await test.step('原始碼模式', async () => {
    await editMode(page, 'source');
    await wheel(page, '.editor__doc', 1800);
    await shot(page, 'source-scrolled');
    await expectNothingCovered(page, 'source');
    await editMode(page, 'visual');
  });

  await test.step('窄視窗：邊欄成為抽屜（QC-085），正文與 AI 面板各自捲動', async () => {
    if (V2) {
      test.info().annotations.push({
        type: 'covered in v2 by',
        description:
          'work-v2.spec.ts:154「窄視窗：適配與發布改成單欄」與 layout-matrix-v2.spec.ts:329「editor-* 與右側邊欄」（各寬度，不重疊、不截斷）；v2 沒有側邊欄抽屜',
      });
      return;
    }
    for (const size of [
      { width: 1000, height: 800 },
      { width: 760, height: 800 },
    ]) {
      await page.setViewportSize(size);
      // The drawer starts closed: the text has the room.
      await expect(page.locator('.panel.ai')).toBeHidden();
      await wheel(page, '.editor__doc', 1500);
      await expectNothingCovered(page, `${String(size.width)}px`);
      await showSideTab(page, 'AI');
      await wheel(page, '.panel.ai', 1500);
      await shot(page, `narrow-${String(size.width)}`);
      const p = await box(page, '.panel.ai');
      const tabs = await box(page, '.ai__tabs');
      expect(p.bottom).toBeLessThanOrEqual(size.height + 1);
      expect(tabs.top).toBeGreaterThanOrEqual(p.top - 1);
      await page.keyboard.press('Escape');
      await expect(page.locator('.panel.ai')).toBeHidden();
    }
  });
});
