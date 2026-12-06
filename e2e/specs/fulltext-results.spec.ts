import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { showSideTab } from '../fixtures/side.js';
import { aiPanel, rewriteReply, yejianRewrite, yejianWritten } from '../fixtures/yejian.js';

/*
 * QC-151 全文指令的結果 (decisions 2026-11-29): a 全文 prompt chosen in the AI
 * panel shows its result apart, under 全文結果, to copy (the Markdown as
 * written) or generate again; the article and its history are left as they
 * were. Results stay while the work is open and when it is closed and opened
 * again, until the app quits. A selection rewrite still writes directly.
 * Copying goes to the e2e clipboard stand-in, never the system's.
 * Set QC151_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC151_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc151-${name}.png`) });
}

const panel = aiPanel;
const chips = (page: Page): Locator => panel(page).locator('.ai__preset');
/** These specs stay in the shell they start in (QC_SHELL=v2 is the v2 lane, QC-161). */
const V2 = process.env['QC_SHELL'] === 'v2';
/** A prompt or AI action in v1's AI panel: its chips. */
const aiPreset = (page: Page, name: string): Locator => chips(page).filter({ hasText: name });
/** v2 (QC-209): run a prompt from 頁間's / list. */
async function pickFromSlash(page: Page, name: string): Promise<void> {
  const list = page.getByRole('listbox', { name: '指令' });
  if (!(await list.isVisible())) {
    const box = panel(page).getByRole('textbox', { name: '交代這篇作品' });
    await box.fill('');
    await box.click();
    await page.keyboard.type('/');
  }
  await list
    .getByRole('option')
    .filter({ hasText: `/${name}` })
    .click();
}
/**
 * Run a 全文 prompt: v1 picks it, then 依全文生成; v2 runs it when pressed (M3:
 * suggestions run at once).
 */
async function runFullPrompt(page: Page, name: string): Promise<void> {
  if (V2) {
    await pickFromSlash(page, name);
    return;
  }
  await aiPreset(page, name).click();
  await panel(page).getByRole('button', { name: '依全文生成' }).click();
}
const results = (page: Page): Locator => panel(page).getByRole('region', { name: '全文結果' });
const cards = (page: Page): Locator => results(page).getByRole('article');
const editorText = (page: Page): Locator =>
  page.locator('.tab-pane:not([hidden]) .qc-md-editor__content');

const MD = [
  '# 京都散步',
  '清晨的嵐山竹林小徑人還不多，光從竹葉間落下來。',
  '午後去了南禪寺，水路閣的紅磚拱很好拍。',
  '傍晚在鴨川邊坐了很久，看著天色一點點暗下去。',
].join('\n\n');
const SUMMARY = '**一句話**：京都的一天，從竹林到鴨川。\n\n- 清晨嵐山\n- 午後南禪寺\n- 傍晚鴨川';

interface E2eClipboard {
  text?: string;
}

async function clipboard(app: ElectronApplication): Promise<E2eClipboard | null> {
  return app.evaluate(() => {
    const g = globalThis as { qcE2e?: { clipboard: E2eClipboard | null } };
    return g.qcE2e?.clipboard ?? null;
  });
}

async function e2eSet(
  app: ElectronApplication,
  patch: { clipboardFails?: boolean; clipboard?: null },
): Promise<void> {
  await app.evaluate((_electron, p) => {
    const g = globalThis as { qcE2e?: Record<string, unknown> };
    g.qcE2e = { ...(g.qcE2e ?? {}), ...p };
  }, patch);
}

async function openWork(page: Page, title: string): Promise<void> {
  await goTo(page, '全部作品');
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: new RegExp(title) })
    .click();
}

