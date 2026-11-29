import type {
  Blockquote,
  Code,
  Definition,
  FootnoteDefinition,
  Heading,
  List,
  ListItem,
  Nodes,
  Paragraph,
  PhrasingContent,
  Root,
  RootContent,
  Table,
} from 'mdast';
import type { InlineMath, Math as MathNode } from 'mdast-util-math';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { frontmatterFromMarkdown } from 'mdast-util-frontmatter';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { mathFromMarkdown } from 'mdast-util-math';
import { frontmatter } from 'micromark-extension-frontmatter';
import { gfm } from 'micromark-extension-gfm';
import { math } from 'micromark-extension-math';
import { highlightCode } from './highlight.js';
import { fullWidthPunctuation } from './punct.js';
import { WECHAT_THEMES, type WechatTheme, type WechatThemeId } from './themes.js';

/**
 * Markdown → 公眾號 HTML (QC-136, PT-20261129-001). A pure function with a
 * fixed output for the same input: the App shows its output as the 正文
 * preview and writes the same thing to the clipboard (preview = what the
 * editor gets). The platform keeps only inline styles, so the output never
 * has `<style>`, `div`, `class`/`id`, positioning, floats, grids, CSS
 * variables, web fonts or gradients; every piece of text sits in its own
 * `<span leaf="">`; body text gets full-width punctuation (code does not);
 * images are at most the column's width.
 *
 * Local images cannot travel in the clipboard (the platform cannot fetch a
 * file on this Mac), so in `clipboard` mode each becomes a numbered
 * placeholder and is listed in `uploads`; formulas and diagrams too, as PNGs
 * the App makes. In `preview` mode the App's URLs and rendered pictures show
 * instead.
 */

export type WechatRenderMode = 'preview' | 'clipboard';

/** What the App knows about one image target. */
export interface WechatImage {
  /** A URL the preview can show; null while it resolves. */
  url: string | null;
  /** The file is gone (a moved or deleted file in a mounted folder): marked, never touched. */
  missing: boolean;
}

/** A formula or diagram the App drew, as a picture the preview shows. */
export interface WechatFigure {
  src: string;
  /** CSS pixels at 1×. */
  width: number;
  height: number;
}

/** Placeholder and list wording in the person's App language (the article keeps its own). */
export interface WechatLabels {
  /** 「【圖 1】在這裡插入 desk.jpg」 */
  placeholder: (n: number, name: string) => string;
  /** 「在 App 的「待上傳圖片」按「複製圖 1」，點這裡貼上」 */
  placeholderNote: (n: number) => string;
  /** 「檔案遺失：old-desk.jpg」 */
  missing: (name: string) => string;
  /** 「公式 1」 */
  formula: (n: number) => string;
  /** 「圖表 1」 */
  diagram: (n: number) => string;
  /** 「註釋」 */
  footnotes: string;
}

export interface WechatRenderOptions {
  theme: WechatThemeId;
  mode: WechatRenderMode;
  labels: WechatLabels;
  /** The work's title: a first `#` heading with the same text is the title, not body. */
  title?: string;
  image?: (src: string) => WechatImage | null;
  math?: (tex: string, display: boolean) => WechatFigure | null;
  diagram?: (code: string) => WechatFigure | null;
  /**
   * 方案 B (experimental, off by default): a data URL to put the picture in the
   * clipboard itself; null keeps the placeholder.
   */
  embed?: (upload: WechatUpload) => string | null;
}

/** One picture to add by hand after pasting (待上傳圖片). */
export interface WechatUpload {
  /** 1-based, in reading order: 圖 n. */
  n: number;
  kind: 'image' | 'math' | 'diagram';
  /** Image: the Markdown target; math: the TeX; diagram: the Mermaid source. */
  source: string;
  /** Shown in the list: the file name, 「公式 1」 or 「圖表 1」. */
  label: string;
  /** For 全部匯出: 01-desk-saturday.jpg, 02-formula-1.png. */
  fileName: string;
  /** Inline formula (smaller placeholder). */
  inline: boolean;
  /** The image file is gone: nothing to copy. */
  missing: boolean;
}

export interface WechatRendered {
  html: string;
  /** The text/plain flavour: the article as plain text, placeholders as lines. */
  text: string;
  uploads: WechatUpload[];
  /** Code points of the body text (not counting placeholders), for the 20,000 limit. */
  chars: number;
  /** Nothing to paste: no text and no pictures. */
  empty: boolean;
  /** Pictures but no text: 全部匯出 is the better way. */
  onlyImages: boolean;
}

