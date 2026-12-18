import {
  charCount,
  type MemoryForbidClass,
  type MemoryItem,
  type MemoryRule,
  type MemoryRuleField,
  type MemoryScope,
  type MemoryUnmet,
  type Platform,
} from '@qiu-creator/contracts';
import { foldForSearch } from '@qiu-creator/domain/search';
import { prose } from '../ai/language.js';

/**
 * Pure rule parser, conflict resolver and output checker for author memories
 * (memory architecture v3, Section 8). Conservative by design: only whole
 * clauses whose meaning is unambiguous become programmatic rules; everything
 * else is left to the model in `<作者記憶>`.
 */

const fold = foldForSearch;

const NARROW_FIRST: readonly MemoryScope[] = ['session', 'work', 'project', 'personal'];

export interface RuleMeta {
  alias?: string;
  scope?: MemoryScope;
  valid_from?: string;
  basis?: MemoryItem['basis'];
}

export interface RuleAsk {
  entry?: 'draft' | 'continue' | 'rewrite' | 'suggest' | 'fill' | 'conversation';
  platform?: Platform | null;
  field: MemoryRuleField;
  /** Current-turn instructions / user message / wish. */
  requestText?: string;
  /** Explicit numeric target length given on this turn (e.g. `target_chars`). */
  targetChars?: number;
}

export interface CheckRulesOptions {
  platform?: Platform | null;
  field?: MemoryRuleField | null;
  /** Original text before a rewrite: pre-existing forbidden terms/classes are exempted unless increased. */
  beforeText?: string;
}

export interface MemoryViolation {
  alias: string;
  rule: MemoryRule;
  /** Detailed prompt feedback for LLM retries (includes actual numbers; never persisted in result). */
  feedback: string;
  /** Short canonical summary safe to persist in `memory_unmet` (never contains raw memory text). */
  unmet: MemoryUnmet;
}

const SOFTENING =
  /尽量|儘量|最好|大概|可以|有时|除非|但是|如果|通常|大约|左右|上下|差不多|或许|也许|建议|\b(?:try\s+to|prefer(?:ably)?|usually|maybe|perhaps|sometimes|unless|except|if|roughly|around|about|approximately|ideally)\b/iu;

const QUOTE_PAIRS: readonly (readonly [string, string])[] = [
  ['「', '」'],
  ['『', '』'],
  ['“', '”'],
  ['"', '"'],
];

/** Split by `；`, `;`, `。` and newlines, keeping `;` / `。` inside quotes intact. */
function splitClauses(content: string): string[] {
  const out: string[] = [];
  let current = '';
  let closing: string | null = null;
  for (const ch of content) {
    if (ch === '\r' || ch === '\n') {
      if (current.trim() !== '') out.push(current.trim());
      current = '';
      closing = null;
      continue;
    }
    if (closing !== null) {
      current += ch;
      if (ch === closing) closing = null;
      continue;
    }
    const pair = QUOTE_PAIRS.find(([open]) => open === ch);
    if (pair !== undefined) {
      closing = pair[1];
      current += ch;
      continue;
    }
    if (ch === '；' || ch === ';' || ch === '。') {
      if (current.trim() !== '') out.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim() !== '') out.push(current.trim());
  return out;
}

interface QuotedSpan {
  value: string;
  raw: string;
}

const QUOTE_PLACEHOLDER = '\uE000';

/** Extract quoted literals (`「…」`, `『…』`, `“…”`, `"…"`), preserving their original characters. */
function extractQuotes(text: string): { quotes: QuotedSpan[]; rest: string; unclosed: boolean } {
  const quotes: QuotedSpan[] = [];
  let rest = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? '';
    const pair = QUOTE_PAIRS.find(([open]) => open === ch);
    if (pair === undefined) {
      rest += ch;
      i += 1;
      continue;
    }
    const end = text.indexOf(pair[1], i + 1);
    if (end < 0) return { quotes: [], rest: text, unclosed: true };
    const value = text.slice(i + 1, end);
    quotes.push({ value, raw: text.slice(i, end + 1) });
    rest += ` ${QUOTE_PLACEHOLDER} `;
    i = end + 1;
  }
  return { quotes, rest, unclosed: false };
}