async function setUp(desktop: Parameters<Parameters<typeof test>[2]>[0]['desktop']) {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const work = await c.works.create({ title: '京都散步', markdown: MD, source: 'mac-app' });
  await c.works.create({
    title: '另一篇草稿',
    markdown: '# 另一篇草稿\n\n還沒寫。',
    source: 'mac-app',
  });
  await c.ai.prompts.create({ name: '文章摘要提取', content: '摘要 {全文}', scene: 'full' });
  await page.reload();
  await openWork(page, '京都散步');
  await expect(editorText(page)).toContainText('鴨川邊');
  await showSideTab(page, 'AI');
  return { c, work };
}

test('全文指令：結果另外顯示、可複製與重新生成，正文與版本都不變（QC-151）', async ({
  desktop,
}) => {
  const { page, app, upstream } = desktop;
  const { c, work } = await setUp(desktop);
  const before = await c.works.get(work.id);
  const versions = (await c.works.revisions(work.id)).items.length;
  const chip = aiPreset(page, '文章摘要提取');

  await test.step('選了全文指令：說明結果另外顯示、不改正文', async () => {
    if (V2) {
      test.info().annotations.push({
        type: 'covered in v2 by',
        description:
          'editor-v2-features.spec.ts:231「D3：全文指令的結果另外顯示，正文不變」（v2 按下就執行，沒有「選了」的說明狀態）',
      });
      return;
    }
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(
      panel(page).getByText('全文指令：讀整篇文章，結果顯示在下方，不改正文'),
    ).toBeVisible();
    await expect(panel(page).getByText('結果會顯示在這裡，可以複製，不會改動正文')).toBeVisible();
    await expect(panel(page).getByRole('button', { name: '依全文生成' })).toBeVisible();
    await shot(page, 'chosen');
  });

  await test.step('生成：結果在「全文結果」，正文、revision、歷史都沒變', async () => {
    upstream.script('anthropic', ok('anthropic', SUMMARY));
    const seen = upstream.seen.length;
    if (V2) await pickFromSlash(page, '文章摘要提取');
    else await panel(page).getByRole('button', { name: '依全文生成' }).click();
    await expect(cards(page)).toHaveCount(1);
    const card = cards(page).first();
    await expect(card).toHaveAccessibleName('文章摘要提取');
    await expect(card.locator('.ft__text')).toHaveText(SUMMARY);
    await expect(results(page).getByText('不寫入正文 · 關閉 App 後清除')).toBeVisible();
    // Length and time in the interface language: 「27 字 · 15:24」.
    await expect(card.locator('.ai__nums')).toHaveText(/^\d+ 字 · \d{2}:\d{2}$/);
    // The prompt read the whole article.
    expect(JSON.stringify(upstream.seen.slice(seen))).toContain('鴨川邊');
    await expect(editorText(page)).not.toContainText('一句話');
    await expect(editorText(page)).toContainText('南禪寺');
    // No 已寫入正文 bar: nothing was written.
    await expect(panel(page).getByRole('status').filter({ hasText: '已寫入正文' })).toHaveCount(0);
    const after = await c.works.get(work.id);
    expect(after.markdown).toBe(before.markdown);
    expect(after.current_revision_id).toBe(before.current_revision_id);
    expect((await c.works.revisions(work.id)).items).toHaveLength(versions);
    await shot(page, 'result');
  });

  await test.step('複製：剪貼簿是 Markdown 原文，按鈕原地顯示「已複製」', async () => {
    await e2eSet(app, { clipboard: null });
    const copy = cards(page).first().getByRole('button', { name: '複製', exact: true });
    await copy.click();
    await expect(cards(page).first().getByRole('button', { name: '已複製' })).toBeVisible();
    expect((await clipboard(app))?.text).toBe(SUMMARY);
    await shot(page, 'copied');
    // A status, not an action: it goes back by itself.
    await expect(
      cards(page).first().getByRole('button', { name: '複製', exact: true }),
    ).toBeVisible();
  });

  await test.step('重新生成：新的結果在最上面，前一個留著，正文仍不變', async () => {
    upstream.script('anthropic', ok('anthropic', '第二版摘要：竹林、水路閣、鴨川。'));
    await cards(page).first().getByRole('button', { name: '重新生成' }).click();
    await expect(cards(page)).toHaveCount(2);
    await expect(cards(page).first().locator('.ft__text')).toHaveText(
      '第二版摘要：竹林、水路閣、鴨川。',
    );
    await expect(cards(page).nth(1).locator('.ft__text')).toHaveText(SUMMARY);
    expect((await c.works.get(work.id)).current_revision_id).toBe(before.current_revision_id);
  });

  await test.step('結果的按鈕是一個工具列：←→ 移動，一個 Tab 停點', async () => {
    const first = cards(page).first();
    await first.getByRole('button', { name: '複製', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(first.getByRole('button', { name: '重新生成' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(first.getByRole('button', { name: /移除「文章摘要提取」的結果/ })).toBeFocused();
  });

  await test.step('關閉作品再打開：結果還在，可以再複製', async () => {
    await page.keyboard.press('Meta+w');
    await expect(page.getByRole('main', { name: '作品庫' })).toBeVisible();
    await openWork(page, '另一篇草稿');
    await showSideTab(page, 'AI');
    await expect(results(page)).toHaveCount(0);
    await openWork(page, '京都散步');
    await showSideTab(page, 'AI');
    await expect(cards(page)).toHaveCount(2);
    await e2eSet(app, { clipboard: null });
    await cards(page).nth(1).getByRole('button', { name: '複製', exact: true }).click();
    expect((await clipboard(app))?.text).toBe(SUMMARY);
  });

  await test.step('移除：焦點到下一個結果的「複製」，全部移除後區塊消失', async () => {
    await cards(page)
      .first()
      .getByRole('button', { name: /移除「文章摘要提取」的結果/ })
      .click();
    await expect(cards(page)).toHaveCount(1);
    await expect(
      cards(page).first().getByRole('button', { name: '複製', exact: true }),
    ).toBeFocused();
    await cards(page)
      .first()
      .getByRole('button', { name: /移除「文章摘要提取」的結果/ })
      .click();
    await expect(results(page)).toHaveCount(0);
  });
});

test('全文結果：複製失敗會說明；選取範圍的改寫仍直接寫入（QC-151）', async ({ desktop }) => {
  const { page, app, upstream } = desktop;
  const { c, work } = await setUp(desktop);
  upstream.script('anthropic', ok('anthropic', SUMMARY));
  await runFullPrompt(page, '文章摘要提取');
  await expect(cards(page)).toHaveCount(1);

  await e2eSet(app, { clipboardFails: true, clipboard: null });
  await cards(page).first().getByRole('button', { name: '複製', exact: true }).click();
  await expect(page.getByText('無法複製到剪貼簿')).toBeVisible();
  await expect(cards(page).first().getByRole('button', { name: '已複製' })).toHaveCount(0);
  await e2eSet(app, { clipboardFails: false });

  // 潤色 with nothing selected rewrites the whole article and writes it, as before.
  if (V2) {
    upstream.script('anthropic', rewriteReply('anthropic', MD.replace('人還不多', '人很少')));
    await yejianRewrite(page, '潤色');
    await expect(yejianWritten(page)).toBeVisible();
  } else {
    await aiPreset(page, '潤色').click();
    upstream.script('anthropic', ok('anthropic', MD.replace('人還不多', '人很少')));
    await panel(page).getByRole('button', { name: '改寫全文' }).click();
    await expect(panel(page).getByRole('status').filter({ hasText: '已寫入正文' })).toBeVisible();
  }
  await expect.poll(async () => (await c.works.get(work.id)).markdown).toContain('人很少');
  // The 全文 result is still there to copy.
  await expect(cards(page)).toHaveCount(1);
});

test('全文結果在深色模式（QC-151）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  await setUp(desktop);
  await page.emulateMedia({ colorScheme: 'dark' });
  upstream.script('anthropic', ok('anthropic', SUMMARY));
  await runFullPrompt(page, '文章摘要提取');
  await expect(cards(page)).toHaveCount(1);
  await shot(page, 'result-dark');
});
