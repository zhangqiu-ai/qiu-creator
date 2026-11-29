import { palettes } from '@qiu-creator/design-tokens';

/**
 * 公眾號排版主題 (QC-136, PT-20261129-001): four whole sets of reading parts
 * (headings with their numbers, quotes, lists, tables, images and captions,
 * code), not just a colour. Every colour is one of the design tokens'
 * existing values (no custom colours, no gradients); fonts are system stacks
 * only, never a web font.
 */

export const WECHAT_THEME_IDS = ['sujian', 'qingdan', 'liubai', 'moxian'] as const;
export type WechatThemeId = (typeof WECHAT_THEME_IDS)[number];

/** Used when a work has no theme yet and nothing was chosen before. */
export const DEFAULT_WECHAT_THEME: WechatThemeId = 'sujian';

export function isWechatThemeId(value: unknown): value is WechatThemeId {
  return typeof value === 'string' && (WECHAT_THEME_IDS as readonly string[]).includes(value);
}

/** What kind of article a theme is for: the picker groups by this. */
export type WechatThemeGroup = 'daily' | 'tutorial' | 'essay';

/** Syntax colours of a code block, by token kind. */
export interface CodeColors {
  text: string;
  keyword: string;
  string: string;
  number: string;
  comment: string;
  title: string;
  meta: string;
}

/** How a section heading (`##`) shows its number. */
export type NumberStyle = 'prefix' | 'band' | 'centered' | 'serif';

export interface WechatTheme {
  id: WechatThemeId;
  group: WechatThemeGroup;
  /** Three colours for the picker's swatch: main, accent, paper. */
  swatch: readonly [string, string, string];
  numbers: NumberStyle;
  /** Inline styles, one per part (CSS declarations, no selectors). */
  style: {
    root: string;
    p: string;
    h2: string;
    h2Number: string;
    h3: string;
    h4: string;
    strong: string;
    em: string;
    del: string;
    link: string;
    linkUrl: string;
    inlineCode: string;
    quote: string;
    quoteP: string;
    list: string;
    li: string;
    hr: string;
    table: string;
    th: string;
    td: string;
    figure: string;
    img: string;
    caption: string;
    codeBox: string;
    mathBlock: string;
    mathInline: string;
    placeholder: string;
    placeholderTitle: string;
    placeholderNote: string;
    footnotes: string;
  };
  code: CodeColors;
}

const L = palettes.light;
const D = palettes.dark;

// Single quotes: the stacks go inside style="…" attributes.
const SANS =
  "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";
const SERIF = "'Songti SC', STSong, 'Noto Serif CJK SC', serif";
const MONO = "Menlo, Consolas, 'SF Mono', monospace";

/** Dark code on the ink colour, light tokens from the dark palette. */
const DARK_CODE: CodeColors = {
  text: D.ink,
  keyword: D.bad,
  string: D.ok,
  number: D.warn,
  comment: D.ink3,
  title: D.accent,
  meta: D.ink2,
};

/** Light code on the sunken paper, tokens from the light palette. */
const LIGHT_CODE: CodeColors = {
  text: L.ink,
  keyword: L.bad,
  string: L.ok,
  number: L.warn,
  comment: L.ink3,
  title: L.accent,
  meta: L.ink2,
};

