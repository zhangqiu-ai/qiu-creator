import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { MediaRef, VariantView, WorkAssetItem, WorkDetail } from '@qiu-creator/contracts';
import { awayPictures } from './awayMedia.ts';
import { rewriteMediaOrigin } from './endpointRouter.ts';
import { fileNameOfPath } from './markdown.ts';

export interface ResolvedWorkAsset {
  /** Stable unique key for React lists. */
  key: string;
  assetId: string | null;
  /** Markdown-relative path (e.g. `assets/realistic-wechat-feed.jpg`) if known. */
  path: string | null;
  label: string;
  kind: 'image' | 'video';
  isCover: boolean;
  thumbUrl: string | null;
  fullUrl: string | null;
  durationSeconds?: number | null;
  missing: boolean;
}

/**
 * Resolve the image URI safe to pass to `<Image>` for a strip tile.
 * Video assets must never fall back to `fullUrl` (which is a video stream).
 */
export function stripThumbnailUri(asset: ResolvedWorkAsset): string | null {
  if (asset.missing) return null;
  if (asset.kind === 'video') return asset.thumbUrl;
  return asset.thumbUrl ?? asset.fullUrl;
}

export function isPlayableVideoAsset(asset: ResolvedWorkAsset): boolean {
  return (
    asset.kind === 'video' && !asset.missing && (asset.fullUrl !== null || asset.assetId !== null)
  );
}

export interface ResolvedImageTarget {
  url: string | null;
  missing: boolean;
  /** Set instead of `url` on the relay: drawing a video as a picture downloads all of it. */
  videoUrl?: string;
}

export interface WorkMediaBundle {
  /** Whether a Markdown reference on the Mac is a video. */
  isVideoReference: (src: string) => boolean;
  /** Ordered, deduplicated gallery of all assets attached to or referenced by the work. */
  assets: ResolvedWorkAsset[];
  /** Signed thumbnail URLs keyed by `asset_id`. */
  assetThumbUrls: Readonly<Record<string, string>>;
  /** Signed full-resolution stream URLs keyed by `asset_id`. */
  assetFullUrls: Readonly<Record<string, string>>;
  /** Resolve any Markdown image `src` (e.g. `assets/foo.jpg`) to an absolute signed URL. */
  resolveMarkdownImage: (src: string) => ResolvedImageTarget;
}

export const EMPTY_WORK_MEDIA_BUNDLE: WorkMediaBundle = {
  isVideoReference: () => false,
  assets: [],
  assetThumbUrls: {},
  assetFullUrls: {},
  resolveMarkdownImage: (src) => {
    if (src.startsWith('data:image/') || /^https?:\/\//i.test(src)) {
      return { url: src, missing: false };
    }
    return { url: null, missing: false };
  },
};

function rewriteRecordOrigins(
  map: Readonly<Record<string, string>>,
  activeBaseUrl: string,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(map)) {
    next[key] = rewriteMediaOrigin(value, activeBaseUrl);
  }
  return next;
}

/**
 * Rewrite all cached signed media URLs in a `WorkMediaBundle` to a new active
 * server origin (e.g. after switching between LAN and Remote) without refetching.
 */
export function rewriteWorkMediaBundleOrigin(
  bundle: WorkMediaBundle,
  activeBaseUrl: string,
): WorkMediaBundle {
  if (bundle === EMPTY_WORK_MEDIA_BUNDLE || activeBaseUrl.trim() === '') {
    return bundle;
  }
  const prevResolve = bundle.resolveMarkdownImage;
  return {
    isVideoReference: bundle.isVideoReference,
    assets: bundle.assets.map((asset) => ({
      ...asset,
      thumbUrl: asset.thumbUrl !== null ? rewriteMediaOrigin(asset.thumbUrl, activeBaseUrl) : null,
      fullUrl: asset.fullUrl !== null ? rewriteMediaOrigin(asset.fullUrl, activeBaseUrl) : null,
    })),
    assetThumbUrls: rewriteRecordOrigins(bundle.assetThumbUrls, activeBaseUrl),
    assetFullUrls: rewriteRecordOrigins(bundle.assetFullUrls, activeBaseUrl),
    resolveMarkdownImage: (src) => {
      const target = prevResolve(src);
      return {
        ...target,
        url: target.url !== null ? rewriteMediaOrigin(target.url, activeBaseUrl) : null,
      };
    },
  };
}

