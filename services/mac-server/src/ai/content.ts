import { detectLanguage } from '@qiu-creator/domain/search';
import { convertPlain } from '../works/text-script.js';

/**
 * Shortening makes sentences shorter; it does not take paragraphs, list items
 * or sections away. The author's text and the new one are compared line by
 * line: a line is still there when some line of the new text is mostly made of
 * its words, or holds most of them.
 */

/** A line of text that says something. */
interface Line {
  text: string;
  /** Which line of the text it is. */
  at: number;
  /** A heading, a list item or a line that opens what follows (「✅ 使用方法：」): on its own. */
  item: boolean;
  /** Its words, as pairs of neighbouring characters in one script. */
  pairs: ReadonlySet<string>;
  /** Markdown heading depth; 0 for any other line. */
  depth: number;
  /** Plain lines with no blank line between them are one paragraph. */
  paragraph: number;
}

/** How much of the shorter of two lines has to be in the other. Set on real answers; see the tests. */
const ALIKE = 0.45;
/** How much of what only it says has to be in a line that already stands for another. */
const MERGED = 0.3;
/** A line this short has too few words to be told apart from others. */
const MIN_CHARS = 4;

const HEADING =
  /^(?:#{1,6}\s+|(?:\p{Extended_Pictographic}\uFE0F?\s*)+(?:\d{1,2}[.、)）]\s*)?|\d{1,2}[.、)）]\s*|[一二三四五六七八九十]{1,3}[、.]\s*)/u;

function linesOf(text: string): Line[] {
  let code = false;
  let paragraph = 0;
  return text.split('\n').flatMap((raw, at): Line[] => {
    const line = raw.trim();
    if (line === '') paragraph += 1;
    if (/^(?:```|~~~)/.test(line)) {
      code = !code;
      return [];
    }
    // Pictures are checked by their paths (`references.ts`).
    const said = line.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/<[^>]+>/g, '');
    const words = convertPlain(said, 'zh-Hans')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '');
    const chars = Array.from(words);
    const depth = code ? 0 : (/^(#{1,6})\s/.exec(line)?.[1]?.length ?? 0);
    // A heading says what its section is in two characters.
    if (chars.length < (depth > 0 ? 2 : MIN_CHARS)) return [];
    return [
      {
        text: line,
        at,
        item: !code && (/^[-*+•]\s/u.test(line) || HEADING.test(line) || /[:：]$/u.test(line)),
        pairs: new Set(chars.slice(1).map((c, i) => `${chars[i] ?? ''}${c}`)),
        paragraph,
        depth,
      },
    ];
  });
}

const shared = (a: ReadonlySet<string>, b: ReadonlySet<string>): number =>
  [...a].filter((pair) => b.has(pair)).length;

/**
 * Which line of `after` stands for each line of `before`. A new line stands for
 * the one line it is most like, so that of items built alike (「選苗的時間：…」,
 * 「澆水的時間：…」) one left does not pass for all. It stands for others too
 * when it holds words that only they had: lines run together.
 */
function standing(before: readonly Line[], after: readonly Line[]): Map<Line, Line> {
  const pairs = before
    .flatMap((b, i) =>
      after.map((a, j) => {
        const both = shared(b.pairs, a.pairs);
        return {
          b,
          a,
          held: both / Math.max(1, Math.min(b.pairs.size, a.pairs.size)),
          like: (2 * both) / Math.max(1, b.pairs.size + a.pairs.size),
          apart: Math.abs(i / before.length - j / after.length),
        };
      }),
    )
    .filter((p) => p.held >= ALIKE)
    .sort((x, y) => y.like - x.like || x.apart - y.apart);
  const stands = new Map<Line, Line[]>();
  const there = new Map<Line, Line>();
  for (const { a, b } of pairs) {
    if (there.has(b) || stands.has(a)) continue;
    stands.set(a, [b]);
    there.set(b, a);
  }
  for (const { a, b } of pairs) {
    if (there.has(b)) continue;
    const others = stands.get(a) ?? [];
    const own = new Set([...b.pairs].filter((x) => !others.some((o) => o.pairs.has(x))));
    if (own.size > 0 && shared(own, a.pairs) / own.size < MERGED) continue;
    stands.set(a, [...others, b]);
    there.set(b, a);
  }
  return there;
}

function missingLines(before: readonly Line[], after: readonly Line[]): Line[] {
  const there = standing(before, after);
  return before.filter((b) => !there.has(b));
}

/** Nothing but space or a dividing line. */
const GAP = /^\s*(?:-{3,}|\*{3,}|_{3,}|—{2,})?\s*$/u;
const EMOJI = /^(?:\p{Extended_Pictographic}\uFE0F?\s*)+/u;

/**
 * The blank and dividing lines and the emoji a line starts with, put back from
 * the author's text where its line is still there. Models drop them to save room.
 */
export function withLayout(before: string, after: string): string {
  const source = before.trim().split('\n');
  const out = after.trim().split('\n');
  if (out.length < 2) return after;
  const there = standing(linesOf(source.join('\n')), linesOf(out.join('\n')));
  const done = new Set<number>();
  // From the end, so that the places still to come do not move.
  const matched = [...there].sort(([b, x], [c, y]) => y.at - x.at || b.at - c.at);
  for (const [b, a] of matched) {
    // Lines run together keep the first one's.
    if (done.has(a.at)) continue;
    done.add(a.at);
    const emoji = EMOJI.exec(b.text)?.[0];
    const line = out[a.at] ?? '';
    if (emoji !== undefined && !EMOJI.test(line.trim())) out[a.at] = `${emoji}${line.trim()}`;
    let from = b.at;
    while (from > 0 && GAP.test(source[from - 1] ?? '')) from -= 1;
    let to = a.at;
    while (to > 0 && GAP.test(out[to - 1] ?? '')) to -= 1;
    if (from > 0 && to > 0) out.splice(to, a.at - to, ...source.slice(from, b.at));
  }
  return out.join('\n');
}

const sameLanguage = (a: string, b: string): boolean =>
  (detectLanguage(a) === 'en') === (detectLanguage(b) === 'en');

/** Broken off where the author's line went on: with dots, or in the first half in the middle of a word. */
function brokenOff({ text }: Line, before: readonly Line[]): boolean {
  const start = /^(.{4,}?)\s*(?:…+|\.{3,})$/u.exec(text)?.[1];
  return before.some(
    (b) =>
      b.text !== text &&
      (start === undefined
        ? b.text.startsWith(text) &&
          text.length * 2 < b.text.length &&
          /^[\p{L}\p{N}]/u.test(b.text.slice(text.length))
        : b.text.startsWith(start)),
  );
}

/** The headings, list items and whole paragraphs of a description that are gone, as written. */
export function droppedParts(before: string, after: string): string[] {
  if (!sameLanguage(before, after)) return [];
  const old = linesOf(before);
  const now = linesOf(after).filter((l) => !brokenOff(l, old));
  const gone = new Set(missingLines(old, now));
  const rest = (l: Line): Line[] => old.filter((o) => !o.item && o.paragraph === l.paragraph);
  return old
    .filter(
      (l) => gone.has(l) && (l.item || (rest(l)[0] === l && rest(l).every((o) => gone.has(o)))),
    )
    .map((l) => l.text);
}

/**
 * What shortening an article may not do unseen: a section gone with its
 * heading and all its words, or the end gone. Merging paragraphs is fine.
 * Each is named by its heading, or by its first line.
 */
export function droppedSections(before: string, after: string): string[] {
  if (!sameLanguage(before, after)) return [];
  const old = linesOf(before);
  const gone = new Set(missingLines(old, linesOf(after)));
  const sections: Line[][] = [];
  for (const line of old) {
    const last = sections.at(-1);
    if (line.depth > 0 || last === undefined) sections.push([line]);
    else last.push(line);
  }
  const lost = sections.filter((s) => s[0]?.depth !== 0 && s.every((l) => gone.has(l)));
  // The closing lines: the last fifth, at least two, so one merged line is no alarm.
  const end = old.slice(-Math.max(2, Math.ceil(old.length / 5)));
  const endGone =
    old.length > 4 && end.every((l) => gone.has(l)) && !end.some((l) => lost.flat().includes(l));
  return [...lost.map((s) => s[0]?.text ?? ''), ...(endGone ? [end[0]?.text ?? ''] : [])];
}

/** How many headings, list items and paragraphs there are. */
export function partsOf(text: string): number {
  const lines = linesOf(text);
  return lines.filter(
    (l, i) => l.item || lines[i - 1]?.paragraph !== l.paragraph || lines[i - 1]?.item === true,
  ).length;
}

/** The start of a line, to name it by. No ellipsis: models copy it into the text. */
export const opening = (line: string): string => Array.from(line).slice(0, 16).join('');

/** For asking again: which parts the last answer left out. */
export const partsLine = (parts: readonly string[]): string =>
  `上一次的縮短把這些部分整個刪掉了：${parts.map((p) => `「${opening(p)}」`).join('、')}。依照同樣的要求從原文重新縮短一次：每個小標底下都要留下內容，結尾也要在，只精簡句子。`;
