import {
  PLATFORM_LIMITS,
  PlatformSchema,
  type Platform,
  type PublishChecklist,
  type PublishField,
  type VariantView,
} from '@qiu-creator/contracts';
import { isTypedWork } from '../../works/typed-media.js';
import { ToolError } from './tool.js';

/** A video is made for 抖音 and 視頻號 only, as in its editor. */
const VIDEO: readonly Platform[] = ['douyin', 'wechat_channels'];

export const platformsOf = (type: string): readonly Platform[] =>
  type === 'video' ? VIDEO : PlatformSchema.options;

/** The platforms asked for that a work goes to, all of them when none was named. */
export function platformsFor(
  type: string,
  asked: readonly Platform[] | undefined,
): { platforms: Platform[]; note: { not_for_video?: string } } {
  const own = platformsOf(type);
  const platforms = [...new Set(asked ?? own)].filter((p) => own.includes(p));
  if (platforms.length === 0)
    throw new ToolError('影片只發抖音和視頻號，沒有這個平台的資料。照實告訴作者。');
  return {
    platforms,
    note:
      asked?.some((p) => !own.includes(p)) === true
        ? { not_for_video: '影片只發抖音和視頻號，其他平台沒有處理。回答時要說明。' }
        : {},
  };
}

/**
 * The description a platform shows. 小紅書 has no field of its own for it
 * (`summaryMaxChars` null): an image or video work is published with the
 * work's description. An article is published with its text there, so it has
 * no description at all (null).
 */
const fromWork = (platform: Platform, type: string): boolean =>
  PLATFORM_LIMITS[platform].summaryMaxChars === null && isTypedWork(type);

export const hasDescription = (platform: Platform, type: string): boolean =>
  PLATFORM_LIMITS[platform].summaryMaxChars !== null || fromWork(platform, type);

/** Whether a work of this type has this field on this platform. */
export const hasField = (platform: Platform, type: string, field: PublishField): boolean =>
  platformsOf(type).includes(platform) && (field !== 'summary' || hasDescription(platform, type));

export function descriptionOn(view: VariantView, type: string): string | null {
  const text = fromWork(view.platform, type) ? view.body : view.summary;
  return text === null || text.trim() === '' ? null : text;
}

/** The fields still empty on a platform, the work's description included. */
export function missingOn(view: VariantView, type: string): PublishField[] {
  const missing = view.completion?.missing ?? [];
  return fromWork(view.platform, type) && descriptionOn(view, type) === null
    ? [...missing, 'summary']
    : missing;
}

/** The checklist calls the work's description `body`; the author knows it as 描述. */
export function checkedField(
  check: PublishChecklist,
  type: string,
  id: PublishChecklist['items'][number]['id'],
) {
  return id === 'body' && fromWork(check.platform, type) ? 'summary' : id;
}
