import { describe, expect, it } from 'vitest';
import {
  duration,
  spring,
  buildCssVariables,
  COLOR_TOKENS,
  cssVar,
  cssVarName,
  palettes,
  TRANSLUCENT_TOKENS,
  V2_COLOR_TOKENS,
  V2_LEGACY_MAP,
  v2Layout,
  v2Palettes,
  v2VarName,
} from '../src/index.js';

/** WCAG relative luminance contrast for #rrggbb colors. */
function contrast(a: string, b: string): number {
  const lum = (hex: string): number => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('design tokens', () => {
  it('defines every token in both schemes', () => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const token of COLOR_TOKENS) {
        expect(palettes[scheme][token]).toMatch(
          TRANSLUCENT_TOKENS.includes(token) ? /^rgba\(/ : /^#[0-9a-f]{6}$/,
        );
      }
    }
  });

  it('uses the approved 暖白克制 values from DESIGN.md', () => {
    expect(palettes.light).toMatchObject({ bg: '#f6f5f1', ink: '#1c1b19', accent: '#2f4fcf' });
    expect(palettes.dark).toMatchObject({ bg: '#161615', ink: '#eceae4', accent: '#8ea2ff' });
  });

  it('maps token names to kebab-case CSS variables', () => {
    expect(cssVarName('ink2')).toBe('--qc-ink2');
    expect(cssVarName('accentSoft')).toBe('--qc-accent-soft');
    expect(cssVar('shadowCard')).toBe('var(--qc-shadow-card)');
  });

  it('emits light, dark and pinned-theme blocks with radius and motion constants', () => {
    const css = buildCssVariables();
    expect(css).toContain('--qc-bg: #f6f5f1;');
    expect(css).toContain('--qc-radius-control: 7px;');
    expect(css).toContain('--qc-motion-hover: 120ms cubic-bezier(0.22, 1, 0.36, 1);');
    // DESIGN.md「動效」(QC-065).
    expect(css).toContain('--qc-dur-fast: 120ms;');
    expect(css).toContain('--qc-dur-moderate: 240ms;');
    expect(css).toContain('--qc-ease-out: cubic-bezier(0.22, 1, 0.36, 1);');
    expect(css).toContain('--qc-ease-in-out: cubic-bezier(0.45, 0, 0.25, 1);');
    expect(css).toContain('prefers-color-scheme: dark');
    expect(css).toContain(":root[data-theme='dark']");
  });

  it('keeps text on bg/surface/sunken and status colors on their soft fill at WCAG AA (min 4.74)', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const p = palettes[scheme];
      const pairs: [string, string][] = [];
      for (const bg of [p.bg, p.surface, p.sunken]) {
        for (const fg of [p.ink, p.ink2, p.ink3]) pairs.push([fg, bg]);
      }
      pairs.push(
        [p.accent, p.accentSoft],
        [p.ok, p.okSoft],
        [p.warn, p.warnSoft],
        [p.bad, p.badSoft],
        [p.onAccent, p.accent],
        // 搜尋高亮 (QC-079): the marked words stay readable on the yellow.
        [p.onHit, p.hit],
      );
      // Accent and status colours are also used as plain text (links, tabs, error lines) (QC-038).
      for (const bg of [p.bg, p.surface, p.sunken]) {
        for (const fg of [p.accent, p.ok, p.warn, p.bad]) pairs.push([fg, bg]);
      }
      for (const [fg, bg] of pairs) {
        expect(contrast(fg, bg), `${scheme} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.74);
      }
    }
  });
});

describe('motion tokens (DESIGN.md 動效)', () => {
  it('springs never bounce past 0.15 and blocking motion stays within moderate', () => {
    for (const s of Object.values(spring)) expect(s.bounce).toBeLessThanOrEqual(0.15);
    expect(duration.instant).toBeLessThan(duration.fast);
    expect(duration.fast).toBeLessThan(duration.base);
    expect(duration.base).toBeLessThan(duration.moderate);
    expect(duration.moderate).toBe(240);
  });
});

describe('v2 tokens (QC-161 M2, PT-20261130-003)', () => {
  const schemes = ['light', 'dark'] as const;

  it('defines every v2 token as an opaque colour in both schemes, under --ui-* names', () => {
    for (const scheme of schemes)
      for (const token of V2_COLOR_TOKENS)
        expect(v2Palettes[scheme][token]).toMatch(/^#[0-9a-f]{6}$/);
    expect(v2VarName('textMuted')).toBe('--ui-text-muted');
    expect(v2VarName('bgApp')).toBe('--ui-bg-app');
  });

  it('uses the Token board values, with the four moved for contrast', () => {
    expect(v2Palettes.light).toMatchObject({
      textMuted: '#686873',
      statusSuccess: '#1a6e4f',
      statusWarning: '#85580f',
      borderControl: '#8c8c97',
      actionPrimary: '#242429',
      accentAi: '#6c58a8',
    });
    expect(v2Palettes.dark).toMatchObject({ borderControl: '#6f6f7a', textPrimary: '#f0f0f3' });
  });

  it('keeps text and status colours at 4.5:1 on every background they sit on', () => {
    const backgrounds = ['bgApp', 'bgSurface', 'bgPanel', 'bgHover', 'bgSelected'] as const;
    const text = [
      'textPrimary',
      'textSecondary',
      'textMuted',
      'accentAi',
      'statusSuccess',
      'statusWarning',
      'statusError',
    ] as const;
    for (const scheme of schemes) {
      const p = v2Palettes[scheme];
      for (const fg of text)
        for (const bg of backgrounds)
          expect(contrast(p[fg], p[bg]), `${scheme} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      // The one primary button's label.
      expect(contrast(p.onActionPrimary, p.actionPrimary)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps each status colour at 4.5:1 on its own subtle tint (QC-161 M6)', () => {
    for (const scheme of schemes) {
      const p = v2Palettes[scheme];
      expect(contrast(p.statusSuccess, p.statusSuccessSubtle), scheme).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.statusWarning, p.statusWarningSubtle), scheme).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.statusError, p.statusErrorSubtle), scheme).toBeGreaterThanOrEqual(4.5);
    }
    const v2Block = buildCssVariables().slice(
      buildCssVariables().indexOf(":root[data-shell='v2']"),
    );
    expect(v2Block).toContain('--qc-ok-soft: var(--ui-status-success-subtle);');
  });

  it('gives input borders and the focus ring 3:1 against the surface', () => {
    for (const scheme of schemes) {
      const p = v2Palettes[scheme];
      expect(contrast(p.borderControl, p.bgSurface), scheme).toBeGreaterThanOrEqual(3);
      expect(contrast(p.focusRing, p.bgSurface), scheme).toBeGreaterThanOrEqual(3);
    }
  });

  it('adds v2 tokens without touching v1: the old names change only under data-shell=v2', () => {
    const css = buildCssVariables();
    expect(css).toContain('--ui-bg-app: #f7f7f8;');
    expect(css).toContain('--ui-bg-app: #1c1c20;');
    // v1's own values are still emitted unchanged…
    expect(css).toContain('--qc-bg: #f6f5f1;');
    // …and the v2 reading of them sits only under the v2 shell.
    const v2Block = css.slice(css.indexOf(":root[data-shell='v2']"));
    expect(v2Block).toContain('--qc-bg: var(--ui-bg-app);');
    expect(v2Block).toContain('--qc-accent: var(--ui-action-primary);');
    const before = css.slice(0, css.indexOf(":root[data-shell='v2']"));
    expect(before).not.toMatch(/--qc-[a-z-]+: var\(--ui-/);
    for (const [from] of Object.entries(V2_LEGACY_MAP)) expect(COLOR_TOKENS).toContain(from);
    // Corners too (QC-161 M6): v1 keeps 10 for a card, v2 reads 8.
    expect(before).toContain('--qc-radius-card: 10px;');
    expect(v2Block).toContain('--qc-radius-card: var(--ui-radius-md);');
    expect(v2Block).toContain('--qc-radius-panel: var(--ui-radius-lg);');
  });

  it('has the frame sizes of the prototype', () => {
    expect(v2Layout).toMatchObject({
      topBar: 44,
      modeBar: 46,
      statusBar: 28,
      sidebar: 208,
      sidebarRail: 52,
      inspector: 380,
    });
  });
});
