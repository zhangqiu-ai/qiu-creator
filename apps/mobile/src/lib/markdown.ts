/**
 * Pure Markdown & YAML front-matter helpers for mobile visual rendering
 * and lossless front-matter round-trip editing (QC-235).
 */

export interface SplitFrontMatterResult {
  /** Exact leading YAML front-matter block (including delimiters and trailing newline), or `''`. */
  frontMatter: string;
  /** Clean article/description Markdown below the front-matter. */
  bodyContent: string;
}

/**
 * Split leading YAML front-matter (`---\n...\n---\n`) without mutating a single byte
 * of the front-matter block, so `joinFrontMatter(frontMatter, bodyContent)` is lossless.
 */
export function splitFrontMatter(markdown: string): SplitFrontMatterResult {
  const match = /^(---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$))/.exec(markdown);
  if (match === null) {
    return { frontMatter: '', bodyContent: markdown };
  }
  const frontMatter = match[1] ?? '';
  const bodyContent = markdown.slice(frontMatter.length);
  return { frontMatter, bodyContent };
}

/**
 * Re-attach the preserved YAML front-matter to the edited Markdown body.
 */
export function joinFrontMatter(frontMatter: string, bodyContent: string): string {
  if (frontMatter === '') return bodyContent;
  if (frontMatter.endsWith('\n') || bodyContent === '') {
    return `${frontMatter}${bodyContent}`;
  }
  return `${frontMatter}\n${bodyContent}`;
}

/**
 * Extract relative media paths referenced in YAML front-matter (`images:` list or `cover:`/`video:`).
 * Used as a supplemental fallback when `work.media` is not populated.
 */
export function extractFrontMatterMediaPaths(frontMatter: string): string[] {
  if (frontMatter === '') return [];
  const paths: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const cleaned = raw
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .trim();
    if (cleaned === '' || seen.has(cleaned)) return;
    seen.add(cleaned);
    paths.push(cleaned);
  };

  const lines = frontMatter.split(/\r?\n/);
  let inImagesList = false;
  for (const line of lines) {
    if (/^\s*(?:---|\.\.\.)\s*$/.test(line)) {
      inImagesList = false;
      continue;
    }
    const singleField = /^\s*(?:cover|video)\s*:\s*(.+)$/.exec(line);
    if (singleField !== null) {
      inImagesList = false;
      const val = singleField[1]?.trim() ?? '';
      if (val !== '' && !val.startsWith('{') && !val.startsWith('[')) {
        add(val);
      }
      continue;
    }
    if (/^\s*images\s*:\s*$/.test(line)) {
      inImagesList = true;
      continue;
    }
    const inlineImages = /^\s*images\s*:\s*\[([^\]]*)\]\s*$/.exec(line);
    if (inlineImages !== null) {
      inImagesList = false;
      const inner = inlineImages[1] ?? '';
      for (const part of inner.split(',')) {
        add(part);
      }
      continue;
    }
    if (inImagesList) {
      const listItem = /^\s+-\s+(.+)$/.exec(line);
      if (listItem !== null) {
        add(listItem[1] ?? '');
      } else if (/^\S/.test(line)) {
        inImagesList = false;
      }
    }
  }
  return paths;
}

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'image'; alt: string; src: string }
  | { type: 'code'; language: string; code: string }
  | { type: 'blockquote'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'rule' }
  | { type: 'paragraph'; text: string };

