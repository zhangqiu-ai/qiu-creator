import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-134: closing a dialog, the lightbox or a menu is one smooth fade. Before
 * the fix the still copy that fades out (useExitFade) played its entrance again
 * as it was put in: the scrim vanished for a frame and the dialog panel dropped
 * to 0 and 0.97 and faded back in while the scrim faded out, so the screen
 * flashed twice; the sidebar's copy did the same with its labels when it
 * collapsed; the service card and the tooltips went at once instead of fading
 * (DESIGN.md: popovers leave with a `fast` fade); ⌘W over a dialog closed the
 * whole window. An esc that closed a dialog also reached the page and cleared the
 * selection, so the cards jumped as the dialog faded. The spec switches the window to full motion over the App's own
 * motion IPC (e2e runs with motion off), samples every frame while each layer
 * closes, and checks that each part only fades out (never comes back), keeps its
 * size, that the page under it does not move, and that it is a fade, not a cut.
 * Then the same under Reduce Motion. QC134_TRACE=<dir> saves the frame samples.
 */

interface Part {
  name: string;
  /** Matches the live layer and its fading copy alike. */
  selector: string;
}

interface Sample {
  t: number;
  parts: Record<string, { opacity: number; box: [number, number, number, number] } | null>;
  anchor: [number, number, number, number] | null;
}

/** Starts sampling every frame: each part's visible opacity (its own times its ancestors') and box. */
async function startSampling(page: Page, parts: Part[], anchor: string): Promise<void> {
  await page.evaluate(
    `(() => {
      const parts = ${JSON.stringify(parts)};
      const anchor = ${JSON.stringify(anchor)};
      const frames = [];
      const t0 = performance.now();
      const shown = (el) => {
        let o = 1;
        for (let n = el; n !== null; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
        return o;
      };
      const boxOf = (el) => {
        const r = el.getBoundingClientRect();
        return [r.left, r.top, r.width, r.height];
      };
      window.qc134 = { frames, stop: false };
      const step = () => {
        const sample = {};
        for (const p of parts) {
          let best = null;
          for (const el of document.querySelectorAll(p.selector)) {
            // Not laid out (e.g. the rail's hidden labels): not seen.
            if (el.getClientRects().length === 0) continue;
            const opacity = shown(el);
            if (best === null || opacity > best.opacity) best = { opacity, box: boxOf(el) };
          }
          sample[p.name] = best;
        }
        const a = document.querySelector(anchor);
        frames.push({
          t: Math.round(performance.now() - t0),
          parts: sample,
          anchor: a === null ? null : boxOf(a),
        });
        if (!window.qc134.stop) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    })()`,
  );
  // A few frames of the open layer first.
  await page.waitForTimeout(100);
}

async function stopSampling(page: Page): Promise<Sample[]> {
  // Exits are at most `base` (200 ms); wait well past them.
  await page.waitForTimeout(600);
  return page.evaluate<Sample[]>('(window.qc134.stop = true, window.qc134.frames)');
}

/** What looks wrong in a close: a part that comes back or changes size, a page that moves, a cut. */
function flicker(frames: Sample[], parts: Part[]): string[] {
  const problems: string[] = [];
  for (const { name } of parts) {
    const seq = frames.map((f) => f.parts[name] ?? null);
    const start = seq[0];
    if (start === null || start === undefined || start.opacity < 0.9) {
      problems.push(`${name}: not open when sampling started`);
      continue;
    }
    let low = start.opacity;
    let faded = false;
    for (const [i, s] of seq.entries()) {
      const opacity = s?.opacity ?? 0;
      if (opacity > low + 0.02)
        problems.push(
          `${name}: back up from ${low.toFixed(2)} to ${opacity.toFixed(2)} at ${String(frames[i]?.t)} ms`,
        );
      low = Math.min(low, opacity);
      if (opacity > 0.05 && opacity < 0.95) faded = true;
      if (s !== null && opacity > 0.02) {
        const dw = Math.abs(s.box[2] - start.box[2]);
        const dh = Math.abs(s.box[3] - start.box[3]);
        if (dw > 1 || dh > 1)
          problems.push(
            `${name}: size ${s.box[2].toFixed(0)}×${s.box[3].toFixed(0)} (was ${start.box[2].toFixed(0)}×${start.box[3].toFixed(0)}) at ${String(frames[i]?.t)} ms`,
          );
      }
    }
    if ((seq.at(-1)?.opacity ?? 0) > 0.01) problems.push(`${name}: still showing at the end`);
    if (!faded) problems.push(`${name}: cut, not faded`);
  }
  const first = frames[0]?.anchor ?? null;
  for (const f of frames) {
    if (first === null || f.anchor === null) {
      problems.push(`page: anchor missing at ${String(f.t)} ms`);
      break;
    }
    if (f.anchor.some((v, i) => Math.abs(v - (first[i] ?? 0)) > 0.5)) {
      problems.push(
        `page: moved to ${f.anchor.map((v) => v.toFixed(0)).join(',')} at ${String(f.t)} ms`,
      );
      break;
    }
  }
  return [...new Set(problems)];
}

