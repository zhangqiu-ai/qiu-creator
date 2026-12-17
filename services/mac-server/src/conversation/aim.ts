import type { BodyTarget } from '@qiu-creator/contracts';
import { bodyStart } from '@qiu-creator/domain';
import { bare, overlap, sentencesOf } from '../ai/grounds.js';
import { asksToDelete, asksToShorten, lengthAsked } from '../ai/references.js';
import { convertMarkdown } from '../works/text-script.js';

/**
 * Which part of the text a message is about, told from its words (「第二步」,
 * 「結尾」, 「摻營養土那句」), and whether a rewrite left the rest as it was.
 * The target sent with a message may only be where the caret was: what the
 * author says goes over it.
 */

/** A paragraph, a heading, a list item, or a picture or block of code. */
interface Unit {
  start: number;
  end: number;
  text: string;
  /** Compared by this: white space and a list's numbers aside, word for word. */
  same: string;
  kind: 'heading' | 'text' | 'other';
  depth: number;
  /** Units with no blank line between them are one paragraph. */
  block: number;
}

function unitsOf(markdown: string): Unit[] {
  const from = bodyStart(markdown);
  const out: Unit[] = [];
  let at = from;
  let block = 0;
  let fence: string | null = null;
  let open = false;
  for (const line of markdown.slice(from).split('\n')) {
    const start = at;
    at += line.length + 1;
    const mark = /^\s*(```|~~~)/u.exec(line)?.[1];
    const last = out.at(-1);
    if (fence !== null) {
      if (last !== undefined) last.end = start + line.length;
      if (mark === fence) fence = null;
      continue;
    }
    if (line.trim() === '') {
      block += 1;
      open = false;
      continue;
    }
    const depth = /^(#{1,6})\s/u.exec(line)?.[1]?.length ?? 0;
    const own = /^\s*(?:[-*+•]\s|\d{1,3}[.)]\s|>|\|)/u.test(line);
    const kind: Unit['kind'] =
      depth > 0
        ? 'heading'
        : mark !== undefined ||
            /^\s*(?:(?:!\[[^\]]*\]\([^)]*\)\s*)+|<[^>]+>|[-*_|:\s]+)$/u.test(line)
          ? 'other'
          : 'text';
    if (open && !own && kind === 'text' && last !== undefined) last.end = start + line.length;
    else out.push({ start, end: start + line.length, text: '', same: '', kind, depth, block });
    open = kind === 'text';
    if (mark !== undefined) fence = mark;
  }
  return out.map((u) => {
    const text = markdown.slice(u.start, u.end).trim();
    return {
      ...u,
      text,
      same: text.replace(/^\s*\d{1,3}[.)]\s+/u, '').replace(/\s+/gu, ' '),
    };
  });
}

// ---- What the words point at ---------------------------------------------------------

const DIGITS: Readonly<Record<string, number>> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
function toNumber(text: string): number {
  if (/^\d+$/u.test(text)) return Number(text);
  const [tens, ones] = text.includes('十') ? text.split('十') : ['0', text];
  return (tens === '' ? 1 : (DIGITS[tens ?? ''] ?? 0)) * 10 + (DIGITS[ones ?? ''] ?? 0);
}
const N = '(\\d{1,2}|[一二两三四五六七八九十]{1,3})';
const EN_ORDER = ['first', 'second', 'third', 'fourth', 'fifth'];

/** The part a change may touch; `keep` are the sentences in it that stay. */
interface Part {
  units: Set<number>;
  keep: string[];
}

export interface Aim {
  /** What the author called it, for the prompt and the reply. */
  name: string;
  /** Any one of these: 「囉嗦的那句」 does not say which. Empty when `missing`. */
  parts: Part[];
  /** Named and not in the text: 「第五步」 of three. */
  missing: boolean;
  /** One sentence or paragraph the model has to find: nothing in the words says where. */
  vague: boolean;
  /** Something is added there; what is there stays. */
  adds: boolean;
  /** Moved or joined: where things stand may change, not what they say. */
  moves: boolean;
}

const KEEPS =
  /除了|除开|以外|之外|(?:别|不要|不用|不许|勿)(?:再)?(?:动|改|删|碰)|不动|不变|保持|保留(?!.*的)/u;
const ONLY = /只(?:要|留|保留|剩)|\b(?:only|just) keep\b|\bkeep only\b/iu;
const WHOLE =
  /全文|整篇|通篇|全篇|整个?文章|每一?(?:个)?[段节步句]|所有(?:的)?(?:段|节|步|句|小标)|各段|其他|其余|别的|剩下|\b(?:whole|entire|rest|every)\b/iu;
const ADDS = /加|补|添|插|续写|接着写|写一?[句段]|\b(?:add|insert|append)\b/iu;
const ALTERS =
  /改|短|缩|精简|轻松|活泼|润|删|去掉|换|重写|口语|\b(?:rewrite|shorten|change|delete|remove)\b/iu;
const MOVES =
  /移到|挪|搬到|调换|对调|互换|换位|顺序|合并|并成|并到|拆|\b(?:move|swap|merge|split)\b/iu;
const DEICTIC =
  /[这此](?:一|整|几)*(?:个)?(?:段|句|部分|节|步|里|块|小节)|选[中取]|本段|它|\b(?:this|it|selected|selection)\b/iu;
/** 「像第一段一樣」: what to go by, not what to change. */
const LIKE = /(?:像|参考|参照|按照?|照着?|模仿|仿照?|对照)[^，]{0,2}$/u;
const LIKE_WITH = /[跟和与同][^，]{0,2}$/u;

interface Found {
  at: number;
  name: string;
  parts: Part[];
  kind: 'place' | 'phrase';
  missing?: boolean;
  vague?: boolean;
  /** The same words looked for in one part only. */
  within?: (units: ReadonlySet<number>) => Part[];
}

const part = (units: Iterable<number>, keep: string[] = []): Part => ({
  units: new Set(units),
  keep,
});

/** Where `phrase` is said: its sentences, by unit; the nearest one when no words match. */
function sentencesWith(units: readonly Unit[], phrase: string, within?: ReadonlySet<number>) {
  const key = bare(phrase);
  const all = units.flatMap((u, i) =>
    (within !== undefined && !within.has(i)) || u.kind === 'other'
      ? []
      : sentencesOf(u.text).map((s) => ({ i, text: s.text })),
  );
  const exact = all.filter((s) => bare(s.text).includes(key));
  if (exact.length > 0) return exact;
  // A phrase over a sentence's end.
  const whole = all.filter((s) => bare(units[s.i]?.text ?? '').includes(key));
  if (whole.length > 0) {
    return whole.filter((s) => key.includes(bare(s.text)) || overlap(s.text, phrase) >= 0.5);
  }
  if (key.length < 3) return [];
  const near = all
    .map((s) => ({ ...s, score: overlap(phrase, s.text) }))
    .filter((s) => s.score >= 0.6)
    .sort((a, b) => b.score - a.score);
  return near.filter((s) => s.score === near[0]?.score);
}

/** A part made of these sentences: the others in their paragraphs stay. */
const partOfSentences = (
  units: readonly Unit[],
  said: readonly { i: number; text: string }[],
): Part =>
  part(
    said.map((s) => s.i),
    [...new Set(said.map((s) => s.i))].flatMap((i) =>
      sentencesOf(units[i]?.text ?? '')
        .map((s) => s.text)
        .filter((t) => !said.some((s) => s.i === i && s.text === t)),
    ),
  );

class Places {
  constructor(private readonly units: readonly Unit[]) {}

  /** A heading and all under it. */
  section(i: number): number[] {
    const depth = this.units[i]?.depth ?? 0;
    const next = this.units.findIndex((u, j) => j > i && u.depth > 0 && u.depth <= depth);
    return range(i, next < 0 ? this.units.length : next);
  }

  private paragraphs(): number[][] {
    const blocks = new Map<number, number[]>();
    this.units.forEach((u, i) => {
      if (u.kind === 'text') blocks.set(u.block, [...(blocks.get(u.block) ?? []), i]);
    });
    return [...blocks.values()];
  }

  paragraph(n: number): number[] {
    return this.paragraphs().at(n > 0 ? n - 1 : n) ?? [];
  }

  nthSection(n: number): number[] {
    const heads = this.units.flatMap((u, i) => (u.depth > 0 ? [{ i, depth: u.depth }] : []));
    const [first] = heads;
    // One heading over all the others is the title.
    const list =
      first !== undefined && heads.slice(1).every((h) => h.depth > first.depth) && heads.length > 1
        ? heads.slice(1)
        : heads;
    const depth = Math.min(...list.map((h) => h.depth));
    const at = list.filter((h) => h.depth === depth).at(n > 0 ? n - 1 : n);
    return at === undefined ? [] : this.section(at.i);
  }

  /** 「第二步」 as the text has it: a heading, a paragraph and what follows, or a list's item. */
  step(n: number): number[] {
    const begins =
      /^[\s#>*_-]*(?:第\s*(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*[步点条招件个]|(?:步骤|step)\s*(\d{1,2}|[一二两三四五六七八九十]{1,3}))/iu;
    const numbered = /^[\s#*_]*[（(]?(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[.、)）．]/u;
    for (const mark of [begins, numbered]) {
      const numbers = this.units.map((u) => {
        const m = mark.exec(convertMarkdown(u.text, 'zh-Hans'));
        return m === null ? null : toNumber(m[1] ?? m[2] ?? '');
      });
      const at = numbers.flatMap((x, i) => (x === n ? [i] : []));
      const [i] = at;
      if (i === undefined || at.length > 1) continue;
      if ((this.units[i]?.depth ?? 0) > 0) return this.section(i);
      const next = this.units.findIndex(
        (u, j) => j > i && (u.depth > 0 || numbers[j] !== null || mark === numbered),
      );
      return range(i, next < 0 ? this.units.length : next);
    }
    return [];
  }
}

const range = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

/** Every part `text` (one clause, 简体) names. `quotes` stand in it as `n`. */
function namedIn(
  text: string,
  units: readonly Unit[],
  quotes: readonly string[],
  shown: { n: number; units: number[] } | null,
  here: readonly number[],
  before: readonly Found[],
): Found[] {
  const places = new Places(units);
  const out: Found[] = [];
  const place = (at: number, name: string, found: number[]): void => {
    out.push({
      at,
      name,
      kind: 'place',
      parts: found.length === 0 ? [] : [part(found)],
      missing: found.length === 0,
    });
  };
  for (const m of text.matchAll(
    new RegExp(
      `(倒数)?第\\s*${N}\\s*(?:个)?\\s*(自然段|段|小?节|章|部分|部份|小标题|步|点|条|招|件|项)`,
      'gu',
    ),
  )) {
    const n = toNumber(m[2] ?? '') * (m[1] === undefined ? 1 : -1);
    const kind = m[3] ?? '';
    // 「第 4 段」 as the screen counts it, when that is where the caret is.
    const found = /段/u.test(kind)
      ? shown !== null && shown.n === n
        ? shown.units
        : places.paragraph(n)
      : /[节章]|部|标题/u.test(kind)
        ? places.nthSection(n)
        : places.step(n);
    place(m.index, m[0].replace(/\s+/gu, ''), found);
  }
  for (const m of text.matchAll(
    /\b(?:(first|second|third|fourth|fifth|last)\s+(paragraph|section|step)|(paragraph|section|step)\s+(\d{1,2}))\b/giu,
  )) {
    const word = (m[1] ?? '').toLowerCase();
    const n = word === 'last' ? -1 : word === '' ? Number(m[4]) : EN_ORDER.indexOf(word) + 1;
    const kind = (m[2] ?? m[3] ?? '').toLowerCase();
    place(
      m.index,
      m[0],
      kind === 'paragraph'
        ? places.paragraph(n)
        : kind === 'section'
          ? places.nthSection(n)
          : places.step(n),
    );
  }
  for (const m of text.matchAll(
    /开头|开场白?|首段|\b(?:opening|intro(?:duction)?|beginning)\b/giu,
  )) {
    place(m.index, m[0], places.paragraph(1));
  }
  for (const m of text.matchAll(
    /结尾|收尾|末尾|文末|末段|最后(?:面)?(?=一?段|[加补添再写]|一句)|\b(?:ending|the end|conclusion)\b/giu,
  )) {
    if (/^最后一句/u.test(text.slice(m.index)) && !ADDS.test(text)) continue;
    place(m.index, m[0], places.paragraph(-1));
  }
  // 「第二段最後一句」: in what was named before it, or where the caret is.
  for (const m of text.matchAll(new RegExp(`第\\s*${N}\\s*句|最后一句`, 'gu'))) {
    if (m[1] === undefined && ADDS.test(text)) continue;
    const n = m[1] === undefined ? -1 : toNumber(m[1]);
    const box = [...before, ...out].filter((f) => f.kind === 'place').at(-1)?.parts[0]?.units;
    const find = (area: ReadonlySet<number> | undefined): Part[] => {
      const said = units
        .flatMap((u, i) =>
          u.kind === 'text' && area?.has(i) !== false
            ? sentencesOf(u.text).map((x) => ({ i, text: x.text }))
            : [],
        )
        .at(n > 0 ? n - 1 : n);
      return said === undefined ? [] : [partOfSentences(units, [said])];
    };
    const parts = find(box ?? (here.length > 0 ? new Set(here) : undefined));
    out.push({
      at: m.index,
      name: m[0],
      kind: 'phrase',
      parts,
      missing: parts.length === 0,
      within: find,
    });
  }
  // A heading by its words.
  const said = bare(text);
  units.forEach((u, i) => {
    if (u.depth === 0) return;
    const title = bare(u.text);
    const short = title.length < 4;
    if (title.length < 2 || !said.includes(title)) return;
    const after = said.slice(said.indexOf(title) + title.length);
    if (short && !/^(?:的)?(?:那|这)?一?(?:小?节|段|部分|里|下面|标题)/u.test(after)) return;
    out.push({
      at: Math.max(0, text.indexOf(u.text.replace(/^#+\s*/u, '').slice(0, 2))),
      name: u.text.replace(/^#+\s*/u, ''),
      kind: 'place',
      parts: [part(places.section(i))],
    });
  });
  // Words of the text, quoted.
  for (const m of text.matchAll(/(\d+)/gu)) {
    const quote = quotes[Number(m[1])] ?? '';
    // 「改成「……」」 is what it should say.
    if (/(?:成|为|加上?|写上?|补上?|插入|说|叫|句)[:：]?\s*$/u.test(text.slice(0, m.index)))
      continue;
    if (bare(quote).length < 2) continue;
    const found = sentencesWith(units, quote).filter(
      (s) => bare(s.text).includes(bare(quote)) || bare(quote).includes(bare(s.text)),
    );
    if (found.length > 0) {
      out.push({
        at: m.index,
        name: `「${quote}」`,
        kind: 'phrase',
        parts: [partOfSentences(units, found)],
      });
    }
  }
  // 「摻營養土那句」, 「講滴灌的那一段」.
  for (const m of text.matchAll(
    /([^]*?)(?:那|这)([一几两]?)(?:个)?(句话?|段话?|部分|小?节|步|条|行|处)/gu,
  )) {
    let phrase = (m[1] ?? '').replace(
      new RegExp(
        `^.*(?:第\\s*${N}\\s*(?:个)?\\s*(?:段|小?节|章|部分|步|点|条)|开头|结尾|文章|全文|正文)(?:里面?|中|的)*`,
        'u',
      ),
      '',
    );
    const verbs =
      /^\s*(?:请|麻烦|帮我|帮忙|给我|再|把|将|删掉|删除|删了|删去|删|去掉|拿掉|移除|改写|修改|改一?下|改|润色|缩短|精简|重写|里面|里|中|的|讲|说|写|关于|提到|有关|介绍|谈|是|在|那个|有|和|跟|还有|以及)+/u;
    phrase = phrase
      .replace(verbs, '')
      .replace(/(?:的|讲|说|写|讲的|说的)+\s*$/u, '')
      .trim();
    if (bare(phrase).length < 2) continue;
    const one = /句|行|处/u.test(m[3] ?? '');
    const many = m[2] === '几' || m[2] === '两';
    const name = `${phrase}那${m[2] ?? ''}${m[3] ?? ''}`;
    const at = m.index;
    const found = (within?: ReadonlySet<number>): Part[] => {
      const hits = sentencesWith(units, phrase, within);
      if (one) {
        if (hits.length === 0) return [];
        return many ? [partOfSentences(units, hits)] : hits.map((h) => partOfSentences(units, [h]));
      }
      const heads = units.flatMap((u, i) =>
        u.depth > 0 && bare(u.text).includes(bare(phrase)) && within?.has(i) !== false ? [i] : [],
      );
      if (heads.length > 0) return heads.map((i) => part(places.section(i)));
      const list = [...new Set(hits.map((h) => h.i))];
      return many ? (list.length === 0 ? [] : [part(list)]) : list.map((i) => part([i]));
    };
    const all = found();
    out.push({
      at,
      name,
      kind: 'phrase',
      parts: all.length > 0 ? all : units.map((_, i) => part([i])),
      vague: all.length === 0,
      within: found,
    });
  }
  return out;
}

const textOf = (message: string): { text: string; quotes: string[] } => {
  const quotes: string[] = [];
  const text = convertMarkdown(message, 'zh-Hans').replace(
    /[「『“"]([^」』”"\n]{1,200})[」』”"]/gu,
    (_, quote: string) => {
      quotes.push(quote);
      return `${String(quotes.length - 1)}`;
    },
  );
  return { text, quotes };
};

const inside = (p: Part, units: readonly Unit[], at: { start: number; end: number }): boolean =>
  [...p.units].every((i) => {
    const u = units[i];
    return u !== undefined && u.start < at.end && u.end > at.start;
  });

/** What the message names, if it names a part; null when it is about the target, or all of it. */
export function aimOf(message: string, markdown: string, target: BodyTarget): Aim | null {
  const units = unitsOf(markdown);
  if (units.length === 0) return null;
  const { text, quotes } = textOf(message);
  const here =
    target.scope === 'full'
      ? []
      : units.flatMap((u, i) =>
          u.start < target.range.end && u.end > target.range.start ? [i] : [],
        );
  const shownAt = /第\s*(\d+)\s*段/u.exec(target.label ?? '')?.[1];
  const shown = shownAt === undefined ? null : { n: Number(shownAt), units: here };
  const kept = new Set<number>();
  const found: Found[] = [];
  let whole = false;
  for (const clause of text.match(/[^，,。；;！!？?\n]+/gu) ?? []) {
    const named = namedIn(clause, units, quotes, shown, here, found);
    if (ONLY.test(clause) && named.length > 0) return null;
    if (WHOLE.test(clause) && !KEEPS.test(clause)) whole = true;
    for (const f of named) {
      const before = clause.slice(0, f.at);
      const like =
        LIKE.test(before) || (LIKE_WITH.test(before) && /一样|一致|那样|相同|统一/u.test(clause));
      if (KEEPS.test(clause) || like) {
        for (const p of f.parts.length === 1 ? f.parts : []) for (const i of p.units) kept.add(i);
        if (KEEPS.test(clause) && /除了|除开|以外|之外/u.test(clause)) whole = true;
      } else found.push(f);
    }
  }
  const adds = ADDS.test(text) && !ALTERS.test(text);
  // 「加一個第四步」: what is not there yet is not missing.
  const real = found.filter((f) => !(f.missing === true && ADDS.test(text)));
  const flags = { adds, moves: MOVES.test(text) };
  const all = range(0, units.length);
  if (whole || real.length === 0) {
    return kept.size === 0 || (!whole && found.length === 0 && here.length > 0)
      ? null
      : {
          name: '',
          parts: [part(all.filter((i) => !kept.has(i)))],
          missing: false,
          vague: false,
          ...flags,
        };
  }
  const gone = real.find((f) => f.missing === true);
  const name = real.map((f) => f.name).join('、');
  if (gone !== undefined)
    return { name: gone.name, parts: [], missing: true, vague: false, ...flags };
  // 「第二步裡摻營養土那句」: the sentence, in the step.
  const boxes = real.filter((f) => f.kind === 'place');
  const used = new Set<Found>();
  let parts: Part[] = [part([])];
  const join = (more: readonly Part[]): void => {
    parts = parts
      .flatMap((a) => more.map((b) => part([...a.units, ...b.units], [...a.keep, ...b.keep])))
      .slice(0, 400);
  };
  for (const f of real.filter((x) => x.kind === 'phrase')) {
    const box = boxes.find((b) => {
      const area = b.parts[0]?.units ?? new Set<number>();
      return f.vague === true || f.parts.some((p) => [...p.units].every((i) => area.has(i)));
    });
    if (box === undefined) {
      join(f.parts);
      continue;
    }
    used.add(box);
    const area = box.parts[0]?.units ?? new Set<number>();
    const near = f.vague === true ? [] : (f.within?.(area) ?? f.parts);
    const held = (near.length > 0 ? near : f.parts).filter((p) =>
      [...p.units].every((i) => area.has(i)),
    );
    join(held.length > 0 ? held : f.parts);
  }
  for (const b of boxes) if (!used.has(b)) join(b.parts);
  if (here.length > 0 && DEICTIC.test(text)) join([part(here)]);
  parts = parts.map((p) =>
    part(
      [...p.units].filter((i) => !kept.has(i)),
      p.keep,
    ),
  );
  return {
    name,
    parts,
    missing: false,
    vague: real.some((f) => f.vague === true),
    ...flags,
  };
}

/**
 * The words of the one part a message names, as the text has them. 「第三段」 is
 * counted, and a model looks for 「第三步」. Null when there is no one part.
 */
export function aimedText(aim: Aim, markdown: string): string | null {
  const [only] = aim.parts;
  if (only === undefined || aim.parts.length > 1 || aim.missing || aim.vague || aim.name === '')
    return null;
  const units = unitsOf(markdown).filter((_, i) => only.units.has(i));
  const text = units
    .map((u) => {
      const said = sentencesOf(u.text).map((s) => s.text);
      const left = said.filter((s) => !only.keep.includes(s));
      return left.length === said.length ? u.text : left.join('');
    })
    .join('\n\n');
  return text === '' || text.length > 3000 ? null : text;
}

/**
 * The target a reply works on: the one sent, or the whole text when the
 * message names a part that is not in it.
 */
export function aimedTarget(message: string, markdown: string, target: BodyTarget): BodyTarget {
  if (target.scope === 'full') return target;
  const aim = aimOf(message, markdown, target);
  if (aim === null || aim.missing) return target;
  // A selection is meant: 「囉嗦的那句」 is one in it. A caret's paragraph is not.
  if (aim.vague && target.scope === 'range') return target;
  const units = unitsOf(markdown);
  if (!aim.vague && aim.parts.some((p) => inside(p, units, target.range))) return target;
  return { kind: 'body', scope: 'full' };
}

// ---- Whether a rewrite kept to it -----------------------------------------------------

export type Stray =
  /** Something else was changed, or text was put somewhere else. */
  | { why: 'elsewhere'; texts: string[] }
  /** Far more is gone than was asked. */
  | { why: 'emptied' };

/** Pairs of units that are the same, in order. */
function matched(before: readonly Unit[], after: readonly Unit[]): [number, number][] {
  let head = 0;
  while (head < before.length && head < after.length && before[head]?.same === after[head]?.same) {
    head += 1;
  }
  let tail = 0;
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail]?.same === after[after.length - 1 - tail]?.same
  ) {
    tail += 1;
  }
  const a = before.slice(head, before.length - tail);
  const b = after.slice(head, after.length - tail);
  const best = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const row = best[i];
      if (row === undefined) continue;
      row[j] =
        a[i]?.same === b[j]?.same
          ? (best[i + 1]?.[j + 1] ?? 0) + 1
          : Math.max(best[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const out = range(0, head).map((i): [number, number] => [i, i]);
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i]?.same === b[j]?.same) out.push([head + i++, head + j++]);
    else if ((best[i + 1]?.[j] ?? 0) >= (best[i]?.[j + 1] ?? 0)) i += 1;
    else j += 1;
  }
  for (let i = tail; i > 0; i -= 1) out.push([before.length - i, after.length - i]);
  return out;
}

function elsewhere(
  before: readonly Unit[],
  after: readonly Unit[],
  pairs: readonly [number, number][],
  aim: Aim,
  { units, keep }: Part,
): string[] {
  const still = bare(after.map((u) => u.text).join('\n'));
  const texts = [
    ...keep,
    ...(aim.adds
      ? [...units].flatMap((i) => sentencesOf(before[i]?.text ?? '').map((s) => s.text))
      : []),
  ].filter((t) => !still.includes(bare(t)));
  if (aim.moves) {
    const now = after.map((u) => u.same);
    return [
      ...texts,
      ...before.flatMap((u, i) => {
        const at = now.indexOf(u.same);
        if (at >= 0) now.splice(at, 1);
        return at >= 0 || units.has(i) || still.includes(bare(u.text)) ? [] : [u.text];
      }),
    ];
  }
  const kept = new Set(pairs.map(([i]) => i));
  texts.push(...before.flatMap((u, i) => (kept.has(i) || units.has(i) ? [] : [u.text])));
  // What is new has to be where the change was asked for, or right beside it.
  const ends = [[-1, -1], ...pairs, [before.length, after.length]];
  for (let k = 1; k < ends.length; k += 1) {
    const [bi = 0, ai = 0] = ends[k - 1] ?? [];
    const [bj = 0, aj = 0] = ends[k] ?? [];
    if (aj - ai <= 1) continue;
    if (range(bi, bj + 1).some((i) => units.has(i))) continue;
    texts.push(...after.slice(ai + 1, aj).map((u) => u.text));
  }
  return [...new Set(texts)];
}

export const asksToTranslate = (words: string): boolean =>
  /翻[譯译]|[譯译]成|[英日韓韩]文|translat/iu.test(words);
const REPLACES = /改成|改為|改为|換成|换成|替換|替换|寫成|写成|\breplace\b/iu;
const FEWER =
  /只[要留保剩]|摘要|總結|总结|濃縮|浓缩|大綱|大纲|一句話|一句话|\b(?:summar\w+|only|outline)\b/iu;

/** The author asks for the target itself to go: 「刪掉這段」, or 「刪掉」 over a selection. */
function deletesTarget(
  message: string,
  markdown: string,
  target: Exclude<BodyTarget, { scope: 'full' }>,
  aim: Aim | null,
): boolean {
  if (!asksToDelete(message)) return false;
  const { text } = textOf(message);
  if (aim !== null && aim.name !== '') {
    if (aim.vague || aim.missing) return false;
    // All of it is what was named.
    const units = unitsOf(markdown);
    const here = units.flatMap((u, i) =>
      u.start < target.range.end && u.end > target.range.start ? [i] : [],
    );
    return aim.parts.some((p) => p.keep.length === 0 && here.every((i) => p.units.has(i)));
  }
  if (/[那][一几]?[句段处]|的(?:句子|字|词|词语|话|部分|内容|地方|说法)/u.test(text)) return false;
  if (target.scope === 'range') return true;
  // The caret does not say which sentence 「這句」 is.
  const paragraph = markdown.slice(target.range.start, target.range.end);
  if (/[这此]一?句/u.test(text) && sentencesOf(paragraph).length > 1) return false;
  return DEICTIC.test(text);
}

/**
 * What a rewrite did that the message did not ask for, or null. `text` is
 * what goes in the target's place, `after` the whole text with it.
 */
export function strayOf(
  message: string,
  before: string,
  after: string,
  target: BodyTarget,
  text: string,
): Stray | null {
  const aim = aimOf(message, before, target);
  const was =
    target.scope === 'full'
      ? before.slice(bodyStart(before))
      : before.slice(target.range.start, target.range.end);
  const goes = target.scope !== 'full' && deletesTarget(message, before, target, aim);
  if (text.trim() === '' && !goes) {
    return target.scope === 'full' && (aim === null || aim.name === '') ? null : { why: 'emptied' };
  }
  if (aim !== null && !aim.missing && aim.parts.length > 0) {
    const a = unitsOf(before);
    const b = unitsOf(after);
    const pairs = matched(a, b);
    let least: string[] | null = null;
    for (const p of aim.parts) {
      const texts = elsewhere(a, b, pairs, aim, p);
      if (texts.length === 0) {
        least = null;
        break;
      }
      if (least === null || texts.length < least.length) least = texts;
    }
    if (least !== null) return { why: 'elsewhere', texts: least };
    // One sentence of a paragraph, wherever it is.
    if (aim.vague && /[句行处處]/u.test(aim.name)) {
      const still = bare(after);
      const lost = sentencesOf(was).filter((s) => !still.includes(bare(s.text)));
      if (lost.length > 1) return { why: 'elsewhere', texts: lost.map((s) => s.text) };
    }
  }
  if (
    target.scope !== 'full' &&
    !goes &&
    !(aim !== null && aim.parts.length > 0 && !aim.vague && asksToDelete(message)) &&
    !asksToShorten(message) &&
    lengthAsked(message) === null &&
    !asksToTranslate(message) &&
    ![REPLACES, FEWER].some((re) => re.test(message)) &&
    bare(was).length >= 20 &&
    bare(text).length < bare(was).length / 2
  ) {
    return { why: 'emptied' };
  }
  return null;
}