const CJK_DIGITS: Readonly<Record<string, number>> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  兩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const CJK_UNITS: Readonly<Record<string, number>> = {
  十: 10,
  百: 100,
  千: 1000,
  万: 10_000,
  萬: 10_000,
};

function parsePositiveNumber(raw: string): number | null {
  const folded = fold(raw).trim();
  if (/^\d+$/u.test(folded)) {
    const n = Number(folded);
    return Number.isInteger(n) && n >= 1 && n <= 20_000 ? n : null;
  }
  if (!/^[零〇一二两兩三四五六七八九十百千万萬]+$/u.test(folded)) return null;
  let total = 0;
  let section = 0;
  let digit = 0;
  for (const ch of folded) {
    const d = CJK_DIGITS[ch];
    if (d !== undefined) {
      digit = d;
      continue;
    }
    const u = CJK_UNITS[ch];
    if (u === undefined) return null;
    if (u === 10_000) {
      section += digit === 0 && section === 0 ? 1 : digit;
      total += section * u;
      section = 0;
      digit = 0;
    } else {
      section += (digit === 0 ? 1 : digit) * u;
      digit = 0;
    }
  }
  const n = total + section + digit;
  return Number.isInteger(n) && n >= 1 && n <= 20_000 ? n : null;
}

function parsePlatformToken(raw: string | undefined): Platform | null {
  if (raw === undefined || raw.trim() === '') return null;
  const f = fold(raw).replace(/[\s_-]+/gu, '');
  if (f === '小红书' || f === 'xiaohongshu' || f === 'xhs') return 'xiaohongshu';
  if (f === '微信公众号' || f === '公众号' || f === 'wechatmp' || f === 'wechatofficialaccount') {
    return 'wechat_mp';
  }
  if (f === '抖音' || f === 'douyin') return 'douyin';
  if (f === '微信视频号' || f === '视频号' || f === 'wechatchannels') return 'wechat_channels';
  return null;
}

function parseFieldToken(raw: string | undefined): MemoryRuleField | null {
  if (raw === undefined || raw.trim() === '') return null;
  const f = fold(raw).trim();
  if (/^(?:短?标题|titles?)$/u.test(f)) return 'title';
  if (/^(?:作品描述|摘要|简介|描述|summar(?:y|ies)|descriptions?)$/u.test(f)) return 'summary';
  if (/^(?:标签|话题|tags?)$/u.test(f)) return 'tags';
  if (/^(?:正文|文章|全文|内文|草稿|内容|这篇|本篇|bod(?:y|ies)|articles?|posts?)$/u.test(f)) {
    return 'body';
  }
  return null;
}

const LEAD_PREFIX =
  '^(?:(?:以后|往后|每次|每篇|所有|全部|一律|请|记得|注意)[，,\\s]*)*(?:(?:这个项目|本项目)[的]?\\s*)?';
const PLATFORM_PAT =
  '(?<platform>小红书|微信公众号|公众号|抖音|微信视频号|视频号|xiaohongshu|xhs|wechat[ _-]?mp|wechat\\s+official\\s+account|douyin|wechat[ _-]?channels)';
const FIELD_PAT = '(?<field>短?标题|作品描述|摘要|简介|描述|标签|话题|正文|文章|全文|内文|草稿)';
const NUM_PAT = '(?<num>\\d+|[零〇一二两三四五六七八九十百千万]{1,8})';

const CN_ENDING_RE = new RegExp(
  `${LEAD_PREFIX}(?:(?:这篇|本篇)?(?:文章|正文|全文|草稿)(?:的)?\\s*(?:结尾|最后|末尾|收尾)|(?:文末|篇末|结尾))\\s*(?:都|一律|固定|统一|记得|要|必须)?\\s*(?:加上一句|加一句|写上一句|写一句|加上|写上|附上|放上|用)[：:\\s]*$`,
  'iu',
);