function keep(name: string, frames: Sample[]): void {
  const dir = process.env['QC134_TRACE'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${name}.json`), `${JSON.stringify(frames, null, 1)}\n`);
}

const DIALOG: Part[] = [
  { name: 'scrim', selector: '.scrim' },
  { name: 'panel', selector: '.scrim > .dialog' },
];

test('關閉對話框、大圖預覽、選單、popover、懸停卡片、工具提示、側欄收合：只淡出一次，不閃、不跳（QC-134）', async ({
  desktop,
}) => {
  // Twenty-eight closes, each sampled for 0.7 s after its layer settled: more than the default 30 s.
  test.setTimeout(120_000);
  const { page, backend, app } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.projects.create({ name: '京都旅行' });
  for (const title of ['京都散步路線', '秋天的咖啡店', '相機入門筆記'])
    await c.works.create({ title, markdown: `# ${title}\n`, source: 'mac-app' });
  await c.assets.upload({ data: await pngBytes(1200, 800, '#9E4428'), filename: 'big.png' });
  await page.reload();
  const nav = page.getByRole('navigation', { name: '主導航' });
  const card = (title: string) =>
    page.locator('.card-grid .wcard', { has: page.locator('.wcard__title', { hasText: title }) });
  await expect(page.locator('.card-grid .wcard')).toHaveCount(3);

  // Full motion, as on the person's Mac: over the same IPC a cooling Mac uses.
  await app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows())
      w.webContents.send('creatorhub:motion-mode-changed', 'auto');
  });
  await expect(page.locator('html')).not.toHaveAttribute('data-motion', 'off');

  const found: Record<string, string[]> = {};
  const check = async (
    name: string,
    parts: Part[],
    anchor: string,
    open: () => Promise<void>,
    close: () => Promise<void>,
  ) => {
    await open();
    // Let the entrance finish (moderate, 280 ms).
    await page.waitForTimeout(450);
    await startSampling(page, parts, anchor);
    await close();
    const frames = await stopSampling(page);
    keep(name, frames);
    found[name] = flicker(frames, parts);
    await expect(page.locator('[data-leaving]')).toHaveCount(0);
  };

  for (const reduced of [false, true]) {
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
    const mode = reduced ? 'reduced' : 'full';
    await nav.getByRole('button', { name: '全部作品', exact: true }).click();
    await expect(card('京都散步路線')).toBeVisible();

    await check(
      `${mode}-project-settings-cancel`,
      DIALOG,
      '[data-project-row]',
      async () => {
        await page.locator('[data-project-row]').first().click({ button: 'right' });
        await page.getByRole('menuitem', { name: '項目設定…' }).click();
        await expect(page.getByRole('dialog', { name: /項目設定/ })).toBeVisible();
      },
      async () => {
        await page
          .getByRole('dialog', { name: /項目設定/ })
          .getByRole('button', { name: '取消' })
          .click();
      },
    );

    const openSettings = async () => {
      await page.locator('[data-project-row]').first().click({ button: 'right' });
      await page.getByRole('menuitem', { name: '項目設定…' }).click();
      await expect(page.getByRole('dialog', { name: /項目設定/ })).toBeVisible();
    };
    await check(
      `${mode}-project-settings-save`,
      DIALOG,
      '[data-project-row]',
      openSettings,
      async () => {
        await page
          .getByRole('dialog', { name: /項目設定/ })
          .getByRole('button', { name: '儲存' })
          .click();
      },
    );
    // ⌘W from the menu bar (how the key reaches the App on the Mac) closes the dialog,
    // not the window.
    await check(
      `${mode}-project-settings-cmd-w`,
      DIALOG,
      '[data-project-row]',
      openSettings,
      async () => {
        await app.evaluate(({ Menu }) => {
          Menu.getApplicationMenu()?.getMenuItemById('tab-close')?.click();
        });
      },
    );
    expect(page.isClosed()).toBe(false);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await check(
      `${mode}-confirm-esc`,
      DIALOG,
      '.card-grid .wcard',
      async () => {
        await card('京都散步路線').click({ modifiers: ['Meta'] });
        await card('相機入門筆記').click({ modifiers: ['Meta'] });
        await card('京都散步路線').click({ button: 'right' });
        await page.getByRole('menuitem', { name: /^刪除…/ }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
      },
      async () => {
        await page.keyboard.press('Escape');
      },
    );
    await page.keyboard.press('Escape');

    await check(
      `${mode}-context-menu-esc`,
      [{ name: 'menu', selector: '.ctx-menu' }],
      '.card-grid .wcard',
      async () => {
        await card('秋天的咖啡店').click({ button: 'right' });
        await expect(page.getByRole('menu')).toBeVisible();
      },
      async () => {
        await page.keyboard.press('Escape');
      },
    );

    await check(
      `${mode}-dropdown-esc`,
      [{ name: 'menu', selector: '.new-menu__pop' }],
      '.card-grid .wcard',
      async () => {
        await page.getByRole('main').getByRole('button', { name: '新建', exact: true }).click();
        await expect(page.getByRole('menuitem').first()).toBeFocused();
      },
      async () => {
        await page.keyboard.press('Escape');
      },
    );

    // The 篩選 popover (QC-134 follow-up): every way it closes.
    const FILTER: Part[] = [{ name: 'popover', selector: '.fmenu__pop' }];
    const filterButton = page.getByRole('main').getByRole('button', { name: /^篩選/ });
    const openFilter = async () => {
      await filterButton.click();
      await expect(page.getByRole('dialog', { name: '篩選' })).toBeVisible();
    };
    /** A press outside it: on the page title, which does nothing itself. */
    const outside = async () => {
      await page.getByRole('main').locator('h1').first().click();
    };
    await check(`${mode}-popover-esc`, FILTER, '.card-grid .wcard', openFilter, async () => {
      await page.keyboard.press('Escape');
    });
    await check(`${mode}-popover-outside`, FILTER, '.card-grid .wcard', openFilter, outside);
    await check(`${mode}-popover-toggle`, FILTER, '.card-grid .wcard', openFilter, async () => {
      await filterButton.click();
    });
    // Picking keeps it open (type and status are picked together); then a press outside.
    await check(
      `${mode}-popover-pick-then-outside`,
      FILTER,
      '.card-grid .wcard',
      async () => {
        await openFilter();
        await page
          .getByRole('dialog', { name: '篩選' })
          .getByRole('radio', { name: /^文章/ })
          .click();
        await expect(page.getByRole('dialog', { name: '篩選' })).toBeVisible();
      },
      outside,
    );
    await openFilter();
    await page
      .getByRole('dialog', { name: '篩選' })
      .getByRole('radio', { name: /^全部/ })
      .first()
      .click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.card-grid .wcard')).toHaveCount(3);

    // A toast closed by its ✕ fades out; the others (none here) would close the gap.
    await check(
      `${mode}-toast-close`,
      [{ name: 'toast', selector: '[data-toast]' }],
      '.card-grid .wcard',
      async () => {
        await card('相機入門筆記').click({ button: 'right' });
        await page.getByRole('menuitem', { name: '改狀態' }).hover();
        await page.getByRole('menuitemradio', { name: reduced ? '待發布' : '待審核' }).click();
        await expect(page.locator('[data-toast]')).toHaveCount(1);
      },
      async () => {
        await page.locator('[data-toast] .btn--icon').click();
      },
    );

    // The service card (a HoverCard) fades out like a popover when the pointer leaves.
    await check(
      `${mode}-hover-card`,
      [{ name: 'card', selector: '.sb__pop' }],
      '.card-grid .wcard',
      async () => {
        await page.locator('.sb__dot').hover();
        await expect(page.locator('.sb__pop')).toBeVisible();
      },
      async () => {
        await page.mouse.move(900, 600);
      },
    );

    // Collapsing the sidebar: its copy slides away and fades; the labels never fade in again.
    await check(
      `${mode}-sidebar-collapse`,
      [{ name: 'labels', selector: '.sb .sb__label' }],
      'html',
      async () => {
        await expect(
          page.getByRole('group', { name: '視窗控制' }).getByRole('button', { name: '收起側欄' }),
        ).toBeVisible();
      },
      async () => {
        await page
          .getByRole('group', { name: '視窗控制' })
          .getByRole('button', { name: '收起側欄' })
          .click();
      },
    );
    // A rail tooltip fades out (it stays on screen while it does) and keeps its text.
    await check(
      `${mode}-tooltip`,
      [{ name: 'tip', selector: '.tip' }],
      '.card-grid .wcard',
      async () => {
        await nav.getByRole('button', { name: '素材庫', exact: true }).hover();
        await expect(page.getByRole('tooltip')).toHaveText('素材庫');
      },
      async () => {
        await page.mouse.move(900, 600);
      },
    );
    await page
      .getByRole('group', { name: '視窗控制' })
      .getByRole('button', { name: '展開側欄' })
      .click();
    await expect(
      page.getByRole('group', { name: '視窗控制' }).getByRole('button', { name: '收起側欄' }),
    ).toBeVisible();

    await nav.getByRole('button', { name: '素材庫', exact: true }).click();
    const tile = page.locator('.atile', { hasText: 'big.png' });
    await expect(tile).toBeVisible();
    await check(
      `${mode}-lightbox-esc`,
      [{ name: 'viewer', selector: '.lightbox' }],
      '.atile',
      async () => {
        await tile.focus();
        await page.keyboard.press(' ');
        await expect(page.getByRole('dialog', { name: /大圖預覽/ })).toBeVisible();
      },
      async () => {
        await page.keyboard.press('Escape');
      },
    );
  }

  expect(found).toEqual(Object.fromEntries(Object.keys(found).map((k) => [k, []])));
});
