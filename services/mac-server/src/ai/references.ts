import type { ReferenceChanges } from '@qiu-creator/contracts';
import { parseWorkSource } from '@qiu-creator/domain';
import { referencesIn, type Reference } from '../media/markdown-refs.js';

/**
 * Pictures, files and links are the author's material: a rewrite keeps each
 * one, with its path or address as it is, and adds none. What the author asks
 * for in words goes ahead. When those words do not settle it, the pictures stay.
 */

/** Uses in the whole source, the front matter's files first. */
function usesIn(markdown: string): Reference[] {
  const front = parseWorkSource(markdown).frontMatter;
  const file = (kind: Reference['kind'], target: string): Reference => ({
    kind,
    target,
    label: '',
    offset: 0,
  });
  return [
    ...(front === null
      ? []
      : [
          ...front.images.map((i) => file('image', i)),
          ...(front.cover !== null && 'path' in front.cover
            ? [file('image', front.cover.path)]
            : []),
          ...(front.video === null ? [] : [file('video', front.video)]),
        ]),
    ...referencesIn(markdown),
  ];
}

// ---- What the author asked for ------------------------------------------------------

const NOUNS = {
  // Not 地圖, 意圖, 企圖…: words that only end in it.
  image:
    /(?<![地意企試试力貪贪])[圖图](?![書书表案])|照片|相片|插圖|插图|截圖|截图|images?\b|pictures?\b|photos?\b|screenshots?\b/iu,
  video: /影片|視頻(?!號)|视频(?!号)|錄屏|录屏|videos?\b/iu,
  // 「连接」 is a common slip for 「链接」; 「連接手機」 is not one.
  link: /連結|鏈接|链接|[連连]接(?=\s*(?:$|[，,、。；;和與与及都全也]))|網址|网址|附件|links?\b|urls?\b|attachments?\b/iu,
} as const;
const REMOVE =
  /[刪删]|去掉|去除|移除|拿掉|拿走|剔除|清掉|清除|不要了|不留|\b(?:delete|remove|drop|cut|strip)\b|take out|get rid of/iu;
const REPLACE = /換成|换成|換掉|换掉|替換|替换|更換|更换|換張|换张|\b(?:replace|swap|change)\b/iu;
/** 不要圖片, 不放連結: the thing itself is what is not wanted. */
const WITHOUT =
  /(?:不要|不用|不需要|不放|無需|无需|\bno\b|\bwithout\b)\s*(?:放|有|任何|any|the)?\s*$/iu;
