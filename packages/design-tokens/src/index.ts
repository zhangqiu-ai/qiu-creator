/**
 * Shared semantic design tokens for Electron (CSS variables) and, in phase
 * two, React Native (plain values).
 *
 * Source of truth: DESIGN.md「視覺基線（已核准 PT-20261116-001）」, direction
 * 「暖白克制」. Token names match that table; pages reference names only,
 * never literal values.
 */

export const COLOR_TOKENS = [
  'bg',
  'surface',
  'sunken',
  'ink',
  'ink2',
  'ink3',
  'line',
  'accent',
  'accentSoft',
  'onAccent',
  'ok',
  'okSoft',
  'warn',
  'warnSoft',
  'bad',
  'badSoft',
  /** 搜尋高亮 (QC-079): a bright yellow highlighter, with dark text on it in both schemes. */
  'hit',
  'onHit',
  'scrim',
] as const;

export type ColorToken = (typeof COLOR_TOKENS)[number];
export type ColorScheme = 'light' | 'dark';
export type ColorPalette = Readonly<Record<ColorToken, string>>;

/** Tokens whose value carries alpha (overlays); all others are opaque `#rrggbb`. */
export const TRANSLUCENT_TOKENS: readonly ColorToken[] = ['scrim'];

const light: ColorPalette = {
  bg: '#f6f5f1',
  surface: '#ffffff',
  sunken: '#efede7',
  ink: '#1c1b19',
  ink2: '#55524c',
  ink3: '#6b6862',
  line: '#e4e1d9',
  accent: '#2f4fcf',
  accentSoft: '#e9edfc',
  onAccent: '#ffffff',
  ok: '#1e7046',
  okSoft: '#e3f1e8',
  warn: '#8a5300',
  warnSoft: '#fbefd9',
  bad: '#b42318',
  badSoft: '#fbe7e4',
  hit: '#ffe03d',
  onHit: '#1c1b19',
  scrim: 'rgba(28, 27, 25, 0.32)',
};

const dark: ColorPalette = {
  bg: '#161615',
  surface: '#1f1f1d',
  sunken: '#121211',
  ink: '#eceae4',
  ink2: '#b5b1a8',
  ink3: '#9c988f',
  line: '#33322f',
  accent: '#8ea2ff',
  accentSoft: '#232a47',
  onAccent: '#161615',
  ok: '#6ccb97',
  okSoft: '#183223',
  warn: '#e9b160',
  warnSoft: '#3a2b12',
  bad: '#ff8b7e',
  badSoft: '#3d1c18',
  hit: '#f2c94c',
  onHit: '#161615',
  scrim: 'rgba(0, 0, 0, 0.55)',
};

export const palettes: Readonly<Record<ColorScheme, ColorPalette>> = { light, dark };

export const SHADOW_TOKENS = ['shadowCard', 'shadowDialog'] as const;
export type ShadowToken = (typeof SHADOW_TOKENS)[number];

export const shadows: Readonly<Record<ColorScheme, Readonly<Record<ShadowToken, string>>>> = {
  light: {
    shadowCard: '0 1px 2px rgba(28, 27, 25, 0.06), 0 4px 16px rgba(28, 27, 25, 0.06)',
    shadowDialog: '0 24px 64px rgba(0, 0, 0, 0.24)',
  },
  dark: {
    shadowCard: '0 1px 2px rgba(0, 0, 0, 0.4), 0 4px 16px rgba(0, 0, 0, 0.3)',
    shadowDialog: '0 24px 64px rgba(0, 0, 0, 0.24)',
  },
};

/**
 * Inter is bundled with the app (never loaded from the network); the rest of
 * the stack covers CJK. `Inter Variable` is the bundled face's family name.
 */
export const fontFamily = {
  ui: '"Inter Variable", Inter, -apple-system, "PingFang TC", "Noto Sans TC", sans-serif',
  mono: '"SF Mono", ui-monospace, Menlo, monospace',
} as const;

export interface TypeStyle {
  size: number;
  lineHeight?: number;
  weight: number;
}

