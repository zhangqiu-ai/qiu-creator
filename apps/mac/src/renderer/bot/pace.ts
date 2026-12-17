/**
 * Words as they come (QC-286): a burst of text is let out a word at a time, faster the more of it
 * waits, so a long answer never lags far behind. Kept apart from React so it is unit-tested.
 */

/** Between two words, in ms. */
export const PACE_MS = 46;
/** After this many ticks at the same backlog everything would be out. */
const CATCH_UP = 14;

const segmenter = new Intl.Segmenter('zh-Hans', { granularity: 'word' });
const CITATIONS = /(\[\d+\])/u;
const CITATION = /^\[\d+\]$/u;

/** Where each word of `text` ends. Spaces, marks and a whole `[12]` go with the word before. */
export function wordEnds(text: string): number[] {
  const ends: number[] = [];
  let at = 0;
  for (const part of text.split(CITATIONS)) {
    for (const { segment, isWordLike } of CITATION.test(part)
      ? [{ segment: part, isWordLike: false }]
      : segmenter.segment(part)) {
      at += segment.length;
      if (isWordLike === true || ends.length === 0) ends.push(at);
      else ends[ends.length - 1] = at;
    }
  }
  return ends;
}

/** The next cut after `shown`, and how long to wait once it is out. */
export function nextCut(
  ends: readonly number[],
  shown: number,
  text: string,
): { cut: number; wait: number } {
  const from = ends.findIndex((end) => end > shown);
  if (from === -1) return { cut: text.length, wait: 0 };
  const waiting = ends.length - from;
  const cut = ends[from + Math.max(1, Math.ceil(waiting / CATCH_UP)) - 1] ?? text.length;
  // A full stop takes a breath, unless much is waiting.
  const breath = waiting <= CATCH_UP && /[。！？\n][」』”’\s]*$/u.test(text.slice(shown, cut));
  return { cut, wait: breath ? PACE_MS * 4 : PACE_MS };
}

/** What is cut off half way must not show its Markdown signs, nor change shape once it is whole. */
export function closeMarks(part: string): string {
  const start = part.lastIndexOf('\n\n') + 1;
  let last = part.slice(start).replace(/(?:\*+|`+|\[\d*)$/u, '');
  if ((last.match(/`/gu)?.length ?? 0) % 2 === 1) last += '`';
  if ((last.match(/\*\*/gu)?.length ?? 0) % 2 === 1) last = `${last.trimEnd()}**`;
  return part.slice(0, start) + last;
}

/** Splits `[n]` out of a piece of text, for the citation buttons. */
export function citations(text: string): (string | number)[] {
  return text
    .split(CITATIONS)
    .filter((part) => part !== '')
    .map((part) => (CITATION.test(part) ? Number(part.slice(1, -1)) : part));
}
