import { parseMarkdown } from '@qiu-creator/markdown-editor-web';
import type { Segment } from './rewrite-diff.js';

type Node = ReturnType<typeof parseMarkdown> | ReturnType<typeof parseMarkdown>['children'][number];

const MARKED = new Set(['heading', 'strong', 'emphasis', 'delete']);

/** The offsets of the marks that only style text: `#`, `**`, `*`, `~~` and backticks. */
function markOffsets(markdown: string): Set<number> {
  const marks = new Set<number>();
  const hide = (from: number, to: number) => {
    // Never a line break: it keeps the paragraphs apart.
    for (let i = from; i < to; i++) if (markdown[i] !== '\n') marks.add(i);
  };
  const walk = (node: Node | { type: string }): void => {
    const at = 'position' in node ? node.position : undefined;
    const start = at?.start.offset;
    const end = at?.end.offset;
    const children = 'children' in node ? node.children : [];
    if (start !== undefined && end !== undefined) {
      if (node.type === 'inlineCode') {
        const ticks = /^`+/.exec(markdown.slice(start, end))?.[0].length ?? 0;
        hide(start, start + ticks);
        hide(end - ticks, end);
      } else if (MARKED.has(node.type)) {
        const first = children[0]?.position?.start.offset;
        const last = children.at(-1)?.position?.end.offset;
        if (first !== undefined && last !== undefined) {
          hide(start, first);
          hide(last, end);
        }
      }
    }
    for (const child of children) walk(child);
  };
  walk(parseMarkdown(markdown));
  return marks;
}

/**
 * The comparison as read, not as source: without the marks that only style text. Where the
 * marks are all that changed (a word made bold), they stay, or nothing would seem to change.
 * Links and pictures keep their source: where they lead can be the change.
 */
export function withoutMarks(segments: readonly Segment[]): Segment[] {
  const text = (side: 'before' | 'after') =>
    segments.map((s) => (s.kind === 'same' ? s.text : s[side])).join('');
  const hidden = { before: markOffsets(text('before')), after: markOffsets(text('after')) };
  const at = { before: 0, after: 0 };
  const take = (side: 'before' | 'after', source: string): string => {
    const from = at[side];
    at[side] += source.length;
    let out = '';
    for (let i = 0; i < source.length; i++)
      if (!hidden[side].has(from + i)) out += source[i] as string;
    return out;
  };
  return segments.map((s) => {
    if (s.kind === 'same') {
      take('before', s.text);
      return { kind: 'same', text: take('after', s.text) };
    }
    const before = take('before', s.before);
    const after = take('after', s.after);
    return before === after ? s : { ...s, before, after };
  });
}
