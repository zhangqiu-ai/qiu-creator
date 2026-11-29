/**
 * Full-width punctuation for Chinese body text (QC-136): a half-width comma,
 * full stop, colon, semicolon, question or exclamation mark, or bracket next
 * to a CJK character becomes its full-width form. Code, URLs and numbers
 * (「1.5」「3:00」) are left alone: only marks touching a CJK character change.
 */

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/u;

const FULL: Readonly<Record<string, string>> = {
  ',': '，',
  ';': '；',
  ':': '：',
  '?': '？',
  '!': '！',
  '(': '（',
  ')': '）',
};

function isCjk(ch: string | undefined): boolean {
  return ch !== undefined && CJK.test(ch);
}

/**
 * `before` and `after` are the characters just outside `text` (from the
 * neighbouring text runs), so a mark at a run's edge is judged in context.
 */
export function fullWidthPunctuation(text: string, before = '', after = ''): string {
  const chars = Array.from(text);
  const out: string[] = [];
  // The previous character as written (a bracket just made full-width counts as CJK).
  const prevOf = (i: number) => (i === 0 ? Array.from(before).at(-1) : out[i - 1]);
  const nextOf = (i: number) => (i === chars.length - 1 ? Array.from(after)[0] : chars[i + 1]);
  for (const [i, ch] of chars.entries()) {
    const prev = prevOf(i);
    const next = nextOf(i);
    if (ch === '.') {
      // A full stop only after CJK and before a space, CJK or the end: never 1.5 or a.b.
      const ends = next === undefined || next === ' ' || next === '\n' || isCjk(next);
      out.push(isCjk(prev) && ends ? '。' : ch);
      continue;
    }
    const full = FULL[ch];
    if (full === undefined) {
      out.push(ch);
      continue;
    }
    // Next to a CJK character on either side (「1.5,时间」, 「`code`,版本」); 3:00 and a,b stay.
    out.push(isCjk(prev) || isCjk(next) ? full : ch);
  }
  // A space left between a full-width mark and the next character goes.
  return out.join('').replace(/([，；：？！。）])[ \t]+(?=\S)/gu, '$1');
}
