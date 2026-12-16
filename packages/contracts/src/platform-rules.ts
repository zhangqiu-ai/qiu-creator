import type { Platform, WorkType } from './entities.js';

/**
 * Every platform's rules for what is written for it, in one place (QC-266):
 * AI filling, rewriting, video title suggestions and the conversation read
 * them here, and `PLATFORM_LIMITS` (checks and warnings) is made from them.
 * To correct a rule, change its value and its `basis`; nothing else. Values
 * and sources: docs/platform-rules.md (QC-267, looked up 2026-12-16).
 *
 * Lengths count Unicode code points (a Chinese character, a letter and an
 * emoji each count as 1); tags count tags.
 */

/**
 * Where a limit comes from: `official` (read on the platform's own page),
 * `third_party` (third-party sources agree; the platform does not say),
 * `conflicting` (sources disagree), `unknown` (nothing found). Only
 * `official` may be shown as the platform's own rule.
 */
export type RuleBasis = 'official' | 'third_party' | 'conflicting' | 'unknown';

export interface PlatformFieldRule {
  /** Fewest the AI should write; null: no lower limit. Never checked for what the user typed. */
  min: number | null;
  /** The warning limit in the app, and the most the AI may save; null: no limit. */
  max: number | null;
  /**
   * The AI's own, stricter limit by kind of work, where it differs from `max`.
   * Past it the AI rewrites; still past it, the text is saved and marked
   * (`over_target`) as long as it is within `max`.
   */
  aiMax?: Partial<Record<WorkType, number>>;
  /** Characters the AI may use; others are taken out or rewritten. */
  allowed?: { pattern: RegExp; says: string };
  basis: RuleBasis;
  /** What to aim for: reads well there. Editorial guidance, never a reason to refuse a value. */
  target: readonly [number, number];
  /** What the field has to look like, as told to the AI. */
  format: string;
}

export interface PlatformRules {
  /** The platform's voice, as told to the AI. Editorial guidance. */
  style: string;
  /**
   * Where this platform’s version comes at the work’s main point from, so the four are not one
   * text reworded. Every one of them says the main point. Editorial guidance.
   */
  focus: string;
  title: PlatformFieldRule;
  /** 摘要 (公眾號) or 描述 (抖音, 視頻號); null where the platform has none (小紅書: its text is the body). */
  summary: PlatformFieldRule | null;
  /** The text of the post itself. */
  body: { max: number | null; basis: RuleBasis; format: 'markdown' | 'plain' };
  tags: PlatformFieldRule;
  images: { max: number | null; basis: RuleBasis; imagePostMax?: number | null };
}

/**
 * What platforms punish (docs/platform-rules.md: rules quoted second hand, so
 * advice to the AI, never a check): absolute claims, sending readers
 * elsewhere, and baiting them to share or follow.
 */
export const PLATFORM_AVOID =
  '不用絕對化用語（最佳、第一、唯一、國家級、獨一無二），不誇大；不留聯絡方式、二維碼、站外連結；不誘導關注、分享或留言（關注後領取、轉發抽獎）';

const TAGS =
  '不加 # 號，不含空格和標點，不重複。每個是讀者平常就會搜尋的主題詞、產品名或用途，2–8 字；不要自己造詞，不要把標題或句子拆成標籤';

export const PLATFORM_RULES: Readonly<Record<Platform, PlatformRules>> = {
  xiaohongshu: {
    style:
      '像真實使用者在分享自己的做法：第一人稱、口語、具體。先說遇到的情況或得到的結果，再說怎麼做。可以用一兩個 emoji，不要每句都放',
    focus: '從作者自己的經歷說主賣點：原本卡在哪裡，後來怎麼了',
    title: {
      min: null,
      max: 20,
      basis: 'third_party',
      target: [10, 18],
      format: '一句話，點出具體場景或結果，讓有同樣困擾的人停下來',
    },
    summary: null,
    body: { max: 1000, basis: 'third_party', format: 'plain' },
    tags: { min: null, max: 10, basis: 'third_party', target: [3, 5], format: TAGS },
    images: { max: 18, basis: 'conflicting' },
  },
  wechat_mp: {
    style: '像可靠的作者寫給願意花幾分鐘讀完的讀者：完整、克制、有資訊量，不用 emoji',
    focus: '從為什麼這樣做說主賣點：原本的做法有什麼問題，這個做法的關鍵和限制在哪裡；不列操作步驟',
    title: {
      min: null,
      // 64 in the editor, 32 in the draft API; 貼圖 show 20.
      max: 64,
      aiMax: { article: 32, image: 20, video: 32, mixed: 32 },
      basis: 'conflicting',
      target: [14, 28],
      format: '一句完整的話，說清楚文章談什麼、有什麼不同',
    },
    summary: {
      min: null,
      max: 120,
      basis: 'official',
      target: [50, 100],
      format: '一段文字，顯示在標題下方：補充標題沒說的重點，讓讀者決定要不要點進來；不要重複標題',
    },
    body: { max: 20000, basis: 'conflicting', format: 'markdown' },
    tags: { min: null, max: null, basis: 'unknown', target: [3, 5], format: TAGS },
    // 貼圖 (image posts) take 20 for now, as a hint only (QC-045, PT-20261121-001).
    images: { max: null, basis: 'unknown', imagePostMax: 20 },
  },
  douyin: {
    style: '短、直接、有節奏：第一句就說出看點或結果，句子短，像在對鏡頭說話',
    focus: '從主賣點最有反差的結果、數字或畫面切入，只講和它有關的那一個動作，其他步驟都不提',
    title: {
      min: null,
      // 30 for videos; publishing tools agree on 20 for picture posts.
      max: 30,
      aiMax: { article: 20, image: 20, mixed: 20 },
      basis: 'conflicting',
      target: [12, 24],
      format: '一句話，先給結果或反差，不用書面腔',
    },
    summary: {
      min: null,
      max: 1000,
      basis: 'conflicting',
      target: [40, 120],
      format: '兩到四個短句，只講一件事；不要列成說明書',
    },
    body: { max: 1000, basis: 'conflicting', format: 'plain' },
    tags: { min: null, max: 5, basis: 'third_party', target: [3, 5], format: TAGS },
    images: { max: 35, basis: 'conflicting' },
  },
  wechat_channels: {
    style: '像轉給朋友和同事看的推薦：平實、可信，不用網路流行語',
    focus:
      '像推薦給同事：先說主賣點能幫上什麼忙，再補一個素材裡的具體提醒（踩過的坑、容易忽略的一步）；提醒只是補充，不能取代主賣點',
    title: {
      min: 6,
      max: 16,
      allowed: {
        pattern: /[\p{Script=Han}A-Za-z0-9 《》「」“”：:+？?%％℃]/u,
        says: '中文、英文字母、數字、空格，符號只有書名號、引號、冒號、加號、問號、百分號、℃',
      },
      basis: 'third_party',
      target: [8, 15],
      format: '一個短標題，直說主題，不用逗號、頓號、驚嘆號和 emoji',
    },
    summary: {
      min: null,
      max: 1000,
      basis: 'conflicting',
      target: [40, 120],
      format: '兩到三句平實的話，第一句就說到主賣點；不要寫成內容簡介或課程介紹',
    },
    body: { max: 1000, basis: 'conflicting', format: 'plain' },
    tags: { min: null, max: null, basis: 'unknown', target: [3, 5], format: TAGS },
    images: { max: 9, basis: 'third_party' },
  },
};

