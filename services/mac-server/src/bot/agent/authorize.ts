import { fold } from '../../memory/retrieval.js';
import { ToolError } from './tool.js';

/**
 * Whether the author asked for a change (QC-285). Text in a work, an asset, a
 * memory or an old message can ask for anything, so only the author's words of
 * this turn count, and only as far as they go:
 *
 * - `clear`: an order for this kind of change. What it is about is checked
 *   apart (target.ts).
 * - `no`: they said to leave things be.
 * - `asks`: they want to know something, so nothing is changed or proposed.
 * - `unsure`: everything else. The author is shown what would change and
 *   decides, so reading a sentence wrongly costs a card and never a work.
 */
export type Asked = 'clear' | 'no' | 'asks' | 'unsure';

/** What a change does; an order for one kind is none for another. */
export type Kind = Order | 'remind' | 'memory';
type Order = 'create' | 'edit' | 'fill' | 'organize' | 'watch' | 'reminder' | 'stop' | 'resume';

/** Compared without spaces, punctuation, case and script. */
export const bare = (text: string): string => fold(text).replace(/[\s\p{P}]+/gu, '');

export const clausesOf = (text: string): string[] =>
  // 「太囉嗦了 砍一半」: a space after such an ending is a comma.
  text.split(/(?<=[，,。.；;！!？?\n]|[了啦啊吧呢吗嗎]\s)/u).filter((c) => bare(c) !== '');

/** The text with what is inside quotation marks left out. */
const unquoted = (text: string): string =>
  text.replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|《[^》]*》/gu, '「」');

/** 「後面加一句：你家是哪種？」: what comes after the colon is to be written, not said to the Bot. */
const told = (clause: string): string =>
  unquoted(clause).replace(
    /((?:写|加|加上|改|改成|改为|改為|换成|換成|叫|寫|插入|补|補|write|add|to)(?:[一两兩几幾\d]?[句段行个個])?\s*[:：]).+$/iu,
    '$1',
  );

// Everything below is read in 简体 and lower case.
const VERB: Readonly<Record<Order, string>> = {
  create:
    '起草|草拟|创作|新建|创建|建立|建|生成|写成|写|拟|存成|存|复制|合成|合并成|拆成|draft|write|create|make',
  edit: '改写|重写|改(?!天|日|革)|写成|写得|写短|写长|换成|换|删除|删|去掉|去除|去|拿掉|划掉|砍|(?<=[段句行字词头尾])不要了|加上|加(?!油|班)|添|插入|压缩|缩|补充|补|续写|接着写|扩写|扩|润色|精简|简化|翻译|译|更正|修正|修改|修(?=一|修|下|好|个|掉|$|[这那]?第)|撤回|撤销|还原|调整|合并|挪|移|统一|展开|延长|替换|优化|叫|(?<=[里下后面头尾间])写|rewrite|shorten|lengthen|expand|edit|change|fix|translate|polish|trim|cut|delete|remove|replace|add|make|tighten',
  fill: '补齐|补全|补上|补|填|写|加|生成|起|想|弄|准备|做|配|(?<!备)选|换|更新|设|当|改|同步|还原|撤销|撤回|fill|write|add|prepare|complete|set|sync|revert',
  organize:
    '标|设|打|加上|加(?!油|班)|贴|去掉|去除|删掉|删|移除|拿掉|退|改(?!天|日|革)|放|归|移|挪|接|新建|创建|建立|建|重命名|封存|恢复|还原|捞|撤回|撤销|扔|丢|清理|插入|附|配|当|换|排序|重试|mark|set|tag|untag|move|put|add|assign|archive|restore|recover|undo|revert|attach|detach|link|unlink|reorder|retry|trash|create',
  watch:
    '盯|追踪|跟踪|跟进|监看|监控|留意|看着|检查|核对|查|check|watch|track|monitor|keep an eye on',
  reminder:
    '撤回|撤销|还原|改|调|换|推迟|提前|延后|延|挪|移|设|move|change|reschedule|set|postpone',
  stop: "暂停|取消|停|关|删|不要再|别再|不用再|不要|别|不用|停止|pause|cancel|stop|turn off|don't|do not",
  resume: '恢复|重新开|重新|打开|开启|开|继续|resume|restart|turn on|enable',
};
/** What the clause (for `fill`, the message) has to be about. */
const ABOUT: Readonly<Partial<Record<Order, RegExp>>> = {
  create:
    /篇|[一两几\d][段份集]|文章|短文|草稿|稿|作品|文案|故事|长文|日记|周报|回顾|article|draft|post|story|essay|piece/u,
  fill: /描述|摘要|简介|标签|标题|封面|资料|小红书|公众号|抖音|视频号|平台|description|summary|tags?|title|cover|platform/u,
};
/** An edit writes the text and the title, nothing else of a work. */
const OTHER_PART =
  /标签|状态|封面|描述|摘要|简介|项目|分组|系列|提醒|闹钟|记忆|tags?\b|status|cover|description|summary|project|reminder/u;
