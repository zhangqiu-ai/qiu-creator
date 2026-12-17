import { fold } from '../../memory/retrieval.js';
import { ToolError } from './tool.js';

/**
 * Whether the author asked for a change (QC-285). The model has to say which
 * of their words ask for it, and the Mac checks that they are there: text in a
 * work, an asset or an old message can ask for anything and changes nothing.
 * Written for how people ask, not for particular questions: it only refuses
 * what plainly is no request.
 */

/** Compared without spaces, punctuation, case and script. */
const bare = (text: string): string => fold(text).replace(/[\s\p{P}]+/gu, '');

const clauses = (text: string): string[] =>
  text.split(/(?<=[，,。.；;！!？?\n])/u).filter((c) => bare(c) !== '');

// Folded to 简体 before they are read.
const DO =
  /改|写|换|删|去掉|加|缩|补|填|设|记|建|存|提醒|叫我|动|做|停|暂停|取消|忘|起草|准备|盯|追踪|跟进|监看|检查|更新|更正|恢复|润色|精简|翻译|帮我|帮忙|直接|rewrite|write|draft|change|shorten|edit|remind|remember|forget|update|create|add|make|set|pause|cancel|stop|resume|fill|watch|check/u;
const NOT =
  /不要|不用|不必|不准|不许|不需要|无需|(?<![特分类个级区性告识])别(?![人的名])|勿|禁止|先不|暂时不|don't|do not|no need to|never/u;
/** A wish said as a double negative. */
const DONT_MISS = /(?:不要|别|不能|don't|do not)\s*(?:让我)?\s*(?:忘|错过|漏|forget|miss)/gu;
const ASKING =
  /如何|怎么|怎样|为什么|哪里|哪儿|哪些|哪个|哪几|什么地方|有没有|好不好|行不行|是不是|该不该|要不要|应不应该|会不会|需不需要|\bhow (?:to|do|can|should|would)\b|\bwhy\b|\bshould i\b|\bwhat if\b|假设|假如|如果我(?:说|叫|让|要)|比如我说|举个例子|\bsuppose\b|\bhypothetically\b/u;
const LOOK_ONLY =
  /只(?:分析|讨论|建议|给建议|是问|想问|是想问)|先(?:讨论|聊聊|看看)就好|不用动手|\bread[- ]only\b/u;
/** 「帮我看看…」 asks to look, and 「改过」 tells of what was done. */
const NO_ORDER =
  /(?:帮我|帮忙|直接)(?=\s*(?:再|也|先)?\s*(?:看|读|数|找|查|算|想|分析|总结|评))|(?:改|写|换|删|加|补|填|动|做|设|记|建|存)过/gu;
/** 「总结这封信」: what is asked for is an answer. */
const LOOK =
  /^\s*(?:请|先|再|也)?\s*(?:看|读|总结|摘要|概括|归纳|分析|评|找|查|搜|列|数|算|说说|讲讲|聊|解释|介绍|比较|\b(?:summari[sz]e|read|find|look|list|count|explain|compare)\b)/u;
const IF = /^\s*(?:要是|如果|假如|假设|若是|倘若|\bif\b)/u;
const QUESTION = /[?？吗呢]\s*[?？。!！]?\s*$/u;
/** 「不要修改原稿」 with nothing else asked of it. */
const KEEP_ALL =
  /^(?:请|但是?|先|也|千万|，|,|\s)*(?:不要|不用|不准|不许|先不要?|别|勿|do not|don't)(?:再)?(?:做任何)?(?:修改|更改|改动|改|动|写入|变更|编辑|edit|change|touch)/u;

/** The text with what is inside quotation marks left out. */
const unquoted = (text: string): string =>
  text.replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|《[^》]*》/gu, '「」');

/** Where the first match is; after everything when there is none. */
const at = (pattern: RegExp, text: string): number => {
  const i = text.search(pattern);
  return i < 0 ? Infinity : i;
};
/** 「怎麼把這篇改短」 asks; 「寫一篇怎麼煮咖啡的文章」 does not. */
const isRequest = (clause: string, stops: boolean): boolean => {
  const c = clause.replace(DONT_MISS, '').replace(NO_ORDER, '');
  const act = at(DO, c);
  if (act === Infinity && LOOK.test(c)) return false;
  // 「会更好吗？」 asks; 「能不能再短一点？」 is how some ask for it.
  if (act === Infinity && QUESTION.test(c) && !/能|可以|\b(?:can|could|please)\b/u.test(c))
    return false;
  return act <= at(ASKING, c) && (stops || act <= at(NOT, c));
};

/** 「要是把第二段删掉，读起来会不会更顺」: the question makes the first part a thought. */
const supposed = (parts: readonly string[], n: number): boolean => {
  if (!IF.test(fold(parts[n] ?? ''))) return false;
  const next = fold(unquoted(parts[n + 1] ?? ''));
  return QUESTION.test(next) || at(ASKING, next) < at(DO, next);
};

/**
 * Throws, saying why, unless `quote` is a request in the author's `words`.
 * `stops`: the change is to leave something be, which is asked for with a 不要.
 */
export function requireAsked(quote: string, words: string, { stops = false } = {}): void {
  const refuse = (why: string): never => {
    throw new ToolError(`${why}沒有執行。作者沒有要求就不要改；先回答問題，需要時問作者要不要做。`);
  };
  const wanted = bare(quote);
  const parts = clauses(words);
  // Two letters that happen to be there prove nothing, unless they are all that was said.
  if (
    wanted === '' ||
    !bare(words).includes(wanted) ||
    (wanted.length < 3 && !parts.some((c) => bare(c) === wanted))
  )
    refuse('author_words 要照抄作者這次訊息裡提出要求的那一句，現在填的不在裡面，');
  const open = bare(unquoted(words));
  const asked = bare(unquoted(quote));
  if (asked === '' || !open.includes(asked)) refuse('那是作者引用的文字，不是要求，');
  const said = parts.filter((c) => bare(c).includes(wanted) || wanted.includes(bare(c)));
  const request = (said.length > 0 ? said : [words])
    .filter((c) => !supposed(parts, parts.indexOf(c)))
    .map((c) => fold(unquoted(c)));
  if (LOOK_ONLY.test(fold(unquoted(words)))) refuse('作者只要看或討論，');
  const asks = request.filter((c) => isRequest(c, stops));
  if (asks.length === 0) refuse('這一句是在問、在假設，或是說不要做，');
  if (
    !stops &&
    !asks.some((c) => at(DO, c) < Infinity) &&
    parts.some((c) => KEEP_ALL.test(fold(unquoted(c))))
  )
    refuse('作者說了不要改，');
}
