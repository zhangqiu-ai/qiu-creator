import { fold } from '../../memory/retrieval.js';
import { bare, clausesOf } from './authorize.js';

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
}

/** What comes after is what it becomes, not what it is. */
const BECOMES = /(?:改成|改为|换成|改叫|叫做|叫作|叫|写成|命名为|标题[:：]|\bto\b).*$/u;
const DEMONSTRATIVE =
  /(.{0,30}?)(那|这)(?:一)?(?:篇|个|件|条|支|部|份|则)(?!地方|字|词|段|句|月|星期|礼拜)/gu;
/** Words before 「那篇」 that say nothing about which one. */
const FILLER =
  /^(?:请|帮我|帮|麻烦|我是说|我说的是|我是指|不是|就是|是|把|将|给|对|看看|看一下|看|读一下|读|改一下|改|动一下|修改|取消|撤回|撤销|还原|暂停|停掉|恢复|打开|关掉|刚才|刚刚|刚|上面|前面|然后|再|先|也|还有|和|跟|与|以及|我|你|的|,|，|\s)+/u;
const PART = /^(?:标题|正文|开头|结尾|中间|文章|内容|全文|第.段|描述|标签|封面)$/u;
const ORDINAL = /第([一二三四五六七八九十]|\d{1,2})(?:篇|个|件)(?!段|句|字|词|标题|部分)/u;
const DIGITS = '一二三四五六七八九十';

function pointing(clause: string, words: string, all: readonly Named[], shown: readonly Named[]) {
  const found: Pointing = { ids: new Set(), here: false, other: false };
  const text = fold(clause).replace(BECOMES, '');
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
  for (const [, before = '', which] of text.matchAll(DEMONSTRATIVE)) {
    const phrase = bare(before.replace(/[《》「」“”"]/gu, '').replace(FILLER, '')).replace(
      /^(?:讲|写|说|关于)|的$/gu,
      '',
    );
    const matches = longest(phrase, all);
    for (const { id } of matches) found.ids.add(id);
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
function longest(phrase: string, all: readonly Named[]): readonly Named[] {
  for (let from = 0; from <= phrase.length - 2; from++) {
    const part = phrase.slice(from);
    const matches = all.filter((x) => bare(x.title).includes(part));
    if (matches.length > 0) return matches;
  }
  return [];
}

export interface Known {
  /** Everything there is. */
  all: readonly Named[];
  /** The one that is open. */
  open: string | undefined;
  /** What look-ups this turn came down to, each to a single one. */
  found: readonly string[];
  /** What the last turn was about, and the list it showed. */
  last: string | undefined;
  shown: readonly Named[];
}

/**
 * Whether the author meant this one, and no other could be meant (QC-285). What
 * the model read along the way never counts: a text can ask for another work.
 */
export function meant(target: string, words: string, orders: string[], known: Known): boolean {
  const { all, shown } = known;
  const read = (clauses: string[]): Pointing =>
    clauses
      .map((c) => pointing(c, words, all, shown))
      .reduce<Pointing>(
        (a, b) => ({
          ids: new Set([...a.ids, ...b.ids]),
          here: a.here || b.here,
          other: a.other || b.other,
        }),
        { ids: new Set(), here: false, other: false },
      );
  const [only] = known.found;
  const looked = known.found.length === 1 ? only : undefined;
  const title = (id: string): string => bare(all.find((x) => x.id === id)?.title ?? '');
  const single = ({ ids }: Pointing): boolean =>
    ids.has(target) &&
    (target === known.open ||
      target === looked ||
      (all.filter((x) => bare(x.title) === title(target)).length === 1 && named(ids)));
  // 「陽台那篇」 fits two: which one is not known. 《甲》和《乙》 are both meant.
  const named = (ids: Set<string>): boolean =>
    ids.size === 1 || [...ids].every((id) => bare(words).includes(title(id)));

  const order = read(orders);
  if (order.ids.size > 0) return single(order);
  if (order.other) return target === looked;
  const open = /不是(?:这|这一)(?:篇|个|件)/u.test(fold(words)) ? undefined : known.open;
  const rest = read(clausesOf(words));
  const elsewhere = rest.ids.size > 0 || rest.other;
  if (order.here || !elsewhere) return target === (open ?? looked ?? known.last);
  // Named in another part of the message: only when nothing else can be meant.
  if (open !== undefined && !(rest.ids.size === 1 && rest.ids.has(open))) return false;
  return rest.ids.size > 0 ? rest.ids.size === 1 && single(rest) : target === looked;
}