/** The platform's body limit (author's figure, NOT_VERIFIED in the real editor). */
export const WECHAT_BODY_LIMIT = 20_000;

function parse(markdown: string): Root {
  return fromMarkdown(markdown, {
    extensions: [gfm(), frontmatter(['yaml', 'toml']), math()],
    mdastExtensions: [
      gfmFromMarkdown(),
      frontmatterFromMarkdown(['yaml', 'toml']),
      mathFromMarkdown(),
    ],
  });
}

function escapeText(text: string): string {
  return text.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
}

function escapeAttr(text: string): string {
  return escapeText(text).replace(/"/g, '&quot;');
}

/** Only URLs the preview can load and that cannot run anything. */
function safeUrl(url: string): string | null {
  if (/^https?:\/\//i.test(url)) return url;
  if (/^qc-asset:\/\//i.test(url)) return url;
  if (/^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i.test(url)) return url;
  return null;
}

/** The file name of a Markdown image target (decoded, no folders). */
export function imageName(src: string): string {
  const path = src.split(/[?#]/)[0] ?? src;
  const last =
    path
      .split('/')
      .filter((p) => p !== '')
      .at(-1) ?? path;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** Characters a file name cannot hold (slashes, colons, quotes, control characters) become 「-」. */
function safeFileChars(name: string): string {
  return Array.from(name)
    .map((ch) => (ch.charCodeAt(0) < 32 || '/\\:*?"<>|'.includes(ch) ? '-' : ch))
    .join('');
}

/** `01-desk-saturday.jpg`: numbered so the folder sorts in reading order; no characters a file system dislikes. */
export function exportFileName(n: number, name: string): string {
  const safe = safeFileChars(name).trim() || 'image';
  return `${String(n).padStart(2, '0')}-${safe}`;
}

function textOf(node: Nodes): string {
  if ('value' in node && typeof node.value === 'string' && node.type !== 'html') return node.value;
  if ('children' in node) return (node.children as Nodes[]).map(textOf).join('');
  return '';
}

interface Part {
  html: string;
  text: string;
}

const EMPTY: Part = { html: '', text: '' };

function join(parts: readonly Part[], htmlSep = '', textSep = ''): Part {
  return {
    html: parts.map((p) => p.html).join(htmlSep),
    text: parts.map((p) => p.text).join(textSep),
  };
}

class Renderer {
  private readonly theme: WechatTheme;
  private readonly definitions = new Map<string, Definition>();
  private readonly footnotes = new Map<string, FootnoteDefinition>();
  private readonly footnoteOrder: string[] = [];
  readonly uploads: WechatUpload[] = [];
  private formulas = 0;
  private diagrams = 0;
  private sections = 0;
  /** The last body character written, for punctuation across runs. */
  private last = '';
  chars = 0;
  /** Depth of `##`-like section headings (the shallowest in the body). */
  private sectionDepth = 2;

  constructor(private readonly o: WechatRenderOptions) {
    this.theme = WECHAT_THEMES[o.theme];
  }

  render(root: Root): WechatRendered {
    for (const node of root.children) {
      if (node.type === 'definition') this.definitions.set(node.identifier, node);
      if (node.type === 'footnoteDefinition') this.footnotes.set(node.identifier, node);
    }
    let body = root.children.filter(
      (n) => n.type !== 'yaml' && n.type !== 'definition' && n.type !== 'footnoteDefinition',
    ) as RootContent[];
    const first = body[0];
    const title = this.o.title?.trim() ?? '';
    if (
      first?.type === 'heading' &&
      first.depth === 1 &&
      (title === '' || textOf(first).trim() === title)
    ) {
      body = body.slice(1);
    }
    const depths = body.filter((n): n is Heading => n.type === 'heading').map((h) => h.depth);
    this.sectionDepth = depths.length === 0 ? 2 : Math.min(...depths);

    const blocks = body.map((n) => this.block(n)).filter((p) => p.html !== '');
    const notes = this.footnoteBlock();
    if (notes.html !== '') blocks.push(notes);
    const content = join(blocks, '', '\n\n');
    const html =
      content.html === ''
        ? ''
        : `<section style="${this.theme.style.root}">${content.html}</section>`;
    const pictures = this.uploads.length;
    return {
      html,
      text: content.text.trim(),
      uploads: this.uploads,
      chars: this.chars,
      empty: this.chars === 0 && pictures === 0,
      onlyImages: this.chars === 0 && pictures > 0,
    };
  }

  // ── text ──────────────────────────────────────────────────────────

  /** A run of body text: full-width punctuation, escaped, in its own leaf span. */
  private leaf(value: string, opts: { code?: boolean; count?: boolean } = {}): Part {
    if (value === '') return EMPTY;
    const text = opts.code === true ? value : fullWidthPunctuation(value, this.last);
    // After code the next mark is judged by what follows it.
    this.last = opts.code === true ? '' : (Array.from(text).at(-1) ?? this.last);
    if (opts.count !== false) this.chars += Array.from(text.replace(/\s/g, '')).length;
    return { html: `<span leaf="">${escapeText(text)}</span>`, text };
  }

  /** Text that is ours (placeholders, notes): not counted, no punctuation change. */
  private label(value: string): Part {
    return { html: `<span leaf="">${escapeText(value)}</span>`, text: value };
  }

  // ── blocks ────────────────────────────────────────────────────────

  private block(node: RootContent): Part {
    const s = this.theme.style;
    switch (node.type) {
      case 'paragraph':
        return this.paragraph(node, s.p);
      case 'heading':
        return this.heading(node);
      case 'blockquote':
        return this.quote(node);
      case 'list':
        return this.list(node);
      case 'code':
        return this.code(node);
      case 'math':
        return this.mathBlock(node);
      case 'table':
        return this.table(node);
      case 'thematicBreak':
        return { html: `<hr style="${s.hr}">`, text: '———' };
      case 'html': {
        const text = node.value
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]*>/g, '')
          .trim();
        if (text === '') return EMPTY;
        const p = this.leaf(text);
        return { html: `<p style="${s.p}">${p.html}</p>`, text: p.text };
      }
      default:
        return EMPTY;
    }
  }

  private paragraph(node: Paragraph, style: string): Part {
    const kids = node.children.filter((c) => !(c.type === 'text' && c.value.trim() === ''));
    // A paragraph that is only a picture: a figure with its caption.
    const only = kids.length === 1 ? kids[0] : undefined;
    if (only?.type === 'image') return this.figure(only.url, only.alt ?? '', only.title ?? null);
    if (only?.type === 'imageReference') {
      const def = this.definitions.get(only.identifier);
      if (def !== undefined) return this.figure(def.url, only.alt ?? '', def.title ?? null);
    }
    const inner = this.inlines(node.children);
    if (inner.html === '') return EMPTY;
    return { html: `<p style="${style}">${inner.html}</p>`, text: inner.text };
  }

  private heading(node: Heading): Part {
    const s = this.theme.style;
    const inner = this.inlines(node.children);
    const level = node.depth - this.sectionDepth;
    if (level <= 0) {
      this.sections += 1;
      const n = String(this.sections).padStart(2, '0');
      const number = this.label(n);
      const numberHtml = `<span style="${s.h2Number}">${number.html}</span>`;
      const centred = this.theme.numbers === 'centered';
      const html = centred
        ? `<h2 style="${s.h2}"><span style="${s.h2Number}">${this.label(`· ${n} ·`).html}</span>${inner.html}</h2>`
        : `<h2 style="${s.h2}">${numberHtml}${inner.html}</h2>`;
      return { html, text: `${n} ${inner.text}` };
    }
    const style = level === 1 ? s.h3 : s.h4;
    const tag = level === 1 ? 'h3' : 'h4';
    return { html: `<${tag} style="${style}">${inner.html}</${tag}>`, text: inner.text };
  }

  private quote(node: Blockquote): Part {
    const s = this.theme.style;
    const parts = node.children.map((c) =>
      c.type === 'paragraph' ? this.paragraph(c, s.quoteP) : this.block(c),
    );
    const inner = join(
      parts.filter((p) => p.html !== ''),
      '',
      '\n',
    );
    if (inner.html === '') return EMPTY;
    return {
      html: `<blockquote style="${s.quote}">${inner.html}</blockquote>`,
      text: inner.text
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n'),
    };
  }

  private list(node: List): Part {
    const s = this.theme.style;
    const tag = node.ordered === true ? 'ol' : 'ul';
    const start =
      node.ordered === true && node.start != null && node.start !== 1
        ? ` start="${String(node.start)}"`
        : '';
    const items = node.children.map((item, i) => this.item(item, node, i));
    return {
      html: `<${tag}${start} style="${s.list}">${items.map((p) => p.html).join('')}</${tag}>`,
      text: items.map((p) => p.text).join('\n'),
    };
  }

  private item(item: ListItem, list: List, index: number): Part {
    const s = this.theme.style;
    const tight = `margin:0;font-size:inherit;line-height:inherit`;
    const parts: Part[] = [];
    if (item.checked === true || item.checked === false)
      parts.push(this.label(item.checked ? '☑ ' : '☐ '));
    for (const c of item.children) {
      parts.push(c.type === 'paragraph' ? this.paragraph(c, tight) : this.block(c));
    }
    const inner = join(
      parts.filter((p) => p.html !== ''),
      '',
      '\n',
    );
    const marker = list.ordered === true ? `${String((list.start ?? 1) + index)}. ` : '- ';
    return { html: `<li style="${s.li}">${inner.html}</li>`, text: `${marker}${inner.text}` };
  }

  private code(node: Code): Part {
    if ((node.lang ?? '').toLowerCase() === 'mermaid') return this.diagramBlock(node.value);
    const s = this.theme.style;
    const runs = highlightCode(node.value, (node.lang ?? '').toLowerCase(), this.theme.code);
    const html: string[] = [];
    for (const run of runs) {
      const lines = run.text.split('\n');
      for (const [i, line] of lines.entries()) {
        if (i > 0) html.push('<br>');
        if (line === '') continue;
        // Leading spaces would collapse: keep the indent as no-break spaces.
        const kept = line
          .replace(/^ +/, (m) => '\u00a0'.repeat(m.length))
          .replace(/\t/g, '\u00a0\u00a0\u00a0\u00a0');
        const leaf = this.leaf(kept, { code: true, count: true });
        html.push(
          run.color === this.theme.code.text
            ? leaf.html
            : `<span style="color:${run.color}">${leaf.html}</span>`,
        );
      }
    }
    return { html: `<section style="${s.codeBox}">${html.join('')}</section>`, text: node.value };
  }

  private table(node: Table): Part {
    const s = this.theme.style;
    const align = node.align ?? [];
    const rows = node.children.map((row, r) => {
      const cells = row.children.map((cell, c) => {
        const inner = this.inlines(cell.children);
        const a = align[c];
        const style = `${r === 0 ? s.th : s.td}${a != null ? `;text-align:${a}` : ''}`;
        const tag = r === 0 ? 'th' : 'td';
        return { html: `<${tag} style="${style}">${inner.html}</${tag}>`, text: inner.text };
      });
      return {
        html: `<tr>${cells.map((x) => x.html).join('')}</tr>`,
        text: cells.map((x) => x.text).join('\t'),
      };
    });
    const [head, ...bodyRows] = rows;
    const thead = head === undefined ? '' : `<thead>${head.html}</thead>`;
    const tbody =
      bodyRows.length === 0 ? '' : `<tbody>${bodyRows.map((r) => r.html).join('')}</tbody>`;
    return {
      html: `<table style="${s.table}">${thead}${tbody}</table>`,
      text: rows.map((r) => r.text).join('\n'),
    };
  }

  // ── pictures ──────────────────────────────────────────────────────

  private addUpload(upload: Omit<WechatUpload, 'n' | 'fileName'> & { file: string }): WechatUpload {
    const n = this.uploads.length + 1;
    const { file, ...rest } = upload;
    const made: WechatUpload = { ...rest, n, fileName: exportFileName(n, file) };
    this.uploads.push(made);
    return made;
  }

  /** The dashed box that stands where a picture goes after pasting. */
  private placeholder(upload: WechatUpload): Part {
    const s = this.theme.style;
    const l = this.o.labels;
    const title = this.label(l.placeholder(upload.n, upload.label));
    const note = this.label(upload.missing ? l.missing(upload.label) : l.placeholderNote(upload.n));
    return {
      html: `<section style="${s.placeholder}"><p style="${s.placeholderTitle}">${title.html}</p><p style="${s.placeholderNote}">${note.html}</p></section>`,
      text: `${title.text}\n${note.text}`,
    };
  }

  private caption(text: string): Part {
    if (text.trim() === '') return EMPTY;
    const c = this.leaf(text.trim());
    return { html: `<p style="${this.theme.style.caption}">${c.html}</p>`, text: c.text };
  }

  private figure(src: string, alt: string, title: string | null): Part {
    const s = this.theme.style;
    const info = this.o.image?.(src) ?? null;
    const missing = info?.missing === true;
    const name = imageName(src);
    const upload = this.addUpload({
      kind: 'image',
      source: src,
      label: name,
      inline: false,
      missing,
      file: name,
    });
    const caption = this.caption(title ?? alt);
    let picture: Part;
    const embedded =
      this.o.mode === 'clipboard' && !missing ? (this.o.embed?.(upload) ?? null) : null;
    if (embedded !== null) {
      picture = {
        html: `<img src="${escapeAttr(embedded)}" alt="${escapeAttr(alt)}" style="${s.img}">`,
        text: `[${upload.label}]`,
      };
    } else if (this.o.mode === 'clipboard' || missing) {
      picture = this.placeholder(upload);
    } else {
      const url = info?.url == null ? null : safeUrl(info.url);
      picture =
        url === null
          ? {
              html: `<section style="${s.placeholder}"><p style="${s.placeholderNote}">${this.label(name).html}</p></section>`,
              text: '',
            }
          : {
              html: `<img src="${escapeAttr(url)}" alt="${escapeAttr(alt)}" style="${s.img}">`,
              text: '',
            };
    }
    return {
      html: `<section style="${s.figure}">${picture.html}${caption.html}</section>`,
      text: [picture.text, caption.text].filter((x) => x !== '').join('\n'),
    };
  }

  private inlineImage(src: string, alt: string): Part {
    const s = this.theme.style;
    const info = this.o.image?.(src) ?? null;
    const missing = info?.missing === true;
    const name = imageName(src);
    const upload = this.addUpload({
      kind: 'image',
      source: src,
      label: name,
      inline: true,
      missing,
      file: name,
    });
    const url =
      this.o.mode === 'preview' && !missing && info?.url != null ? safeUrl(info.url) : null;
    if (url !== null)
      return {
        html: `<img src="${escapeAttr(url)}" alt="${escapeAttr(alt)}" style="${s.mathInline}">`,
        text: '',
      };
    return this.label(this.o.labels.placeholder(upload.n, name));
  }

  private mathBlock(node: MathNode): Part {
    this.formulas += 1;
    const label = this.o.labels.formula(this.formulas);
    const upload = this.addUpload({
      kind: 'math',
      source: node.value,
      label,
      inline: false,
      missing: false,
      file: `formula-${String(this.formulas)}.png`,
    });
    const s = this.theme.style;
    const fig = this.o.mode === 'preview' ? (this.o.math?.(node.value, true) ?? null) : null;
    const embedded = this.o.mode === 'clipboard' ? (this.o.embed?.(upload) ?? null) : null;
    const src = fig !== null ? safeUrl(fig.src) : embedded;
    if (src !== null) {
      const size = fig === null ? '' : `width:${String(Math.round(fig.width))}px;`;
      return {
        html: `<section style="${s.mathBlock}"><img src="${escapeAttr(src)}" alt="${escapeAttr(label)}" style="${size}${s.img}"></section>`,
        text: node.value,
      };
    }
    return this.placeholder(upload);
  }

  private inlineMath(node: InlineMath): Part {
    this.formulas += 1;
    const label = this.o.labels.formula(this.formulas);
    const upload = this.addUpload({
      kind: 'math',
      source: node.value,
      label,
      inline: true,
      missing: false,
      file: `formula-${String(this.formulas)}.png`,
    });
    const fig = this.o.mode === 'preview' ? (this.o.math?.(node.value, false) ?? null) : null;
    const src = fig === null ? null : safeUrl(fig.src);
    if (fig !== null && src !== null) {
      return {
        html: `<img src="${escapeAttr(src)}" alt="${escapeAttr(label)}" style="height:${String(Math.round(fig.height))}px;${this.theme.style.mathInline}">`,
        text: node.value,
      };
    }
    return this.label(this.o.labels.placeholder(upload.n, label));
  }

  private diagramBlock(code: string): Part {
    this.diagrams += 1;
    const label = this.o.labels.diagram(this.diagrams);
    const upload = this.addUpload({
      kind: 'diagram',
      source: code,
      label,
      inline: false,
      missing: false,
      file: `diagram-${String(this.diagrams)}.png`,
    });
    const s = this.theme.style;
    const fig = this.o.mode === 'preview' ? (this.o.diagram?.(code) ?? null) : null;
    const embedded = this.o.mode === 'clipboard' ? (this.o.embed?.(upload) ?? null) : null;
    const src = fig !== null ? safeUrl(fig.src) : embedded;
    if (src !== null) {
      const size = fig === null ? '' : `width:${String(Math.round(fig.width))}px;`;
      return {
        html: `<section style="${s.figure}"><img src="${escapeAttr(src)}" alt="${escapeAttr(label)}" style="${size}${s.img}"></section>`,
        text: label,
      };
    }
    return this.placeholder(upload);
  }

  // ── inline ────────────────────────────────────────────────────────

  private inlines(nodes: readonly PhrasingContent[]): Part {
    return join(nodes.map((n) => this.inline(n)));
  }

  private inline(node: PhrasingContent | InlineMath): Part {
    const s = this.theme.style;
    switch (node.type) {
      case 'text':
        return this.leaf(node.value.replace(/\n/g, ' '));
      case 'strong': {
        const inner = this.inlines(node.children);
        return { html: `<strong style="${s.strong}">${inner.html}</strong>`, text: inner.text };
      }
      case 'emphasis': {
        const inner = this.inlines(node.children);
        return { html: `<em style="${s.em}">${inner.html}</em>`, text: inner.text };
      }
      case 'delete': {
        const inner = this.inlines(node.children);
        return { html: `<s style="${s.del}">${inner.html}</s>`, text: inner.text };
      }
      case 'inlineCode': {
        const leaf = this.leaf(node.value, { code: true });
        return { html: `<span style="${s.inlineCode}">${leaf.html}</span>`, text: node.value };
      }
      case 'break':
        return { html: '<br>', text: '\n' };
      case 'link':
        return this.link(node.url, node.children);
      case 'linkReference': {
        const def = this.definitions.get(node.identifier);
        return def === undefined ? this.inlines(node.children) : this.link(def.url, node.children);
      }
      case 'image':
        return this.inlineImage(node.url, node.alt ?? '');
      case 'imageReference': {
        const def = this.definitions.get(node.identifier);
        return def === undefined ? EMPTY : this.inlineImage(def.url, node.alt ?? '');
      }
      case 'footnoteReference': {
        if (!this.footnoteOrder.includes(node.identifier)) this.footnoteOrder.push(node.identifier);
        const n = this.footnoteOrder.indexOf(node.identifier) + 1;
        const mark = this.label(`[${String(n)}]`);
        return {
          html: `<sup style="font-size:12px;color:${this.theme.code.comment}">${mark.html}</sup>`,
          text: `[${String(n)}]`,
        };
      }
      case 'inlineMath':
        return this.inlineMath(node);
      case 'html': {
        if (/^<br\s*\/?>$/i.test(node.value.trim())) return { html: '<br>', text: '\n' };
        return EMPTY;
      }
      default:
        return EMPTY;
    }
  }

  private link(url: string, children: readonly PhrasingContent[]): Part {
    const s = this.theme.style;
    const inner = this.inlines(children);
    // The editor drops outside links: show where it goes after the text.
    const shown = /^https?:\/\//i.test(url) && inner.text.trim() !== url ? url : null;
    const tail = shown === null ? EMPTY : this.label(`（${shown}）`);
    return {
      html: `<span style="${s.link}">${inner.html}</span>${shown === null ? '' : `<span style="${s.linkUrl}">${tail.html}</span>`}`,
      text: `${inner.text}${tail.text}`,
    };
  }

  private footnoteBlock(): Part {
    if (this.footnoteOrder.length === 0) return EMPTY;
    const s = this.theme.style;
    const lines = this.footnoteOrder.map((id, i) => {
      const def = this.footnotes.get(id);
      const n = this.label(`[${String(i + 1)}] `);
      const body =
        def === undefined
          ? EMPTY
          : join(
              def.children
                .filter((c): c is Paragraph => c.type === 'paragraph')
                .map((c) => this.inlines(c.children)),
              '',
              ' ',
            );
      return {
        html: `<p style="margin:0 0 4px">${n.html}${body.html}</p>`,
        text: `${n.text}${body.text}`,
      };
    });
    const head = this.label(this.o.labels.footnotes);
    return {
      html: `<section style="${s.footnotes}"><p style="margin:0 0 6px;font-weight:600">${head.html}</p>${lines.map((l) => l.html).join('')}</section>`,
      text: `${head.text}\n${lines.map((l) => l.text).join('\n')}`,
    };
  }
}

/** The article as 公眾號 HTML and plain text, with the pictures to add after pasting. */
export function renderWechatArticle(
  markdown: string,
  options: WechatRenderOptions,
): WechatRendered {
  return new Renderer(options).render(parse(markdown));
}
