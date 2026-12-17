import { convertMarkdown } from '../works/text-script.js';

/**
 * Whether a message asks for something to be changed, told from its words: the
 * model gets no tool to write with unless it does. `question` asks or talks;
 * `unclear` is neither (background, a slip of the keyboard): it gets an answer,
 * or a question back, never a rewrite.
 */
export type Intent = 'change' | 'question' | 'unclear';

/** Ways to say what to do to a text. Simplified: the message is converted first. */
const VERB =
  /改(?!天|日|革|良|变了)|写(?!作|实|照|真)|缩(?:短|写|减|小|成|到|一)|扩(?:写|充|展|成|到)|删|去掉|去除|移除|拿掉|砍|剔除|加(?:上|入|个|一|几|点|进|粗|段|些|标|小|强|长|表情)|补(?:上|充|齐|全|写|个|一|几|完|细)|填|换(?!句话|言之)|替换|翻译|译[成为]|润色|精简|简化|调整|优化|起草|生成|合并|拆[分成开]|分[成段]|排版|整理|续写|接着写|浓缩|压缩|突出|强调|纠正|订正|修(?:改|正|饰|一下|订)|变[成得]|[弄搞][成得短长]|套用|设[为成]/gu;
/** 把第一段……, 用第二個, 標題就叫…… */
const HANDLES =
  /(?:把|将(?!来|近|要))[^。]{1,60}(?:成|为|到|掉|短|长|去|上|下|删|改|一点|些)|(?:用|选|要|换|就)(?:第\s*[一二两三四五六七八九十\d]|上面|刚才|这个|那个|你[说写给]的)|(?:标题|题目|名字|描述|摘要)就?(?:叫|用|写)/u;
/** 「短一點」「更口語」「別太正式」: how it should be. */
const DEGREE =
  /^(?!我|你|他|她|它|这|那|有|是)[^，,]{0,10}[短长少多细快慢语式松快趣力练洁晰然白确切近暖酷稳重][^，,]{0,2}(?:一点|一些|点儿?|些)$|^(?:再|更)(?!何况|不用说|重要)[^，,]{1,10}$|^(?:不要|别)(?:太|那么|这么|用|出现|超过|提)/u;
const WH = /怎么|怎样|咋|如何|为什么|为何|干嘛|什么|哪|谁|多少|几(?=[个篇段点种处字])/u;
/** Asks for an opinion, whatever comes after. */
const WHETHER =
  /要不要|需不需要|该不该|应不应该|应该|是不是|是否|有没有|会不会|够不够|值不值|需要[^，,]*[吗么]|会[^，,]*[吗么]/u;
const POLITE =
  /能不能|可不可以|可以|可否|能否|能(?!力|够不)|方便|麻烦|请(?!问|教)|帮我|帮忙|给我|替我|劳驾/u;
const TAG = /[，,]?\s*(?:好吗|行吗|可以吗|好不好|行不行|可不可以|成吗|好么|行么)\s*[？?]?$/u;
const ASKS = /[？?]$|[吗呢么]$/u;
/** Told as what happened, not asked for. */
const HAPPENED =
  /^(?:但是?|可是?|不过|因为|所以|其实|然后)?(?:我们?|他们?|她们?|它|你们?|刚才|刚刚|之前|上次|以前|昨[天晚]|今[天早]|当时|作者|老板|客户|读者)(?![^，,]{0,6}(?:想|要|希望|需要|觉得))/u;