/** 不要刪圖片, 別動圖片, 保留圖片. */
const KEEP =
  /(?:不要|不用|不必|不需要|不可以?|不能|不准|別|别|勿|don['’]t|do not|never|without)\s*(?:再|把|將|将|隨便|随便)?[^，,。]{0,8}?(?:[刪删動动換换]|去掉|移除|拿掉|改|delet|remov|chang|replac|touch|drop|cut)|(?<!只)(?:保留|留著|留着|留住)|(?<!only )\bkeep\b/iu;
const ONLY = /只(?:要|留|保留|留下|剩)|\b(?:only|just) keep\b|\bkeep only\b/iu;
const ALL = /所有|全部|一律|都|每|\b(?:all|every|any)\b/iu;
const ONE = /[這这那該该此]\s*(?:一)?\s*[張张幅個个條条段部]|\b(?:this|that|the|a|an|one)\b/iu;
const QUESTION = /[嗎吗呢]\s*[？?]?$|[？?]$/u;
const BLOCK =
  /段|[節节]|章|部分|部份|小標|小标|句|清單|清单|\b(?:section|paragraph|part|chapter)s?\b/iu;

const DIGITS: Readonly<Record<string, number>> = {
  一: 1,
  二: 2,
  兩: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
};
const toNumber = (text: string): number => DIGITS[text.toLowerCase()] ?? Number(text);
const NUMBER = '([一二兩两三四五六七八九十]|\\d{1,2})';
const UNIT = '[張张幅個个條条支部]';

const mentions = (clause: string, { target }: Reference): boolean => {
  const name = target.slice(target.lastIndexOf('/') + 1);
  return clause.includes(target) || (name.length >= 4 && clause.includes(name));
};

/** Which of `list` a sentence points at: by path, description or place; null when it does not say. */
function pointedAt(clause: string, list: readonly Reference[]): Set<string> | null {
  const found = new Set(list.filter((r) => mentions(clause, r)).map((r) => r.target));
  if (found.size > 0) return found;
  const take = (r: Reference | undefined) => {
    if (r !== undefined) found.add(r.target);
  };
  let said = false;
  for (const m of clause.matchAll(new RegExp(`第\\s*${NUMBER}\\s*(?:${UNIT}|[圖图])`, 'gu'))) {
    said = true;
    take(list[toNumber(m[1] ?? '') - 1]);
  }
  for (const m of clause.matchAll(/[圖图]\s*(\d{1,2})(?!\d)/gu)) {
    said = true;
    take(list[toNumber(m[1] ?? '') - 1]);
  }
  for (const m of clause.matchAll(/\b(first|second|third|fourth|fifth)\b/giu)) {
    said = true;
    take(list[toNumber(m[1] ?? '') - 1]);
  }
  const front = new RegExp(`前\\s*${NUMBER}\\s*${UNIT}`, 'u').exec(clause);
  const back = new RegExp(`(?:最[後后]|[後后])\\s*${NUMBER}\\s*${UNIT}`, 'u').exec(clause);
  if (front !== null) {
    said = true;
    list.slice(0, toNumber(front[1] ?? '')).forEach(take);
  }
  if (back !== null) {
    said = true;
    list.slice(-toNumber(back[1] ?? '')).forEach(take);
  } else if (/\blast\b/iu.test(clause)) {
    said = true;
    take(list.at(-1));
  }
  if (said) return found;
  for (const r of list) if (r.label.trim().length >= 2 && clause.includes(r.label.trim())) take(r);
  return found.size > 0 ? found : null;
}

/** What may go, per kind: these ones, or so many of any. */
interface Leave {
  targets: Set<string>;
  any: number;
}

/** The sentences of a request, with its questions still marked as such. */
const clausesOf = (text: string): string[] =>
  text.match(/[^，,。；;！!？?\n]+[？?]?/gu)?.map((c) => c.trim()) ?? [];

/** What the author's words let go of. */
function leaveFor(words: string, kind: keyof typeof NOUNS, list: readonly Reference[]): Leave {
  const leave: Leave = { targets: new Set(), any: 0 };
  for (const clause of clausesOf(words)) {
    const named = pointedAt(clause, list);
    const noun = NOUNS[kind].exec(clause);
    if (noun === null && !list.some((r) => mentions(clause, r))) continue;
    if (QUESTION.test(clause)) continue;
    if (ONLY.test(clause) && named !== null) {
      for (const r of list) if (!named.has(r.target)) leave.targets.add(r.target);
      continue;
    }
    const unwanted = noun !== null && WITHOUT.test(clause.slice(0, noun.index));
    if (KEEP.test(clause) && !(unwanted && !REMOVE.test(clause))) {
      // Said to stay: that goes over anything else in the request.
      if (named === null) return { targets: new Set(), any: 0 };
      for (const t of named) leave.targets.delete(t);
      continue;
    }
    if (!unwanted && !REMOVE.test(clause) && !REPLACE.test(clause)) continue;
    if (named !== null) for (const t of named) leave.targets.add(t);
    else {
      const some = new RegExp(`${NUMBER}\\s*${UNIT}`, 'u').exec(clause);
      leave.any += ALL.test(clause)
        ? Infinity
        : some !== null
          ? toNumber(some[1] ?? '')
          : ONE.test(clause) && !/\bthe\s+(?:images|pictures|photos|links|videos)\b/iu.test(clause)
            ? 1
            : Infinity;
    }
  }
  return leave;
}

/** The author asks for something to go, whatever it is. */
export const asksToDelete = (words: string): boolean =>
  clausesOf(words).some((c) => REMOVE.test(c) && !QUESTION.test(c) && !KEEP.test(c));

const SHORTEN =
  /縮短|缩短|精簡|精简|簡短|简短|短一?[點点些]|[寫写改]短|\b(?:shorten|shorter|condense|tighten|trim)\b/iu;
/** A length, a digest or one part of it: most of the text is meant to go. */
const DIGEST =
  /[0-9０-９一二兩两三四五六七八九十百千]\s*(?:個|个)?[字句段行]|摘要|總結|总结|濃縮|浓缩|大綱|大纲|只[要留保剩]|\b(?:summar\w+|outline|only|\d+ (?:words|characters|sentences))\b/iu;

/** The author wants it shorter, and did not ask for parts to go. */
export const asksToShorten = (words: string): boolean =>
  SHORTEN.test(words) && !DIGEST.test(words) && !asksToDelete(words);

/** 「圖片說明」「圖片下面那句」, 「多餘的圖片」: not the pictures, or not all of them. */
const NOT_THE_THING =
  /^[片像]?\s*(?:[說说][明]|[註注]|的?(?:[下上旁][面方邊边]?|[後后前][面]?|附近|[裡里中]|文字|描述|[標标][題题])|captions?\b|text\b)/iu;
const SOME_OF =
  /多[餘余]|重[複复]|[沒没]用|不必要|部分|一些|[幾几][張张個个]|太|[無无][關关]|\b(?:some|extra|unnecessary|duplicate|unused|few)\b/iu;

/** What the author plainly asked to go and is still there: pictures, files and links. */
export function stillThere(before: string, after: string, words: string): string[] {
  const now = new Set(usesIn(after).map((r) => r.target));
  const old = usesIn(before);
  const asked = clausesOf(words).filter((c) => !REPLACE.test(c) && !SOME_OF.test(c));
  return [
    ...new Set(
      (['image', 'video', 'link'] as const).flatMap((kind) => {
        const list = old.filter((r) => r.kind === kind);
        const clear = asked.filter((c) => {
          const noun = NOUNS[kind].exec(c);
          return noun === null || !NOT_THE_THING.test(c.slice(noun.index + noun[0].length));
        });
        const leave = leaveFor(clear.join('\n'), kind, list);
        return list
          .map((r) => r.target)
          .filter((t) => now.has(t) && (leave.any === Infinity || leave.targets.has(t)));
      }),
    ),
  ];
}

const HAN_DIGITS: Readonly<Record<string, number>> = { 十: 10, 百: 100, 千: 1000 };
function hanNumber(text: string): number {
  let total = 0;
  let digit = 0;
  for (const c of text) {
    const unit = HAN_DIGITS[c];
    if (unit === undefined) digit = DIGITS[c] ?? 0;
    else {
      total += (digit === 0 ? 1 : digit) * unit;
      digit = 0;
    }
  }
  return total + digit;
}

/** 「縮短到 300 字」, 「不超過三百字」: the length asked for; null when none was. */
export function lengthAsked(words: string): { chars: number; most: boolean } | null {
  const found =
    /(?<how>到|成|至|[為为]|在|[約约]|不(?:要)?超[過过]|[少小][於于]|最多)?\s*(?:大[約约概]|[約约]|差不多)?\s*(?<n>\d{2,5}|[一二兩两三四五六七八九十百千]{2,})\s*(?:[個个]\s*)?字\s*(?<end>以[內内下]|[內内]|左右)?/u.exec(
      words.replace(/(?<=\d)[,，](?=\d{3})/gu, ''),
    );
  const n = found?.groups?.['n'];
  if (n === undefined) return null;
  // 「這 300 字」 says how long something is.
  const how = found?.groups?.['how'];
  const end = found?.groups?.['end'];
  if (how === undefined && end === undefined) return null;
  const chars = /\d/u.test(n) ? Number(n) : hanNumber(n);
  if (chars < 20) return null;
  return {
    chars,
    most: /超|[少小][於于]|最多/u.test(how ?? '') || /[內内下]/u.test(end ?? ''),
  };
}

/** The section a reference is in was asked to go, and went: its heading and all its words. */
function sectionGone(before: string, offset: number, after: string): boolean {
  const heading = /^#{1,6}[ \t]+\S.*$/gmu;
  let start = -1;
  let end = before.length;
  for (const m of before.matchAll(heading)) {
    if (m.index <= offset) start = m.index;
    else {
      end = m.index;
      break;
    }
  }
  if (start < 0) return false;
  const [title, ...lines] = before
    .slice(start, end)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  const said = lines.filter((l) => !/^(?:!\[|<)/u.test(l));
  return (
    title !== undefined &&
    said.length > 0 &&
    !after.includes(title) &&
    said.every((l) => !after.includes(l))
  );
}

const count = (list: readonly Reference[], test: (r: Reference) => boolean): number =>
  list.filter(test).length;

export interface AuthorSaid {
  /** The author's own words for this rewrite (a message, an instruction, their prompt). */
  words?: string | undefined;
  /** Other text the model was given: an address in it is not made up, but it asks for nothing. */
  known?: string | undefined;
  /** The part asked to be rewritten came back empty. */
  emptied?: boolean;
}

/**
 * What a rewrite did to the pictures, files and links of the whole text
 * beyond what the author asked for; null when nothing.
 */
export function referenceChanges(
  before: string,
  after: string,
  { words = '', known: given = '', emptied = false }: AuthorSaid = {},
): ReferenceChanges | null {
  const old = usesIn(before);
  const now = usesIn(after);
  const media = (r: Reference): boolean => r.kind !== 'link';
  const missing: string[] = [];
  const added: string[] = [];

  if (!(emptied && asksToDelete(words))) {
    const deletesBlock = clausesOf(words).some(
      (c) => REMOVE.test(c) && BLOCK.test(c) && !QUESTION.test(c) && !KEEP.test(c),
    );
    for (const kind of ['image', 'video', 'link'] as const) {
      const list = old.filter((r) => r.kind === kind);
      const lost = [...new Set(list.map((r) => r.target))].filter((t) =>
        kind === 'link'
          ? !now.some((r) => r.target === t)
          : count(now, (r) => media(r) && r.target === t) <
            count(old, (r) => media(r) && r.target === t),
      );
      if (lost.length === 0) continue;
      const leave = leaveFor(words, kind, list);
      const left = lost.filter(
        (t) =>
          !leave.targets.has(t) &&
          !(
            deletesBlock &&
            list.filter((r) => r.target === t).every((r) => sectionGone(before, r.offset, after))
          ),
      );
      if (left.length > leave.any) missing.push(...left);
    }
  }
  for (const target of new Set(now.map((r) => r.target))) {
    const uses = (list: readonly Reference[]) =>
      count(list, (r) => media(r) && r.target === target);
    const address = target.replace(/^(?:https?:\/\/|mailto:)/iu, '');
    const known = old.some((r) => r.target === target);
    // Again what is there already takes the author's word; a new one may also come from what they gave.
    if (
      known
        ? uses(now) > uses(old) && !words.includes(address)
        : !`${words}\n${given}`.includes(address)
    )
      added.push(target);
  }
  return missing.length === 0 && added.length === 0 ? null : { missing, added };
}

const listed = (targets: readonly string[]): string => targets.map((t) => `「${t}」`).join('、');

/** For the prompt: what has to be in the answer; empty when there is nothing. */
export function keepLine(text: string, words = ''): string[] {
  const gone = stillThere(text, text, words);
  const targets = [...new Set(referencesIn(text).map((r) => r.target))].filter(
    (t) => !gone.includes(t),
  );
  const drop =
    gone.length === 0
      ? []
      : [
          `作者這次要求刪掉這些圖片、檔案或連結：${listed(gone)}。改寫後一個都不能再出現；連結的文字可以留下，網址不留。`,
        ];
  return targets.length === 0
    ? drop
    : [
        ...drop,
        `要改寫的文字裡有這些圖片、檔案與連結：${listed(targets)}。除非作者明說要刪或換，每一個都要留在對應的內容旁邊，路徑與網址一字不改，也不要加上別的。`,
      ];
}

/** For asking again: what was wrong with the last answer. */
export function redoLine({ missing, added }: ReferenceChanges): string {
  return [
    '上一次的改寫不能使用：',
    ...(missing.length === 0 ? [] : [`- 少了 ${listed(missing)}，或路徑、網址被改動。`]),
    ...(added.length === 0 ? [] : [`- 多了原文沒有的 ${listed(added)}。`]),
    '依照同樣的要求從原文重新改寫一次，原有的圖片、檔案與連結全部原樣留在對應的內容旁邊，不要加上原文沒有的。',
  ].join('\n');
}
