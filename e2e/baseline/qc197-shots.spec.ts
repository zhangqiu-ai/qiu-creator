import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { showStage, sideToggle, stageFan } from '../fixtures/side.js';

/*
 * QC-197 evidence: the App in the states of the prototype's shots (docs/evidence/qc197/shots),
 * 1440×820 or 760×820 like them and named as them, so each can be set beside its prototype
 * frame; then the shots the prototype has none of (Reduce Transparency, Reduce Motion).
 * backdrop.json holds the fan's frame times (ms) with and without the blur. Not part of the suite:
 *
 *   QC_SHELL=v2 QC197_SHOTS=<dir> pnpm exec playwright test --config=e2e/baseline/playwright.config.ts qc197-shots
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC197_SHOTS'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc197', 'app');

const TITLES = ['阳台种番茄的第一个夏天', '京都红叶季五日散步路线', '手冲咖啡入门：五个变量'];
const BODY = [
  '今年春天，我在六平米的阳台上种了四棵番茄。三月中旬播种，第七天出芽，第二十天移进大盆。',
  '阳台朝南，每天能晒到六个小时，浇水在早上七点前。土用的是园艺店的营养土，混了三分之一的珍珠岩。',
  '五月第一次开花，我用棉签给每朵花授粉，第一批果子在六月底转红。那天早上我在阳台站了很久。',
  '最难的是七月的连续高温，叶子卷边，我把遮阳网拉到一半，傍晚再喷一次水，总算撑过去了。',
  '八月收了第一篮，一共三十七颗，最大的一颗一百二十克，切开是沙瓤的。',
]
  .flatMap((p) => [p, p])
  .join('\n\n');

const W = 1440;
const H = 820;
const pane = (page: Page) => page.locator('.tab-pane:not([hidden])');

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
}

async function away(page: Page): Promise<void> {
  await page.mouse.move(900, 300);
  await expect(stageFan(page)).not.toHaveAttribute('data-open', '');
}

async function hoverFan(page: Page): Promise<void> {
  const box = await stageFan(page).boundingBox();
  if (box === null) throw new Error('no fan');
  await page.mouse.move(box.x + 20, box.y + box.height - 20);
  await expect(stageFan(page)).toHaveAttribute('data-open', '');
}

async function pair(page: Page, rest: string, open: string): Promise<void> {
  await away(page);
  await shot(page, rest);
  await hoverFan(page);
  await shot(page, open);
}

interface Frames {
  median: number;
  p95: number;
  max: number;
  over20: number;
  frames: number;
}

/** Frame times (ms) over a few hundred frames while the fan opens and closes. */
async function frameTimes(page: Page): Promise<Frames> {
  await hoverFan(page);
  const run = page.evaluate<Frames>(`new Promise((done) => {
    const t = []; let last = performance.now(); let n = 0;
    const step = (now) => { t.push(now - last); last = now; if (++n < 240) requestAnimationFrame(step);
      else { t.sort((a, b) => a - b); done({ median: t[Math.floor(t.length / 2)], p95: t[Math.floor(t.length * 0.95)],
        max: t[t.length - 1], over20: t.filter((x) => x > 20).length, frames: t.length }); } };
    requestAnimationFrame(step);
  })`);
  for (let i = 0; i < 4; i += 1) {
    await away(page);
    await hoverFan(page);
  }
  return run;
}

