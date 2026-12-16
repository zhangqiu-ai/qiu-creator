/**
 * Length of a Markdown document in 字, the way Mac counts it (so one work reads the same on every
 * screen of both apps): each CJK character is one, each run of Latin letters or digits is one
 * word; punctuation, spaces and Markdown marks are not counted.
 */
export function countWords(markdown: string): number {
  const cjk = markdown.match(
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu,
  );
  const words = markdown.match(/[\p{Script=Latin}\p{Nd}]+/gu);
  return (cjk?.length ?? 0) + (words?.length ?? 0);
}