const MD_IMAGE_RE = /!\[([^\]]*)\]\((?:<([^>]+)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
const HTML_IMG_RE = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
const HTML_ALT_RE = /\balt\s*=\s*["']([^"']*)["']/i;

/**
 * Extract all image `src` targets referenced inside a Markdown body.
 */
export function extractMarkdownImageSrcs(bodyContent: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const add = (src: string) => {
    const trimmed = src.trim();
    if (trimmed === '' || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };

  let m: RegExpExecArray | null;
  MD_IMAGE_RE.lastIndex = 0;
  while ((m = MD_IMAGE_RE.exec(bodyContent)) !== null) {
    const target = m[2] ?? m[3] ?? '';
    add(target);
  }
  HTML_IMG_RE.lastIndex = 0;
  while ((m = HTML_IMG_RE.exec(bodyContent)) !== null) {
    const target = m[1] ?? '';
    add(target);
  }
  return result;
}

/**
 * Split a paragraph string into alternating text paragraphs and inline image blocks
 * so every Markdown or HTML image renders as a crisp native image card.
 */
function splitParagraphWithImages(text: string): MarkdownBlock[] {
  const combined = new RegExp(`(${MD_IMAGE_RE.source})|(${HTML_IMG_RE.source})`, 'gi');
  const blocks: MarkdownBlock[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = combined.exec(text)) !== null) {
    const before = text.slice(lastIndex, match.index).trim();
    if (before !== '') {
      blocks.push({ type: 'paragraph', text: before });
    }
    const full = match[0];
    if (full.startsWith('![')) {
      const mdMatch = /^!\[([^\]]*)\]\((?:<([^>]+)>|([^)\s]+))/.exec(full);
      if (mdMatch !== null) {
        const alt = (mdMatch[1] ?? '').trim();
        const src = (mdMatch[2] ?? mdMatch[3] ?? '').trim();
        if (src !== '') {
          blocks.push({ type: 'image', alt, src });
        }
      }
    } else {
      const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(full);
      const altMatch = HTML_ALT_RE.exec(full);
      const src = (srcMatch?.[1] ?? '').trim();
      if (src !== '') {
        blocks.push({ type: 'image', alt: (altMatch?.[1] ?? '').trim(), src });
      }
    }
    lastIndex = combined.lastIndex;
  }

  const tail = text.slice(lastIndex).trim();
  if (tail !== '') {
    blocks.push({ type: 'paragraph', text: tail });
  }
  return blocks;
}

/**
 * Parse a clean Markdown body (without YAML front-matter) into native visual blocks.
 */
export function parseMarkdownBlocks(bodyContent: string): MarkdownBlock[] {
  const lines = bodyContent.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (trimmed === '') {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^(`{3,}|~{3,})\s*([^\s]*)/.exec(trimmed);
    if (fenceMatch !== null) {
      const fenceChar = (fenceMatch[1] ?? '```')[0] ?? '`';
      const fenceLen = (fenceMatch[1] ?? '```').length;
      const language = fenceMatch[2] ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        if (new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`).test(current)) {
          i += 1;
          break;
        }
        codeLines.push(current);
        i += 1;
      }
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      blocks.push({ type: 'rule' });
      i += 1;
      continue;
    }

    // Heading (#, ##, ###, ...)
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmed);
    if (headingMatch !== null) {
      const rawLevel = (headingMatch[1] ?? '#').length;
      const level: 1 | 2 | 3 = rawLevel === 1 ? 1 : rawLevel === 2 ? 2 : 3;
      blocks.push({ type: 'heading', level, text: headingMatch[2] ?? '' });
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const cur = (lines[i] ?? '').trim();
        if (!cur.startsWith('>')) break;
        quoteLines.push(cur.replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', text: quoteLines.join('\n').trim() });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const cur = (lines[i] ?? '').trim();
        const itemMatch = /^[-*+]\s+(.+)$/.exec(cur);
        if (itemMatch === null) break;
        items.push(itemMatch[1] ?? '');
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const cur = (lines[i] ?? '').trim();
        const itemMatch = /^\d+[.)]\s+(.+)$/.exec(cur);
        if (itemMatch === null) break;
        items.push(itemMatch[1] ?? '');
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (accumulates contiguous non-block lines)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? '';
      const nextTrimmed = next.trim();
      if (
        nextTrimmed === '' ||
        /^(`{3,}|~{3,})/.test(nextTrimmed) ||
        /^#{1,6}\s+/.test(nextTrimmed) ||
        nextTrimmed.startsWith('>') ||
        /^[-*+]\s+/.test(nextTrimmed) ||
        /^\d+[.)]\s+/.test(nextTrimmed) ||
        /^(?:[-*_]\s*){3,}$/.test(nextTrimmed)
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    const paraText = paraLines.join('\n').trim();
    blocks.push(...splitParagraphWithImages(paraText));
  }

  return blocks;
}

export type InlineSpan =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; url: string };

const INLINE_RE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(\*[^*\n]+\*|_[^_\n]+_)|(\[([^\]\n]+)\]\(([^)\s]+)\))/g;

/**
 * Parse inline Markdown styling (`**bold**`, `*italic*`, `` `code` ``, `[text](url)`)
 * into spans for native `<Text>` rendering.
 */
export function parseInlineSpans(text: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  INLINE_RE.lastIndex = 0;

  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      spans.push({ type: 'text', text: text.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      spans.push({ type: 'code', text: match[1].slice(1, -1) });
    } else if (match[2] !== undefined) {
      spans.push({ type: 'bold', text: match[2].slice(2, -2) });
    } else if (match[3] !== undefined) {
      spans.push({ type: 'italic', text: match[3].slice(1, -1) });
    } else if (match[5] !== undefined && match[6] !== undefined) {
      spans.push({ type: 'link', text: match[5], url: match[6] });
    }
    lastIndex = INLINE_RE.lastIndex;
  }

  if (lastIndex < text.length) {
    spans.push({ type: 'text', text: text.slice(lastIndex) });
  }
  return spans.length > 0 ? spans : [{ type: 'text', text }];
}

/**
 * Extract a clean display filename from a relative or URL path.
 */
export function fileNameOfPath(path: string): string {
  const clean = path.split(/[?#]/)[0] ?? path;
  const last = clean.split('/').filter(Boolean).pop() ?? clean;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** Match QC-205 on a body with front matter already removed. */
const firstHeading = /^((?:[ \t]*\r?\n)* {0,3}#[ \t]+)([^\r\n]+?)((?:[ \t]+#+)?[ \t]*)(\r?\n|$)/;

export function displayBody(markdown: string, title: string): string {
  const match = firstHeading.exec(markdown);
  return match && title.trim() && match[2]?.trim() === title.trim()
    ? markdown.slice(match[0].length)
    : markdown;
}

export function renameBodyHeading(body: string, from: string, to: string): string {
  const match = firstHeading.exec(body);
  const next = to.trim();
  if (!match || !from.trim() || match[2]?.trim() !== from.trim() || !next || next === from.trim())
    return body;
  const line = (match[1] ?? '') + next + (match[3] ?? '') + (match[4] ?? '');
  if (firstHeading.exec(line)?.[2]?.trim() !== next) return body;
  return line + body.slice(match[0].length);
}

export function imageMarkdown(body: string, label: string, src: string): string {
  const alt = label
    .replace(/\.[^./\\]+$/, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\[\]]/g, '\\$&');
  const text = body.trimEnd();
  return (text ? text + '\n\n' : '') + '![' + alt + '](' + src + ')\n';
}