/** Type scale from DESIGN.md (sizes in px). */
export const typeScale = {
  pageTitle: { size: 20, weight: 600 },
  dialogTitle: { size: 16, weight: 600 },
  cardTitle: { size: 14, lineHeight: 1.4, weight: 600 },
  body: { size: 13, lineHeight: 1.5, weight: 400 },
  caption: { size: 12, weight: 500 },
  docH1: { size: 28, lineHeight: 1.35, weight: 700 },
  docH2: { size: 19, weight: 600 },
  docBody: { size: 16, lineHeight: 1.85, weight: 400 },
  source: { size: 13.5, lineHeight: 1.8, weight: 400 },
} as const satisfies Record<string, TypeStyle>;

/** Long-form reading column. */
export const readingColumn = { maxWidth: 680, paddingX: 48 } as const;

/** 4px spacing base; the common steps used across the app. */
export const SPACE_UNIT = 4;
export const spaceSteps = [4, 6, 8, 10, 12, 16, 20, 24, 28] as const;
export function space(steps: number): number {
  return steps * SPACE_UNIT;
}

export const radius = {
  small: 4,
  control: 7,
  card: 10,
  panel: 14,
  pill: 999,
  segment: 8,
  segmentItem: 6,
} as const;

export const size = {
  button: 32,
  buttonInList: 30,
  segment: 28,
  chip: 22,
  navItem: 34,
  sidebar: 220,
  sidebarCollapsed: 60,
} as const;

/** Window widths (px) for the narrow layouts. */
export const breakpoints = {
  /** Below this the sidebar collapses to an icon column. */
  sidebarCollapse: 1180,
  /** Below this the sidebar stacks above the content. */
  sidebarStack: 800,
} as const;

/**
 * Stacking order (DESIGN.md 層級, QC-130). Styles read `--qc-z-*`; nothing
 * writes its own number.
 *
 * Up to `sheet` the steps order things inside their own area. From `handle` on
 * they are app-wide: a modal covers the page, its resize handles and popovers,
 * and only toasts and right-click menus sit above it. UI SDK's dialogs, menus
 * and popovers open in the browser's top layer (QC-124), ordered by when they
 * opened, not by these values; the toast stack is a persistent top-layer layer
 * that goes back above them (DESIGN.md 層級).
 */
export const layer = {
  behind: -1,
  base: 0,
  raised: 1,
  mark: 2,
  sticky: 3,
  float: 4,
  cover: 5,
  overlay: 6,
  sheetScrim: 8,
  sheet: 9,
  handle: 12,
  /** The window's top-left buttons (sidebar toggle, ‹ ›, QC-141): over the page, under popovers. */
  chrome: 13,
  popover: 20,
  modal: 30,
  viewer: 31,
  toast: 40,
  menu: 50,
} as const;
export type LayerToken = keyof typeof layer;

/**
 * Tooltip timing (DESIGN.md 工具提示, QC-128): the first tip waits so a pointer
 * passing over a toolbar shows nothing; the next one in the same stretch opens
 * at once (UI SDK groups them); leaving keeps it a moment so a gap between
 * buttons does not flicker. A card with actions (the service status) waits
 * longer and stays while the pointer travels into it. Keyboard focus opens
 * either at once.
 */
export const tooltip = {
  delayMs: 500,
  closeDelayMs: 150,
  cardDelayMs: 300,
  cardCloseDelayMs: 250,
} as const;

