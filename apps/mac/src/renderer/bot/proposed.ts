import type { BotCardOf } from '@qiu-creator/contracts';
import { charDiff, graphemes } from '../char-diff.js';

export type Passage = BotCardOf<'edit'>['diff'][number];

const OP = { same: 'same', del: 'removed', ins: 'added' } as const;
/** The most pairs of characters compared: more than two long sentences need. */
const CELLS = 1_000_000;

/** One passage with only what differs marked; two with little in common stay whole. */
function compared(was: string, now: string): Passage[] {
  const whole: Passage[] = [
    { op: 'removed', text: was },
    { op: 'added', text: now },
  ];
  const [a, b] = [graphemes(was), graphemes(now)];
  const short = Math.min(a.length, b.length);
  let head = 0;
  while (head < short && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < short - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const [x, y] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)];
  if (x.length * y.length > CELLS) return whole;
  const runs: Passage[] = [
    { op: 'same', text: a.slice(0, head).join('') },
    ...charDiff(x.join(''), y.join('')).map(({ kind, text }) => ({ op: OP[kind], text })),
    { op: 'same', text: a.slice(a.length - tail).join('') },
  ];
  const kept = runs.reduce(
    (sum, { op, text }) => (op === 'same' ? sum + graphemes(text).length : sum),
    0,
  );
  return kept * 2 >= Math.max(a.length, b.length) ? runs.filter(({ text }) => text !== '') : whole;
}

/** A sentence that was replaced by a similar one is said once, with the difference marked. */
export function refined(passages: readonly Passage[]): Passage[] {
  return passages.flatMap((part, i): readonly Passage[] => {
    const [before, next] = [passages[i - 1], passages[i + 1]];
    if (part.op === 'removed' && next?.op === 'added') return compared(part.text, next.text);
    return part.op === 'added' && before?.op === 'removed' ? [] : [part];
  });
}

/**
 * What a confirmation would change, line by line as the service lists it: the old words, and under
 * them the new ones behind an arrow. Those two become one passage.
 */
export function proposed(subject: string): Passage[][] {
  const changes: Passage[][] = [];
  let was: string | undefined;
  for (const line of subject.split('\n')) {
    if (was !== undefined && line.startsWith('→')) {
      changes[changes.length - 1] = compared(was, line.slice(1).trim());
      was = undefined;
    } else {
      changes.push([{ op: 'same', text: line }]);
      was = line;
    }
  }
  return changes;
}
