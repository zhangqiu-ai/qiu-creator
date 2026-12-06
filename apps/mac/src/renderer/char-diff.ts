/** A run of text in a short before/after diff: kept, deleted or inserted. */
export interface CharRun {
  kind: 'same' | 'del' | 'ins';
  text: string;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function graphemes(text: string): string[] {
  return Array.from(segmenter.segment(text), (s) => s.segment);
}

/** Above this many graphemes on either side the card shows 原文／改後 instead. */
export const CHAR_DIFF_MAX = 160;

/**
 * 頁間 result cards (QC-209): a grapheme-level diff (longest common
 * subsequence) of a short rewrite, so a Chinese character or an emoji is
 * never split. Neighbouring runs of one kind are merged.
 */
export function charDiff(before: string, after: string): CharRun[] {
  const x = graphemes(before);
  const y = graphemes(after);
  const n = x.length;
  const m = y.length;
  const w = m + 1;
  const lcs = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i * w + j] =
        x[i] === y[j]
          ? (lcs[(i + 1) * w + j + 1] ?? 0) + 1
          : Math.max(lcs[(i + 1) * w + j] ?? 0, lcs[i * w + j + 1] ?? 0);
  const runs: CharRun[] = [];
  const push = (kind: CharRun['kind'], text: string) => {
    const last = runs.at(-1);
    if (last?.kind === kind) last.text += text;
    else runs.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const a = x[i] ?? '';
    const b = y[j] ?? '';
    if (a === b) {
      push('same', a);
      i++;
      j++;
    } else if ((lcs[(i + 1) * w + j] ?? 0) >= (lcs[i * w + j + 1] ?? 0)) {
      push('del', a);
      i++;
    } else {
      push('ins', b);
      j++;
    }
  }
  while (i < n) push('del', x[i++] ?? '');
  while (j < m) push('ins', y[j++] ?? '');
  return runs;
}
