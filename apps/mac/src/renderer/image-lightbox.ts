import type { AssetRecord, WorkMediaItem } from '@qiu-creator/contracts';
import { assetMediaUrl, thumbnailUrl } from '../shared/bridge.js';
import { displayName } from './asset-session.js';
import { ASSET_KIND, formatDimensions } from './format.js';
import { t } from './i18n.js';
import type { LightboxItem } from './Lightbox.js';
import type { Rect } from './lightbox-math.js';

/**
 * The large preview (QC-077 Lightbox) opened from an editor (QC-117): the
 * image-post grid's tiles and the pictures in an article's body. Kept apart
 * from the components so the rules are unit-tested.
 */

/** Where Space belongs to the field or control under focus, not to the selected picture. */
export const QUICK_LOOK_SKIP =
  'input, textarea, select, [contenteditable="true"], button, a, video, audio, [role="dialog"], [aria-modal="true"]';

/** The parts of a keydown that decide whether Space opens the preview. */
export interface QuickLookKey {
  readonly key: string;
  readonly isComposing: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly defaultPrevented: boolean;
}

/**
 * A plain Space, not while composing (中文輸入) and not typed into a field,
 * button or dialog: what opens the selected picture, as in 素材庫.
 */
export function opensQuickLook(
  e: QuickLookKey,
  target: { closest: (selector: string) => unknown } | null,
): boolean {
  if (e.key !== ' ' || e.isComposing || e.defaultPrevented) return false;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  return target === null || target.closest(QUICK_LOOK_SKIP) === null;
}

/** An element's box on screen, for the preview to grow from. */
export function boxOf(el: { getBoundingClientRect: () => Rect } | null | undefined): Rect | null {
  if (el === null || el === undefined) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** One asset record as the large preview shows it (shared by 素材庫 and 素材抽屜). */
export function toLightboxItem(asset: AssetRecord): LightboxItem {
  const kind =
    asset.kind === 'image' || asset.kind === 'video' || asset.kind === 'audio'
      ? asset.kind
      : 'other';
  return {
    id: asset.id,
    kind,
    name: displayName(asset),
    width: asset.width,
    height: asset.height,
    thumbSrc:
      asset.kind === 'image' && asset.thumbnail_status !== 'failed' ? thumbnailUrl(asset.id) : null,
    src: kind === 'other' ? null : assetMediaUrl(asset.id),
    info: formatDimensions(asset.width, asset.height),
    icon: ASSET_KIND[asset.kind].icon,
  };
}

/**
 * The image post's pictures in the grid's order, as the preview shows them.
 * A tile whose file is missing has nothing to show, so it is left out and
 * ← → skip it; each keeps its number in the grid (「第 3 張」).
 */
export function postImageItems(
  ids: readonly string[],
  itemFor: (id: string) => WorkMediaItem | undefined,
): LightboxItem[] {
  const out: LightboxItem[] = [];
  for (const [i, id] of ids.entries()) {
    const item = itemFor(id);
    if (item?.status === 'missing') continue;
    const width = item?.width ?? null;
    const height = item?.height ?? null;
    out.push({
      id,
      kind: 'image',
      name: t('imagePost.imageN', { n: i + 1 }),
      width,
      height,
      thumbSrc: thumbnailUrl(id),
      src: assetMediaUrl(id),
      info: formatDimensions(width, height),
      icon: 'image',
    });
  }
  return out;
}

/** What the preview needs from a picture shown in the body. */
export interface BodyImage {
  readonly currentSrc: string;
  readonly src: string;
  readonly alt: string;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
}

/**
 * The pictures in an article's body, in document order. They show the URL the
 * editor already resolved, so the preview loads nothing the page did not.
 * A picture that has not loaded (no URL yet) is left out.
 */
export function bodyImageItems(images: readonly BodyImage[]): LightboxItem[] {
  const out: LightboxItem[] = [];
  for (const [i, img] of images.entries()) {
    const src = img.currentSrc === '' ? img.src : img.currentSrc;
    if (src === '') continue;
    const width = img.naturalWidth > 0 ? img.naturalWidth : null;
    const height = img.naturalHeight > 0 ? img.naturalHeight : null;
    out.push({
      id: `body-${String(i)}`,
      kind: 'image',
      name: img.alt.trim() === '' ? t('imagePost.imageN', { n: i + 1 }) : img.alt.trim(),
      width,
      height,
      thumbSrc: src,
      src,
      info: formatDimensions(width, height),
      icon: 'image',
    });
  }
  return out;
}
