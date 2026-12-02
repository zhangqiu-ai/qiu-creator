import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { showStage } from '../fixtures/side.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-184: the boundary of every floating layer in shell v2 stands out from what
 * is behind it, light and dark (WCAG 1.4.11 non-text contrast, ≥ 3:1; QC-140).
 * Each layer is opened and measured where it is: its own edge (or its fill,
 * when that is what sets it apart) against the colour behind it at its edge.
 * QC184_SHOTS=<dir> saves one picture per layer and scheme.
 */

const BODY = '# 番茄\n\n第一段，說說今年三月的事。\n\n第二段，說說光。\n\n尾段。\n';

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');

function luminance(rgb: readonly number[]): number {
  const [r = 0, g = 0, b = 0] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast of two `rgb()`／`rgba()` strings (the second composited as opaque). */
function contrast(a: string, b: string): number {
  const parse = (css: string) => (css.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const [hi = 0, lo = 0] = [luminance(parse(a)), luminance(parse(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

interface Boundary {
  /** The layer's own edge: colour and width (0 when it has none). */
  edge: string;
  edgeWidth: number;
  fill: string;
  /** What is behind it, at its left edge. */
  behind: string;
  shadow: string;
}

/** Page-side, from the layer's box: its edge and fill, and the opaque colour just outside it. */
function measure(el: unknown): Boundary {
  const w = globalThis as unknown as {
    getComputedStyle: (e: unknown) => {
      borderTopColor: string;
      borderTopWidth: string;
      backgroundColor: string;
      boxShadow: string;
    };
    document: { elementsFromPoint: (x: number, y: number) => unknown[] };
  };
  const box = el as {
    getBoundingClientRect: () => { left: number; top: number; height: number };
    contains: (e: unknown) => boolean;
  };
  const cs = w.getComputedStyle(el);
  const r = box.getBoundingClientRect();
  const opaque = (c: string) => c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent';
  let behind = 'rgb(255, 255, 255)';
  for (const e of w.document.elementsFromPoint(Math.max(1, r.left - 3), r.top + r.height / 2)) {
    const c = w.getComputedStyle(e).backgroundColor;
    if (opaque(c) && !box.contains(e)) {
      behind = c;
      break;
    }
  }
  return {
    edge: cs.borderTopColor,
    edgeWidth: parseFloat(cs.borderTopWidth),
    fill: cs.backgroundColor,
    behind,
    shadow: cs.boxShadow,
  };
}

/** The layer and what is round it (not the whole window), for the acceptance pictures. */
async function shot(page: Page, name: string, scheme: string, box: Locator): Promise<void> {
  const dir = process.env['QC184_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  const b = await box.boundingBox();
  const view = page.viewportSize();
  if (b === null || view === null) return;
  const pad = 56;
  const x = Math.max(0, b.x - pad);
  const y = Math.max(0, b.y - pad);
  await page.screenshot({
    path: path.join(dir, `qc184-${name}-${scheme}.png`),
    clip: {
      x,
      y,
      width: Math.min(view.width - x, b.width + pad * 2),
      height: Math.min(view.height - y, b.height + pad * 2),
    },
  });
}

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

/** One floating layer: how to open it, and which element is its box. */
interface Layer {
  name: string;
  open: (page: Page) => Promise<Locator>;
  close: (page: Page) => Promise<void>;
}

const escape = async (page: Page): Promise<void> => {
  await page.keyboard.press('Escape');
};

const LAYERS: readonly Layer[] = [
  {
    name: '選取工具列',
    open: async (page) => {
      await select(page, '第二段');
      const bar = page.locator('.ftb');
      await expect(bar).toBeVisible();
      return bar;
    },
    close: escape,
  },
  {
    name: '問 AI 清單',
    open: async (page) => {
      await select(page, '第二段');
      await page
        .getByRole('toolbar', { name: 'AI 工具' })
        .getByRole('button', { name: '問 AI', exact: true })
        .click();
      const list = page.locator('.ftb2__pop, .qpop').first();
      await expect(list).toBeVisible();
      return list;
    },
    close: escape,
  },
  {
    name: '工作區選單',
    open: async (page) => {
      await nav(page).getByRole('button', { name: '工作區選單', exact: true }).click();
      const menu = page.getByRole('menu').last();
      await expect(menu).toBeVisible();
      return menu;
    },
    close: escape,
  },
  {
    name: '分頁的右鍵選單',
    open: async (page) => {
      await page
        .getByRole('tablist', { name: '已開啟的作品' })
        .getByRole('tab', { name: /番茄/ })
        .click({ button: 'right' });
      const menu = page.locator('.ctx-menu').last();
      await expect(menu).toBeVisible();
      return menu;
    },
    close: escape,
  },
  {
    name: '下拉選單（標題來源）',
    open: async (page) => {
      await showStage(page, 'adapt');
      await pane(page).getByRole('combobox', { name: '標題來源' }).click();
      const list = page.getByRole('listbox').last();
      await expect(list).toBeVisible();
      return list;
    },
    close: async (page) => {
      await escape(page);
      await showStage(page, 'create');
    },
  },
  {
    name: '提示（toast）',
    open: async (page) => {
      // A second work open, so closing one leaves the other: its 「已關閉」 notice is a toast.
      await nav(page)
        .getByRole('button', { name: /^全部作品/ })
        .first()
        .click();
      await page.locator('.card-grid .wcard').filter({ hasText: '甜椒' }).first().click();
      // Its own text, so this waits for the second work and not the first still in front.
      await expect(content(page)).toContainText('甜椒專屬');
      await content(page).focus();
      await page.keyboard.press('Meta+w');
      const toast = page.locator('[data-toast]').first();
      await expect(toast).toBeVisible();
      await expect(toast).toHaveCSS('transform', 'none');
      return toast;
    },
    close: () => Promise.resolve(),
  },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const layer of LAYERS) {
    test(`v2 浮動層的邊界對比 ≥ 3:1：${layer.name}（${scheme}，QC-184）`, async ({ desktop }) => {
      const { page, backend } = desktop;
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ colorScheme: scheme });
      await backend.client.works.create({ title: '番茄', markdown: BODY, source: 'mac-app' });
      await backend.client.works.create({
        title: '甜椒',
        markdown: `${BODY}\n甜椒專屬的一段。\n`,
        source: 'mac-app',
      });
      await switchToV2(page);
      await page.emulateMedia({ colorScheme: scheme });
      await nav(page)
        .getByRole('button', { name: /^全部作品/ })
        .first()
        .click();
      await page.locator('.card-grid .wcard').filter({ hasText: '番茄' }).first().click();
      await expect(content(page)).toContainText('第二段');

      const box = await layer.open(page);
      await shot(page, layer.name.replace(/[（）() ]/g, ''), scheme, box);
      const b = await box.evaluate(measure);
      const edgeRatio = b.edgeWidth > 0 ? contrast(b.edge, b.behind) : 0;
      const fillRatio = contrast(b.fill, b.behind);
      console.log(
        `LAYER ${layer.name} ${scheme} edge=${b.edge} w=${String(b.edgeWidth)} (${edgeRatio.toFixed(2)}) fill=${b.fill} (${fillRatio.toFixed(2)}) behind=${b.behind}`,
      );
      expect(
        Math.max(edgeRatio, fillRatio),
        `${layer.name}: edge ${edgeRatio.toFixed(2)}:1, fill ${fillRatio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(3);
      await layer.close(page);
    });
  }
}
