import type { Element, ElementContent, Root } from 'hast';
import { common, createLowlight } from 'lowlight';
import type { CodeColors } from './themes.js';

/**
 * Code highlighting for the pasted article (QC-136, QC-086): lowlight
 * (highlight.js grammars, synchronous, no DOM) splits a fenced block into
 * tokens, and each token becomes a colour from the theme. The output is runs
 * of text with a colour, so the converter can write them as inline styles.
 * A language it does not know stays plain text in the theme's code colour.
 */

const lowlight = createLowlight(common);

export interface CodeRun {
  text: string;
  color: string;
}

/** Which theme colour a highlight.js scope takes. */
function colorFor(scope: string, colors: CodeColors): string | null {
  const kind = scope.replace(/^hljs-/, '').split(/[\s.]/)[0] ?? '';
  switch (kind) {
    case 'keyword':
    case 'selector-tag':
    case 'literal':
    case 'built_in':
    case 'type':
      return colors.keyword;
    case 'string':
    case 'regexp':
    case 'symbol':
    case 'char':
    case 'addition':
      return colors.string;
    case 'number':
    case 'attr':
    case 'attribute':
    case 'variable':
    case 'template-variable':
      return colors.number;
    case 'comment':
    case 'quote':
    case 'deletion':
      return colors.comment;
    case 'title':
    case 'section':
    case 'name':
    case 'function':
    case 'selector-id':
    case 'selector-class':
      return colors.title;
    case 'meta':
    case 'doctag':
    case 'tag':
    case 'params':
      return colors.meta;
    default:
      return null;
  }
}

function walk(
  nodes: readonly ElementContent[],
  colors: CodeColors,
  inherited: string,
  out: CodeRun[],
): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      const last = out.at(-1);
      if (last !== undefined && last.color === inherited) last.text += node.value;
      else out.push({ text: node.value, color: inherited });
    } else if (node.type === 'element') {
      walk(node.children, colors, scopeColor(node, colors) ?? inherited, out);
    }
  }
}

function scopeColor(node: Element, colors: CodeColors): string | null {
  const names = node.properties['className'];
  if (!Array.isArray(names)) return null;
  for (const name of names) {
    if (typeof name !== 'string') continue;
    const c = colorFor(name, colors);
    if (c !== null) return c;
  }
  return null;
}

/** Whether a fence's language is one the highlighter knows. */
export function knowsLanguage(lang: string): boolean {
  return lang !== '' && lowlight.registered(lang);
}

/** Coloured runs of `code`; one plain run when the language is unknown or empty. */
export function highlightCode(code: string, lang: string, colors: CodeColors): CodeRun[] {
  if (!knowsLanguage(lang)) return code === '' ? [] : [{ text: code, color: colors.text }];
  let tree: Root;
  try {
    tree = lowlight.highlight(lang, code);
  } catch {
    return [{ text: code, color: colors.text }];
  }
  const out: CodeRun[] = [];
  walk(tree.children as ElementContent[], colors, colors.text, out);
  return out;
}
