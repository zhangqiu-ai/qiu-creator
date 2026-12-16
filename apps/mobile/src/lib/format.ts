import { countWords } from './wordCount.ts';
import type { Platform, WorkStatus, WorkType } from '@qiu-creator/contracts';
import { formatBytes as i18nFormatBytes, formatWhen, t } from '../i18n/index.ts';

export const WORK_STATUS_LABELS: Readonly<Record<WorkStatus, string>> = {
  get drafting() {
    return t('mobile.statusDrafting');
  },
  get in_review() {
    return t('mobile.statusInReview');
  },
  get ready() {
    return t('mobile.statusReady');
  },
  get published() {
    return t('mobile.statusPublished');
  },
};

export const WORK_TYPE_LABELS: Readonly<Record<WorkType, string>> = {
  get article() {
    return t('mobile.typeArticle');
  },
  get image() {
    return t('mobile.typeImage');
  },
  get video() {
    return t('mobile.typeVideo');
  },
  get mixed() {
    return t('mobile.typeMixed');
  },
};

export const PLATFORM_ORDER: readonly Platform[] = [
  'xiaohongshu',
  'wechat_mp',
  'douyin',
  'wechat_channels',
];

/** A video work is published on the two video platforms only (as on the Mac); other platforms' data is kept, just not listed. */
export function platformsForWorkType(type: string): readonly Platform[] {
  return type === 'video' ? ['douyin', 'wechat_channels'] : PLATFORM_ORDER;
}

export const PLATFORM_LABELS: Readonly<Record<Platform, string>> = {
  get xiaohongshu() {
    return t('mobile.platformXiaohongshu');
  },
  get wechat_mp() {
    return t('mobile.platformWechatMpShort');
  },
  get douyin() {
    return t('mobile.platformDouyin');
  },
  get wechat_channels() {
    return t('mobile.platformWechatChannelsShort');
  },
};

export const PLATFORM_SHORT_LABELS: Readonly<Record<Platform, string>> = PLATFORM_LABELS;

export const PLATFORM_FULL_LABELS: Readonly<Record<Platform, string>> = {
  get xiaohongshu() {
    return t('mobile.platformXiaohongshu');
  },
  get wechat_mp() {
    return t('mobile.platformWechatMp');
  },
  get douyin() {
    return t('mobile.platformDouyin');
  },
  get wechat_channels() {
    return t('mobile.platformWechatChannels');
  },
};

export function workStatusLabel(status: WorkStatus): string {
  return WORK_STATUS_LABELS[status];
}

export function workTypeLabel(type: WorkType): string {
  return WORK_TYPE_LABELS[type];
}

export function platformLabel(platform: Platform): string {
  return PLATFORM_LABELS[platform];
}

export function platformFullLabel(platform: Platform): string {
  return PLATFORM_FULL_LABELS[platform];
}

/** Project accent colors aligned with Mac's 8-color project palette. */
export const PROJECT_COLORS: readonly string[] = [
  '#526ac8',
  '#1a6e4f',
  '#85580f',
  '#b42323',
  '#6c58a8',
  '#0f766e',
  '#be185d',
  '#475569',
];

export function projectColor(index: number): string {
  const safeIndex = Math.abs(index) % PROJECT_COLORS.length;
  return PROJECT_COLORS[safeIndex] ?? '#526ac8';
}

/** Locale-aware relative timestamp (`剛剛` / `刚刚` / `just now`, `昨天` / `Yesterday`, `11/14` / `Nov 14`). */
export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  return formatWhen(iso, now);
}

/** 字 as Mac counts them (CJK characters and Latin/digit runs); one number on every screen. */
export function countChars(text: string): number {
  return countWords(text);
}

export function formatBytes(bytes: number): string {
  return i18nFormatBytes(bytes);
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '';
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function createIdempotencyKey(prefix = 'mob'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}
