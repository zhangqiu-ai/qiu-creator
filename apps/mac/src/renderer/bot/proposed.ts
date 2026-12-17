import { charDiff, graphemes, type CharRun } from '../char-diff.js';

/**
 * What a confirmation would change, line by line as the service lists it: the old words, and under
 * them the new ones behind an arrow. Those two become one passage with the difference marked.
 */
export function proposed(subject: string): CharRun[][] {
  const changes: CharRun[][] = [];
  let was: string | undefined;
  for (const line of subject.split('\n')) {
    if (was !== undefined && line.startsWith('→')) {
      changes[changes.length - 1] = compared(was, line.slice(1).trim());
      was = undefined;
    } else {
      changes.push([{ kind: 'same', text: line }]);
      was = line;
    }
  }
  return changes;
}

/** Two sentences with little in common read better one after the other than mixed. */
function compared(was: string, now: string): CharRun[] {
  const runs = charDiff(was, now);
  const kept = runs
    .filter((run) => run.kind === 'same')
    .reduce((sum, run) => sum + graphemes(run.text).length, 0);
  return kept * 2 >= Math.max(graphemes(was).length, graphemes(now).length)
    ? runs
    : [
        { kind: 'del', text: was },
        { kind: 'ins', text: now },
      ];
}
