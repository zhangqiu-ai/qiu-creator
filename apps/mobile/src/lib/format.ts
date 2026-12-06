import type { Platform, WorkStatus, WorkType } from '@qiu-creator/contracts';

export const WORK_STATUS_LABELS: Readonly<Record<WorkStatus, string>> = {
  drafting: '創作中',
  in_review: '待審核',
  ready: '待發布',
  published: '已發布',
};

export const WORK_TYPE_LABELS: Readonly<Record<WorkType, string>> = {
  article: '文章',
  image: '圖文',
  video: '視頻',
  mixed: '混合',
};

export const PLATFORM_ORDER: readonly Platform[] = [
  'xiaohongshu',
  'wechat_mp',
  'douyin',
  'wechat_channels',
];

export const PLATFORM_LABELS: Readonly<Record<Platform, string>> = {
  xiaohongshu: '小紅書',
  wechat_mp: '公眾號',
  douyin: '抖音',
  wechat_channels: '視頻號',
};

export const PLATFORM_SHORT_LABELS: Readonly<Record<Platform, string>> = {
  xiaohongshu: '小紅書',
  wechat_mp: '公眾號',
  douyin: '抖音',
  wechat_channels: '視頻號',
};

/** Project accent colors matching Mac's 8-color project palette. */
export const PROJECT_COLORS: readonly string[] = [
  '#2f4fcf',
  '#1e7046',
  '#8a5300',
  '#b42318',
  '#6c58a8',
  '#0f766e',
  '#be185d',
  '#475569',
];

export function projectColor(index: number): string {
  const safeIndex = Math.abs(index) % PROJECT_COLORS.length;
  return PROJECT_COLORS[safeIndex] ?? '#2f4fcf';
}

/** Human-readable relative timestamp in Traditional Chinese. */
export function formatRelativeTime(iso: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (diffSec < 45) return '剛剛';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分鐘前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小時前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return '昨天';
  if (diffDay < 7) return `${diffDay} 天前`;
  const date = new Date(then);
  const m = date.getMonth() + 1;
  const d = date.getDate();
  return `${m} 月 ${d} 日`;
}

/** Count visible words/characters (non-whitespace code points). */
export function countChars(text: string): number {
  let n = 0;
  for (const ch of text) {
    if (!/\s/.test(ch)) n += 1;
  }
  return n;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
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