/** The parts every theme shares; each theme then sets its own. */
function base(opts: {
  font: string;
  size: number;
  lineHeight: number;
  spacing: number;
  paragraphGap: number;
  accent: string;
  code: CodeColors;
  codeBg: string;
}): Omit<WechatTheme['style'], 'h2' | 'h2Number' | 'h3' | 'quote' | 'quoteP' | 'th' | 'strong'> {
  const { font, size, lineHeight, spacing, paragraphGap, accent, code, codeBg } = opts;
  return {
    root: `font-family:${font};font-size:${String(size)}px;line-height:${String(lineHeight)};letter-spacing:${String(spacing)}px;color:${L.ink};text-align:justify;word-break:break-word`,
    p: `margin:0 0 ${String(paragraphGap)}px;font-size:${String(size)}px;line-height:${String(lineHeight)};color:${L.ink}`,
    h4: `margin:${String(paragraphGap)}px 0 8px;font-size:${String(size)}px;font-weight:600;color:${L.ink}`,
    em: 'font-style:italic',
    del: `text-decoration:line-through;color:${L.ink3}`,
    link: `color:${accent};text-decoration:underline`,
    linkUrl: `font-size:${String(size - 3)}px;color:${L.ink3};word-break:break-all`,
    inlineCode: `font-family:${MONO};font-size:${String(size - 2)}px;padding:1px 4px;border-radius:3px;background-color:${L.sunken};color:${accent}`,
    list: `margin:0 0 ${String(paragraphGap)}px;padding-left:22px;color:${L.ink}`,
    li: `margin:0 0 6px;font-size:${String(size)}px;line-height:${String(lineHeight)}`,
    hr: `margin:${String(paragraphGap * 1.5)}px auto;width:30%;border:0;border-top:1px solid ${L.line}`,
    table: `width:100%;margin:0 0 ${String(paragraphGap)}px;border-collapse:collapse;font-size:${String(size - 2)}px;line-height:1.5`,
    td: `padding:6px 8px;border:1px solid ${L.line};color:${L.ink}`,
    figure: `margin:0 0 ${String(paragraphGap)}px;text-align:center`,
    img: 'display:block;max-width:100%;height:auto;margin:0 auto',
    caption: `margin:6px 0 0;font-size:${String(size - 3)}px;line-height:1.5;color:${L.ink3};text-align:center`,
    codeBox: `margin:0 0 ${String(paragraphGap)}px;padding:12px 14px;border-radius:6px;background-color:${codeBg};color:${code.text};font-family:${MONO};font-size:${String(size - 3)}px;line-height:1.6;letter-spacing:0;text-align:left;white-space:pre-wrap;word-break:break-all`,
    mathBlock: `margin:0 0 ${String(paragraphGap)}px;text-align:center`,
    mathInline: 'display:inline-block;max-width:100%;vertical-align:middle',
    placeholder: `margin:0 0 ${String(paragraphGap)}px;padding:14px 12px;border:1px dashed ${L.ink3};border-radius:4px;background-color:${L.sunken};text-align:center`,
    placeholderTitle: `margin:0;font-size:${String(size - 1)}px;line-height:1.6;font-weight:600;color:${L.ink}`,
    placeholderNote: `margin:4px 0 0;font-size:${String(size - 3)}px;line-height:1.6;color:${L.ink2}`,
    footnotes: `margin:${String(paragraphGap)}px 0 0;padding-top:8px;border-top:1px solid ${L.line};font-size:${String(size - 3)}px;color:${L.ink3}`,
  };
}

const sujian: WechatTheme = {
  id: 'sujian',
  group: 'daily',
  swatch: [L.ink, L.accent, L.sunken],
  numbers: 'prefix',
  style: {
    ...base({
      font: SANS,
      size: 16,
      lineHeight: 1.8,
      spacing: 0.5,
      paragraphGap: 18,
      accent: L.accent,
      code: DARK_CODE,
      codeBg: L.ink,
    }),
    h2: `margin:32px 0 16px;padding-bottom:8px;border-bottom:1px solid ${L.line};font-size:18px;line-height:1.5;font-weight:600;color:${L.ink}`,
    h2Number: `margin-right:8px;font-size:15px;font-weight:600;color:${L.accent}`,
    h3: `margin:24px 0 12px;font-size:16px;line-height:1.5;font-weight:600;color:${L.ink}`,
    strong: `font-weight:600;color:${L.ink}`,
    quote: `margin:0 0 18px;padding:12px 14px;border-radius:4px;background-color:${L.sunken};color:${L.ink2}`,
    quoteP: `margin:0;font-size:15px;line-height:1.75;color:${L.ink2}`,
    th: `padding:6px 8px;border:1px solid ${L.line};background-color:${L.sunken};font-weight:600;color:${L.ink}`,
  },
  code: DARK_CODE,
};

