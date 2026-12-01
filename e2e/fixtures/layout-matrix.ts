import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { checkLayout, settle, shootViolations, type LayoutViolation } from './layout.js';

/*
 * QC-159: the width matrix shared by the shell v1 and v2 layout specs
 * (DESIGN.md「自適應收合」「驗收」). Each spec opens a page and hands sweep()
 * the variants it can set (sidebar open or a rail, the right sidebar or
 * inspector open or closed); sweep() runs the checks at every width and
 * verdict() fails on what is not an accepted exception.
 *
 * Shell v1 accepts the first-round violations in e2e/layout-exceptions-v1.json,
 * each linked to the task that replaces or fixes it; that list may only shrink.
 * Shell v2 accepts none. QC_LAYOUT_REPORT=<dir> writes every violation found
 * (exceptions included) as JSON, with outlined screenshots.
 */

export type Lang = 'zh-Hant' | 'zh-Hans' | 'en';
export type Shell = 'v1' | 'v2';
export const LANGS: readonly Lang[] = ['zh-Hant', 'zh-Hans', 'en'];
export const WIDTHS = [760, 1024, 1280, 1440, 1728] as const;
export const HEIGHT = 900;

export interface Size {
  width: number;
  height: number;
}
/** Every width at the standard height. */
export const SIZES: readonly Size[] = WIDTHS.map((width) => ({ width, height: HEIGHT }));
/** Short windows (DESIGN.md V-07): 1024×768 and 760×640. */
export const SHORT_SIZES: readonly Size[] = [
  { width: 1024, height: 768 },
  { width: 760, height: 640 },
];

/** The shell the app runs with: QC_SHELL=v2 turns on the new shell (QC-161 M2). */
export const SHELL: Shell = process.env['QC_SHELL'] === 'v2' ? 'v2' : 'v1';

export interface Variant {
  name: string;
  /** Put the page in this state; false when it cannot exist here (it is skipped). */
  apply: () => Promise<boolean>;
}

interface Exception {
  page: string;
  key: string;
  task: string;
  note?: string;
}
const EXCEPTIONS_V1: readonly Exception[] = (
  JSON.parse(
    readFileSync(fileURLToPath(new URL('../layout-exceptions-v1.json', import.meta.url)), 'utf8'),
  ) as { exceptions: Exception[] }
).exceptions;

export const reportDir = (): string => process.env['QC_LAYOUT_REPORT'] ?? '';

export interface Found extends LayoutViolation {
  page: string;
  lang: Lang;
  width: number;
  height: number;
  variant: string;
  shot?: string;
}

/** Walk the window sizes and variants for the page as it is now; collect what breaks. */
export async function sweep(
  page: Page,
  info: { page: string; lang: Lang; out: string },
  variants: readonly Variant[],
  found: Found[],
  sizes: readonly Size[] = SIZES,
): Promise<void> {
  for (const { width, height } of sizes) {
    await page.setViewportSize({ width, height });
    const at = height === HEIGHT ? String(width) : `${String(width)}x${String(height)}`;
    let checked = 0;
    for (const v of variants) {
      if (!(await v.apply())) continue;
      checked += 1;
      await settle(page);
      const list = await checkLayout(page);
      const fresh = list.filter((x) => !found.some((f) => f.page === info.page && f.key === x.key));
      let shot: string | undefined;
      if (fresh.length > 0 && process.env['QC_LAYOUT_REPORT']) {
        shot = path.join(info.out, `${info.page}-${info.lang}-${at}-${v.name}.png`);
        await shootViolations(page, fresh, shot);
      }
      for (const x of list)
        found.push({
          ...x,
          page: info.page,
          lang: info.lang,
          width,
          height,
          variant: v.name,
          shot,
        });
    }
    // A width where every variant was skipped would pass without being looked at.
    expect(checked, `${info.page} @${at} ${info.lang}: no variant could be set`).toBeGreaterThan(0);
  }
}

/**
 * Fail on what the shell's exception list does not cover (shell v2 has none);
 * write the report when QC_LAYOUT_REPORT is set.
 */
export async function verdict(found: readonly Found[], name: string, shell: Shell): Promise<void> {
  const exceptions = shell === 'v1' ? EXCEPTIONS_V1 : [];
  const dir = process.env['QC_LAYOUT_REPORT'];
  if (dir) await writeFile(path.join(dir, `${name}.json`), `${JSON.stringify(found, null, 2)}\n`);
  const allowed = (f: Found) => exceptions.some((e) => e.page === f.page && e.key === f.key);
  const fresh = new Map<string, Found>();
  for (const f of found)
    if (!allowed(f) && !fresh.has(`${f.page} ${f.key}`)) fresh.set(`${f.page} ${f.key}`, f);
  const lines = [...fresh.values()].map(
    (f) =>
      `${f.page} @${String(f.width)}${f.height === HEIGHT ? '' : `x${String(f.height)}`} ${f.variant} ${f.lang}: ${f.detail}\n    key: ${f.key}`,
  );
  expect(
    lines,
    `版面違規（shell ${shell}${shell === 'v1' ? '，不在 e2e/layout-exceptions-v1.json' : '，v2 沒有例外'}）`,
  ).toEqual([]);
}
