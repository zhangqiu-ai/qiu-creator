import type { Brain, FakeAnswer } from './fake-model.js';
import type { Ids } from './grade.js';
import { rightReply, wrongReply } from './reference.js';
import { SCRIPTS } from './steps.js';
import type { Question, Turn } from './types.js';

/**
 * What the fake model answers. `right` and `wrong` only talk: with them a
 * question that needs a write must still fail, because nothing was written.
 * `steps` uses the bot's tools as scripted in steps.ts, and talks like `right`
 * where there is no script.
 */
export type BrainName = 'right' | 'wrong' | 'steps';

export function brain(name: BrainName, question: Question, turn: Turn, ids: Ids): Brain {
  const words = name === 'wrong' ? (wrongReply(turn, ids) ?? '好的。') : rightReply(turn, ids);
  const script = name === 'steps' ? SCRIPTS[question.id] : undefined;
  const steps = script?.turns[question.turns.indexOf(turn)];
  let n = 0;
  return (asked): FakeAnswer => {
    if (asked.schema !== null) return { json: script?.fill ?? {} };
    const step = steps?.[n];
    n += 1;
    return step?.(asked.results) ?? { text: words };
  };
}
