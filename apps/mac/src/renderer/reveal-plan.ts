/*
 * QC-210: which reveal a finished rewrite gets. The pen and eraser are for a
 * short change inside one line of plain text; anything else (several lines,
 * paragraphs, lists, images, Markdown syntax, a large rewrite) gets the block
 * mark and one fade, with the 原文／改後 summary.
 */

export const MAX_PEN_GRAPHEMES = 60;
/** Characters that mean Markdown syntax (or a line break) is involved. */
const SYNTAX = /[\r\n*_`[\]!<>#~\\|]/;
const CONTEXT = 10;

export interface PenPlan {
  kind: 'pen';
  /** The old words the eraser rubs out. */
  from: string;
  /** The new words the pen writes, and where they are in the written Markdown. */
  to: string;
  start: number;
  end: number;
  /** Plain text right before and after `to` on its line, to find it in the rendered text. */
  before: string;
  after: string;
}

export type RevealPlan = PenPlan | { kind: 'block' };

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function graphemes(text: string): string[] {
  return Array.from(segmenter.segment(text), (s) => s.segment);
}

export function isPunct(g: string): boolean {
  return /^[，。、；：！？,.;:!?「」『』（）]$/.test(g);
}

function plainRun(text: string, fromEnd: boolean): string {
  const gs = graphemes(text);
  const out: string[] = [];
  for (let i = 0; i < gs.length && out.length < CONTEXT; i++) {
    const g = gs[fromEnd ? gs.length - 1 - i : i] ?? '';
    if (SYNTAX.test(g)) break;
    out.push(g);
  }
  return (fromEnd ? out.reverse() : out).join('');
}

export function planReveal(
  original: string,
  written: string,
  range: { start: number; end: number },
): RevealPlan {
  const og = graphemes(original);
  const ng = graphemes(written.slice(range.start, range.end));
  let p = 0;
  while (p < og.length && p < ng.length && og[p] === ng[p]) p++;
  let s = 0;
  while (s < og.length - p && s < ng.length - p && og[og.length - 1 - s] === ng[ng.length - 1 - s])
    s++;
  const from = og.slice(p, og.length - s).join('');
  const to = ng.slice(p, ng.length - s).join('');
  const toN = ng.length - s - p;
  const fromN = og.length - s - p;
  if (to === '' || toN > MAX_PEN_GRAPHEMES || fromN > MAX_PEN_GRAPHEMES) return { kind: 'block' };
  if (SYNTAX.test(from) || SYNTAX.test(to)) return { kind: 'block' };
  const start = range.start + ng.slice(0, p).join('').length;
  const end = start + to.length;
  return {
    kind: 'pen',
    from,
    to,
    start,
    end,
    before: plainRun(written.slice(0, start), true),
    after: plainRun(written.slice(end), false),
  };
}