test('QC-197 shots', async ({ desktop }) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const { page, backend } = desktop;
  for (const title of TITLES)
    await backend.client.works.create({
      title,
      markdown: `# ${title}\n\n${BODY}\n`,
      source: 'mac-app',
    });
  await page.setViewportSize({ width: W, height: H });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
  for (const title of TITLES) {
    await goTo(page, '全部作品');
    await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
    await expect(pane(page).locator('.v2-modebar')).toBeVisible();
  }
  await page.keyboard.press('Meta+Digit1');
  await expect(pane(page)).toContainText(TITLES[0] ?? '');

  await pair(page, '01-創作-收合-1440', '02-創作-展開-1440');
  await showStage(page, 'adapt');
  await pair(page, '03-適配-收合', '04-適配-展開');
  await showStage(page, 'publish');
  await pair(page, '05-發布-收合', '06-發布-展開');

  // 適配 with the original scrolled to its end.
  await showStage(page, 'adapt');
  await away(page);
  await page.evaluate(
    `{ const el = document.querySelector('.tab-pane:not([hidden]) > main .editor__doc'); el.scrollTop = el.scrollHeight; }`,
  );
  await shot(page, '07-適配-左欄長內容-捲到底');
  await showStage(page, 'create');

  await page.setViewportSize({ width: 760, height: H });
  await away(page);
  await shot(page, '08b-760-創作-收合');
  await hoverFan(page);
  await shot(page, '08-760-創作-展開');
  // The hit area: what takes a click, tinted.
  await page.addStyleTag({
    content:
      '.v2-fan__hit { outline: 2px dashed rgb(220 38 38); background: rgb(220 38 38 / .18) !important; }',
  });
  await shot(page, '14-命中範圍');
  await page.evaluate(`document.querySelectorAll('style').forEach((s) => {
    if (s.textContent.includes('220 38 38')) s.remove();
  })`);
  // 適配 under 860: 發布資料 alone, scrolled to its end.
  await showStage(page, 'adapt');
  await away(page);
  await page.evaluate(
    `{ const p = document.querySelector('.tab-pane:not([hidden]) > .v2-stage > .panel .pd'); p.scrollTop = p.scrollHeight; }`,
  );
  await shot(page, '07b-760-適配-發布資料-捲到底');
  await showStage(page, 'create');

  // The toast steps aside at 760, keeps the middle at 1440.
  for (const [width, name] of [
    [760, '17-760-toast讓位'],
    [W, '17b-1440-toast'],
  ] as const) {
    await page.setViewportSize({ width, height: H });
    await page.locator('.v2-top__new button').click();
    await page
      .getByRole('menu', { name: '新建作品' })
      .getByRole('menuitem', { name: '文章' })
      .click();
    await pane(page).locator('main.editor .qc-md-editor__content').click();
    await page.keyboard.press('Meta+w');
    await expect(page.locator('.toast-stack .toast').first()).toBeVisible();
    await away(page);
    await shot(page, name);
    await page.locator('.toast-stack .toast').first().getByRole('button', { name: '關閉' }).click();
  }
  await page.keyboard.press('Meta+Digit1');

  // Rail + the right panel: the fan follows the column's edge.
  await page.keyboard.press('Control+Meta+s');
  await sideToggle(page).click();
  await away(page);
  await shot(page, '18b-側欄圖示列-右側面板');
  await sideToggle(page).click();
  await page.keyboard.press('Control+Meta+s');

  // The slash menu over the fan.
  await page.evaluate(
    `{ const el = document.querySelector('.tab-pane:not([hidden]) .editor__doc'); el.scrollTop = el.scrollHeight; }`,
  );
  // At the end of the last line (it is one line at 1440): right of its text.
  const last = pane(page).locator('.qc-md-editor__content p').last();
  const lastBox = await last.boundingBox();
  if (lastBox === null) throw new Error('no last line');
  await last.click({ position: { x: lastBox.width - 2, y: lastBox.height / 2 } });
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  await page.waitForTimeout(300);
  await shot(page, '18c-斜線選單');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+z');
  await page.keyboard.press('Meta+z');

  // A file over the text: the fan at 35%.
  await page.evaluate(`{
    const el = document.querySelector('.tab-pane:not([hidden]) .editor__doc');
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'a.png', { type: 'image/png' }));
    const r = el.getBoundingClientRect();
    const at = { clientX: r.left + r.width / 2, clientY: r.top + 200, dataTransfer: dt, bubbles: true, cancelable: true };
    el.dispatchEvent(new DragEvent('dragenter', at));
    el.dispatchEvent(new DragEvent('dragover', at));
  }`);
  await expect(pane(page).locator('.drop')).toBeVisible();
  await shot(page, '18d-拖放提示');
  await page.evaluate(
    `document.querySelector('.tab-pane:not([hidden]) .editor__doc').dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: document.body }))`,
  );
  await expect(pane(page).locator('.drop')).toHaveCount(0);

  // Keyboard: Tab in, → moves the ring to 適配, 創作 stays chosen.
  await page.locator('.tab-pane:not([hidden]) .v2-status').click();
  await page
    .getByRole('radiogroup', { name: '工作階段' })
    .getByRole('radio', { name: '創作' })
    .focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight');
  await shot(page, '15-鍵盤焦點');
  await page.keyboard.press('Escape');
  await page.locator('.tab-pane:not([hidden]) .v2-status').click();

  // Off the work pages, the menu, and back (the tabs unfold).
  await goTo(page, '全部作品');
  await page.mouse.move(900, 300);
  await shot(page, '12-非作品頁-頂列');
  await page.locator('.v2-top__open-btn').click();
  await expect(page.getByRole('menu', { name: '已開的作品' })).toBeVisible();
  await shot(page, '12b-非作品頁-選單');
  await page.keyboard.press('Escape');
  // Back from 作品庫: the tabs unfold (each shot takes some ms itself; the names are the aims).
  await page.waitForTimeout(600);
  await page.keyboard.press('Meta+Digit1');
  const start = Date.now();
  for (const at of [0, 60, 120, 200, 400]) {
    const wait = at - (Date.now() - start);
    if (wait > 0) await page.waitForTimeout(wait);
    await page.screenshot({
      path: path.join(OUT, `09-回到作品頁-分頁出現-${String(at)}ms.png`),
      clip: { x: 0, y: 0, width: W, height: 120 },
    });
  }
  await expect(stageFan(page)).toBeVisible();

  // Dark.
  await page.emulateMedia({ colorScheme: 'dark' });
  await away(page);
  await shot(page, '10-深色-收合');
  await showStage(page, 'adapt');
  await hoverFan(page);
  await shot(page, '11-深色-展開-適配');
  await showStage(page, 'create');
  await page.emulateMedia({ colorScheme: 'light' });

  // Reduce Transparency: opaque plates, no blur.
  const cdp = await page.context().newCDPSession(page);
  const blur = await frameTimes(page);
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
  });
  const noBlur = await frameTimes(page);
  const filter = await page.evaluate<string>(
    `getComputedStyle(document.querySelector('.v2-fan:not([data-away]) .v2-fan__plate--glass')).backdropFilter`,
  );
  await shot(page, '20-減少透明度-展開');
  await away(page);
  await shot(page, '20b-減少透明度-收合');
  await cdp.send('Emulation.setEmulatedMedia', { features: [] });
  writeFileSync(
    path.join(OUT, 'backdrop.json'),
    `${JSON.stringify({ frameMs: { blur, noBlur }, reducedTransparencyFilter: filter }, null, 2)}\n`,
  );

  // Reduce Motion: the fan opens at once, nothing grows or slides.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await hoverFan(page);
  await shot(page, '21-減少動態效果-展開');
  await away(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
});