const EN_ENDING_RE =
  /^(?:always\s+)?end\s+(?:(?:every|each|all|the)\s+)?(?:article|post|draft|body)s?\s+with\s*$/iu;

function tryParseEnding(
  clause: string,
  base: { alias: string; scope: MemoryScope; date: string },
): MemoryRule | null {
  const { quotes, rest, unclosed } = extractQuotes(clause);
  if (unclosed || quotes.length !== 1) return null;
  const text = quotes[0]?.value ?? '';
  if (text.trim() === '' || charCount(text) > 200) return null;
  const head = fold(rest).replaceAll(QUOTE_PLACEHOLDER, '').trim().replace(/[.]+$/u, '').trim();
  if (!CN_ENDING_RE.test(head) && !EN_ENDING_RE.test(head)) return null;
  return { ...base, platform: null, field: 'body', kind: 'ending', text };
}

const CN_MAX_RE = new RegExp(
  `${LEAD_PREFIX}(?:(?:这篇|本篇)(?:的)?\\s*)?(?:${PLATFORM_PAT}(?:的|上)?\\s*)?${FIELD_PAT}(?:的)?(?:长度|字数|数量|个数)?\\s*(?:都|一律|全部|要|必须|须)?\\s*(?:(?<verb>不超过|不要超过|不得超过|不能超过|不可超过|不超|不多于|不要多于|最多|上限(?:是|为)?|控制在|限制在|限于)\\s*${NUM_PAT}\\s*(?<unit>个?字(?:元|符)?|个|条|项)(?:以内|以下)?|(?<inverb>在)?\\s*${NUM_PAT.replace('num', 'num2')}\\s*(?<unit2>个?字(?:元|符)?|个|条|项)\\s*(?<within>以内|以下))$`,
  'iu',
);

const CN_THIS_WORK_MAX_RE = new RegExp(
  `${LEAD_PREFIX}(?<field>这篇|本篇)(?:长度|字数)?\\s*(?:(?<verb>不超过|不要超过|不得超过|不能超过|不可超过|不超|最多|上限(?:是|为)?|控制在|限制在)\\s*${NUM_PAT}\\s*(?<unit>个?字(?:元|符)?)(?:以内|以下)?|${NUM_PAT.replace('num', 'num2')}\\s*(?<unit2>个?字(?:元|符)?)\\s*(?<within>以内|以下))$`,
  'iu',
);

const CN_MAX_TAGS_AFTER_RE = new RegExp(
  `${LEAD_PREFIX}(?:${PLATFORM_PAT}(?:的|上)?\\s*)?(?:最多|不超过|不要超过|不得超过|不能超过|上限(?:是|为)?)\\s*${NUM_PAT}\\s*(?:个|条|项)\\s*(?<field>标签|话题)$`,
  'iu',
);

const EN_MAX_RE = new RegExp(
  `^(?:keep\\s+)?(?:${PLATFORM_PAT}\\s+)?(?<field>titles?|summar(?:y|ies)|descriptions?|tags?|bod(?:y|ies)|articles?|posts?)(?:\\s+(?:length|count))?\\s*(?:must\\s+be\\s+|to\\s+|:)?\\s*(?:at\\s+most|no\\s+more\\s+than|max(?:imum)?(?:\\s+of)?|up\\s+to|within|under)\\s+(?<num>\\d+)(?:\\s+(?<unit>characters?|chars?|tags?))?\\.?$`,
  'iu',
);

const EN_MAX_TAGS_FIRST_RE = new RegExp(
  `^(?:at\\s+most|no\\s+more\\s+than|max(?:imum)?(?:\\s+of)?|up\\s+to)\\s+(?<num>\\d+)\\s+(?<field>tags?)(?:\\s+(?:on|for|in)\\s+${PLATFORM_PAT})?\\.?$`,
  'iu',
);

