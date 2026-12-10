import type { AiImageAspectRatio, Platform } from '@qiu-creator/contracts';
import { t, type MessageKey } from '../i18n/index.ts';

export interface AspectRatioPreset {
  ratio: AiImageAspectRatio;
  label: string;
  shortLabel: string;
  /** Preview wireframe width in pt (for crisp geometric card icons). */
  iconWidth: number;
  /** Preview wireframe height in pt. */
  iconHeight: number;
  /** True when built-in WeChat 3.35:1 (left 2.35:1 + right 1:1) dual-window cover prompt applies. */
  wechatSafeArea: boolean;
}

/**
 * Mobile default cover aspect ratio per platform (QC-237).
 * - `wechat_mp`: 3.35:1 (triggers built-in WeChat dual-window cover guidelines: left 2.35:1 + right 1:1)
 * - `xiaohongshu`: 3:4
 * - `douyin` / `wechat_channels`: 9:16
 */
export const MOBILE_PLATFORM_COVER_RATIOS: Readonly<Record<Platform, AiImageAspectRatio>> = {
  wechat_mp: '3.35:1',
  xiaohongshu: '3:4',
  douyin: '9:16',
  wechat_channels: '9:16',
};

function makePreset(
  ratio: AiImageAspectRatio,
  labelKey: MessageKey,
  iconWidth: number,
  iconHeight: number,
  wechatSafeArea: boolean,
): AspectRatioPreset {
  return {
    ratio,
    get label() {
      return t(labelKey);
    },
    get shortLabel() {
      return t(labelKey);
    },
    iconWidth,
    iconHeight,
    wechatSafeArea,
  };
}

/** Ordered aspect ratio selector cards in AI Image Studio (matching Mac's AI 配圖). */
export const STUDIO_ASPECT_RATIO_PRESETS: readonly AspectRatioPreset[] = [
  makePreset('3.35:1', 'mobile.ratioWechatShort', 40, 12, true),
  makePreset('3:4', 'mobile.ratioXiaohongshuShort', 18, 24, false),
  makePreset('16:9', 'mobile.ratioLandscapeShort', 32, 18, false),
  makePreset('1:1', 'mobile.ratioSquareShort', 22, 22, false),
  makePreset('9:16', 'mobile.ratioPortraitShort', 14, 25, false),
];

const STYLE_CHIP_KEYS: readonly MessageKey[] = [
  'mobile.styleMinimalMagazine',
  'mobile.stylePhotoRealistic',
  'mobile.styleFlatIllustration',
  'mobile.style3dTexture',
];

function buildLocalizedChipArray(keys: readonly MessageKey[]): readonly string[] {
  const arr: string[] = [];
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (key !== undefined) {
      Object.defineProperty(arr, i, {
        enumerable: true,
        get(): string {
          return t(key);
        },
      });
    }
  }
  return Object.freeze(arr);
}

/** Quick style chips offered in AI Image Studio (dynamically localized per active locale). */
export const AI_IMAGE_STYLE_CHIPS: readonly string[] = buildLocalizedChipArray(STYLE_CHIP_KEYS);

export function getAiImageStyleChips(): readonly string[] {
  return STYLE_CHIP_KEYS.map((key) => t(key));
}

/** Image generation count choices. */
export const AI_IMAGE_COUNT_OPTIONS: readonly (1 | 2 | 4)[] = [1, 2, 4];

const ASPECT_RATIO_KEYS: Readonly<Record<AiImageAspectRatio, MessageKey>> = {
  '3.35:1': 'mobile.ratio335',
  '2.35:1': 'mobile.ratio235',
  '3:4': 'mobile.ratio34',
  '16:9': 'mobile.ratio169',
  '1:1': 'mobile.ratio11',
  '9:16': 'mobile.ratio916',
  '4:3': 'mobile.ratio43',
  '2:3': 'mobile.ratio23',
  '3:2': 'mobile.ratio32',
  '6:7': 'mobile.ratio67',
};

const PLATFORM_COVER_NAME_KEYS: Readonly<Record<Platform, MessageKey>> = {
  wechat_mp: 'mobile.platformWechatMp',
  xiaohongshu: 'mobile.platformXiaohongshu',
  douyin: 'mobile.platformDouyin',
  wechat_channels: 'mobile.platformWechatChannels',
};

/** Return the default cover aspect ratio for a platform (or `1:1` when unspecified). */
export function defaultAspectRatioForPlatform(platform?: Platform): AiImageAspectRatio {
  if (platform === undefined) return '1:1';
  return MOBILE_PLATFORM_COVER_RATIOS[platform];
}

/** Human-readable label for a cover or illustration aspect ratio in the active locale. */
export function coverAspectRatioLabel(ratio: AiImageAspectRatio): string {
  return t(ASPECT_RATIO_KEYS[ratio]);
}

/**
 * Whether the selected ratio/platform activates the built-in WeChat MP
 * dual-window cover (3.35:1 = left 2.35:1 + right 1:1) guidelines on the server.
 */
export function isWechatCoverSafeArea(ratio: AiImageAspectRatio, platform?: Platform): boolean {
  return ratio === '3.35:1' || ratio === '2.35:1' || platform === 'wechat_mp';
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
    parts.push(
      t('mobile.coverPromptVisual', { platform: t(PLATFORM_COVER_NAME_KEYS[input.platform]) }),
    );
  }
  if (title !== '') {
    parts.push(t('mobile.coverPromptTheme', { title }));
  }
  if (summary !== '') {
    parts.push(t('mobile.coverPromptSummary', { summary }));
  }
  return parts.join(t('mobile.coverPromptSep'));
}
