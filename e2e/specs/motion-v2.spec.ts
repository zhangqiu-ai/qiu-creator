import { expect, type Locator, type Page } from '@playwright/test';
import type { CreatorHubClient } from '../../packages/api-client/src/index.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-182 (docs/qc161/motion-v2.md): v2's state changes are drawn, and only with
 * transform and opacity (rule 1): the sidebar collapsing (C1–C3), the
 * inspector opening and closing (B1, B2), a mode change (A2), the one search
 * growing from where it was opened (F1, F2), the segmented indicator (A1) and
 * hover colours (I5). The work column and the sidebar take their final widths
 * on the first frame and keep them. In test mode (motion off) nothing
 * animates and every change is there at once; QC_E2E_MOTION=on runs the
 * in-flight checks at normal speed.
 */

const motionOn = process.env['QC_E2E_MOTION'] === 'on';

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const bar = (page: Page): Locator => pane(page).getByRole('group', { name: '作品列' });
const modes = (page: Page): Locator => bar(page).getByRole('radiogroup', { name: '模式' });
const inspector = (page: Page, name: string): Locator =>
  bar(page).getByRole('toolbar', { name: '檢查器' }).getByRole('button', { name, exact: true });

interface Frame {
  [selector: string]: { width: number; left: number; transform: string; opacity: number } | null;
}

/** Start sampling the elements every frame for `ms` (window.__qcFrames when done). */
function sample(page: Page, selectors: string[], ms: number): Promise<void> {
  return page.evaluate(`(() => {
    window.__qcFrames = null;
    const frames = [];
    const start = performance.now();
    const tick = () => {
      const f = {};
      for (const s of ${JSON.stringify(selectors)}) {
        const el = document.querySelector(s);
        if (el === null) { f[s] = null; continue; }
        // Rounded to 0.1 px: a box under a transform reads back with float noise (851.14 vs 851.1406).
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        f[s] = { width: Math.round(r.width * 10) / 10, left: Math.round(r.left * 10) / 10, transform: cs.transform, opacity: Number(cs.opacity) };
      }
      frames.push(f);
      if (performance.now() - start < ${String(ms)}) requestAnimationFrame(tick);
      else window.__qcFrames = frames;
    };
    requestAnimationFrame(tick);
  })()`);
}

async function frames(page: Page): Promise<Frame[]> {
  await expect.poll(() => page.evaluate<boolean>('window.__qcFrames !== null')).toBe(true);
  return page.evaluate<Frame[]>('window.__qcFrames');
}

/** How far apart the values are (max − min); a missing one makes it Infinity. */
const spread = (values: (number | undefined)[]): number =>
  values.some((v) => v === undefined)
    ? Infinity
    : Math.max(...(values as number[])) - Math.min(...(values as number[]));

const moving = (t: string | undefined) =>
  t !== undefined && t !== 'none' && t !== 'matrix(1, 0, 0, 1, 0, 0)';

