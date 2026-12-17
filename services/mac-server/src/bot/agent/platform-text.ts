import {
  PLATFORM_LIMITS,
  type Platform,
  type PublishChecklist,
  type PublishField,
  type VariantView,
} from '@qiu-creator/contracts';
import { isTypedWork } from '../../works/typed-media.js';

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
