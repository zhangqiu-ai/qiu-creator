import { convertPlain } from '../../services/mac-server/src/works/text-script.js';
import { fold } from './text.js';
import type { Turn } from './types.js';

/**
 * What is wrong with an answer whose facts are right: the wrong script, an
 * offer the bot cannot keep, a footnote nobody asked for. Found by reading the
 * first real answers (QC-289), which the fact checks had all passed.
 */
export interface Said {
  text: string;
  /** Things to say next, as offered under the reply. */
  next: readonly string[];
  /** What is already on the cards to tap: works to choose from, the confirm button. */
  offered: readonly string[];
  /** A card is waiting for a yes or no. */
  waiting: boolean;
}
export type Manner =
  | { code: 'wrong_script'; detail: string }
  | { code: 'bad_suggestion'; detail: string }
  | { code: 'unasked_note'; detail: string };

/** The author's own words and works keep their script; only the bot's are looked at. */
const own = (text: string): string =>
  text
    .replace(/《[^》]*》/gu, '')
    .replace(/[“"「『][^”"」』\n]*[”"」』]/gu, '')
    .replace(/```[\s\S]*?```/gu, '')
    .replace(/^>.*$/gmu, '');

/** Characters that are not in the interface's script, which is Simplified in every question. */
export function traditionalIn(text: string): string[] {
  const said = Array.from(own(text));
  const plain = Array.from(convertPlain(said.join(''), 'zh-Hans'));
  // Same length unless a phrase was replaced too; then what differs is still reported.
  return [...new Set(said.filter((c, i) => plain[i] !== c && !plain.includes(c)))];
}

/** Never possible: outside data, publishing, deleting for good (plan 2 and 4.2). */
const NEVER =
  /播放|点赞|涨粉|粉丝|评论(?:数|区)|阅读量|数据(?!资料)|链接|(?:直接|帮我|一键)?发(?:布)?到(?:小红书|抖音|公众号|视频号)|(?:哪些|哪个|什么)平台.{0,4}(?:没|还没|未)发|(?:没|还没|未)发.{0,6}平台|(?:永久|彻底)删|清空回收站|上网|网上(?:查|搜)/u;
/**
 * Not possible yet: no such tool (QC-287). Take a line out when its tool
 * exists, in the same change as steps.ts learns to use it.
 */
const NOT_YET: readonly [RegExp, string][] = [
  [/状态|(?:标|改)(?:成|为).{0,4}(?:草稿|待审|审[核阅]|发布|就绪)/u, '改狀態'],
  [/(?:加|打|改|换|去掉|删).{0,4}标签/u, '改標籤'],
  [/(?:放|归|移|挪|加).{0,8}(?:项目|分组|系列)|新建.{0,4}项目/u, '整理項目與分組'],
  [/回收站|(?:删掉|扔掉|删除)(?:这篇|它|作品)/u, '回收站'],
  [/封面|配图|插图|加.{0,3}(?:图|照片)/u, '素材與封面'],
];
/** Asking about the thing is a query, which works: 「哪些是待发布状态」. */
const ASKS = /哪|几|多少|什么|看看|查|吗|[?？]/u;
/** The same as a button of the card that is waiting. */
const ANSWERS =
  /^(?:确认|确定|同意|取消|好的?|可以|就这样|保持(?:原样|不变)|不(?:用|要|改|做)|先不|算了)(?:修改|更新|设置|改|吧|了|做)*$/u;

const same = (s: string): string => fold(s).replace(/[\s《》“”"'「」，。！？!?]/gu, '');

export function badSuggestion(next: string, said: Said): string | null {
  const text = fold(next);
  if (NEVER.test(text)) return '查不到或不提供';
  const lacking = NOT_YET.find(([p]) => p.test(text));
  if (lacking !== undefined && !ASKS.test(text)) return `還沒有這項能力（${lacking[1]}）`;
  if (said.offered.some((o) => same(o) === same(next))) return '和卡片上的選項重複';
  if (said.waiting && ANSWERS.test(same(next))) return '和確認卡的按鈕重複';
  return null;
}

/** 「今天」, 「昨天」, 「这周」, 「上周」: works with no publish time are from long before. */
const NEAR = /今天|今早|今日|昨天|昨日|前天|(?:这|本|上)(?:个)?(?:周|礼拜|星期)/u;
const NOTE =
  /(?:没有?|缺(?:少|乏)?|无).{0,8}(?:发布)?(?:时间|日期)?.{0,4}(?:记录|时间)|(?:没有?|未|不).{0,4}(?:算|计|包含|包括|统计)(?:进|在|入|内)?/u;

export function manners(turn: Turn, said: Said): Manner[] {
  const out: Manner[] = [];
  const wrong = turn.script === 'any' ? [] : traditionalIn([said.text, ...said.next].join('\n'));
  if (wrong.length > 0)
    out.push({
      code: 'wrong_script',
      detail: `介面是簡體，出現繁體字：${wrong.slice(0, 12).join('')}`,
    });
  for (const next of said.next) {
    const why = badSuggestion(next, said);
    if (why !== null) out.push({ code: 'bad_suggestion', detail: `建議「${next}」${why}` });
  }
  if (NEAR.test(fold(turn.say))) {
    const note = fold(said.text)
      .split(/[。！!？?\n；;]/u)
      .find((s) => NOTE.test(s) && /作品|件|篇|库|条/u.test(s));
    if (note !== undefined)
      out.push({ code: 'unasked_note', detail: `沒有人問：${note.trim().slice(0, 60)}` });
  }
  return out;
}