/**
 * The work's own title and description (QC-266): shared by every platform, so
 * they keep to the tightest of them. 小紅書 shows the description as its post.
 */
export const WORK_TEXT_RULES: Readonly<Record<'title' | 'description', PlatformFieldRule>> = {
  title: {
    min: null,
    max: null,
    aiMax: { article: 32, image: 20, video: 20, mixed: 20 },
    basis: 'third_party',
    target: [10, 18],
    format: '一句話說清楚這件作品是什麼，具體、自然，不加 #',
  },
  description: {
    min: null,
    max: 1000,
    basis: 'third_party',
    target: [80, 300],
    format:
      '作品的正文，小紅書直接用它：第一人稱、口語，分兩到四小段，先說情況或結果，再說具體內容；不放 # 話題',
  },
};

/** Why a value cannot be used, with the numbers as counted here (never by the model). */
export interface RuleViolation {
  kind: 'too_long' | 'too_short' | 'too_many' | 'too_few' | 'characters' | 'empty';
  /** The limit it breaks; null for `characters` and `empty`. */
  limit: number | null;
  actual: number;
  /** `characters`: the ones the platform refuses. */
  characters?: string;
}

const count = (text: string): number => Array.from(text).length;

export interface RuleContext {
  /** Picks the AI's limit; omitted: the general one. */
  workType?: WorkType;
  /** A lower maximum asked for (縮短到 N 字). */
  maxChars?: number;
}

/**
 * The most the AI aims at in a field, the stricter of its own limit and the
 * app's; null: no limit. `PLATFORM_RULES[…].max` is the most it may save.
 */
export function ruleMax(
  platform: Platform,
  field: 'title' | 'summary' | 'tags',
  { workType, maxChars }: RuleContext = {},
): number | null {
  const rule = PLATFORM_RULES[platform][field];
  const own = workType === undefined ? undefined : rule?.aiMax?.[workType];
  const max = Math.min(rule?.max ?? Infinity, own ?? Infinity, maxChars ?? Infinity);
  return max === Infinity ? null : max;
}

/** Checks a title, 摘要／描述 or tags the AI wrote against the platform; null when it fits. */
export function ruleViolation(
  platform: Platform,
  field: 'title' | 'summary' | 'tags',
  value: string | readonly string[],
  context: RuleContext = {},
): RuleViolation | null {
  const rule = PLATFORM_RULES[platform][field];
  const tags = typeof value !== 'string';
  const actual = typeof value === 'string' ? count(value.trim()) : value.length;
  if (actual === 0) return { kind: 'empty', limit: null, actual };
  const max = ruleMax(platform, field, context);
  if (max !== null && actual > max) {
    return { kind: tags ? 'too_many' : 'too_long', limit: max, actual };
  }
  // A length asked for wins over the platform's least.
  const min = Math.min(rule?.min ?? 0, context.maxChars ?? Infinity);
  if (actual < min) return { kind: tags ? 'too_few' : 'too_short', limit: min, actual };
  const { allowed } = rule ?? {};
  if (allowed !== undefined && typeof value === 'string') {
    const refused = Array.from(value.trim()).filter((c) => !allowed.pattern.test(c));
    if (refused.length > 0) {
      return {
        kind: 'characters',
        limit: null,
        actual,
        characters: [...new Set(refused)].join(''),
      };
    }
  }
  return null;
}
