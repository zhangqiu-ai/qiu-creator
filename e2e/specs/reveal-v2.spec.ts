import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test, type Desktop } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';
import { rewriteReply, yejian, yejianRewrite, yejianWritten } from '../fixtures/yejian.js';

/*
 * QC-210 頁間: after a rewrite from the AI panel (QC-209: 頁間's /潤色) is written, the text shows it
 * by hand (motion lane): the eraser rubs the old words out and the pen writes
 * the new ones; every frame that line has words to read, the paragraph never
 * moves, and at the end the text is what was written. With motion off (the
 * normal lane, test mode) the text is final at once and nothing is drawn. A
 * longer change gets the block fallback and the 原文／改後 summary.
 * QC210_FRAMES=<dir> saves the frame log (one row per animation frame).
 */

const MOTION = process.env['QC_E2E_MOTION'] === 'on';
const BODY = [
  '今年春天，我在六平米的阳台上种了四棵番茄。',
  '',
  '三月中旬播种，第七天出芽，第二十天移进大盆。',
  '',
].join('\n');
const SHORT_FROM = '第七天出芽';
const SHORT_TO = '第七天冒出两片子叶';
/** The panel rewrites the paragraph around the selection; only the middle words change. */
const SHORT_PARA = '三月中旬播种，第七天冒出两片子叶，第二十天移进大盆。';
const LONG_FROM = '今年春天，我在六平米的阳台上种了四棵番茄。';
const LONG_TO = '今年春天，阳台只有六平米。\n\n我还是种下了四棵番茄。';

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const layer = (page: Page): Locator => pane(page).locator('.qc-reveal');

async function select(page: Page, text: string): Promise<void> {
  const done = await page.evaluate<boolean>(`(() => {
    const root = document.querySelector('.tab-pane:not([hidden]) .qc-md-editor__content');
    root.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    root.focus({ preventScroll: true });
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const i = n.textContent.indexOf(${JSON.stringify(text)});
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + ${String(text.length)});
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      window.dispatchEvent(new MouseEvent('mouseup'));
      return true;
    }
    return false;
  })()`);
  expect(done).toBe(true);
}

