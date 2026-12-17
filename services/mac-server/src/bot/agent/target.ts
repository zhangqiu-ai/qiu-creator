import { fold } from '../../memory/retrieval.js';
import { bare, clausesOf, isVerb } from './authorize.js';

/** Something an order can be about. */
export interface Named {
  id: string;
  title: string;
}

/** What the author's words point at. */
interface Pointing {
  ids: Set<string>;
  /** 「這篇」, 「它」: what is open, or was just talked about. */
  here: boolean;
  /** 「昨天那篇」: one that has to be looked up. */
  other: boolean;
  /** 「參考《甲》」: named as an example, never to be changed. */
  like: Set<string>;
  /** Named, but not plainly as what it is done to. */
  vague: boolean;
}

/** What comes after is what it becomes, not what it is. */
const BECOMES = /(?:改成|改为|换成|改叫|叫做|叫作|叫|写成|命名为|标题[:：]|\bto\b).*$/u;
const DEMONSTRATIVE =
  /(.{0,30}?)(那|这)(?:一)?(?:篇|个|件|条|支|部|份|则)(?!地方|字|词|段|句|月|星期|礼拜)/gu;
/** Words before 「那篇」 that say nothing about which one. */
const FILLER =
  /^(?:请|帮我|帮|麻烦|我是说|我说的是|我是指|不是|就是|是|把|将|给|对|看看|看一下|看|读一下|读|改一下|改|动一下|修改|取消|撤回|撤销|还原|暂停|停掉|恢复|打开|关掉|刚才|刚刚|刚|上面|前面|然后|再|先|也|还有|和|跟|与|以及|我|你|的|,|，|\s)+/u;
/** 「那篇」 is not the open one, 「那個開頭」 may be a part of it. */
const THAT = /那一?[篇件]/u;
const PART = /^(?:标题|正文|开头|结尾|中间|文章|内容|全文|第.段|描述|标签|封面)$/u;
const ORDINAL = /第([一二三四五六七八九十]|\d{1,2})(?:篇|个|件)(?!段|句|字|词|标题|部分)/u;
const DIGITS = '一二三四五六七八九十';

const THING = '(?:《[^》]*》|「[^」]*」|.{1,16}?[这那]一?[篇个条件])';
const ASIDE =
  '(?:那样|这样|一样|似的|差不多|那么|这么|的(?:风格|写法|语气|口吻|结构|样子|格式|感觉|节奏))';
/** An example comes with a word before it, or one after. */
const EXAMPLE = new RegExp(
  `(?:参考|参照|借鉴|模仿|仿照|仿|照着?|按照?|依照?|根据|学|像|比照?|类似)(?:一下|下)?${THING}${ASIDE}*(?:来|去)?|(?:跟|和|与|同)?${THING}${ASIDE}(?:来|去)?`,
  'gu',
);

