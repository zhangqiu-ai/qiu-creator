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

/** How long to wait after showing `word`: a sentence end takes four beats. */
export function typewriterDelayMs(word: string, pace: number = TYPEWRITER_PACE_MS): number {
  return SENTENCE_END.test(word) ? pace * 4 : pace;
}

/**
 * How many words to show next. Never fewer than now (a shown word stays) and never more than
 * there are; Reduce Motion shows everything at once.
 */
export function nextWordCount(input: {
  shown: number;
  total: number;
  reducedMotion: boolean;
}): number {
  if (input.reducedMotion) return input.total;
  return Math.min(input.total, input.shown + 1);
}