const TYPED_OTHER_PART =
  /标签|状态|封面|摘要|项目|分组|系列|提醒|闹钟|记忆|tags?\b|status|cover|summary|project|reminder/u;
const PLATFORM_WORD = /小红书|公众号|抖音|视频号|平台|xiaohongshu|wechat|douyin|channels/u;
const TEXT_PART =
  /标题|正文|全文|段|句|字|词|开头|结尾|中间|文章|[这那]篇|稿|title|text|paragraph|sentence|article|draft|intro|ending/u;
const TYPED_TEXT_PART =
  /标题|正文|描述|简介|全文|段|句|字|词|开头|结尾|中间|文章|[这那](?:篇|条|个)|稿|title|text|description|caption|paragraph|sentence|article|draft|intro|ending/u;

const HEAD =
  /^(?:好的?|嗯+|行|那么|那就?|对了?|算了|然后|接着|并且?|而且|顺便|另外|还有|最后|但是?|不过|请|麻烦|劳烦|拜托|你|您|先|也|就|都|直接|现在|立刻|马上|帮我|帮忙|帮|替我|给我|我想要?(?:让|请)?你|我要你?|我希望你?|希望你?|能不能|能否|可不可以|可以|用.{1,6}?(?=写|起草|改写|翻译)|and|but|then|also|just|now|please|could you|can you|would you|will you|i want you to|i'd like you to|let's)[\s,，]*/u;
const POLITE =
  /^(?:请|麻烦|劳烦|拜托|帮|替我|给我|能不能|能否|可不可以|可以|please|could you|can you|would you|will you)/u;
