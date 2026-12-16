import type { Nodes, Root } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { frontmatterFromMarkdown } from 'mdast-util-frontmatter';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { frontmatter } from 'micromark-extension-frontmatter';
import { gfm } from 'micromark-extension-gfm';

const IMG_SRC =
  /<(?:img|video|audio|source)\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

const parse = (markdown: string): Root =>
  fromMarkdown(markdown, {
    extensions: [gfm(), frontmatter(['yaml', 'toml'])],
    mdastExtensions: [gfmFromMarkdown(), frontmatterFromMarkdown(['yaml', 'toml'])],
  });

/**
 * Media references in a Markdown document, in document order and without
 * duplicates: `![alt](src)`, reference-style `![alt][id]` images, and `src`
 * attributes of `<img>`/`<video>`/`<audio>`/`<source>` in raw HTML. Parsed
 * with the same mdast/GFM/front-matter stack as the editor, so code blocks
 * and front matter are never mistaken for images.
 */
export function extractMediaRefs(markdown: string): string[] {
  const tree = parse(markdown);
  const definitions = new Map<string, string>();
  const refs: string[] = [];
  const walk = (node: Nodes): void => {
    switch (node.type) {
      case 'image':
        refs.push(node.url);
        break;
      case 'imageReference':
        // Resolved after the walk: definitions may come later in the document.
        refs.push(`\0ref:${node.identifier}`);
        break;
      case 'definition':
        definitions.set(node.identifier, node.url);
        break;
      case 'html':
        for (const m of node.value.matchAll(IMG_SRC)) {
          const value = m[1] ?? m[2] ?? m[3];
          if (value !== undefined) refs.push(decodeHtmlEntities(value));
        }
        break;
      default:
        break;
    }
    if ('children' in node) {
      for (const child of node.children) walk(child);
    }
  };
  walk(tree);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of refs) {
    const src = raw.startsWith('\0ref:') ? definitions.get(raw.slice(5)) : raw;
    if (src === undefined) continue;
    const trimmed = src.trim();
    if (trimmed === '' || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

const TAG = /<(img|video|audio|source|iframe|embed|a)\b([^>]*)>/gi;
const ATTRIBUTE = /\s(src|poster|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
/** Where an address typed into a sentence ends, when the sentence goes on in Chinese. */
const AFTER_ADDRESS = /[\u3000-\u303f\uff00-\uffef\p{Script=Han}].*$/su;

/** One use of a picture, a video or a link in a document. */
export interface Reference {
  kind: 'image' | 'video' | 'link';
  /** The path or address as it is written. */
  target: string;
  /** A picture's description. */
  label: string;
  /** Where it starts in the document. */
  offset: number;
}

/**
 * Every use of a picture, video or link in the text, in order, repeats
 * included. Front matter and code blocks are not read.
 */
export function referencesIn(markdown: string): Reference[] {
  const tree = parse(markdown);
  const definitions = new Map<string, string>();
  const collect = (node: Nodes): void => {
    if (node.type === 'definition') definitions.set(node.identifier, node.url);
    if ('children' in node) node.children.forEach(collect);
  };
  collect(tree);
  const out: Reference[] = [];
  const add = (
    kind: Reference['kind'],
    target: string | undefined,
    label: string,
    offset: number,
  ) => {
    const trimmed = target?.trim() ?? '';
    if (trimmed !== '') out.push({ kind, target: trimmed, label, offset });
  };
  const walk = (node: Nodes): void => {
    const offset = node.position?.start.offset ?? 0;
    switch (node.type) {
      case 'image':
        add('image', node.url, node.alt ?? '', offset);
        break;
      case 'imageReference':
        add('image', definitions.get(node.identifier), node.alt ?? '', offset);
        break;
      case 'link': {
        const written = markdown[offset] === '[' || markdown[offset] === '<';
        add('link', written ? node.url : node.url.replace(AFTER_ADDRESS, ''), '', offset);
        break;
      }
      case 'linkReference':
        add('link', definitions.get(node.identifier), '', offset);
        break;
      case 'html':
        for (const tag of node.value.matchAll(TAG)) {
          const name = (tag[1] ?? '').toLowerCase();
          for (const a of (tag[2] ?? '').matchAll(ATTRIBUTE)) {
            const kind =
              name === 'a'
                ? 'link'
                : name === 'img' || a[1]?.toLowerCase() === 'poster'
                  ? 'image'
                  : 'video';
            const value = decodeHtmlEntities(a[2] ?? a[3] ?? a[4] ?? '');
            const alt = /\salt\s*=\s*["']([^"']*)/i.exec(tag[2] ?? '')?.[1] ?? '';
            add(kind, value, alt, offset + tag.index);
          }
        }
        break;
      default:
        break;
    }
    if ('children' in node) node.children.forEach(walk);
  };
  walk(tree);
  return out;
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    }
    if (entity.startsWith('#')) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    return NAMED[entity.toLowerCase()] ?? whole;
  });
}

export type RefClass =
  { type: 'inline' } | { type: 'remote' } | { type: 'rejected' } | { type: 'local'; path: string };

/**
 * Classify one reference. Local references are percent-decoded, stripped of
 * `?query`/`#fragment`, and returned `/`-separated (not yet joined to a base).
 */
export function classifyRef(src: string): RefClass {
  if (/^data:/i.test(src)) return { type: 'inline' };
  if (/^https?:\/\//i.test(src) || src.startsWith('//')) return { type: 'remote' };
  // Any other scheme (file:, javascript:, app-specific…) is never resolved.
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return { type: 'rejected' };
  const bare = src.replace(/[?#].*$/, '');
  let decoded: string;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    return { type: 'rejected' };
  }
  if (decoded === '') return { type: 'rejected' };
  return { type: 'local', path: decoded };
}
