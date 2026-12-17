/** The paragraph the author picked as the conversation's target, kept on it while the text changes. */

interface Range {
  start: number;
  end: number;
}

/**
 * Where `range` of `before` is in `after`, or null when that is not certain: the change reaches
 * outside the paragraph, splits it or empties it. The target then goes back to the whole text
 * rather than to a neighbour.
 */
export function followRange(before: string, after: string, range: Range): Range | null {
  if (before === after) return range;
  const max = Math.min(before.length, after.length);
  let head = 0;
  while (head < max && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < max - head && before[before.length - 1 - tail] === after[after.length - 1 - tail])
    tail += 1;
  const changeEnd = before.length - tail;
  const added = after.slice(head, after.length - tail);
  const delta = after.length - before.length;
  const moved = { start: range.start + delta, end: range.end + delta };
  if (changeEnd < range.start || (changeEnd === range.start && /\n$/.test(added))) return moved;
  if (head > range.end || (head === range.end && /^\r?\n/.test(added))) return range;
  if (head < range.start || changeEnd > range.end || /\n[ \t]*\r?\n/.test(added)) return null;
  const next = { start: range.start, end: range.end + delta };
  return after.slice(next.start, next.end).trim() === '' ? null : next;
}