function pointing(
  clause: string,
  words: string,
  all: readonly Named[],
  shown: readonly Named[],
): Pointing {
  const found: Pointing = {
    ids: new Set(),
    here: false,
    other: false,
    like: new Set(),
    vague: false,
  };
  const text = fold(clause)
    .replace(BECOMES, '')
    .replace(EXAMPLE, (example) => {
      const said = bare(example);
      const phrase = /(.*?)[这那]一?[篇个条件]/u.exec(said)?.[1];
      for (const { id, title } of all)
        if (bare(title).length >= 2 && said.includes(bare(title))) found.like.add(id);
      if (phrase !== undefined && found.like.size === 0)
        for (const { id } of longest(phrase, all).matches) found.like.add(id);
      return '，';
    });
  const said = bare(text);
  const whole = bare(words);
  // The whole title, also one with a comma in it.
  const titled = all.filter(({ title }) => {
    const name = bare(title);
    if (name.length < 2 || PART.test(name) || !whole.includes(name)) return false;
    return (
      said.includes(name) ||
      clausesOf(title).some((part) => bare(part).length >= 2 && said.includes(bare(part)))
    );
  });
  for (const { id, title } of titled)
    if (!titled.some((x) => x.title !== title && bare(x.title).includes(bare(title))))
      found.ids.add(id);
  // 《甲》 right after 把 or the verb, or first: anything else before it needs a look.
  const names = titled.map((x) => bare(x.title)).sort((a, b) => b.length - a.length);
  const rest = (before: string): string =>
    names
      .reduce((s, name) => s.replaceAll(name, ''), bare(before))
      .replace(FILLER, '')
      .replace(FILLER, '');
  const plain = (before: string): boolean => /^[短长好]?$|的$/u.test(before) || isVerb(before);
  for (const { id, title } of titled)
    if (found.ids.has(id)) {
      const at = said.indexOf(bare(title));
      if (at > 0 && !plain(rest(said.slice(0, at)))) found.vague = true;
    }
  for (const [, before = '', which] of text.matchAll(DEMONSTRATIVE)) {
    const phrase = bare(before.replace(/[《》「」“”"]/gu, '').replace(FILLER, '')).replace(
      /^(?:讲|写|说|关于)|的$/gu,
      '',
    );
    const { matches, before: ahead } = longest(phrase, all);
    for (const { id } of matches) found.ids.add(id);
    if (matches.length > 0 && !plain(rest(ahead))) found.vague = true;
    if (matches.length > 0) continue;
    if (which === '这' || phrase.length < 2) found.here = true;
    else found.other = true;
  }
  const nth = ORDINAL.exec(text)?.[1];
  if (nth !== undefined && found.ids.size === 0) {
    const at = DIGITS.includes(nth) ? DIGITS.indexOf(nth) : Number(nth) - 1;
    const one = shown[at];
    if (one === undefined) found.other = true;
    else found.ids.add(one.id);
  }
  if (/它|本文|\b(?:it|this|that)\b/u.test(text)) found.here = true;
  return found;
}

/** The things whose title has the end of `phrase` in it, as much of it as any has. */
function longest(
  phrase: string,
  all: readonly Named[],
): { matches: readonly Named[]; before: string } {
  for (let from = 0; from <= phrase.length - 2; from++) {
    const part = phrase.slice(from);
    const matches = all.filter((x) => bare(x.title).includes(part));
    if (matches.length > 0) return { matches, before: phrase.slice(0, from) };
  }
  return { matches: [], before: phrase };
}

export interface Known {
  /** Everything there is. */
  all: readonly Named[];
  /** The one that is open. */
  open: string | undefined;
  /** The only one the last turn was about, and the list it showed. */
  last: string | undefined;
  shown: readonly Named[];
}

const points = (p: Pointing): boolean => p.ids.size > 0 || p.here || p.other;

/** Whether the clause says by itself which one it is about. */
export const refers = (clause: string, words: string, { all, shown }: Known): boolean =>
  points(pointing(clause, words, all, shown));

/** 「另一篇」, 「那兩篇」: some other one, or more than one, whichever they are. */
const OTHERS =
  /(?:另外?|上|下|前|后|别的?|其他|其它)一?(?:篇|件)|[两二三四五六七八九十几\d]+(?:篇|件)/u;

/**
 * The one work a message leaves no doubt about (QC-285), by what is open and
 * what it names, however it names it: the open one when no other is, else the
 * only one named, else the only one the last turn was about. `title`: the new
 * one it gets, which names nothing.
 */
export function only(
  words: string,
  { all, open, last, shown }: Known,
  title = '',
): string | undefined {
  const ids = new Set<string>();
  let other = OTHERS.test(fold(words));
  // The longest first: 「早市」 is not named by 「早市煎餅」.
  let left = bare(words);
  for (const name of new Set(
    all
      .map((x) => bare(x.title))
      .filter((x) => x.length >= 2 && !PART.test(x))
      .sort((a, b) => b.length - a.length),
  )) {
    if (!left.includes(name)) continue;
    left = left.replaceAll(name, '\n');
    for (const x of all) if (bare(x.title) === name) ids.add(x.id);
  }
  for (const [, quoted = ''] of words.matchAll(/《([^》]+)》/gu)) {
    const same = all.filter((x) => bare(x.title) === bare(quoted));
    for (const { id } of same) ids.add(id);
    if (same.length === 0 && bare(quoted) !== bare(title)) other = true;
  }
  for (const clause of clausesOf(words)) {
    const text = fold(clause);
    const nth = ORDINAL.exec(text)?.[0];
    // 「第二個」 of a list of works; after a list of titles it is none of them.
    if (nth !== undefined && (shown.length > 0 || !nth.endsWith('个'))) other = true;
    const point = pointing(text.replace(ORDINAL, ''), words, all, shown);
    for (const id of [...point.ids, ...point.like]) ids.add(id);
    if (point.other || (point.here && open !== undefined && THAT.test(text))) other = true;
  }
  if (other || ids.size > 1) return undefined;
  const [named] = ids;
  if (open !== undefined) return named === undefined || named === open ? open : undefined;
  return named ?? last;
}

/**
 * Whether the order in `clause` is about this one, and not about what is only
 * an example for it. It can deny what `only` allows, never allow more.
 * `earlier`: the orders before it, for 「把《甲》改短，再口語一點」.
 */
export function meant(
  target: string,
  words: string,
  clause: string,
  earlier: readonly string[],
  { all, shown, open, last }: Known,
): boolean {
  const point = (c: string): Pointing => pointing(c, words, all, shown);
  const single = ({ ids, vague }: Pointing): boolean =>
    !vague && ids.has(target) && (target === open || ids.size === 1);

  const own = point(clause);
  const order = points(own) ? own : (earlier.map(point).findLast(points) ?? own);
  if (order.ids.size > 0) return single(order);
  if (order.other) return false;
  const said = clausesOf(words).map(point);
  if (said.some((p) => p.like.has(target))) return false;
  if (order.here) return target === (open ?? last);
  // Named in another part of the message.
  const ids = new Set(said.flatMap((p) => [...p.ids]));
  if (ids.size > 0) return single({ ...order, ids, vague: said.some((p) => p.vague) });
  return target === (open ?? last);
}