/** The same bundle with the pictures this route should load: previews on the relay. */
export function workMediaForRoute(bundle: WorkMediaBundle, away: boolean): WorkMediaBundle {
  if (bundle === EMPTY_WORK_MEDIA_BUNDLE) return bundle;
  const show = (url: string | null): string | null =>
    url === null ? null : awayPictures.show(url, away);
  return {
    ...bundle,
    assets: bundle.assets.map((asset) => ({
      ...asset,
      thumbUrl: show(asset.thumbUrl),
      fullUrl: show(asset.fullUrl),
    })),
    assetFullUrls: Object.fromEntries(
      Object.entries(bundle.assetFullUrls).map(([id, url]) => [id, awayPictures.show(url, away)]),
    ),
    resolveMarkdownImage: (src) => {
      const target = bundle.resolveMarkdownImage(src);
      if (away && target.url !== null && bundle.isVideoReference(src)) {
        return { url: null, missing: false, videoUrl: target.url };
      }
      return { ...target, url: show(target.url) };
    },
  };
}

const VIDEO_FILE = /\.(mp4|m4v|mov|webm)$/i;

function normalizeRelPath(raw: string): string {
  const stripped = raw.split(/[?#]/)[0] ?? raw;
  const withoutDot = stripped.replace(/^\.\//, '').trim();
  try {
    return decodeURIComponent(withoutDot);
  } catch {
    return withoutDot;
  }
}

/**
 * The service signs a thumbnail URL for any asset, but a video without a generated frame has
 * nothing behind it: such a URL is dropped, so an empty box is never shown (or counted) as the
 * work's cover.
 */
export function withoutUnreadyVideoThumbs(
  thumbs: Readonly<Record<string, string>>,
  assets: readonly { id: string; kind: string; thumbnail_status: string }[],
): Record<string, string> {
  const unready = new Set(
    assets.filter((a) => a.kind === 'video' && a.thumbnail_status !== 'ready').map((a) => a.id),
  );
  return Object.fromEntries(Object.entries(thumbs).filter(([id]) => !unready.has(id)));
}

/**
 * Load all media attached to or referenced by a work and resolve signed absolute URLs
 * (`client.media.absoluteUrl(...)`) so images render cleanly over Tailscale HTTPS.
 */
export async function loadWorkMediaBundle(
  client: CreatorHubClient,
  work: WorkDetail,
  variants: readonly VariantView[],
  { previews = false }: { previews?: boolean } = {},
): Promise<WorkMediaBundle> {
  const [mediaRes, workAssetsRes] = await Promise.all([
    client.works.media(work.id).catch(() => null),
    client.workAssets.list(work.id).catch(() => null),
  ]);

  const mediaRefs: readonly MediaRef[] = mediaRes?.items ?? [];
  const workAssets: readonly WorkAssetItem[] = workAssetsRes?.items ?? [];

  // Collect every asset_id referenced by work.media, workAssets, Markdown mediaRefs, and variants
  const assetIds = new Set<string>();
  const addAssetId = (id: string | null | undefined) => {
    if (typeof id === 'string' && id !== '') assetIds.add(id);
  };

  if (work.media?.cover?.kind === 'image') {
    addAssetId(work.media.cover.item.asset_id);
  }
  for (const img of work.media?.images ?? []) {
    addAssetId(img.asset_id);
  }
  if (work.media?.video !== null && work.media?.video !== undefined) {
    addAssetId(work.media.video.asset_id);
  }
  for (const wa of workAssets) {
    addAssetId(wa.asset.id);
  }
  for (const ref of mediaRefs) {
    addAssetId(ref.asset_id);
  }
  for (const v of variants) {
    if (v.cover !== null && 'asset_id' in v.cover) {
      addAssetId(v.cover.asset_id);
    }
    for (const id of v.images) {
      addAssetId(id);
    }
  }

  // Batch-sign thumbnail and full-resolution stream URLs
  const idList = Array.from(assetIds).slice(0, 200);
  let assetThumbUrls: Record<string, string> = {};
  const assetFullUrls: Record<string, string> = {};

  if (idList.length > 0) {
    const [thumbRes, streamRes, previewRes] = await Promise.all([
      client.media.signedAssetUrls({ asset_ids: idList, variant: 'thumbnail' }).catch(() => null),
      client.media.signedAssetUrls({ asset_ids: idList, variant: 'stream' }).catch(() => null),
      // An older Mac refuses this variant; its pictures stay originals.
      previews
        ? client.media.signedAssetUrls({ asset_ids: idList, variant: 'preview' }).catch(() => null)
        : null,
    ]);
    for (const item of thumbRes?.items ?? []) {
      assetThumbUrls[item.asset_id] = client.media.absoluteUrl(item.url);
    }
    assetThumbUrls = withoutUnreadyVideoThumbs(
      assetThumbUrls,
      workAssets.map(({ asset }) => asset),
    );
    for (const item of streamRes?.items ?? []) {
      assetFullUrls[item.asset_id] = client.media.absoluteUrl(item.url);
    }
    const bytesById = new Map<string, number | null>([
      ...mediaRefs.map((ref) => [ref.asset_id ?? '', ref.bytes] as const),
      ...workAssets.map(({ asset }) => [asset.id, asset.bytes] as const),
    ]);
    // Only pictures have previews; a video keeps its own URL.
    const videos = new Set<string | null | undefined>([
      work.media?.video?.asset_id,
      ...mediaRefs.filter((ref) => ref.kind !== 'image').map((ref) => ref.asset_id),
      ...workAssets.filter(({ asset }) => asset.kind !== 'image').map(({ asset }) => asset.id),
    ]);
    for (const item of previewRes?.items ?? []) {
      if (videos.has(item.asset_id)) continue;
      awayPictures.add({
        original: assetFullUrls[item.asset_id],
        preview: client.media.absoluteUrl(item.url),
        bytes: bytesById.get(item.asset_id),
        cacheKey: item.cache_key,
      });
    }
  }

  if (previews) {
    for (const ref of mediaRefs) {
      if (ref.kind !== 'image' || ref.url === null || !ref.preview_url) continue;
      awayPictures.add({
        original: client.media.absoluteUrl(ref.url),
        preview: client.media.absoluteUrl(ref.preview_url),
        bytes: ref.bytes,
        cacheKey: ref.cache_key ? `${ref.cache_key}:preview` : null,
      });
    }
  }

  // Build Markdown `src` lookup maps
  const refByExactSrc = new Map<string, MediaRef>();
  const refByNormPath = new Map<string, MediaRef>();
  const refByBasename = new Map<string, MediaRef>();

  for (const ref of mediaRefs) {
    refByExactSrc.set(ref.src, ref);
    const normSrc = normalizeRelPath(ref.src);
    if (!refByNormPath.has(normSrc)) refByNormPath.set(normSrc, ref);
    if (ref.path !== null) {
      const normPath = normalizeRelPath(ref.path);
      if (!refByNormPath.has(normPath)) refByNormPath.set(normPath, ref);
      const base = fileNameOfPath(ref.path).toLowerCase();
      if (!refByBasename.has(base)) refByBasename.set(base, ref);
    }
    const srcBase = fileNameOfPath(ref.src).toLowerCase();
    if (!refByBasename.has(srcBase)) refByBasename.set(srcBase, ref);
  }

  // Also index work.media & workAssets by normalized path and filename for fallback lookup
  const urlByNormPath = new Map<string, string>();
  const urlByBasename = new Map<string, string>();

  const indexAssetPath = (path: string | null, assetId: string | null) => {
    if (assetId === null) return;
    const url = assetFullUrls[assetId] ?? assetThumbUrls[assetId];
    if (url === undefined) return;
    if (path !== null && path !== '') {
      const norm = normalizeRelPath(path);
      if (!urlByNormPath.has(norm)) urlByNormPath.set(norm, url);
      const base = fileNameOfPath(path).toLowerCase();
      if (!urlByBasename.has(base)) urlByBasename.set(base, url);
    }
  };

  if (work.media?.cover?.kind === 'image') {
    indexAssetPath(work.media.cover.item.path, work.media.cover.item.asset_id);
  }
  for (const img of work.media?.images ?? []) {
    indexAssetPath(img.path, img.asset_id);
  }
  for (const wa of workAssets) {
    indexAssetPath(wa.asset.original_name ?? null, wa.asset.id);
    indexAssetPath(wa.asset.display_name ?? null, wa.asset.id);
  }

  const findRef = (src: string): MediaRef | undefined =>
    refByExactSrc.get(src) ??
    refByNormPath.get(normalizeRelPath(src)) ??
    refByBasename.get(fileNameOfPath(src).toLowerCase());

  const isVideoReference = (src: string): boolean => {
    if (/^(https?|data):/i.test(src)) return false;
    const kind = findRef(src)?.kind ?? null;
    return kind === null ? VIDEO_FILE.test(normalizeRelPath(src)) : kind === 'video';
  };

  const resolveMarkdownImage = (src: string): ResolvedImageTarget => {
    if (src.startsWith('data:image/')) {
      return { url: src, missing: false };
    }
    if (/^https?:\/\//i.test(src)) {
      return { url: src, missing: false };
    }

    const norm = normalizeRelPath(src);
    const base = fileNameOfPath(src).toLowerCase();
    const ref = findRef(src);

    if (ref !== undefined) {
      if (ref.status === 'resolved' && ref.url !== null) {
        return { url: client.media.absoluteUrl(ref.url), missing: false };
      }
      if (ref.asset_id !== null) {
        const signed = assetFullUrls[ref.asset_id] ?? assetThumbUrls[ref.asset_id];
        if (signed !== undefined) return { url: signed, missing: false };
      }
      if (ref.status === 'missing') {
        return { url: null, missing: true };
      }
    }

    const fallbackUrl = urlByNormPath.get(norm) ?? urlByBasename.get(base);
    if (fallbackUrl !== undefined) {
      return { url: fallbackUrl, missing: false };
    }

    return { url: null, missing: false };
  };

  // Build ordered, deduplicated work assets strip list
  const assets: ResolvedWorkAsset[] = [];
  const seenAssetIds = new Set<string>();
  const seenPaths = new Set<string>();

  const pushEntry = (entry: ResolvedWorkAsset) => {
    if (entry.assetId !== null && seenAssetIds.has(entry.assetId)) return;
    const normPath = entry.path !== null ? normalizeRelPath(entry.path) : null;
    if (normPath !== null && seenPaths.has(normPath)) return;
    if (entry.assetId !== null) seenAssetIds.add(entry.assetId);
    if (normPath !== null) seenPaths.add(normPath);
    assets.push(entry);
  };

  const coverAssetId = work.media?.cover?.kind === 'image' ? work.media.cover.item.asset_id : null;
  const coverPath =
    work.media?.cover?.kind === 'image' ? normalizeRelPath(work.media.cover.item.path) : null;

  // 1. Front-matter cover image
  if (work.media?.cover?.kind === 'image') {
    const item = work.media.cover.item;
    const resolvedFromRef = resolveMarkdownImage(item.path);
    const thumb =
      (item.asset_id !== null ? assetThumbUrls[item.asset_id] : undefined) ?? resolvedFromRef.url;
    const full =
      (item.asset_id !== null ? assetFullUrls[item.asset_id] : undefined) ??
      resolvedFromRef.url ??
      thumb;
    pushEntry({
      key: `cover-${item.asset_id ?? item.path}`,
      assetId: item.asset_id,
      path: item.path,
      label: fileNameOfPath(item.path),
      kind: item.kind,
      isCover: true,
      thumbUrl: thumb ?? null,
      fullUrl: full ?? null,
      missing: item.status === 'missing',
    });
  }

  // 2. Front-matter images (image posts)
  for (const item of work.media?.images ?? []) {
    const resolvedFromRef = resolveMarkdownImage(item.path);
    const thumb =
      (item.asset_id !== null ? assetThumbUrls[item.asset_id] : undefined) ?? resolvedFromRef.url;
    const full =
      (item.asset_id !== null ? assetFullUrls[item.asset_id] : undefined) ??
      resolvedFromRef.url ??
      thumb;
    pushEntry({
      key: `media-${item.asset_id ?? item.path}`,
      assetId: item.asset_id,
      path: item.path,
      label: fileNameOfPath(item.path),
      kind: item.kind,
      isCover:
        (coverAssetId !== null && item.asset_id === coverAssetId) ||
        (coverPath !== null && normalizeRelPath(item.path) === coverPath),
      thumbUrl: thumb ?? null,
      fullUrl: full ?? null,
      missing: item.status === 'missing',
    });
  }

  const durationByAssetId = new Map<string, number | null>();
  for (const wa of workAssets) {
    durationByAssetId.set(wa.asset.id, wa.asset.duration ?? null);
  }

  // 3. Front-matter video
  if (work.media?.video !== null && work.media?.video !== undefined) {
    const vid = work.media.video;
    pushEntry({
      key: `video-${vid.asset_id ?? vid.path}`,
      assetId: vid.asset_id,
      path: vid.path,
      label: fileNameOfPath(vid.path),
      kind: 'video',
      isCover: false,
      thumbUrl: vid.asset_id !== null ? (assetThumbUrls[vid.asset_id] ?? null) : null,
      fullUrl: vid.asset_id !== null ? (assetFullUrls[vid.asset_id] ?? null) : null,
      durationSeconds: vid.asset_id !== null ? (durationByAssetId.get(vid.asset_id) ?? null) : null,
      missing: vid.status === 'missing',
    });
  }

  // 4. Linked workAssets (`GET /api/v1/works/:id/assets`)
  for (const wa of workAssets) {
    if (wa.asset.kind !== 'image' && wa.asset.kind !== 'video') continue;
    const thumb = assetThumbUrls[wa.asset.id] ?? null;
    const full =
      wa.asset.kind === 'video'
        ? (assetFullUrls[wa.asset.id] ?? null)
        : (assetFullUrls[wa.asset.id] ?? thumb);
    pushEntry({
      key: `wa-${wa.role}-${wa.asset.id}`,
      assetId: wa.asset.id,
      path: null,
      label: wa.asset.display_name ?? wa.asset.original_name ?? wa.asset.kind,
      kind: wa.asset.kind,
      isCover: wa.role === 'cover',
      thumbUrl: thumb,
      fullUrl: full,
      durationSeconds: wa.asset.kind === 'video' ? (wa.asset.duration ?? null) : null,
      missing: false,
    });
  }

  // The Mac returns a private file copy as well as the linked library entry.
  // Collapse only an unambiguous match in the strip. Keep Markdown URLs intact.
  const copies = new Map<string, string | null>();
  if (work.storage_mode === 'managed') {
    for (const { asset, role } of workAssets) {
      if (role !== 'body' || !asset.original_name || asset.kind !== 'image') continue;
      const key = JSON.stringify(['assets/' + asset.original_name, asset.bytes, asset.mime_type]);
      copies.set(key, copies.has(key) ? null : asset.id);
    }
  }

  // 5. Any Markdown-referenced media (`GET /api/v1/works/:id/media`) not yet in the strip
  for (const ref of mediaRefs) {
    if (ref.kind !== null && ref.kind !== 'image' && ref.kind !== 'video') continue;
    if (ref.status === 'resolved' && !ref.asset_id && ref.path && ref.kind === 'image') {
      const linked = copies.get(JSON.stringify([ref.path, ref.bytes, ref.mime_type]));
      if (linked && seenAssetIds.has(linked)) continue;
    }
    const isVideo = ref.kind === 'video';
    const signedUrl = ref.url !== null ? client.media.absoluteUrl(ref.url) : null;
    const thumb =
      (ref.asset_id !== null ? assetThumbUrls[ref.asset_id] : undefined) ??
      (isVideo ? null : signedUrl);
    const full =
      (ref.asset_id !== null ? assetFullUrls[ref.asset_id] : undefined) ??
      signedUrl ??
      (isVideo ? null : thumb);
    pushEntry({
      key: `ref-${ref.asset_id ?? ref.src}`,
      assetId: ref.asset_id,
      path: ref.path ?? ref.src,
      label: fileNameOfPath(ref.path ?? ref.src),
      kind: isVideo ? 'video' : 'image',
      isCover: false,
      thumbUrl: thumb ?? null,
      fullUrl: full ?? null,
      durationSeconds:
        isVideo && ref.asset_id !== null ? (durationByAssetId.get(ref.asset_id) ?? null) : null,
      missing: ref.status === 'missing',
    });
  }

  return {
    isVideoReference,
    assets,
    assetThumbUrls,
    assetFullUrls,
    resolveMarkdownImage,
  };
}