function tryParseMax(
  clause: string,
  base: { alias: string; scope: MemoryScope; date: string },
): MemoryRule | null {
  if (/[「」『』“”"']/u.test(clause)) return null;
  const f = fold(clause).trim();
  const match =
    CN_MAX_RE.exec(f) ??
    CN_THIS_WORK_MAX_RE.exec(f) ??
    CN_MAX_TAGS_AFTER_RE.exec(f) ??
    EN_MAX_RE.exec(f) ??
    EN_MAX_TAGS_FIRST_RE.exec(f);
  if (match?.groups === undefined) return null;
  const g = match.groups;
  const field = parseFieldToken(g['field']);
  const platform = g['platform'] === undefined ? null : parsePlatformToken(g['platform']);
  if (field === null || (g['platform'] !== undefined && platform === null)) return null;
  const rawNum = g['num'] ?? g['num2'] ?? '';
  const value = parsePositiveNumber(rawNum);
  if (value === null) return null;
  const unit = (g['unit'] ?? g['unit2'] ?? '').trim();
  if (field === 'tags') {
    if (unit !== '' && !/^(?:个|条|项|tags?)$/iu.test(unit)) return null;
  } else if (!/^(?:个?字(?:元|符)?|characters?|chars?)$/iu.test(unit)) {
    return null;
  }
  return { ...base, platform, field, kind: 'max', value };
}

const CLASS_PATTERNS: readonly { cls: MemoryForbidClass; re: RegExp }[] = [
  { cls: 'emoji', re: /(?:emojis?|表情符号|绘文字)/giu },
  {
    cls: 'exclamation',
    re: /(?:惊叹号|感叹号|叹号|exclamation(?:\s+(?:marks?|points?))?)/giu,
  },
  { cls: 'dash', re: /(?:破折号|em[ -]?dash(?:es)?)/giu },
  { cls: 'hashtag', re: /(?:井号标签|话题标签|井号|hashtags?)/giu },
];

const CN_FORBID_VERBS =
  '(?:不要|不得|不可|不能|不准|别|勿|禁止|禁用|不用|不使用|不写|不加|不放|不带|不出现)(?:使用|用|写|加|放|带|有|出现)?';

const CN_FORBID_A = new RegExp(
  `${LEAD_PREFIX}(?:(?:这篇|本篇)(?:的)?\\s*)?(?:${PLATFORM_PAT}(?:的|里|中|上)?\\s*)?(?:${FIELD_PAT}(?:的|里|中|内|上)?\\s*)?(?:一律|都|全部|千万|绝对)?\\s*${CN_FORBID_VERBS}\\s*(?<targets>.+)$`,
  'iu',
);

const CN_FORBID_B = new RegExp(
  `${LEAD_PREFIX}(?:一律|都|全部|千万|绝对)?\\s*(?:不要|不得|不可|不能|不准|别|勿|禁止)(?:在|于)\\s*(?:${PLATFORM_PAT}(?:的)?\\s*)?${FIELD_PAT}(?:里|中|内|上)?\\s*(?:使用|用|写|加|放|带|出现)\\s*(?<targets>.+)$`,
  'iu',
);

const EN_FORBID_A = new RegExp(
  `^(?:never|do\\s+not|don't)\\s+(?:use|include|add|write|put)\\s+(?<targets>.+?)(?:\\s+(?:in|on|for)\\s+(?:the\\s+)?(?:${PLATFORM_PAT}\\s+)?(?<field>titles?|summar(?:y|ies)|descriptions?|tags?|bod(?:y|ies)|articles?|posts?))?\\.?$`,
  'iu',
);

const EN_FORBID_B = new RegExp(
  `^no\\s+(?<targets>.+?)\\s+(?:in|on|for)\\s+(?:the\\s+)?(?:${PLATFORM_PAT}\\s+)?(?<field>titles?|summar(?:y|ies)|descriptions?|tags?|bod(?:y|ies)|articles?|posts?)\\.?$`,
  'iu',
);

function parseForbidTargets(
  rawTargets: string,
  quotes: readonly QuotedSpan[],
): { terms: string[]; classes: MemoryForbidClass[] } | null {
  if (quotes.length > 10) return null;
  const terms: string[] = [];
  for (const q of quotes) {
    const term = q.value.trim();
    if (term === '' || charCount(term) > 30) return null;
    if (!terms.some((t) => fold(t) === fold(term))) terms.push(term);
  }
  let left = fold(rawTargets);
  const classes: MemoryForbidClass[] = [];
  for (const { cls, re } of CLASS_PATTERNS) {
    if (re.test(left)) {
      classes.push(cls);
      left = left.replace(re, ' ');
    }
  }
  if (terms.length === 0 && classes.length === 0) return null;
  // Remove allowed connectors, quantifiers and trailing category nouns when quoted terms exist.
  left = left.replace(/\b(?:or|and|any|the)\b/giu, ' ').replace(/(?:任何|所有|全部)/gu, ' ');
  if (terms.length > 0) {
    left = left.replace(
      /(?:这类|这种|这些|等)?(?:词语|用词|字眼|说法|套话|词汇|符号|标点|词|字)\s*$/u,
      '',
    );
  }
  left = left.replace(/[、,，/和或与及跟\s.\uE000]+/gu, '');
  if (left !== '') return null;
  return { terms, classes };
}

function tryParseForbid(
  clause: string,
  base: { alias: string; scope: MemoryScope; date: string },
): MemoryRule | null {
  const { quotes, rest, unclosed } = extractQuotes(clause);
  if (unclosed) return null;
  // Also support ASCII single-quoted terms like `'synergy'` after stripping `don't`.
  let singleRest = rest;
  const allQuotes = [...quotes];
  if (/\bdon't\b/iu.test(singleRest)) {
    singleRest = singleRest.replace(/\bdon't\b/giu, 'do not');
  }
  for (const m of singleRest.matchAll(/'([^'\n]+)'/gu)) {
    allQuotes.push({ value: m[1] ?? '', raw: m[0] });
  }
  if (allQuotes.length > quotes.length) {
    singleRest = singleRest.replace(/'[^'\n]+'/gu, ` ${QUOTE_PLACEHOLDER} `);
  }
  const foldedRest = fold(singleRest).trim();
  const match =
    CN_FORBID_B.exec(foldedRest) ??
    CN_FORBID_A.exec(foldedRest) ??
    EN_FORBID_A.exec(foldedRest) ??
    EN_FORBID_B.exec(foldedRest);
  if (match?.groups === undefined) return null;
  const g = match.groups;
  const platform = g['platform'] === undefined ? null : parsePlatformToken(g['platform']);
  const field = g['field'] === undefined ? null : parseFieldToken(g['field']);
  if (g['platform'] !== undefined && platform === null) return null;
  if (g['field'] !== undefined && field === null) return null;
  const parsed = parseForbidTargets(g['targets'] ?? '', allQuotes);
  if (parsed === null) return null;
  return { ...base, platform, field, kind: 'forbid', ...parsed };
}

/**
 * Parse programmatic hard rules from a memory's plain-text content.
 * `basis === 'inferred'` and clauses containing softening/conditional words never yield rules.
 */
export function parseRules(content: string, meta: RuleMeta = {}): MemoryRule[] {
  if (meta.basis === 'inferred') return [];
  const base = {
    alias: meta.alias ?? '',
    scope: meta.scope ?? 'personal',
    date: (meta.valid_from ?? '').slice(0, 10),
  };
  const rules: MemoryRule[] = [];
  for (const clause of splitClauses(content)) {
    if (/[?？]/u.test(clause)) continue;
    const { rest, unclosed } = extractQuotes(clause);
    if (unclosed) continue;
    if (SOFTENING.test(fold(rest))) continue;
    const rule =
      tryParseEnding(clause, base) ?? tryParseMax(clause, base) ?? tryParseForbid(clause, base);
    if (rule !== null) rules.push(rule);
  }
  return rules;
}

const REQUEST_NEGATION =
  /不要|不得|不可|不能|不准|别|勿|禁止|禁用|不用|不使用|删掉|去掉|移除|\b(?:no|not|don't|do\s+not|never|without|remove|avoid)\b/iu;

function requestSpecifiesLength(requestText: string, field: MemoryRuleField): boolean {
  if (requestText.trim() === '') return false;
  const f = fold(requestText);
  if (/不限字数|字数不限|不用管字数|忽略字数/u.test(f)) return true;
  for (const clause of splitClauses(requestText)) {
    const cf = fold(clause);
    const hasLength =
      field === 'tags'
        ? /(?:\d+|[一二两三四五六七八九十百]+)\s*(?:个|条|项)?\s*(?:标签|话题|tags?)\b|(?:标签|话题)\s*(?:写|给|要|到|成|最多|至少|约|控制在)?\s*(?:\d+|[一二两三四五六七八九十百]+)\s*(?:个|条|项)/iu.test(
            cf,
          )
        : /(?:\d+|[一二两三四五六七八九十百千万]+)\s*(?:个)?\s*(?:字|字元|字符|characters?|chars?)/iu.test(
            cf,
          );
    if (!hasLength) continue;
    // If the clause explicitly names a different field, it does not override `field`.
    const mentionsTitle = /标题|titles?/iu.test(cf);
    const mentionsSummary = /摘要|简介|描述|summar|description/iu.test(cf);
    const mentionsTags = /标签|话题|tags?/iu.test(cf);
    const mentionsBody = /正文|文章|全文|草稿|body|article/iu.test(cf);
    const namedAny = mentionsTitle || mentionsSummary || mentionsTags || mentionsBody;
    if (!namedAny) return true;
    if (
      (field === 'title' && mentionsTitle) ||
      (field === 'summary' && mentionsSummary) ||
      (field === 'tags' && mentionsTags) ||
      (field === 'body' && mentionsBody)
    ) {
      return true;
    }
  }
  return false;
}

function requestAllowsTerm(requestText: string, term: string): boolean {
  if (requestText.trim() === '') return false;
  const needle = fold(term);
  if (needle === '') return false;
  return splitClauses(requestText).some((clause) => {
    const cf = fold(clause);
    return cf.includes(needle) && !REQUEST_NEGATION.test(cf);
  });
}

function requestAllowsClass(requestText: string, cls: MemoryForbidClass): boolean {
  if (requestText.trim() === '') return false;
  const classWord: Readonly<Record<MemoryForbidClass, RegExp>> = {
    emoji: /emojis?|表情符号|绘文字|\p{Extended_Pictographic}/iu,
    exclamation: /惊叹号|感叹号|叹号|exclamation/iu,
    dash: /破折号|em[ -]?dash/iu,
    hashtag: /井号|话题标签|hashtags?/iu,
  };
  return splitClauses(requestText).some((clause) => {
    const cf = fold(clause);
    return classWord[cls].test(cf) && !REQUEST_NEGATION.test(cf);
  });
}

function comparePriority(a: MemoryRule, b: MemoryRule): number {
  const scopeDiff = NARROW_FIRST.indexOf(a.scope) - NARROW_FIRST.indexOf(b.scope);
  if (scopeDiff !== 0) return scopeDiff;
  const platformDiff = (a.platform !== null ? 0 : 1) - (b.platform !== null ? 0 : 1);
  if (platformDiff !== 0) return platformDiff;
  const fieldDiff = (a.field !== null ? 0 : 1) - (b.field !== null ? 0 : 1);
  if (fieldDiff !== 0) return fieldDiff;
  return b.date.localeCompare(a.date);
}

/**
 * Resolve which rules apply to `ask`:
 * - Filters by platform, field and entry (`ending` is `draft` only).
 * - Current-turn length / explicit term requests override conflicting memory rules.
 * - For `max` (and `ending`), narrowest scope wins (`session > work > project > personal`),
 *   platform-specific beats `platform: null`, then newest `date`.
 * - `forbid` rules accumulate across scopes.
 */
export function activeRules(rules: readonly MemoryRule[], ask: RuleAsk): MemoryRule[] {
  const platform = ask.platform ?? null;
  const requestText = ask.requestText ?? '';
  const skipMax = ask.targetChars !== undefined || requestSpecifiesLength(requestText, ask.field);

  const matching = rules.filter((r) => {
    if (r.platform !== null && r.platform !== platform) return false;
    if (r.field !== null && r.field !== ask.field) return false;
    if (r.kind === 'ending') return ask.entry === 'draft' && ask.field === 'body';
    return true;
  });

  const out: MemoryRule[] = [];
  if (!skipMax) {
    const maxWinner = matching
      .filter((r): r is Extract<MemoryRule, { kind: 'max' }> => r.kind === 'max')
      .sort(comparePriority)[0];
    if (maxWinner !== undefined) out.push(maxWinner);
  }

  for (const r of matching) {
    if (r.kind !== 'forbid') continue;
    const terms = r.terms.filter((t) => !requestAllowsTerm(requestText, t));
    const classes = r.classes.filter((c) => !requestAllowsClass(requestText, c));
    if (terms.length > 0 || classes.length > 0) {
      out.push({ ...r, terms, classes });
    }
  }

  const endingWinner = matching
    .filter((r): r is Extract<MemoryRule, { kind: 'ending' }> => r.kind === 'ending')
    .sort(comparePriority)[0];
  if (endingWinner !== undefined) out.push(endingWinner);

  return out;
}

/**
 * Strip fenced code blocks, Markdown `>` blockquotes, inline code, image syntax,
 * link URLs and bare URLs (`prose()`) before checking prose rules.
 */
export function stripExemptMarkdown(markdown: string): string {
  const kept: string[] = [];
  let inFence = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(?:```|~~~)/u.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^\s*>/u.test(line)) continue;
    // Markdown horizontal rules and table separator rows (`---`, `| --- | --- |`).
    if (/^\s*[-|:\s]{3,}\s*$/u.test(line) && line.includes('-')) continue;
    kept.push(line);
  }
  const withoutCode = kept.join('\n').replace(/`[^`\n]+`/gu, '');
  // Strip Markdown images and link URLs at their closing `)` first, then bare URLs via `prose()`.
  const withoutLinks = withoutCode
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1');
  return prose(withoutLinks);
}

function countTerm(foldedText: string, term: string): number {
  const needle = fold(term);
  if (needle === '') return 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const idx = foldedText.indexOf(needle, from);
    if (idx < 0) return count;
    count += 1;
    from = idx + needle.length;
  }
}

function countClass(text: string, cls: MemoryForbidClass): number {
  switch (cls) {
    case 'emoji':
      return text.match(/\p{Extended_Pictographic}/gu)?.length ?? 0;
    case 'exclamation':
      return text.match(/[!！﹗]/gu)?.length ?? 0;
    case 'dash':
      return text.match(/——|──|—|--/gu)?.length ?? 0;
    case 'hashtag': {
      // Exclude Markdown ATX headings (`# Heading` at start of line with space).
      const withoutHeadings = text.replace(/^\s*#{1,6}\s+/gmu, '');
      return (
        withoutHeadings.match(/(?<![A-Za-z0-9_])[#＃](?![#＃\s])[\p{L}\p{N}_]+/gu)?.length ?? 0
      );
    }
  }
}

const PLATFORM_LABELS: Readonly<Record<Platform, string>> = {
  xiaohongshu: '小紅書',
  wechat_mp: '公眾號',
  douyin: '抖音',
  wechat_channels: '視頻號',
};

const FIELD_LABELS: Readonly<Record<MemoryRuleField, string>> = {
  title: '標題',
  summary: '摘要',
  tags: '標籤',
  body: '正文',
};

const CLASS_LABELS: Readonly<Record<MemoryForbidClass, string>> = {
  emoji: 'emoji',
  exclamation: '驚嘆號',
  dash: '破折號',
  hashtag: '話題標籤',
};

function targetPrefix(
  rule: Pick<MemoryRule, 'platform' | 'field'>,
  options: CheckRulesOptions,
): string {
  const p = rule.platform ?? options.platform ?? null;
  const f = rule.field ?? options.field ?? null;
  const pName = p === null ? '' : PLATFORM_LABELS[p];
  const fName =
    f === null ? '' : f === 'summary' && p !== null && p !== 'wechat_mp' ? '描述' : FIELD_LABELS[f];
  return `${pName}${fName}`;
}

function countLength(afterText: string | readonly string[], field: MemoryRuleField | null): number {
  if (typeof afterText !== 'string') return afterText.length;
  if (field === 'body') {
    return charCount(stripExemptMarkdown(afterText).replace(/\s+/gu, ''));
  }
  return charCount(afterText.trim());
}

/**
 * Check `afterText` against already-filtered `activeRules`.
 * Returns structured violations with detailed LLM retry feedback and concise,
 * raw-memory-free `MemoryUnmet` entries.
 */
export function checkRules(
  rules: readonly MemoryRule[],
  afterText: string | readonly string[],
  options: CheckRulesOptions = {},
): MemoryViolation[] {
  const violations: MemoryViolation[] = [];
  const rawAfter = typeof afterText === 'string' ? afterText : afterText.join('\n');
  const cleanAfter = stripExemptMarkdown(rawAfter);
  const foldedAfter = fold(cleanAfter);
  const cleanBefore =
    options.beforeText === undefined ? null : stripExemptMarkdown(options.beforeText);
  const foldedBefore = cleanBefore === null ? null : fold(cleanBefore);

  for (const rule of rules) {
    if (rule.kind === 'ending') continue;
    const field = rule.field ?? options.field ?? null;
    const label = targetPrefix(rule, options) || '內容';
    if (rule.kind === 'max') {
      const actual = countLength(afterText, field);
      if (actual > rule.value) {
        const unit = field === 'tags' ? '個' : '字';
        violations.push({
          alias: rule.alias,
          rule,
          feedback: `${label}實際 ${String(actual)} ${unit}，作者要求最多 ${String(rule.value)} ${unit}，至少要減 ${String(actual - rule.value)} ${unit}`,
          unmet: {
            ...(rule.alias === '' ? {} : { alias: rule.alias }),
            content: `${label}最多 ${String(rule.value)} ${unit}`,
            actual,
            limit: rule.value,
          },
        });
      }
      continue;
    }

    const hitTerms = rule.terms.filter((term) => {
      const afterN = countTerm(foldedAfter, term);
      if (afterN === 0) return false;
      const beforeN = foldedBefore === null ? 0 : countTerm(foldedBefore, term);
      return afterN > beforeN;
    });
    if (hitTerms.length > 0) {
      const prefix = targetPrefix(rule, options);
      violations.push({
        alias: rule.alias,
        rule,
        feedback: `${label}使用了作者要求避免的詞語（${hitTerms.map((t) => `「${t}」`).join('、')}），請改用其他說法`,
        unmet: {
          ...(rule.alias === '' ? {} : { alias: rule.alias }),
          content: `${prefix}不使用指定禁用詞`,
        },
      });
    }

    for (const cls of rule.classes) {
      const afterN = countClass(cleanAfter, cls);
      if (afterN === 0) continue;
      const beforeN = cleanBefore === null ? 0 : countClass(cleanBefore, cls);
      if (afterN > beforeN) {
        const prefix = targetPrefix(rule, options);
        const clsName = CLASS_LABELS[cls];
        violations.push({
          alias: rule.alias,
          rule,
          feedback: `${label}使用了作者要求避免的${clsName}，請去掉`,
          unmet: {
            ...(rule.alias === '' ? {} : { alias: rule.alias }),
            content: `${prefix}不使用${clsName}`,
          },
        });
      }
    }
  }
  return violations;
}

/** Severity score for comparing retry attempts: fewer violations and smaller excess win. */
export function ruleViolationScore(violations: readonly MemoryViolation[]): number {
  let score = 0;
  for (const v of violations) {
    if (v.rule.kind === 'max' && v.unmet.actual !== undefined && v.unmet.limit !== undefined) {
      score += 1 + (v.unmet.actual - v.unmet.limit) / Math.max(1, v.unmet.limit);
    } else {
      score += 1;
    }
  }
  return score;
}