const qingdan: WechatTheme = {
  id: 'qingdan',
  group: 'tutorial',
  swatch: [L.ok, L.okSoft, L.surface],
  numbers: 'band',
  style: {
    ...base({
      font: SANS,
      size: 15,
      lineHeight: 1.7,
      spacing: 0.3,
      paragraphGap: 14,
      accent: L.ok,
      code: DARK_CODE,
      codeBg: L.ink,
    }),
    h2: `margin:28px 0 14px;padding:8px 12px;border-radius:4px;background-color:${L.ok};font-size:16px;line-height:1.5;font-weight:600;color:${L.onAccent}`,
    h2Number: `margin-right:10px;font-size:14px;font-weight:600;color:${L.onAccent}`,
    h3: `margin:20px 0 10px;padding-left:8px;border-left:3px solid ${L.ok};font-size:15px;line-height:1.5;font-weight:600;color:${L.ink}`,
    strong: `font-weight:600;color:${L.ok}`,
    quote: `margin:0 0 14px;padding:10px 12px;border-radius:4px;background-color:${L.okSoft};color:${L.ok}`,
    quoteP: `margin:0;font-size:14px;line-height:1.7;color:${L.ok}`,
    th: `padding:6px 8px;border:1px solid ${L.ok};background-color:${L.ok};font-weight:600;color:${L.onAccent}`,
  },
  code: DARK_CODE,
};

const liubai: WechatTheme = {
  id: 'liubai',
  group: 'essay',
  swatch: [L.ink2, L.warn, L.warnSoft],
  numbers: 'centered',
  style: {
    ...base({
      font: SANS,
      size: 17,
      lineHeight: 2,
      spacing: 1,
      paragraphGap: 26,
      accent: L.warn,
      code: LIGHT_CODE,
      codeBg: L.sunken,
    }),
    h2: `margin:44px 0 22px;font-size:18px;line-height:1.6;font-weight:600;text-align:center;color:${L.ink}`,
    h2Number: `display:block;margin-bottom:6px;font-size:13px;letter-spacing:2px;font-weight:400;color:${L.warn}`,
    h3: `margin:30px 0 14px;font-size:17px;line-height:1.6;font-weight:600;text-align:center;color:${L.ink}`,
    strong: `font-weight:600;color:${L.ink}`,
    quote: `margin:0 0 26px;padding:4px 18px;text-align:center;color:${L.ink3}`,
    quoteP: `margin:0;font-size:16px;line-height:1.9;color:${L.ink3}`,
    th: `padding:6px 8px;border:1px solid ${L.line};background-color:${L.warnSoft};font-weight:600;color:${L.ink}`,
  },
  code: LIGHT_CODE,
};

const moxian: WechatTheme = {
  id: 'moxian',
  group: 'essay',
  swatch: [L.ink, L.bad, L.surface],
  numbers: 'serif',
  style: {
    ...base({
      font: SANS,
      size: 16,
      lineHeight: 1.85,
      spacing: 0.5,
      paragraphGap: 18,
      accent: L.bad,
      code: DARK_CODE,
      codeBg: L.ink,
    }),
    h2: `margin:36px 0 16px;padding-top:12px;border-top:2px solid ${L.ink};font-family:${SERIF};font-size:19px;line-height:1.5;font-weight:600;color:${L.ink}`,
    h2Number: `margin-right:10px;font-family:${SERIF};font-size:19px;font-weight:600;color:${L.bad}`,
    h3: `margin:24px 0 12px;font-family:${SERIF};font-size:17px;line-height:1.5;font-weight:600;color:${L.ink}`,
    strong: `font-weight:600;color:${L.bad}`,
    quote: `margin:0 0 18px;padding:10px 0;border-top:1px solid ${L.ink};border-bottom:1px solid ${L.ink};color:${L.ink2}`,
    quoteP: `margin:0;font-family:${SERIF};font-size:16px;line-height:1.8;color:${L.ink2}`,
    th: `padding:6px 8px;border:1px solid ${L.ink};font-weight:600;color:${L.ink}`,
  },
  code: DARK_CODE,
};

export const WECHAT_THEMES: Readonly<Record<WechatThemeId, WechatTheme>> = {
  sujian,
  qingdan,
  liubai,
  moxian,
};

/** Picker order: by group, the default first. */
export const WECHAT_THEME_ORDER: readonly WechatThemeId[] = [
  'sujian',
  'qingdan',
  'liubai',
  'moxian',
];
