import type { BotCardOf } from '@qiu-creator/contracts';
import { lineChanges, splitLines } from '@qiu-creator/domain';

/** How a change of a text is shown on the cards. */

type Passage = BotCardOf<'edit'>['diff'][number];

/** Passages one card carries, and how long each may be. */
const PASSAGES = 72;
const PASSAGE = 400;
/** Of what stayed, this much is left on each side of a change. */
const KEPT = 40;
/** More changes than this in one sentence are harder to read than the sentence twice. */
const SPOTS = 5;

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const chars = (text: string): string[] => Array.from(segmenter.segment(text), (s) => s.segment);
/** With what ends them. */
export const sentences = (text: string): string[] =>
  text.match(/[^。！？!?\n]*(?:[。！？!?]+|\n|$)/gu)?.filter((s) => s !== '') ?? [];

/** From one list to the other, in order: what stayed, and what came in place of what. */
function steps(
  from: readonly string[],
  to: readonly string[],
): { same: string[]; removed: string[]; added: string[] }[] {
  let at = 0;
  const out = lineChanges(from, to).map((c) => {
    const same = from.slice(at, c.base_start);
    at = c.base_end;
    return { same, removed: c.removed, added: c.added };
  });
  return [...out, { same: from.slice(at), removed: [], added: [] }];
}

/** Two versions of a sentence: by the character, or whole when little of it stayed. */
function rewritten(before: string, after: string): Passage[] {
  const [a, b] = [chars(before), chars(after)];
  const parts = steps(a, b);
  const kept = parts.reduce((n, p) => n + p.same.length, 0);
  if (kept * 2 >= Math.max(a.length, b.length) && parts.length - 1 <= SPOTS)
    return parts.flatMap((p): Passage[] => [
      { op: 'same', text: p.same.join('') },
      { op: 'removed', text: p.removed.join('') },
      { op: 'added', text: p.added.join('') },
    ]);
  const end = before.endsWith('\n') && after.endsWith('\n') ? '\n' : '';
  return [
    { op: 'removed', text: end === '' ? before : before.slice(0, -1) },
    { op: 'added', text: end === '' ? after : after.slice(0, -1) },
    { op: 'same', text: end },
  ];
}

/** The changed places of a text with a little of what is around them. */
export function passages(before: string, after: string): { diff: Passage[]; truncated: boolean } {
  const all: Passage[] = [];
  let truncated = false;
  /** All of it or nothing: never an old word without the new one. */
  const add = (unit: Passage[]): void => {
    const some = unit.filter((p) => p.text !== '');
    if (truncated || all.length + some.length > PASSAGES) {
      truncated ||= some.length > 0;
      return;
    }
    for (const { op, text } of some) {
      const last = all.at(-1);
      if (last?.op === op) last.text += text;
      else all.push({ op, text });
    }
  };
  const written = (lines: readonly string[]): string[] => lines.filter((l) => l.trim() !== '');
  for (const { same, removed, added } of steps(splitLines(before), splitLines(after))) {
    const [gone, come] = [written(removed).join('\n'), written(added).join('\n')];
    if (gone === '' && come === '') continue;
    // The line before, to see where it is.
    const context = written(same).at(-1);
    const lead = context === undefined ? '' : `${context}\n`;
    add([{ op: 'same', text: `${all.length === 0 ? '' : '\n'}${lead}` }]);
    for (const part of steps(sentences(gone), sentences(come))) {
      add([{ op: 'same', text: part.same.join('') }]);
      if (part.removed.length === part.added.length)
        part.removed.forEach((old, i) => {
          add(rewritten(old, part.added[i] ?? ''));
        });
      else if (part.removed.length === 0 || part.added.length === 0)
        add([
          { op: 'removed', text: part.removed.join('') },
          { op: 'added', text: part.added.join('') },
        ]);
      else add(rewritten(part.removed.join(''), part.added.join('')));
    }
  }
  const diff = all.map(({ op, text }, i): Passage => {
    const of = chars(text);
    if (op !== 'same') {
      if (of.length <= PASSAGE) return { op, text };
      truncated = true;
      return { op, text: `${of.slice(0, PASSAGE).join('')}…` };
    }
    if (of.length <= KEPT * 2) return { op, text };
    const head = i === 0 ? '' : of.slice(0, KEPT).join('');
    const tail = i === all.length - 1 ? '' : of.slice(-KEPT).join('');
    return { op, text: `${head}…${tail}` };
  });
  return { diff, truncated };
}
