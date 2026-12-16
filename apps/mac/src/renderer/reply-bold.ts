import { parseMarkdown } from '@qiu-creator/markdown-editor-web';

type Root = ReturnType<typeof parseMarkdown>;
type Node = Root | Root['children'][number] | { type: string };

/** Stands for a letter beside the marks; `withoutJoiner` takes it out of what is shown. */
const JOINER = '​';
const PUNCTUATION = /[\p{P}\p{S}]/u;
const SPACE = /\s/u;

/** Code and addresses: `**` there is what the AI wrote, not a mark. */
function verbatim(tree: Root): [number, number][] {
  const found: [number, number][] = [];
  const walk = (node: Node): void => {
    const at = 'position' in node ? node.position : undefined;
    const start = at?.start.offset;
    const end = at?.end.offset;
    if (start !== undefined && end !== undefined) {
      if (['inlineCode', 'code', 'html', 'image', 'definition', 'yaml'].includes(node.type))
        found.push([start, end]);
      else if (node.type === 'link' && 'children' in node)
        found.push([node.children.at(-1)?.position?.end.offset ?? start, end]);
    }
    if ('children' in node) for (const child of node.children) walk(child);
  };
  walk(tree);
  return found;
}

/**
 * Markdown takes `**` beside punctuation for a mark only next to a space, so Chinese written
 * without spaces (`他说**“好”**就走`) shows its asterisks. This puts a joiner inside such pairs,
 * for a reply as it is shown only.
 */
export function joinBold(text: string): string {
  if (!text.includes('**')) return text;
  const skip = verbatim(parseMarkdown(text));
  const inserts: number[] = [];
  const isMark = (at: number): boolean =>
    text[at - 1] !== '*' &&
    text[at - 1] !== '\\' &&
    text[at + 2] !== '*' &&
    !skip.some(([from, to]) => at >= from && at < to);
  const letter = (c: string | undefined): boolean =>
    c !== undefined && !SPACE.test(c) && !PUNCTUATION.test(c);
  let open: number | null = null;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') open = null;
    if (!text.startsWith('**', i) || !isMark(i)) continue;
    const before = text[i - 1];
    const after = text[i + 2];
    if (open !== null && before !== undefined && !SPACE.test(before)) {
      const first = text[open + 2] ?? '';
      if (PUNCTUATION.test(first) && letter(text[open - 1])) inserts.push(open + 2);
      if (PUNCTUATION.test(before) && letter(after)) inserts.push(i);
      open = null;
    } else if (after !== undefined && !SPACE.test(after)) open = i;
    i += 1;
  }
  let out = '';
  let from = 0;
  for (const at of inserts) {
    out += text.slice(from, at) + JOINER;
    from = at;
  }
  return out + text.slice(from);
}

export const withoutJoiner = (text: string): string => text.replaceAll(JOINER, '');