/** Every animation frame from now: the layer's readable count and widest blank, its drawings and the paragraph's top. */
const RECORD = (paragraph: string) => `(() => {
  const log = [];
  window.__qc210 = log;
  const t0 = performance.now();
  const tick = (now) => {
    const pane = document.querySelector('.tab-pane:not([hidden])');
    const layer = pane && pane.querySelector('.qc-reveal');
    const p = pane && Array.from(pane.querySelectorAll('.qc-md-editor__content p')).find((x) => x.textContent.includes(${JSON.stringify(paragraph)}));
    log.push({
      t: Math.round(now - t0),
      drawn: layer ? layer.childElementCount : 0,
      readable: layer && layer.dataset.readable !== undefined ? Number(layer.dataset.readable) : null,
      gap: layer && layer.dataset.gap !== undefined ? Number(layer.dataset.gap) : null,
      em: p ? parseFloat(getComputedStyle(p).fontSize) : null,
      top: p ? Math.round(p.getBoundingClientRect().top * 10) / 10 : null,
      pen: layer ? layer.querySelector('.qc-reveal__pen') !== null : false,
      eraser: layer ? layer.querySelector('.qc-reveal__eraser') !== null : false,
    });
    if (log.length < 600) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

interface Frame {
  t: number;
  drawn: number;
  readable: number | null;
  /** Widest blank on the changed stretch of the line, in px. */
  gap: number | null;
  /** One character's width (the paragraph's font size). */
  em: number | null;
  top: number | null;
  pen: boolean;
  eraser: boolean;
}

async function open(page: Page, desktop: Desktop) {
  const c = desktop.backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', desktop.backend.ai.providerStatus('anthropic').notice.version);
  const work = await c.works.create({ title: '番茄', markdown: BODY, source: 'mac-app' });
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '番茄' }).first().click();
  await expect(content(page)).toContainText(SHORT_FROM);
  await showSideTab(page, 'AI');
  return { work, ai: yejian(page) };
}

const SHORT_CASES = [
  // Longer new words push the rest of the line right as the pen writes.
  { name: '新字較長', to: SHORT_TO, para: SHORT_PARA },
  // Shorter ones pull it back left.
  { name: '新字較短', to: '一周发芽', para: '三月中旬播种，一周发芽，第二十天移进大盆。' },
];

for (const c of SHORT_CASES)
  test(`頁間揭示：短句用筆尖和橡皮，每一格那一行都有字、沒有大於一字的空白、段落不動；測試模式直接到位（${c.name}，QC-210）`, async ({
    desktop,
  }) => {
    const { page, backend, upstream } = desktop;
    const { work, ai } = await open(page, desktop);
    const server = async () => (await backend.client.works.get(work.id)).markdown;

    await select(page, SHORT_FROM);
    await expect(ai.getByRole('button', { name: /^本輪目標/ })).toContainText('原稿 · 選取');
    // Long enough that the drafting nib shows (> 300 ms) before the write.
    upstream.script(
      'anthropic',
      rewriteReply('anthropic', c.para, { pauseAfter: 1, pauseMs: 700 }),
    );
    await page.evaluate(RECORD('二十天'));
    await yejianRewrite(page, '潤色');
    await expect.poll(server).toContain(c.to);
    await expect(content(page)).toContainText(c.to);
    if (MOTION) await expect(layer(page).locator('.qc-reveal__eraser')).toHaveCount(1);
    await expect(layer(page).locator('*')).toHaveCount(0, { timeout: 5000 });
    await expect.poll(() => page.evaluate<number>('window.__qc210.length')).toBeGreaterThan(0);
    const frames = await page.evaluate<Frame[]>('window.__qc210');
    const dir = process.env['QC210_FRAMES'];
    if (dir !== undefined && dir !== '') {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        path.join(dir, `frames-${MOTION ? 'motion' : 'normal'}-${c.name}.json`),
        JSON.stringify(frames, null, 1),
      );
    }
    const playing = frames.filter((f) => f.readable !== null);
    if (MOTION) {
      // The drafting nib came while waiting, the pen and eraser after the write.
      expect(frames.some((f) => f.pen && !f.eraser)).toBe(true);
      expect(playing.length).toBeGreaterThan(10);
      expect(Math.min(...playing.map((f) => f.readable ?? 0))).toBeGreaterThan(0);
      // No hole in the line: the rest of it follows the pen, never more than one character of blank.
      const em = playing.find((f) => f.em !== null)?.em ?? 0;
      expect(em).toBeGreaterThan(0);
      expect(Math.max(...playing.map((f) => f.gap ?? Infinity))).toBeLessThanOrEqual(em);
      // Short: the pen and eraser are done within about 1.2 s.
      const span = (playing[playing.length - 1]?.t ?? 0) - (playing[0]?.t ?? 0);
      expect(span).toBeLessThanOrEqual(1300);
    } else {
      // Test mode: nothing is drawn, the text is final at once.
      expect(frames.every((f) => f.drawn === 0)).toBe(true);
    }
    // The paragraph never moves while it plays.
    const tops = frames.filter((f) => f.readable !== null && f.top !== null).map((f) => f.top);
    expect(new Set(tops).size).toBeLessThanOrEqual(1);
    // The text underneath is exactly what was written.
    expect(await server()).toBe(BODY.replace(SHORT_PARA.replace(SHORT_TO, SHORT_FROM), c.para));
    await expect(content(page).locator('p').nth(1)).toHaveText(c.para);
  });

test('頁間揭示：跨段的改寫改用區塊標記，面板列出原文與改後；立即顯示只結束播放（QC-210）', async ({
  desktop,
}) => {
  const { page, backend, upstream } = desktop;
  const { work, ai } = await open(page, desktop);
  const server = async () => (await backend.client.works.get(work.id)).markdown;

  await select(page, LONG_FROM);
  upstream.script('anthropic', rewriteReply('anthropic', LONG_TO));
  await yejianRewrite(page, '潤色');
  await expect.poll(server).toContain('我还是种下了四棵番茄。');
  const card = yejianWritten(page);
  await expect(card.locator('.yj-diff--long')).toContainText('原文');
  await expect(card.locator('.yj-diff--long')).toContainText(LONG_FROM);
  await expect(card.locator('.yj-diff--long')).toContainText('我还是种下了四棵番茄。');
  if (MOTION) {
    // Block fallback: no pen or eraser; 立即顯示 ends the playback and keeps the write.
    await expect(layer(page).locator('.qc-reveal__line')).toHaveCount(1);
    await expect(layer(page).locator('.qc-reveal__pen, .qc-reveal__eraser')).toHaveCount(0);
    await ai.getByRole('button', { name: '立即顯示' }).click();
  } else {
    await expect(ai.getByRole('button', { name: '立即顯示' })).toHaveCount(0);
  }
  await expect(layer(page).locator('*')).toHaveCount(0);
  await expect(ai.getByRole('button', { name: '立即顯示' })).toHaveCount(0);
  await expect(content(page)).toContainText('我还是种下了四棵番茄。');
  expect(await server()).toContain('我还是种下了四棵番茄。');
});
