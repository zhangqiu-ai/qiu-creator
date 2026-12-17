export interface DiffPart {
  op: 'same' | 'removed' | 'added';
  text: string;
}

const PIECE = /[^。！？!?.\n]*[。！？!?.\n]+|[^。！？!?.\n]+$/gu;

/** The text as sentences and lines: the unit the difference is found in. */
export function pieces(text: string): string[] {
  return text.match(PIECE) ?? [];
}

/** How many pieces a text may have before the comparison is cut off (the grid is n × m). */
const MAX_PIECES = 1500;

/**
 * What changed between two texts, sentence by sentence, in order: the pieces that stayed, went
 * or came. Long unchanged stretches are cut to `context` characters on each side of a change,
 * marked with an ellipsis. `truncated` when the texts were too long to compare in full.
 */
export function diffParts(
  before: string,
  after: string,
  context = 60,
): { parts: DiffPart[]; truncated: boolean } {
  let a = pieces(before);
  let b = pieces(after);
  const truncated = a.length > MAX_PIECES || b.length > MAX_PIECES;
  a = a.slice(0, MAX_PIECES);
  b = b.slice(0, MAX_PIECES);
  // Shared start and end need no grid.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail += 1;
  const mid = { a: a.slice(head, a.length - tail), b: b.slice(head, b.length - tail) };
  const n = mid.a.length;
  const m = mid.b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1)
    for (let j = m - 1; j >= 0; j -= 1)
      (lcs[i] as number[])[j] =
        mid.a[i] === mid.b[j]
          ? ((lcs[i + 1] as number[])[j + 1] as number) + 1
          : Math.max((lcs[i + 1] as number[])[j] as number, (lcs[i] as number[])[j + 1] as number);
  const raw: DiffPart[] = a.slice(0, head).map((text) => ({ op: 'same', text }));
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && mid.a[i] === mid.b[j]) {
      raw.push({ op: 'same', text: mid.a[i] as string });
      i += 1;
      j += 1;
    } else if (
      j >= m ||
      (i < n && ((lcs[i + 1] as number[])[j] as number) >= ((lcs[i] as number[])[j + 1] as number))
    ) {
      raw.push({ op: 'removed', text: mid.a[i] as string });
      i += 1;
    } else {
      raw.push({ op: 'added', text: mid.b[j] as string });
      j += 1;
    }
  }
  for (const text of a.slice(a.length - tail)) raw.push({ op: 'same', text });
  // Merge neighbours of the same kind, then cut the long unchanged stretches.
  const merged: DiffPart[] = [];
  for (const part of raw) {
    const last = merged[merged.length - 1];
    if (last?.op === part.op) last.text += part.text;
    else merged.push({ ...part });
  }
  const parts = merged.map((part, index) => {
    if (part.op !== 'same' || part.text.length <= context * 2 + 1) return part;
    const first = index === 0;
    const last = index === merged.length - 1;
    const start = first ? '' : part.text.slice(0, context);
    const end = last ? '' : part.text.slice(-context);
    const text = (first ? '' : start) + '…' + (last ? '' : end);
    return { op: 'same' as const, text };
  });
  return { parts, truncated };
}

/** Characters of text, counted as the author counts them (a Chinese character is one). */
export function charsOf(text: string): number {
  return Array.from(text).length;
}