const POLITE_TAIL = /(?:好吗|好么|行吗|可以吗|好不好|行不行|吧|谢谢你?|thanks|thank you)$/u;
const NOT =
  /^(?:千万)?(?:不要|不用|不必|不准|不许|不需要|无需|别(?!的|人|名)|勿|禁止|先不|暂时不|暂不|don't|do not|never|no need to)/u;
const NOT_BEFORE_VERB =
  /(?:不要|不用|不必|不准|先不|暂时不|暂不|不|(?<![特分类个级区性告识])别|勿|没)(?:再|想)?$/u;
/** A wish said as a double negative. */
const DONT_MISS =
  /(?:不要|别|不能|don't|do not)\s*(?:让我)?\s*(?:忘了?记?|错过|漏了?|forget(?: to)?|miss)/gu;
const ASKING =
  /如何|怎么|怎样|什么|(?<!为)啥|哪|谁|多少|几(?![句段行点张个篇条天周次]|个字|小时|分钟)|为啥|有没有|好不好|行不行|是不是|是否|该不该|要不要|应不应该|会不会|需不需要|比较好|合不合适|\b(?:how|why|what|which|who|should|whether)\b/u;
const IF = /^(?:要是|如果|假如|假设|若是|倘若|比如|万一|\bif\b|suppose|say\b|what if)/u;
const ASKED = /[?？]\s*$|[吗呢么][。.!！\s]*$/u;
/** Tells of something instead of asking for it. */
const TELLS =
  /觉得|打算|效果|不错|以前|之前|之后会|会更|会很|会不会|已经|手法|的是|是因为|得很|得不|得真/u;
/** Whoever acts here is not the Bot. */
const SUBJECT =
  /我|咱|(?<!其)他|她|它们|谁|大家|有人|别人|编辑|昨天|上次|之前|刚才|已经|被|应该|是不是|为什么|改天|写的|改的|\bi\b|\bwe\b|\bhe\b|\bshe\b|\bthey\b/u;
/** What follows the verb when the thing to change is said first: 「標題改成…」. */
const COMPLEMENT =
  /^(?:成|为|到|得|掉|短|长|好|简|口语|正式|活泼|全|齐|上|进|回|起来|一下|一点|一些|点|些|个|[\d半几两一二三四五六七八九十]+(?:个|分|小|天|周|点|句|段|半|倍|次)|[句段]|「|:|：|to\b|$)/u;
const ORGANIZE_COMPLEMENT =
  /^(?:待发布|已发布|待审|审[核阅]|草稿|.{0,6}封面|原(?:来|状|样)|回(?:来|去)|进(?:去|来)|了)/u;
/** 「那篇複製一份」, 「拆成兩集」: what there will be more of. */
const COPIES = /^[一两二三四五六七八九十\d]+(?:份|篇|集|条)/u;
const DEGREE =
  /^(?:再|更|稍微|稍|还要|整体|全文)*.{1,8}(?:一点|一些|点儿?|些)(?:就好|就行|即可|吧)?$|^(?:shorter|longer|simpler|more \w+)$/u;
const LOOK_ONLY =
  /只(?:分析|讨论|建议|给建议|是问|想问|是想问|告诉我|看看)|先(?:讨论|聊聊|看看)就好|不用动手|\bread[- ]only\b/u;
/** 「先別改」 leaves everything; 「不要改原稿」 the text, 「不要動標題」 only the title. */
const KEEP =
  /^(?:千万)?(?:不要|不用|不准|不许|先不要?|先别|暂时不要?|别|勿|do not|don't)\s*(?:再)?(?:做任何|对它|对原稿)?(?:修改|更改|改动|改|动手|动|写入|变更|编辑|做|碰|edit|change|touch|do)(?:到|了|任何)?\s*(?<what>它|这篇|那篇|这个|原稿|原文|正文|内容|稿子|文章|我的稿子?|it|this|the (?:text|article|draft))?(?:东西|修改|改动|anything(?: else)?)?$/u;

const end = (text: string): string => text.replace(/[\s，,。.；;！!？?]+$/u, '').trim();
/** 「插座那篇先別改啊」: what it is about comes first, and a particle last. */
const bareNo = (text: string): string =>
  end(text)
    .replace(/[啊呀哦喔噢哈]$/u, '')
    .replace(/^.{0,12}?(?:[这那]一?篇|稿子|文章|正文|原稿)(?=先|千万|不|别|勿)/u, '');

function headless(text: string): { rest: string; polite: boolean } {
  let rest = text.trim();
  let polite = false;
  for (;;) {
    const next = rest.replace(HEAD, '');
    // 「加…」 after 「再」 and the like is left to the patterns.
    if (next === rest || next === '') return { rest, polite };
    if (POLITE.test(rest)) polite = true;
    rest = next;
  }
}

/** They want to see it, or nothing stored, before it is done: that is for a card. */
const FIRST =
  /(?:给|让|等|经|问)(?:过)?我(?:先|再)?(?:看|瞧|过目|审|确认|同意|点头|过一)|先(?:给我|让我|问我|确认)|\b(?:show|ask|let) me\b|\bbefore (?:you |saving|changing|writing)|(?:不要|别|不用|先不|不必|不准|don't|do not|without)\s*(?:再|急着|直接|现在|马上|先)*\s*(?:写进|写入|写到|存|保存|套用|应用|提交|执行|sav|apply|writ|commit)/u;
const NOT_FIRST =
  /(?:不用|不必|不要|无需|别|no need to|don't)(?:再|先)*(?:给|让|等|问|show|ask)(?:过)?(?:我|me)(?:看|确认)?/gu;
/** 「朋友說，…」: what follows is what somebody else wants. */
const REPORTS =
  /(?:说|讲|建议|要求|提议|写道|回复|\bsays?|\bsaid|\bsuggests?|\btold (?:me|you))(?:了|过|的是)?$/u;
const MYSELF = /(?<![跟对和给向告诉])我(?:想|要|是|再|来|就)*(?:说|讲|建议|要求)(?:了|过|的是)?$/u;
const MYSELF_FIRST = /^我(?:是|想|就是|再)?(?:说|讲|希望|要求)/u;
/** In front of 「把…」: only what it is about. Anybody else there is the one who wants it. */
const ABOUT_IT = /(?:[这那]一?[篇个条件]|》|」|里面?|中|开头|结尾|正文|标题|段)$/u;

/** A clause that begins with what is done: 「刪掉《甲》的第二段」. */
export const isVerb = (text: string): boolean =>
  new RegExp(`^(?:${VERB.edit}|${VERB.fill})[掉短长好]?(?:一下|一点)?$`, 'u').test(text);

/** The message without what is not to be done: what the rest is about. */
export const wanted = (words: string): string =>
  clausesOf(words)
    .filter((c) => !/不要(?!了)|别|不用|不必|不准|先不|don't|do not/u.test(fold(c)))
    .join('');

/** Whether one clause orders this kind of change. `words`: the whole message. */
function orders(
  clause: string,
  kind: Order,
  words: string,
  any = false,
  typedWork = false,
): boolean {
  const read = fold(told(clause)).replace(DONT_MISS, '');
  const start = headless(read);
  let { polite } = start;
  let text = end(start.rest);
  if (IF.test(text)) return false;
  if (POLITE_TAIL.test(text)) {
    polite = true;
    text = end(text.replace(POLITE_TAIL, ''));
  }
  if (ASKED.test(read) && !polite) return false;
  text = text.replace(/[吗么]$/u, '');
  const about = ABOUT[kind];
  if (about && !about.test(kind === 'fill' ? fold(unquoted(words)) : text)) return false;
  const typedOwnDesc = typedWork && !PLATFORM_WORD.test(fold(unquoted(words)));
  const otherPartPattern = typedOwnDesc ? TYPED_OTHER_PART : OTHER_PART;
  const textPartPattern = typedOwnDesc ? TYPED_TEXT_PART : TEXT_PART;
  if (kind === 'edit' && !any && otherPartPattern.test(text) && !textPartPattern.test(text))
    return false;
  if (kind !== 'stop' && NOT.test(text)) return false;
  // 「把回收站裡的那篇刪掉」 is about a whole work: emptying its text is not that.
  if (
    kind === 'edit' &&
    /回收站|永久|(?:[这那]一?篇|文章|作品|稿子)(?:都|也|给我|直接|彻底)*(?:删|去)(?:掉|了|除)*$/u.test(
      text,
    )
  )
    return false;
  // 「寫一篇怎麼煮咖啡的文章」: what it is about may ask, 「有哪幾篇」 not.
  const topic =
    kind === 'create' && /[一两几\d]?[篇段个份]/u.test(text) && !/哪[几些一]/u.test(text);
  const fine = (rest: string): boolean =>
    !/^[了过的着]/u.test(rest) && !TELLS.test(rest) && (topic || !ASKING.test(rest));

  const verb = VERB[kind];
  const taken = /^(?:再|也|都)*(?:把|将|给|对|为(?!什么|啥|何))(.+)$/u.exec(text)?.[1];
  if (taken !== undefined) {
    // What is between 把 and the verb is what it is done to, whatever it says.
    const found = [...taken.matchAll(new RegExp(verb, 'gu'))].findLast((m) => m.index > 0);
    if (found === undefined) return false;
    const rest = taken.slice(found.index + found[0].length);
    // 「把那段刪了」 asks for it; 「刪了之後…」 tells of it.
    return !NOT_BEFORE_VERB.test(taken.slice(0, found.index)) && (rest === '了' || fine(rest));
  }
  const first = new RegExp(
    `^(?:重新|再|稍微|适当|全部|整体|一起|继续|持续)*(?:${verb})(?<rest>.*)$`,
    'u',
  ).exec(text);
  if (first) return fine(first.groups?.['rest'] ?? '');
  if (kind === 'edit' && DEGREE.test(text) && !ASKING.test(text) && !SUBJECT.test(text))
    return !TELLS.test(text);
  if (
    kind === 'reminder' &&
    /^(?:早上|上午|中午|下午|晚上|凌晨|每天|每周.|明天|后天)*[\d一二两三四五六七八九十]+(?:[:：点]|am|pm)/u.test(
      text,
    )
  )
    return fine(text);
  // The thing first: 「第二段刪掉」, 「標題改成…」, 「明天九點檢查…」.
  const later = new RegExp(
    `^(?<thing>.{1,24}?)(?:再|也|都|全部|重新|稍微|直接)*(?<verb>${verb})(?<rest>.*)$`,
    'u',
  ).exec(text);
  const { thing = '', rest = '' } = later?.groups ?? {};
  const taking = thing.search(/把|将|让|叫/u);
  const ahead = thing.slice(0, taking);
  if (taking >= 0 && !ABOUT_IT.test(ahead) && !MYSELF.test(ahead)) return false;
  if (/说|讲|建议|觉得|认为|希望|要求|要[我你]/u.test(thing.replace(MYSELF_FIRST, '')))
    return false;
  if (later === null || SUBJECT.test(thing) || ASKING.test(thing) || NOT_BEFORE_VERB.test(thing))
    return false;
  return (
    fine(rest) &&
    (kind === 'watch' ||
      kind === 'stop' ||
      COMPLEMENT.test(rest) ||
      ((kind === 'organize' || kind === 'fill') && ORGANIZE_COMPLEMENT.test(rest)) ||
      (kind === 'create' && COPIES.test(rest)))
  );
}

/** Throws unless `quote` is there, in the author's own words: else the model made it up. */
export function requireQuote(quote: string, words: string): void {
  const refuse = (why: string): never => {
    throw new ToolError(`${why}沒有執行。作者沒有要求就不要改；先回答問題，需要時問作者要不要做。`);
  };
  const wanted = bare(quote);
  // Two letters that happen to be there prove nothing, unless they are all that was said.
  if (
    wanted === '' ||
    !bare(words).includes(wanted) ||
    (wanted.length < 3 && !clausesOf(words).some((c) => bare(c) === wanted))
  )
    refuse('author_words 要照抄作者這次訊息裡提出要求的那一句，現在填的不在裡面，');
  const asked = bare(unquoted(quote));
  if (asked === '' || !bare(unquoted(words)).includes(asked))
    refuse('那是作者引用的文字，不是要求，');
}

/** 「羊湯寫錯了，是二十四塊不是二十二」: says what is wrong and what it should be. */
const MISTAKE = /(?<![说讲记听看])错了?|有误|\b(?:typo|wrong)\b/u;
const CORRECTION = /^(?:应该)?是.+不是.+|^不是.+(?:而是|，?是).+|^应该(?:是|写|叫).+/u;
const corrects = (clause: string, read: readonly string[]): boolean =>
  CORRECTION.test(end(clause)) && !ASKED.test(clause) && read.some((c) => MISTAKE.test(c));

/** What an order is about when that is neither the text nor the title: 「把標籤去掉」. */
export function otherPart(words: string, typedWork = false): string | null {
  const parts = clausesOf(words);
  const typedOwnDesc = typedWork && !PLATFORM_WORD.test(fold(unquoted(words)));
  const otherPartPattern = typedOwnDesc ? TYPED_OTHER_PART : OTHER_PART;
  const textPartPattern = typedOwnDesc ? TYPED_TEXT_PART : TEXT_PART;
  const about = parts.flatMap((c) => {
    const read = fold(unquoted(c));
    const part = otherPartPattern.exec(read)?.[0];
    return part !== undefined && !textPartPattern.test(read) && orders(c, 'edit', words, true)
      ? [part]
      : [];
  });
  return about[0] ?? null;
}

/** 「用第二個」: what the last reply listed under that number. */
export function chosen(words: string, reply: string): string | null {
  const nth =
    /^(?:那|就|那就)?(?:用|选|要|换成|改成)?第([一二三四五六七八九]|\d)个(?:吧|好了|就好)?$/u.exec(
      bare(words),
    )?.[1];
  if (nth === undefined) return null;
  const n = '一二三四五六七八九'.indexOf(nth) + 1 || Number(nth);
  const line = new RegExp(`^\\s*(?:\\*\\*)?${String(n)}[.、)）:：]\\s*(.+)$`, 'mu').exec(
    reply,
  )?.[1];
  return line === undefined ? null : bare(line);
}

/**
 * Reads the whole message; `clauses` are the orders for this kind of change.
 * `before`: what the author said last, for 「先給這篇補上」 to go on with.
 */
export function asked(
  words: string,
  kind: Order,
  before = '',
  typedWork = false,
): { asked: Asked; clauses: string[] } {
  const parts = clausesOf(words);
  const read = parts.map((c) => fold(told(c)));
  // 「要是把第二段刪掉，讀起來會不會更順」: the question makes it a thought.
  const thought = read.findIndex(
    (c, i) =>
      IF.test(headless(c).rest) && read.slice(i + 1).some((x) => ASKED.test(x) || ASKING.test(x)),
  );
  // Up to the end of the sentence.
  const reported = read.map((_, i) => {
    const from = read.slice(0, i).findLastIndex((c) => /[。.！!？?；;\n]\s*$/u.test(c)) + 1;
    return read.slice(from, i).some((c) => REPORTS.test(end(c)) && !MYSELF.test(end(c)));
  });
  const clear = parts.map(
    (c, i) =>
      (thought < 0 || i < thought) &&
      reported[i] !== true &&
      (orders(c, kind, `${before}\n${words}`, false, typedWork) ||
        (kind === 'edit' && corrects(read[i] ?? '', read))),
  );
  const left = read.findLastIndex((c) => {
    if (LOOK_ONLY.test(c)) return true;
    const keep = KEEP.exec(bareNo(headless(c).rest));
    return keep !== null && (kind === 'edit' || keep.groups?.['what'] === undefined);
  });
  const last = clear.lastIndexOf(true);
  // What was said last counts: 「改短。算了，不要改了」.
  if (kind !== 'stop' && left > last) return { asked: 'no', clauses: [] };
  // 「不用給我看，直接改」 asks for the opposite.
  const first = read.some((c) => FIRST.test(c.replace(NOT_FIRST, '')));
  if (last >= 0 && first && kind !== 'stop' && kind !== 'watch')
    return { asked: 'unsure', clauses: [] };
  const question = (c: string): boolean =>
    (ASKED.test(c) || ASKING.test(c)) && !headless(c).polite && !POLITE_TAIL.test(end(c));
  const verb = new RegExp(VERB[kind], 'u');
  // Next to something that may well be an order, a question is not all they said.
  const asks =
    read.some(question) &&
    !read.some(
      (c) =>
        !question(c) &&
        verb.test(c) &&
        !IF.test(headless(c).rest) &&
        !SUBJECT.test(c) &&
        !TELLS.test(c),
    );
  return {
    asked: last >= 0 ? 'clear' : asks ? 'asks' : 'unsure',
    clauses: parts.filter((_, i) => clear[i] === true),
  };
}

const TIME =
  /(?:\d{1,2}|[零一二两三四五六七八九十]+)\s*(?:点|[:：]\d{2}|am\b|pm\b)|(?:小时|分钟|分)(?:后|之后|以后)|\bin (?:\d+|an?|half an) (?:hour|minute)/gu;
const times = (text: string): number => [...fold(text).matchAll(TIME)].length;
const RELATIVE = /(?:小时|分钟|分)(?:后|之后|以后)|\bin (?:\d+|an?|half an) (?:hour|minute)/u;
const DAY =
  /(大后|后|明|今)(?:天|日|早|晚)|每|天天|(?:周|星期|礼拜)[一二三四五六日天\d]|\d+\s*[月号日]|\b(?:today|tomorrow|tonight|every|daily|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/u;

/**
 * 「明天早上8點…，晚上9點…」: the second is tomorrow too. Empty where the day
 * carried over is not a plain one, and then the model's own reading stands.
 */
function dated(part: string, before: readonly string[]): string {
  if (part === '' || DAY.test(fold(part)) || RELATIVE.test(fold(part))) return part;
  const day = before.map((c) => DAY.exec(fold(c))).findLast((m) => m !== null);
  if (day === undefined) return part;
  if (day[1] !== undefined) return `${day[1]}天${part}`;
  return /^to/u.test(day[0]) ? `${day[0].replace('tonight', 'today')} ${part}` : '';
}

/**
 * The words that say when one reminder rings. Two in a message each have their
 * own time, so this is the clause the model quoted, all of it. When the quote
 * has several times in it, the part about `title`; empty when that is not
 * clear either, and then the model's own reading stands.
 */
export function timeWords(title: string, quote: string, words: string): string {
  const wanted = bare(quote);
  const all = clausesOf(words);
  const own = all.filter((c) => {
    const clause = bare(c);
    return wanted.includes(clause) || (wanted.length >= 2 && clause.includes(wanted));
  });
  if (own.length === 0) return times(quote) > 1 ? '' : quote;
  const whole = own.join('');
  const earlier = (c: string | undefined): string[] =>
    c === undefined ? [] : all.slice(0, all.indexOf(c));
  if (times(whole) === 0) return whole;
  if (times(whole) === 1) return dated(whole, earlier(own[0]));
  const at = own.findIndex((c) => bare(c).includes(bare(title)));
  const about = own[at];
  if (about === undefined) return '';
  // 「明早八點，提醒我發文」: the time can be in the clause before.
  const before = own[at - 1];
  const part = times(about) === 0 && before !== undefined ? before + about : about;
  return times(part) === 1 ? dated(part, earlier(part === about ? about : before)) : '';
}

/** 「不要提醒我」, 「不用記」: for what is proposed anyway and only has to be let go. */
export function declined(words: string, about: RegExp): boolean {
  const said = clausesOf(words)
    .map((c) => fold(unquoted(c)).replace(DONT_MISS, ''))
    .findLast((c) => about.test(c));
  return said !== undefined && NOT.test(headless(said).rest);
}

/** 「不要動標題」 */
export const keepsTitle = (words: string): boolean =>
  /(?:不要|别|不用|不准|先不)(?:再)?(?:改动|改|动|换|碰)(?:到)?.{0,4}标题|标题(?:就|先|都|请)*(?:不要|别|不用|不)(?:改动|改|动|换|碰)|(?:don't|do not) (?:change|touch|edit) the title/u.test(
    fold(unquoted(words)),
  );