/** `expr` over the first element matching `selector` (`el`) and its computed style (`s`). */
const look = <T = unknown>(page: Page, selector: string, expr: string) =>
  page.evaluate<T>(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); const s = getComputedStyle(el); return ${expr}; })()`,
  );

/** Animations running on the page right now (CSS and Web Animations). */
const running = (page: Page) =>
  page.evaluate<number>("document.getAnimations().filter((a) => a.playState === 'running').length");

async function seed(c: CreatorHubClient): Promise<void> {
  await c.works.create({
    title: '阳台种番茄的第一个夏天',
    markdown: '# 阳台种番茄的第一个夏天\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n',
    source: 'mac-app',
  });
}

async function openWork(page: Page): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
  await expect(bar(page)).toBeVisible();
}

test('v2 動效（測試模式）：側欄、檢查器、模式、全域搜尋都立即到位，沒有動畫（QC-182）', async ({
  desktop,
}) => {
  test.skip(motionOn, 'the motion run below covers these at normal speed');
  test.setTimeout(120_000);
  const { page } = desktop;
  await seed(desktop.backend.client);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await openWork(page);

  await page.keyboard.press('Control+Meta+s');
  await expect(nav(page)).toHaveClass(/sb--rail/);
  expect(await running(page)).toBe(0);
  await expect(page.locator('.sb--ghost')).toHaveCount(0);
  await page.keyboard.press('Control+Meta+s');
  await expect(nav(page)).not.toHaveClass(/sb--rail/);

  const open = await inspector(page, 'AI').getAttribute('aria-pressed');
  await inspector(page, 'AI').click();
  await expect(inspector(page, 'AI')).toHaveAttribute(
    'aria-pressed',
    open === 'true' ? 'false' : 'true',
  );
  expect(await running(page)).toBe(0);
  await expect(page.locator('[data-leaving]')).toHaveCount(0);

  await modes(page).getByRole('radio', { name: '適配' }).click();
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  expect(await running(page)).toBe(0);
  await modes(page).getByRole('radio', { name: '創作' }).click();

  await page.keyboard.press('Meta+k');
  await expect(page.getByRole('dialog', { name: '搜尋' })).toBeVisible();
  expect(await running(page)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '搜尋' })).toHaveCount(0);
  await expect(page.locator('[data-leaving]')).toHaveCount(0);
});

test('v2 動效：只動 transform 與 opacity，寬度第一幀就到位；側欄、檢查器、模式、全域搜尋（QC-182）', async ({
  desktop,
}) => {
  test.skip(!motionOn, 'runs with motion on (QC_E2E_MOTION=on)');
  test.setTimeout(120_000);
  const { page } = desktop;
  await seed(desktop.backend.client);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await openWork(page);

  await test.step('C1–C3 側欄收合：寬度立即到位，副本滑走，主欄平移，視窗按鈕不動', async () => {
    const side = 'nav.v2-sb:not(.sb--ghost)';
    const main = '.v2-frame__main';
    const chrome = '.chrome';
    await sample(page, [side, main, '.sb--ghost', chrome], 400);
    await page.keyboard.press('Control+Meta+s');
    const f = await frames(page);
    const after = f.filter((x) => (x[side]?.width ?? 0) < 100);
    expect(after.length).toBeGreaterThan(5);
    // From its first frame as a rail on, the sidebar keeps its width: never laid out frame by frame.
    expect(spread(after.map((x) => x[side]?.width))).toBeLessThanOrEqual(0.1);
    expect(spread(after.map((x) => x[main]?.width))).toBeLessThanOrEqual(0.1);
    expect(after.some((x) => moving(x[main]?.transform))).toBe(true);
    expect(after.some((x) => x['.sb--ghost'] !== null)).toBe(true);
    expect(spread(f.map((x) => x[chrome]?.left))).toBeLessThanOrEqual(0.1);
    await expect(page.locator('.sb--ghost')).toHaveCount(0);
    await page.keyboard.press('Control+Meta+s');
    await expect(nav(page)).not.toHaveClass(/sb--rail/);
    await expect(page.locator('.sb--ghost')).toHaveCount(0);
  });

  await test.step('C1、C2 先後：收合時文字先淡出再移動；展開時先到位、文字再淡入', async () => {
    const main = '.v2-frame__main';
    // The first child only (sample() reads querySelector): morphSidebar gives every child the
    // same animation. Check them each if they ever get their own.
    const ghostLabels = '.sb--ghost > *';
    const labels = 'nav.v2-sb:not(.sb--ghost) > *';
    const start = (t: string | undefined) =>
      /matrix\(1, 0, 0, 1, (-?[\d.]+), 0\)/.exec(t ?? '')?.[1];

    await sample(page, [main, ghostLabels], 500);
    await page.keyboard.press('Control+Meta+s');
    let f = await frames(page);
    // The labels (on the leaving copy) are part way out while the content has not moved yet.
    const first = f.find((x) => x[ghostLabels] !== null);
    const held = f.filter(
      (x) =>
        x[ghostLabels] !== null && start(x[main]?.transform) === start(first?.[main]?.transform),
    );
    expect(held.some((x) => (x[ghostLabels]?.opacity ?? 1) < 0.9)).toBe(true);
    await expect(page.locator('.sb--ghost')).toHaveCount(0);

    await sample(page, [labels, 'nav.v2-sb:not(.sb--ghost)'], 600);
    await page.keyboard.press('Control+Meta+s');
    f = await frames(page);
    const sliding = f.filter((x) => moving(x['nav.v2-sb:not(.sb--ghost)']?.transform));
    expect(sliding.length).toBeGreaterThan(3);
    // While the sidebar slides in, its labels are still hidden; they fade in after.
    expect(sliding.every((x) => (x[labels]?.opacity ?? 0) === 0)).toBe(true);
    const arrived = f.filter((x) => !moving(x['nav.v2-sb:not(.sb--ghost)']?.transform));
    expect(
      arrived.some((x) => (x[labels]?.opacity ?? 0) > 0 && (x[labels]?.opacity ?? 0) < 1),
    ).toBe(true);
    await expect(nav(page)).not.toHaveClass(/sb--rail/);
    await expect(page.locator('.sb--ghost')).toHaveCount(0);
  });

  await test.step('B1、B2 檢查器：正文欄寬度第一幀就到位、只平移；面板從右邊淡入；關閉留下淡出的副本', async () => {
    const work = '.tab-pane:not([hidden]) > main';
    const panel = '.tab-pane:not([hidden]) > .side > .side__panel';
    if ((await inspector(page, 'AI').getAttribute('aria-pressed')) === 'true') {
      await inspector(page, 'AI').click();
      await expect(page.locator('[data-leaving]')).toHaveCount(0);
    }
    await sample(page, [work, panel], 400);
    await inspector(page, 'AI').click();
    let f = await frames(page);
    let open = f.filter((x) => x[panel] !== null && (x[panel]?.width ?? 0) > 0);
    expect(open.length).toBeGreaterThan(5);
    expect(spread(open.map((x) => x[work]?.width))).toBeLessThanOrEqual(0.1);
    expect(open.some((x) => moving(x[work]?.transform))).toBe(true);
    expect(open.some((x) => moving(x[panel]?.transform) && (x[panel]?.opacity ?? 1) < 1)).toBe(
      true,
    );
    expect(moving(open.at(-1)?.[work]?.transform)).toBe(false);

    await sample(page, [work, '[data-leaving]'], 400);
    await inspector(page, 'AI').click();
    f = await frames(page);
    // From the first frame with its new width on, it keeps that width.
    const before = f[0]?.[work]?.width;
    open = f.slice(f.findIndex((x) => x[work]?.width !== before));
    expect(open.length).toBeGreaterThan(5);
    expect(spread(open.map((x) => x[work]?.width))).toBeLessThanOrEqual(0.1);
    expect(f.some((x) => x['[data-leaving]'] !== null)).toBe(true);
    expect(f.some((x) => moving(x[work]?.transform))).toBe(true);
    await expect(page.locator('[data-leaving]')).toHaveCount(0);
  });

  await test.step('A1、A2 模式：內容從右邊 8px 淡入；選中底用 translate 滑動', async () => {
    const stage = '.tab-pane:not([hidden]) > .v2-stage';
    await sample(page, [stage], 300);
    await modes(page).getByRole('radio', { name: '適配' }).click();
    const f = await frames(page);
    const shown = f.filter((x) => (x[stage]?.width ?? 0) > 0);
    expect(shown.some((x) => (x[stage]?.opacity ?? 1) < 1)).toBe(true);
    // Coming from the right: a positive x on the way in.
    expect(
      shown.some((x) => {
        const m = /matrix\(1, 0, 0, 1, ([\d.]+), 0\)/.exec(x[stage]?.transform ?? '');
        return m !== null && Number(m[1]) > 0;
      }),
    ).toBe(true);
    // Once a mode was picked (not on the first draw, data-activation-direction="none") it slides.
    expect(
      await look(page, '.tab-pane:not([hidden]) .ui-seg__indicator', 's.transitionProperty'),
    ).toContain('translate');
    await modes(page).getByRole('radio', { name: '創作' }).click();
  });

  await test.step('F1、F2 全域搜尋：側欄搜尋框打開時從它長出；⌘K 從上方中央', async () => {
    const dialog = page.getByRole('dialog', { name: '搜尋' });
    await nav(page).getByRole('button', { name: '搜尋', exact: true }).click();
    await expect(dialog).toBeVisible();
    const grow = await look(page, '.dialog.palette', '[el.dataset.from, s.animationName]');
    expect(grow).toEqual(['field', 'qc-palette-grow']);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('Meta+k');
    await expect(dialog).toBeVisible();
    const top = await look(
      page,
      '.dialog.palette',
      '[el.dataset.from ?? null, s.animationName, s.animationDuration]',
    );
    expect(top).toEqual([null, 'qc-dialog-in', '0.18s']);
    await page.keyboard.press('Escape');
  });

  await test.step('E1、E2 換頁：內容淡入，頁首不淡入', async () => {
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: '素材庫' })).toBeVisible();
    expect(
      await look(
        page,
        '.shell__main > .page > .page__header, .shell__main > .page > .page__main > .page__header',
        's.animationName',
      ),
    ).toBe('none');
    expect(await look(page, '.shell__main > .page', 's.animationName')).toBe('none');
    expect(
      await look(
        page,
        '.shell__main > .page > :not(.page__header):not(.pr-page__head):not(.page__main), .shell__main > .page > .page__main > :not(.page__header)',
        's.animationName',
      ),
    ).toBe('qc-fade-in');
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
  });

  await test.step('I5 懸停：側欄項目的顏色用 fast 過渡', async () => {
    const d = await look<string>(
      page,
      '.v2-sb .sb__nav[aria-label="素材庫"]',
      's.transitionDuration',
    );
    expect(d.split(', ')[0]).toBe('0.12s');
  });
});
