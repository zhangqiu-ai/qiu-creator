import type { CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AssetRecord,
  ChangeEvent,
  ListAssetsQuery,
  ListAssetsResponse,
  VariantView,
  WorkDetail,
  MediaRef,
} from '@qiu-creator/contracts';
import { rewriteMediaOrigin } from './endpointRouter.ts';

export function pickCopy(
  locale: string,
  copy: { zhHant: string; zhHans: string; en: string },
): string {
  if (locale.startsWith('en')) return copy.en;
  if (locale.toLowerCase().includes('hans') || locale === 'zh-CN') return copy.zhHans;
  return copy.zhHant;
}

export function affectsAssetGrid(
  event: Pick<ChangeEvent, 'entity' | 'entity_id' | 'action' | 'data'>,
  workId?: string,
): boolean {
  if (event.entity === 'work') return event.entity_id === workId;
  if (event.entity !== 'asset') return false;
  // A cache miss builds a thumbnail on demand and emits asset.updated while scrolling.
  return event.action !== 'asset.updated' || !('thumbnail_status' in event.data);
}

export interface AssetPage {
  assets: AssetRecord[];
  semanticCount: number;
  nextOffset: number | null;
}

export const EMPTY_PAGE: AssetPage = { assets: [], semanticCount: 0, nextOffset: null };

export function mergeAssetPage(
  previous: AssetPage,
  response: Pick<ListAssetsResponse, 'items' | 'total' | 'offset' | 'semantic'>,
): AssetPage {
  const split = previous.assets.length - previous.semanticCount;
  const matches = new Map(previous.assets.slice(0, split).map((asset) => [asset.id, asset]));
  for (const item of response.items) matches.set(item.id, item);
  const semantic = new Map<string, AssetRecord>();
  for (const item of previous.assets.slice(split)) {
    if (!matches.has(item.id)) semantic.set(item.id, item);
  }
  for (const { asset } of response.semantic?.items ?? []) {
    if (!matches.has(asset.id)) semantic.set(asset.id, asset);
  }
  // The server counts keyword rows only, before deduplication.
  const offset = response.offset + response.items.length;
  return {
    assets: [...matches.values(), ...semantic.values()],
    semanticCount: semantic.size,
    nextOffset: response.items.length > 0 && offset < response.total ? offset : null,
  };
}

export async function readLibraryPage(
  assets: Pick<CreatorHubClient['assets'], 'list'>,
  previous: AssetPage,
  query: Pick<ListAssetsQuery, 'kind' | 'q' | 'limit'>,
): Promise<AssetPage> {
  const response = await assets.list({ ...query, offset: previous.nextOffset ?? 0 });
  return mergeAssetPage(previous, response);
}

function referencedImageIds(
  media: WorkDetail['media'],
  refs: readonly Pick<MediaRef, 'asset_id' | 'kind'>[],
  variants: readonly Pick<VariantView, 'cover' | 'images'>[],
): Set<string> {
  const ids = new Set<string>();
  const add = (id: string | null | undefined) => {
    if (id) ids.add(id);
  };
  if (media?.cover?.kind === 'image') add(media.cover.item.asset_id);
  for (const image of media?.images ?? []) add(image.asset_id);
  for (const ref of refs) {
    if (ref.kind !== 'video') add(ref.asset_id);
  }
  for (const variant of variants) {
    if (variant.cover && 'asset_id' in variant.cover) add(variant.cover.asset_id);
    for (const id of variant.images) add(id);
  }
  return ids;
}

interface WorkImagesClient {
  workAssets: Pick<CreatorHubClient['workAssets'], 'list'>;
  works: {
    get(id: string): Promise<Pick<WorkDetail, 'media'>>;
    media(id: string): Promise<{ items: Pick<MediaRef, 'asset_id' | 'kind'>[] }>;
  };
  variants: {
    list(id: string): Promise<{ items: Pick<VariantView, 'cover' | 'images'>[] }>;
  };
  assets: Pick<CreatorHubClient['assets'], 'get'>;
}

export async function loadWorkImages(
  client: WorkImagesClient,
  workId: string,
): Promise<AssetRecord[]> {
  const [links, work, refs, variants] = await Promise.all([
    client.workAssets.list(workId),
    client.works.get(workId),
    client.works.media(workId),
    client.variants.list(workId),
  ]);
  const images = new Map(links.items.map(({ asset }) => [asset.id, asset]));
  const missing = [...referencedImageIds(work.media, refs.items, variants.items)].filter(
    (id) => !images.has(id),
  );
  // Linked assets already include their records. Resolve only references outside those links.
  for (let i = 0; i < missing.length; i += 6) {
    const batch = await Promise.all(
      missing.slice(i, i + 6).map(async (id) => {
        try {
          return await client.assets.get(id);
        } catch (err) {
          if (err instanceof Error && 'status' in err && err.status === 404) return null;
          throw err;
        }
      }),
    );
    for (const asset of batch) if (asset) images.set(asset.id, asset);
  }
  return [...images.values()].filter((a) => a.kind === 'image' && !a.deleted_at);
}

export function searchWorkImages(images: AssetRecord[], query: string): AssetRecord[] {
  const term = query.trim().normalize('NFKC').toLowerCase();
  if (!term) return images;
  return images.filter((a) =>
    [a.original_name, a.display_name, a.path, a.alt_text, a.note, ...(a.tags ?? [])].some((value) =>
      value?.normalize('NFKC').toLowerCase().includes(term),
    ),
  );
}

export type PictureState =
  { phase: 'signing' | 'unavailable' | 'failed' } | { phase: 'loading' | 'ready'; uri: string };

export function pictureState(uri: string | undefined): PictureState {
  return uri ? { phase: 'loading', uri } : { phase: 'unavailable' };
}

export function pictureEvent(
  state: PictureState,
  event:
    { type: 'sign' } | { type: 'signed'; uri?: string } | { type: 'loaded' | 'error'; uri: string },
): PictureState {
  if (event.type === 'sign') return { phase: 'signing' };
  if (event.type === 'signed') return pictureState(event.uri);
  // A recycled native image can deliver a late event after a new URL is signed.
  if (!('uri' in state) || state.uri !== event.uri) return state;
  return event.type === 'loaded' ? { phase: 'ready', uri: event.uri } : { phase: 'failed' };
}

type ImageSigner = Pick<CreatorHubClient['media'], 'signedAssetUrls'>;

export async function signImages(
  media: ImageSigner,
  ids: string[],
  variant: 'thumbnail' | 'stream' | 'preview',
) {
  const urls: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 200) {
    const result = await media.signedAssetUrls({ asset_ids: ids.slice(i, i + 200), variant });
    for (const item of result.items) urls[item.asset_id] = item.url;
  }
  return urls;
}

// Signed URLs normally arrive relative. Keep them that way across LAN/remote switches.
export function assetUri(url: string, activeServerUrl: string): string {
  if (!activeServerUrl.trim()) return url;
  return rewriteMediaOrigin(
    url.replace(/^https?:\/\/[^/]+(?=\/media\/v1\/)/i, ''),
    activeServerUrl,
  );
}
