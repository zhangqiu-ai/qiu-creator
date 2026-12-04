import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-194: as the rail, the top bar is one band from the window's left edge to its right: the
 * line between the sidebar and the page does not run up through it, and the bar's bottom line
 * goes on under the rail's first row. Below the bar the line is there as before; with the
 * sidebar open nothing changed (the line runs to the top). Read from the window's own pixels
 * (webContents.capturePage), light and dark, on the library and on a work.
 */

interface Strip {
  /** Device pixels per CSS pixel. */
  scale: number;
  width: number;
  height: number;
  /** BGRA, row by row. */
  data: number[];
}

/** The window's pixels in a rectangle of CSS pixels. */
async function capture(
  app: ElectronApplication,
  rect: { x: number; y: number; width: number; height: number },
): Promise<Strip> {
  return app.evaluate(async ({ BrowserWindow }, r) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win === undefined) throw new Error('no window');
    const image = await win.webContents.capturePage(r);
    const size = image.getSize();
    const scale = size.width / r.width;
    return { scale, width: size.width, height: size.height, data: [...image.toBitmap()] };
  }, rect);
}

/** The colour at (x, y) in CSS pixels from the strip's corner. */
function at(strip: Strip, x: number, y: number): [number, number, number] {
  const px = Math.round(x * strip.scale);
  const py = Math.round(y * strip.scale);
  const i = (py * strip.width + px) * 4;
  return [strip.data[i + 2] ?? -1, strip.data[i + 1] ?? -1, strip.data[i] ?? -1];
}

const differs = (a: number[], b: number[]) => a.some((v, i) => Math.abs(v - (b[i] ?? 0)) > 3);

async function settle(page: Page): Promise<void> {
  await page.mouse.move(900, 600);
  await expect
    .poll(() =>
      page.evaluate("document.getAnimations().filter((a) => a.playState === 'running').length"),
    )
    .toBe(0);
  await page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
}

test('v2 側欄收成圖示列：頂列整條連成一片，分隔線不穿過頂列；展開照舊（QC-194）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, app, backend } = desktop;
  const title = '阳台种番茄的第一个夏天';
  await backend.client.works.create({
    title,
    markdown: `# ${title}\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n`,
    source: 'mac-app',
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await switchToV2(page);
  await goTo(page, '全部作品');
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(page.locator('.tab-pane:not([hidden]) .v2-modebar')).toBeVisible();

  const frame = page.locator('.v2-frame');
  const handle = page.locator('.v2-frame__handle');
  const bar = page.locator('.v2-top');

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const state of ['rail', 'open'] as const) {
      if ((state === 'rail') !== ((await frame.getAttribute('data-rail')) !== null))
        await page.keyboard.press('Control+Meta+s');
      if (state === 'rail') await expect(frame).toHaveAttribute('data-rail', '');
      else await expect(frame).not.toHaveAttribute('data-rail', '');
      for (const where of ['作品庫', '作品'] as const) {
        if (where === '作品庫') await goTo(page, '全部作品');
        // Off the work pages the tabs are folded away (QC-197): ⌘1 goes back from anywhere.
        else {
          await page.keyboard.press('Meta+Digit1');
          await expect(page.getByRole('banner', { name: '頂列' })).toHaveAttribute(
            'data-editor',
            '',
          );
        }
        await settle(page);
        const h = await handle.boundingBox();
        const b = await bar.boundingBox();
        if (h === null || b === null) throw new Error('no handle or top bar');
        const x = Math.round(h.x);
        const top = Math.round(b.height);
        const strip = await capture(app, { x: 0, y: 0, width: x + 12, height: top + 40 });
        const label = `${scheme} ${state} ${where}`;
        // Below the bar the line is there, darker or lighter than both sides: the reading
        // sees a 1 px line where there is one.
        const below = top + 20;
        expect(differs(at(strip, x, below), at(strip, x - 3, below)), `${label} 下方左`).toBe(true);
        expect(differs(at(strip, x, below), at(strip, x + 3, below)), `${label} 下方右`).toBe(true);
        // In the bar (its bottom line left out), every row of the line's column.
        const crossing: number[] = [];
        for (let y = 1; y < top - 2; y += 1) {
          const line = at(strip, x, y);
          if (differs(line, at(strip, x - 3, y)) || differs(line, at(strip, x + 3, y)))
            crossing.push(y);
        }
        if (state === 'rail') {
          expect(crossing, `${label}：頂列裡不該有豎線`).toEqual([]);
          // The bar's bottom line, unbroken under the rail, the line's column and the bar.
          const line = at(strip, x + 8, top - 1);
          expect(differs(line, at(strip, x + 8, top - 6)), `${label} 頂列底線`).toBe(true);
          for (const lx of [2, Math.round(x / 2), x - 1, x, x + 1])
            expect(differs(at(strip, lx, top - 1), line), `${label} 底線 @${String(lx)}`).toBe(
              false,
            );
        } else {
          // Open: as before QC-194, the line runs up to the window's top.
          expect(crossing.length, `${label}：展開時照舊`).toBeGreaterThan(top - 8);
        }
      }
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
});