/** 不要改, 別刪: what the verb after it is not wanted. */
const NOT = /(?:不要|不用|不必|不许|(?<!能)不能|无需|不需要|没有?|别|勿|先不)[^，,]{0,4}$/u;
const HANDS_OFF =
  /(?:不要|先?别|不用|不必|先不要?)(?:直接|急着|再|帮我)?(?:改|动|写入|修改|改动|改写)(?:正文|原文|原稿|文章|内容|它|了)?(?=$|[，,。！!；;\s])|只(?:要)?(?:回答|讨论|告诉我|给(?:我)?(?:意见|建议))|\b(?:don['’]?t|do not) (?:change|edit|touch|rewrite) (?:it|anything|the text)\b|\bjust (?:tell me|answer)\b/iu;
const UNDO = /撤[销回]|还原|改回|恢复(?:成|到|原|上|刚|之前)|\b(?:undo|revert)\b/iu;
const YES =
  /^(?:好(?:的|啊|呀|吧)?|可以|行|嗯+|对|是的?|要|没问题|就这样|就这么|按你|照你|开始吧?|第\s*[一二两三四五六七八九十\d]+\s*[个种版条点项]|选?[一二三四五\d]|yes|yeah|yep|ok(?:ay)?|sure|go ahead|do it|please do)(?![^，,。！!]{6,})/iu;
const THANKS = /谢|不用|不必|算了|先这样|知道了|明白|\b(?:thanks|thank you|no|never ?mind)\b/iu;

const EN_VERB =
  '(?:re)?(?:write|word|phrase)|shorten|change|edit|fix|remove|delete|drop|cut|trim|add|insert|translate|polish|fill|replace|expand|lengthen|turn|use|set|simplify|tighten|merge|split|move|generate|draft|improve|correct|condense|summari[sz]e|tone|make|give (?:it|this)|keep|cut';
const EN_ASKS_FOR = new RegExp(
  `^(?:(?:please|also|then|now|and|but|just|so|ok(?:ay)?|hey|hi|let['’]?s|kindly|go ahead and|i(?:['’]d| would) like(?: you)? to|i want(?: you)? to|i need(?: you)? to|you (?:should|can)|(?:can|could|would|will) (?:you|we)(?: please)?|maybe)\\s*,?\\s+)*(?:${EN_VERB})\\b`,
  'iu',
);
const EN_STATE =
  /\b(?:should|must|needs? to|has to|(?:can|could) (?:this|it|that|the [\w\s]{1,30})) be\b|^(?:a (?:bit|little) |much |even )?(?:shorter|longer|simpler|clearer|warmer|lighter|punchier|friendlier|(?:more|less) \w+)\b/iu;
const EN_WH =
  /^(?:so |and |but |ok(?:ay)?,? )?(?:who|whom|whose|what|why|how|when|where|which|is|are|was|were|do|does|did|should|shall|has|have|am)\b/iu;
const EN_TELL = /\b(?:tell|explain|show|know|think|say|see)\b/iu;

const sentencesOf = (text: string): string[] =>
  text
    .match(/[^。！!；;？?\n]+[？?]?/gu)
    ?.map((s) => s.trim())
    .filter((s) => s !== '') ?? [];
const clausesOf = (sentence: string): string[] =>
  sentence
    .split(/[，,、]/u)
    .map((c) => c.trim())
    .filter((c) => c !== '');

/** A change verb that is meant as one: not 「寫給誰」, 「改了什麼」, 「不要刪」. */
function verbAt(clause: string): number {
  for (const m of clause.matchAll(VERB)) {
    const after = clause.slice(m.index + m[0].length);
    if (NOT.test(clause.slice(0, m.index))) continue;
    if (/^(?:给(?!我)|的|过|作|法|建议|意见|方案)/u.test(after)) continue;
    if (/^了/u.test(after) && !(HANDLES.test(clause) && !HAPPENED.test(clause))) continue;
    if (/^得/u.test(after) && !/(?:一点|一些|点|些|更.+)[？?吗]*$/u.test(after)) continue;
    return m.index;
  }
  return -1;
}

function chinese(sentence: string): boolean {
  const tagged = sentence.replace(TAG, '');
  const question = tagged === sentence && (ASKS.test(sentence) || WHETHER.test(sentence));
  if (tagged !== sentence && /[这那]样[写改]?|这么[写改]/u.test(tagged)) return false;
  if (!question) {
    return clausesOf(tagged).some((c) => {
      if (HAPPENED.test(c)) return false;
      const at = verbAt(c);
      // 「該怎麼改」 without its question mark.
      if (at >= 0) return !WH.test(c.slice(0, at)) || HANDLES.test(c);
      return HANDLES.test(c) || DEGREE.test(c);
    });
  }
  if (WHETHER.test(sentence)) return false;
  // A request in the form of a question: 「能不能幫我縮短一點？」
  return clausesOf(sentence.replace(/[？?]$/u, '')).some((c, i, all) => {
    const at = verbAt(c);
    if (at < 0) return false;
    const before = [...all.slice(0, i), c.slice(0, at)].join('，');
    const after = c.slice(at);
    if (WH.test(before) || !POLITE.test(before) || HAPPENED.test(c.replace(/^你们?/u, ''))) {
      return false;
    }
    const wh = WH.exec(after);
    // 「可以換成什麼？」 asks; 「改成什麼都不懂的人也能看懂，行嗎？」 does not.
    return wh === null || after.length - wh.index > 8;
  });
}

function english(sentence: string): boolean {
  if (EN_WH.test(sentence)) return false;
  const question = sentence.endsWith('?');
  return sentence
    .split(/,|\band then\b|\bbut\b/iu)
    .map((c) => c.trim().replace(/\?$/u, ''))
    .some((c) => {
      const asked = EN_ASKS_FOR.exec(c);
      if (asked !== null) return !question || !EN_TELL.test(asked[0]);
      return EN_STATE.test(c);
    });
}

export interface Around {
  /** What the assistant said last, when the author may be answering it. */
  last?: string | undefined;
  /** The author picked out the part this is about. */
  picked?: boolean;
}

export function intentOf(message: string, { last, picked = false }: Around = {}): Intent {
  const text = convertMarkdown(message, 'zh-Hans').trim();
  if (UNDO.test(text) && text.length <= 24) return 'question';
  const han = /\p{Script=Han}/u.test(text);
  // 「圖片不要動，其他縮短」 still asks for the rest.
  const sentences = sentencesOf(text.replace(HANDS_OFF, ''));
  if (sentences.some((s) => (/\p{Script=Han}/u.test(s) ? chinese(s) : english(s)))) {
    return 'change';
  }
  const asks = sentences.some((s) =>
    /\p{Script=Han}/u.test(s)
      ? ASKS.test(s) || WHETHER.test(s) || WH.test(s)
      : s.endsWith('?') || EN_WH.test(s),
  );
  if (asks || HANDS_OFF.test(text)) return 'question';
  // 「好，改吧」 or 「第二個」 to what the assistant offered.
  if (
    last !== undefined &&
    YES.test(text) &&
    !THANKS.test(text) &&
    /[？?]|要我|我来|我可以|告诉我|随时|want me|let me know|\bI can\b|shall I/iu.test(
      convertMarkdown(last, 'zh-Hans'),
    )
  ) {
    return 'change';
  }
  // 「口語」 on a selection says how it should be.
  if (picked && text.length <= (han ? 6 : 16) && !/[我了]|你好|谢/u.test(text)) return 'change';
  return 'unclear';
}
