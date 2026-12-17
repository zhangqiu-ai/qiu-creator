/*
 * Words as they come (QC-286 prototype): the answer appears a word at a time from what has
 * arrived, so a burst does not land at once. A word that is there never moves or plays again, a
 * full stop takes a breath, figures and Latin words stay whole.
 */
export const TYPEWRITER_PACE_MS = 46;
const SENTENCE_END = /[。！？.!?\n]$/u;
const WORD = /[\p{Script=Latin}\p{N}][\p{Script=Latin}\p{N}'’._-]*|\s|[^\s]/gu;

/** The text cut into the pieces that appear one at a time. */
export function typewriterWords(text: string): string[] {
  return text.match(WORD) ?? [];
}

/** The first `count` words, as they stand on screen. */
export function revealed(words: readonly string[], count: number): string {
  return words.slice(0, Math.max(0, count)).join('');
}

/** The most the reply may trail what has arrived: what is left is out within about this long. */
export const TYPEWRITER_CATCH_UP_MS = 500;
/** A backlog drains with this time constant, so all of it is out in about a second. */
const DRAIN_MS = 250;
/** Never wake more often than a frame. */
const FRAME_MS = 16;

/**
 * How many words to show next and how long to wait after them. At the normal pace while the
 * backlog is small; a longer backlog goes faster (several words a step) so what is left is out
 * within about a second, however much has arrived. A sentence end takes a breath only while
 * there is no hurry.
 */
export function typewriterStep(input: { backlog: number; last: string; pace?: number }): {
  count: number;
  delay: number;
} {
  const pace = input.pace ?? TYPEWRITER_PACE_MS;
  const backlog = Math.max(1, input.backlog);
  if (backlog * pace <= TYPEWRITER_CATCH_UP_MS) {
    return { count: 1, delay: SENTENCE_END.test(input.last) ? pace * 4 : pace };
  }
  return { count: Math.max(1, Math.ceil((backlog * FRAME_MS) / DRAIN_MS)), delay: FRAME_MS };
}

/** How long to wait after showing `word` when there is no backlog: a sentence end takes four beats. */
export function typewriterDelayMs(word: string, pace: number = TYPEWRITER_PACE_MS): number {
  return SENTENCE_END.test(word) ? pace * 4 : pace;
}

/**
 * The count after the next step. Never fewer than now (a shown word stays) and never more than
 * there are; Reduce Motion shows everything at once.
 */
export function nextWordCount(input: {
  shown: number;
  total: number;
  reducedMotion: boolean;
  step?: number;
}): number {
  if (input.reducedMotion) return input.total;
  return Math.min(input.total, input.shown + (input.step ?? 1));
}
