import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCssVariables, layer } from '@qiu-creator/design-tokens';
import { describe, expect, it } from 'vitest';

/** QC-130: every stacking value comes from the one table (DESIGN.md 層級). */

const root = fileURLToPath(new URL('../../..', import.meta.url));
const DIRS = ['apps/mac/src', 'packages/platform-preview/src', 'packages/markdown-editor-web/src'];

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => ext.test(f))
    .map((f) => path.join(dir, f));
}

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const NAMES = new Map(Object.entries(layer).map(([k, v]) => [`--qc-z-${kebab(k)}`, v]));

describe('stacking layers', () => {
  it('defines every layer as a CSS variable', () => {
    const css = buildCssVariables();
    for (const [name, value] of NAMES) expect(css).toContain(`${name}: ${String(value)};`);
  });

  it('orders the app-wide layers: handles under popovers under modals under toasts and menus', () => {
    const order = [
      layer.sheet,
      layer.handle,
      layer.popover,
      layer.modal,
      layer.viewer,
      layer.toast,
      layer.menu,
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });

  it('takes every z-index in the styles from the table', () => {
    const found: string[] = [];
    let declarations = 0;
    for (const file of DIRS.flatMap((d) => files(d, /\.css$/))) {
      const text = readFileSync(path.join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const [, value = ''] of text.matchAll(/z-index\s*:\s*([^;}]+)/g)) {
        declarations += 1;
        const use = /^var\((--qc-z-[a-z-]+)(?:,\s*(-?\d+))?\)$/.exec(value.trim());
        const known = use === null ? undefined : NAMES.get(use[1] ?? '');
        // A fallback, where a stylesheet has one, repeats the table's value.
        const fallback = use?.[2];
        if (known === undefined || (fallback !== undefined && Number(fallback) !== known))
          found.push(`${file}: ${value.trim()}`);
      }
    }
    expect(declarations).toBeGreaterThan(30);
    expect(found).toEqual([]);
  });

  it('writes no stacking number in the code either', () => {
    const found: string[] = [];
    for (const file of DIRS.flatMap((d) => files(d, /\.tsx?$/))) {
      const text = readFileSync(path.join(root, file), 'utf8');
      for (const [match] of text.matchAll(/zIndex\s*:\s*['"`]?-?\d+/g))
        found.push(`${file}: ${match}`);
    }
    expect(found).toEqual([]);
  });
});
