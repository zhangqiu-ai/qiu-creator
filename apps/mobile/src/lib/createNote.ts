/** What a note says now: one that speaks of undoing says less once it cannot be undone. */
export function noteText(note: { text: string; keptText?: string }, canUndo: boolean): string {
  return canUndo ? note.text : (note.keptText ?? note.text);
}

/** How many 「【待補充：…】」 a text leaves for the author, in either script (as the service counts). */
export function placeholderTotal(text: string): number {
  return text.match(/【\s*待[補补]充[^】\n]*】?/gu)?.length ?? 0;
}

/**
 * The line after a draft or 「接著往下寫」: how much was written, why a draft is short, a word to check the facts before
 * publishing, and how many 【待補充】 are left, each only when it applies.
 */
export function generatedNote(
  words: { written: string; short?: string; checkFacts: string; gaps: (count: number) => string },
  placeholders: number,
): string {
  return [
    words.written,
    words.short ?? '',
    words.checkFacts,
    ...(placeholders > 0 ? [words.gaps(placeholders)] : []),
  ]
    .filter((part) => part !== '')
    .join(' · ');
}