/** Motion; all of it is switched off under Reduce Motion. */
export const motion = {
  // DESIGN.md 動效: hover is the `fast` token (120 ms, ease-out); was 150 ms ease.
  hover: { durationMs: 120, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  progress: { durationMs: 400, easing: 'ease' },
  skeleton: { durationMs: 1200, easing: 'ease-in-out' },
  spinner: { durationMs: 800, easing: 'linear' },
} as const;

/**
 * Motion tokens from DESIGN.md「動效」(QC-065): durations, curves, springs and
 * distances. Plain data, no animation library; `apps/mac` turns them into
 * motion and dnd-kit parameters, CSS reads the `--qc-dur-*` / `--qc-ease-*`
 * variables. Pages never write their own durations or curves.
 */
export const duration = {
  instant: 80,
  fast: 120,
  base: 180,
  moderate: 240,
  slow: 320,
  progress: 400,
} as const;
export type DurationToken = keyof typeof duration;

/** Cubic-bézier control points, for animation libraries that take numbers. */
export const easingCurve = {
  out: [0.22, 1, 0.36, 1],
  in: [0.4, 0, 1, 1],
  inOut: [0.45, 0, 0.25, 1],
} as const satisfies Record<string, readonly [number, number, number, number]>;

const bezier = (c: readonly number[]): string => `cubic-bezier(${c.join(', ')})`;

/** The same curves as CSS timing functions. */
export const easing = {
  out: bezier(easingCurve.out),
  in: bezier(easingCurve.in),
  inOut: bezier(easingCurve.inOut),
  linear: 'linear',
} as const;
export type EasingToken = keyof typeof easing;

/** Springs by visual duration (seconds), so 60 Hz and 120 Hz feel the same; bounce ≤ 0.15. */
export const spring = {
  snappy: { visualDuration: 0.2, bounce: 0 },
  settle: { visualDuration: 0.28, bounce: 0.12 },
} as const;

export const motionDistance = { nudge: 4, rise: 8, panel: 24 } as const;
export const motionScale = { menu: 0.96, dialog: 0.97, lift: 1.02, dropInto: 0.6 } as const;
/** Pointer travel before a drag starts, so clicks stay clicks. */
export const DRAG_ACTIVATION_PX = 4;

/** `ink2` -> `--qc-ink2`, `accentSoft` -> `--qc-accent-soft` */
export function cssVarName(token: ColorToken | ShadowToken): string {
  return `--qc-${token.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

/** `var(--qc-ink)` for use in style objects. */
export function cssVar(token: ColorToken | ShadowToken): string {
  return `var(${cssVarName(token)})`;
}

function declarations(scheme: ColorScheme): string {
  const colors = COLOR_TOKENS.map((t) => `  ${cssVarName(t)}: ${palettes[scheme][t]};`);
  const shadow = SHADOW_TOKENS.map((t) => `  ${cssVarName(t)}: ${shadows[scheme][t]};`);
  return [...colors, ...shadow].join('\n');
}

const indent = (text: string) => text.replace(/^/gm, '  ');

// ---- QC-161 M2: the v2 shell's tokens (PT-20261130-003, approved 2026-11-30) ----------------

/**
 * Semantic tokens of the UI/UX overhaul (plan §14, the prototype's Token
 * board). They are new names (`--ui-*`), so the released v1 shell, which
 * reads `--qc-*`, does not change. Four values were moved for contrast
 * (WCAG relative luminance): `textMuted` (was #74747F), `statusSuccess`
 * (#207C59), `statusWarning` (#926119) and `borderControl` (#D9D9E0 light,
 * #50505A dark). `borderSubtle` only separates; it carries no meaning.
 * `onActionPrimary` is the text on the one primary button.
 */
export const V2_COLOR_TOKENS = [
  'bgApp',
  'bgSurface',
  'bgPanel',
  'bgHover',
  'bgSelected',
  'borderSubtle',
  'borderControl',
  'textPrimary',
  'textSecondary',
  'textMuted',
  'actionPrimary',
  'onActionPrimary',
  'accentAi',
  'statusSuccess',
  'statusWarning',
  'statusError',
  /** Tints behind a status label (創作中, 30 天後刪除…; QC-161 M6): v1's soft colours. */
  'statusSuccessSubtle',
  'statusWarningSubtle',
  'statusErrorSubtle',
  'focusRing',
] as const;

export type V2ColorToken = (typeof V2_COLOR_TOKENS)[number];
export type V2Palette = Readonly<Record<V2ColorToken, string>>;

export const v2Palettes: Readonly<Record<ColorScheme, V2Palette>> = {
  light: {
    bgApp: '#f7f7f8',
    bgSurface: '#ffffff',
    bgPanel: '#f5f5f6',
    bgHover: '#f0f0f2',
    bgSelected: '#e9e9ed',
    borderSubtle: '#e5e5e9',
    borderControl: '#8c8c97',
    textPrimary: '#242429',
    textSecondary: '#64646f',
    textMuted: '#686873',
    actionPrimary: '#242429',
    onActionPrimary: '#ffffff',
    accentAi: '#6c58a8',
    statusSuccess: '#1a6e4f',
    statusWarning: '#85580f',
    statusError: '#b42323',
    statusSuccessSubtle: '#e3f1e8',
    statusWarningSubtle: '#fbefd9',
    statusErrorSubtle: '#fbe7e4',
    focusRing: '#526ac8',
  },
  dark: {
    bgApp: '#1c1c20',
    bgSurface: '#202024',
    bgPanel: '#242429',
    bgHover: '#2d2d34',
    bgSelected: '#34343b',
    borderSubtle: '#35353c',
    borderControl: '#6f6f7a',
    textPrimary: '#f0f0f3',
    textSecondary: '#b4b4bf',
    textMuted: '#a0a0ac',
    actionPrimary: '#ececf0',
    onActionPrimary: '#202024',
    accentAi: '#b5a4ed',
    statusSuccess: '#64c89b',
    statusWarning: '#e5b66d',
    statusError: '#f08a88',
    statusSuccessSubtle: '#183223',
    statusWarningSubtle: '#3a2b12',
    statusErrorSubtle: '#3d1c18',
    focusRing: '#9baeff',
  },
};

/** The v2 type scale (plan §14.3, Token board); sizes in px. */
export const v2Type = {
  ui: { size: 14, lineHeight: 21 / 14, weight: 400 },
  nav: { size: 13, weight: 400 },
  fieldLabel: { size: 13.5, weight: 600 },
  panelTitle: { size: 15, weight: 600 },
  docTitle: { size: 30, weight: 700 },
  docBody: { size: 16.5, lineHeight: 1.8, weight: 400 },
  caption: { size: 12, weight: 400 },
} as const satisfies Record<string, TypeStyle>;

/** v2 uses the system face (PingFang for Chinese); nothing is bundled for it. */
export const v2FontFamily = {
  ui: '-apple-system, BlinkMacSystemFont, "PingFang TC", "PingFang SC", sans-serif',
  mono: fontFamily.mono,
} as const;

export const v2Space = [4, 8, 12, 16, 20, 24, 32, 48] as const;
export const v2Radius = { xs: 4, sm: 6, md: 8, lg: 12 } as const;
export const v2Control = { sm: 28, md: 36, lg: 40 } as const;
export const v2Icon = { sm: 14, md: 16, lg: 20, stroke: 1.75 } as const;

/** The v2 frame (plan §4.2, calibrated in the prototype). */
export const v2Layout = {
  topBar: 44,
  modeBar: 46,
  statusBar: 28,
  sidebar: 208,
  sidebarRail: 52,
  inspector: 380,
  /** Below this window width the sidebar is the icon rail (kept from v1). */
  railBelow: 900,
  /** Below this main-area width 適配 and 發布 use one column. */
  singleColumnBelow: 860,
} as const;

/** `textMuted` -> `--ui-text-muted` */
export function v2VarName(token: V2ColorToken): string {
  return `--ui-${token.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

/**
 * Under the v2 shell the old pages, not yet rebuilt, read their `--qc-*`
 * names from the v2 tokens, so a page looks of a piece with the new frame
 * until its own batch replaces it. The soft status tints read the v2 subtle
 * status tokens (same values as v1, QC-161 M6); the search highlight keeps
 * its v1 value: the Token board has no counterpart.
 */
export const V2_LEGACY_MAP: Readonly<Partial<Record<ColorToken, V2ColorToken>>> = {
  bg: 'bgApp',
  surface: 'bgSurface',
  sunken: 'bgPanel',
  ink: 'textPrimary',
  ink2: 'textSecondary',
  ink3: 'textMuted',
  line: 'borderSubtle',
  accent: 'actionPrimary',
  accentSoft: 'bgSelected',
  onAccent: 'onActionPrimary',
  ok: 'statusSuccess',
  warn: 'statusWarning',
  bad: 'statusError',
  okSoft: 'statusSuccessSubtle',
  warnSoft: 'statusWarningSubtle',
  badSoft: 'statusErrorSubtle',
};

/**
 * The old corner radii read the v2 scale under the v2 shell too (QC-161 M6):
 * 10 and 14 become 8 and 12, a control's 7 becomes 6, as on the Token board.
 */
export const V2_LEGACY_RADIUS: Readonly<
  Partial<Record<keyof typeof radius, keyof typeof v2Radius>>
> = {
  small: 'xs',
  control: 'sm',
  card: 'md',
  panel: 'lg',
  segment: 'md',
  segmentItem: 'sm',
};

function v2Declarations(scheme: ColorScheme): string {
  return V2_COLOR_TOKENS.map((t) => `  ${v2VarName(t)}: ${v2Palettes[scheme][t]};`).join('\n');
}

/** v2 tokens for both schemes, and the v2 shell's reading of the old names. */
function v2Css(): string {
  const constants = [
    `  --ui-font: ${v2FontFamily.ui};`,
    ...Object.entries(v2Radius).map(([k, v]) => `  --ui-radius-${k}: ${String(v)}px;`),
    ...Object.entries(v2Control).map(([k, v]) => `  --ui-control-${k}: ${String(v)}px;`),
    ...Object.entries(v2Layout).map(
      ([k, v]) => `  --ui-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: ${String(v)}px;`,
    ),
    `  --ui-icon-stroke: ${String(v2Icon.stroke)};`,
  ].join('\n');
  const legacy = [
    ...Object.entries(V2_LEGACY_MAP).map(
      ([from, to]) => `  ${cssVarName(from as ColorToken)}: var(${v2VarName(to)});`,
    ),
    ...Object.entries(V2_LEGACY_RADIUS).map(
      ([from, to]) =>
        `  --qc-radius-${from.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: var(--ui-radius-${to});`,
    ),
  ].join('\n');
  return [
    `:root {\n${constants}\n${v2Declarations('light')}\n}`,
    `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme='light']) {\n${indent(v2Declarations('dark'))}\n  }\n}`,
    `:root[data-theme='dark'] {\n${v2Declarations('dark')}\n}`,
    `:root[data-shell='v2'] {\n${legacy}\n  --qc-focus: var(--ui-focus-ring);\n  --qc-font-ui: var(--ui-font);\n}`,
  ].join('\n\n');
}

/**
 * Stylesheet that defines every token for light and dark appearance,
 * following `prefers-color-scheme` unless `data-theme` pins one.
 */
export function buildCssVariables(): string {
  const constants = [
    `  color-scheme: light dark;`,
    `  --qc-font-ui: ${fontFamily.ui};`,
    `  --qc-font-mono: ${fontFamily.mono};`,
    `  --qc-space: ${SPACE_UNIT}px;`,
    ...Object.entries(radius).map(
      ([k, v]) => `  --qc-radius-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: ${v}px;`,
    ),
    ...Object.entries(layer).map(
      ([k, v]) => `  --qc-z-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: ${String(v)};`,
    ),
    `  --qc-motion-hover: ${motion.hover.durationMs}ms ${motion.hover.easing};`,
    `  --qc-motion-progress: ${motion.progress.durationMs}ms ${motion.progress.easing};`,
    ...Object.entries(duration).map(([k, v]) => `  --qc-dur-${k}: ${String(v)}ms;`),
    `  --qc-dur-skeleton: ${String(motion.skeleton.durationMs)}ms;`,
    `  --qc-dur-spinner: ${String(motion.spinner.durationMs)}ms;`,
    ...Object.entries(easing).map(
      ([k, v]) => `  --qc-ease-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: ${v};`,
    ),
  ].join('\n');
  return [
    `:root {\n${constants}\n${declarations('light')}\n}`,
    `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme='light']) {\n${indent(declarations('dark'))}\n  }\n}`,
    `:root[data-theme='dark'] {\n${declarations('dark')}\n}`,
    v2Css(),
  ].join('\n\n');
}
