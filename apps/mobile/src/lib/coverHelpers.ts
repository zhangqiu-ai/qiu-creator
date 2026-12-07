import type { AiImageAspectRatio, Platform } from '@qiu-creator/contracts';

export interface AspectRatioPreset {
  ratio: AiImageAspectRatio;
  label: string;
  shortLabel: string;
  /** Preview wireframe width in pt (for crisp geometric card icons). */
  iconWidth: number;
  /** Preview wireframe height in pt. */
  iconHeight: number;
  /** True when QC-225's built-in WeChat 2.35:1 + 1:1 safe-area prompt applies. */
  wechatSafeArea: boolean;
}

/**
 * Mobile default cover aspect ratio per platform (QC-237).
 * - `wechat_mp`: 2.35:1 (triggers QC-225 built-in WeChat cover dual-crop guidelines)
 * - `xiaohongshu`: 3:4
 * - `douyin` / `wechat_channels`: 9:16
 */
export const MOBILE_PLATFORM_COVER_RATIOS: Readonly<Record<Platform, AiImageAspectRatio>> = {
  wechat_mp: '2.35:1',
  xiaohongshu: '3:4',
  douyin: '9:16',
  wechat_channels: '9:16',
};

/** Ordered aspect ratio selector cards in AI Image Studio (matching Mac's AI 配圖). */
export const STUDIO_ASPECT_RATIO_PRESETS: readonly AspectRatioPreset[] = [
  {
    ratio: '2.35:1',
    label: '公眾號封面',
    shortLabel: '公眾號封面',
    iconWidth: 36,
    iconHeight: 15,
    wechatSafeArea: true,
  },
  {
    ratio: '3:4',
    label: '小紅書',
    shortLabel: '小紅書',
    iconWidth: 18,
    iconHeight: 24,
    wechatSafeArea: false,
  },
  {
    ratio: '16:9',
    label: '橫圖',
    shortLabel: '橫圖',
    iconWidth: 32,
    iconHeight: 18,
    wechatSafeArea: false,
  },
  {
    ratio: '1:1',
    label: '方圖',
    shortLabel: '方圖',
    iconWidth: 22,
    iconHeight: 22,
    wechatSafeArea: false,
  },
  {
    ratio: '9:16',
    label: '豎圖',
    shortLabel: '豎圖',
    iconWidth: 14,
    iconHeight: 25,
    wechatSafeArea: false,
  },
];

/** Quick style chips offered in AI Image Studio. */
export const AI_IMAGE_STYLE_CHIPS: readonly string[] = [
  '簡約雜誌',
  '攝影寫實',
  '扁平插畫',
  '3D 質感',
];

/** Image generation count choices. */
export const AI_IMAGE_COUNT_OPTIONS: readonly (1 | 2 | 4)[] = [1, 2, 4];

const ASPECT_RATIO_LABELS: Readonly<Record<AiImageAspectRatio, string>> = {
  '2.35:1': '2.35:1 公眾號封面',
  '3:4': '3:4 小紅書',
  '16:9': '16:9 橫圖',
  '1:1': '1:1 方圖',
  '9:16': '9:16 豎圖',
  '4:3': '4:3 橫圖',
  '2:3': '2:3 豎圖',
  '3:2': '3:2 橫圖',
  '6:7': '6:7 視頻號',
};

const PLATFORM_COVER_NAMES: Readonly<Record<Platform, string>> = {
  wechat_mp: '微信公眾號',
  xiaohongshu: '小紅書',
  douyin: '抖音',
  wechat_channels: '微信視頻號',
};

/** Return the default cover aspect ratio for a platform (or `1:1` when unspecified). */
export function defaultAspectRatioForPlatform(platform?: Platform): AiImageAspectRatio {
  if (platform === undefined) return '1:1';
  return MOBILE_PLATFORM_COVER_RATIOS[platform];
}

/** Human-readable label for a cover or illustration aspect ratio. */
export function coverAspectRatioLabel(ratio: AiImageAspectRatio): string {
  return ASPECT_RATIO_LABELS[ratio];
}

/**
 * Whether the selected ratio/platform activates QC-225's built-in WeChat MP
 * cover dual-crop (2.35:1 + 1:1) safe-area design guidelines on the server.
 */
export function isWechatCoverSafeArea(ratio: AiImageAspectRatio, platform?: Platform): boolean {
  return ratio === '2.35:1' || platform === 'wechat_mp';
}

/** Numeric width / height ratio for React Native `aspectRatio` layout styles. */
export function aspectRatioToNumber(ratio: AiImageAspectRatio): number {
  const [wRaw, hRaw] = ratio.split(':');
  const w = Number(wRaw);
  const h = Number(hRaw);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return 1;
  }
  return w / h;
}

export interface DefaultCoverPromptInput {
  title?: string | null;
  summary?: string | null;
  platform?: Platform;
}

const MAX_SUMMARY_CHARS = 120;

function cleanSingleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function truncateChars(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return `${chars.slice(0, maxChars).join('')}…`;
}

/**
 * Build a concise, editable default cover prompt from work title & summary.
 * Returns an empty string if neither title nor summary has visible text.
 */
export function buildDefaultCoverPrompt(input: DefaultCoverPromptInput): string {
  const title = cleanSingleLine(input.title ?? '');
  const summary = truncateChars(cleanSingleLine(input.summary ?? ''), MAX_SUMMARY_CHARS);
  if (title === '' && summary === '') return '';

  const parts: string[] = [];
  if (input.platform !== undefined) {
    parts.push(`${PLATFORM_COVER_NAMES[input.platform]}封面主視覺`);
  }
  if (title !== '') {
    parts.push(`主題：《${title}》`);
  }
  if (summary !== '') {
    parts.push(`核心內容：${summary}`);
  }
  return parts.join('，');
}
