// QC-212: the app's own icons (apps/mac Icon, packages/platform-icons PlatformIcon) as plain SVG markup for
// the local HTML prototype. sync.mjs bundles this with esbuild (react from apps/mac) and writes assets/icons.js.
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Icon, type IconName } from '../../../../../apps/mac/src/renderer/Icon.js';
import { PLATFORM_IDS, PlatformIcon } from '../../../../../packages/platform-icons/src/index.js';

export function renderIcons(iconSource: string): {
  icons: Record<string, string>;
  platforms: Record<string, string>;
} {
  const src = readFileSync(iconSource, 'utf8');
  const union = src.slice(src.indexOf('export type IconName'), src.indexOf('const PATHS'));
  const names = [...union.matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1] as IconName);
  const icons = Object.fromEntries(
    names.map((n) => [n, renderToStaticMarkup(createElement(Icon, { name: n }))]),
  );
  const platforms = Object.fromEntries(
    PLATFORM_IDS.map((p) => [
      p,
      renderToStaticMarkup(createElement(PlatformIcon, { platform: p, size: 16 })),
    ]),
  );
  return { icons, platforms };
}
