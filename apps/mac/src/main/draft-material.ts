import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient, type CreatorHubClient } from '@qiu-creator/api-client';
import {
  IdSchema,
  SIGNED_MEDIA_PREFIX,
  type MediaRef,
  type VariantView,
  type WorkDetail,
} from '@qiu-creator/contracts';
import { SOURCE_LOCALE, translate } from '@qiu-creator/i18n';
import {
  DEFAULT_WECHAT_THEME,
  renderWechatArticle,
  type WechatLabels,
} from '@qiu-creator/platform-preview/wechat';
import type { DraftRequest } from '../shared/draft-browser.js';
import { readConnection, type AppConfig } from './config.js';
import { sniffImage } from './copy-image.js';
import { HTML_MAX_CHARS, serviceUrl } from './wechat-copy.js';

/** Main process only. File paths and local service URLs never belong in page scripts. */
export interface DraftMaterial {
  title: string;
  body: string;
  summary: string;
  tags: string[];
  images: string[];
  cover: string | null;
  video: string | null;
  blocks: ({ text: string } | { image: string })[];
  /** Images have inert, zero-based data-qc-image indices into images, never local URLs. */
  html?: string;
  verify(): Promise<void>;
  dispose(): Promise<void>;
}

// Local staging budgets, independent of the platform's own acceptance checks.
const MAX_IMAGE = 20 * 1024 * 1024;
const MAX_TOTAL = 160 * 1024 * 1024;
const MAX_ARTICLE_IMAGES = 64;
const MAX_POST_IMAGES = 18;
const EXTENSIONS = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

class DraftError extends Error {
  constructor(readonly code: 'revision' | 'unsupported' | 'material' | 'missing-image' | 'limits') {
    super(code);
  }
}

// Do not surface transport errors, signed URLs, source paths or response bodies to the UI.
function clean(error: unknown): DraftError {
  return error instanceof DraftError ? error : new DraftError('material');
}

async function readVersion(client: CreatorHubClient, request: DraftRequest) {
  const { workId, platform, workRevision, variantRevision } = request;
  if (request.remoteId) {
    const { job } = await client.browserDrafts.latest(workId, platform);
    if (
      !job ||
      job.id !== request.remoteId ||
      job.cancelRequested ||
      job.workRevision !== workRevision ||
      job.variantRevision !== variantRevision ||
      !['preparing', 'opening', 'uploading', 'filling', 'saving'].includes(job.phase)
    )
      throw new DraftError('revision');
  }
  const work = await client.works.get(workId);
  if (work.id !== workId || work.current_revision_id !== workRevision || work.deleted_at != null)
    throw new DraftError('revision');
  if (work.external_state != null && work.external_state !== 'present')
    throw new DraftError('material');
  if (work.type !== 'article' && !(work.type === 'image' && platform === 'xiaohongshu'))
    throw new DraftError('unsupported');
  const view = await client.variants.get(workId, platform);
  if (view.work_id !== workId || view.platform !== platform || view.revision !== variantRevision)
    throw new DraftError('revision');
  return { work, view };
}

interface Picture {
  url: string;
  bytes: number;
  mime: string;
  sha?: string;
}

/** Keep signed, work-relative media separate from authenticated asset streams. */
function articlePicture(base: string, workId: string, ref: MediaRef): Picture {
  if (ref.status === 'remote' || ref.status === 'inline' || ref.status === 'unsupported')
    throw new DraftError('unsupported');
  if (ref.status !== 'resolved' || ref.kind !== 'image' || !ref.url || !ref.mime_type || !ref.bytes)
    throw new DraftError('missing-image');
  const url = serviceUrl(new URL(ref.url, base).href, base);
  if (!url?.pathname.startsWith(`${SIGNED_MEDIA_PREFIX}/works/${workId}/files/`))
    throw new DraftError('material');
  return { url: url.href, bytes: ref.bytes, mime: ref.mime_type };
}

function imageWriter(
  client: CreatorHubClient,
  base: string,
  token: string,
  folder: string,
  signal?: AbortSignal,
) {
  let total = 0;
  const files = new Map<string, string>();
  // A Markdown attachment is an independent copy, often without an asset ID.
  // Match a cover back to its in-body picture by bytes, never by file name.
  const byDigest = new Map<string, string>();
  async function asset(id: string): Promise<Picture> {
    const record = await client.assets.get(id);
    if (record.id !== id || record.deleted_at != null || record.kind !== 'image')
      throw new DraftError('missing-image');
    if ((record.width ?? 0) * (record.height ?? 0) > 64_000_000) throw new DraftError('limits');
    return {
      url: `${base}/api/v1/assets/${id}/stream`,
      bytes: record.bytes,
      mime: record.mime_type,
      sha: record.sha256,
    };
  }

  return async (id: string | null, source?: Picture): Promise<string> => {
    const key = id ?? source?.url;
    if (!key) throw new DraftError('missing-image');
    const cached = files.get(key);
    if (cached) return cached;
    const picture = source ?? (await asset(key));
    const same = picture.sha && byDigest.get(picture.sha);
    if (same) return same;
    const ext = EXTENSIONS.get(picture.mime);
    if (!ext) throw new DraftError('unsupported');
    total += picture.bytes;
    if (picture.bytes > MAX_IMAGE || total > MAX_TOTAL) throw new DraftError('limits');
    const timeout = AbortSignal.timeout(30_000);
    const response = await fetch(picture.url, {
      headers: source ? {} : { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.body) throw new DraftError('missing-image');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      if (
        response.status !== 200 ||
        response.headers.get('content-type')?.split(';')[0] !== picture.mime
      )
        throw new DraftError('missing-image');
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > picture.bytes) throw new DraftError('limits');
        chunks.push(part.value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    const data = Buffer.concat(chunks, size);
    if (sniffImage(data) !== picture.mime.slice('image/'.length)) throw new DraftError('material');
    const digest = createHash('sha256').update(data).digest('hex');
    if (size === 0 || size !== picture.bytes || (picture.sha && digest !== picture.sha))
      throw new DraftError('revision');
    const file = path.join(folder, `${String(files.size + 1).padStart(2, '0')}.${ext}`);
    await writeFile(file, data, { mode: 0o600, flag: 'wx', signal });
    files.set(key, file);
    byDigest.set(digest, file);
    return file;
  };
}

type WriteImage = ReturnType<typeof imageWriter>;
type Body = Pick<DraftMaterial, 'body' | 'images' | 'blocks' | 'html'>;

async function wechat(
  client: CreatorHubClient,
  base: string,
  work: WorkDetail,
  view: VariantView,
  write: WriteImage,
): Promise<Body> {
  const marker = randomUUID();
  const labels: WechatLabels = {
    placeholder: () => marker,
    placeholderNote: () => '',
    missing: () => '',
    formula: () => '',
    diagram: () => '',
    footnotes: translate(SOURCE_LOCALE, 'wechatLayout.footnotes'),
  };
  const options = {
    labels,
    title: work.title,
    theme: view.layout_theme_effective ?? DEFAULT_WECHAT_THEME,
  };
  const rendered = renderWechatArticle(view.body, { ...options, mode: 'clipboard' });
  if (rendered.empty) throw new DraftError('material');
  if (rendered.uploads.length > MAX_ARTICLE_IMAGES || rendered.html.length > HTML_MAX_CHARS)
    throw new DraftError('limits');
  if (
    view.hidden_images.length > 0 ||
    rendered.uploads.some((item) => item.kind !== 'image') ||
    /<(?:img|audio|video)\b/i.test(view.body)
  )
    throw new DraftError('unsupported');
  const images: string[] = [];
  const blocks: DraftMaterial['blocks'] = [];
  const parts = rendered.text.split(marker);
  if (parts.length !== rendered.uploads.length + 1) throw new DraftError('unsupported');
  const media = await client.works.media(work.id);
  if (media.work_id !== work.id || media.revision_id !== work.current_revision_id)
    throw new DraftError('revision');
  const bySource = new Map(media.items.map((ref) => [ref.src, ref]));
  for (const [index, part] of parts.entries()) {
    const text = part.trim();
    if (text) blocks.push({ text });
    const upload = rendered.uploads[index];
    if (!upload) continue;
    const ref = bySource.get(upload.source);
    if (!ref) throw new DraftError('missing-image');
    const image = await write(ref.asset_id, articlePicture(base, work.id, ref));
    images.push(image);
    blocks.push({ image });
  }
  let n = 0;
  const rich = renderWechatArticle(view.body, {
    ...options,
    mode: 'preview',
    image: () => ({ url: `https://draft-image.invalid/${n++}`, missing: false }),
  });
  const html = rich.html.replace(
    /<img src="https:\/\/draft-image\.invalid\/(\d+)"/g,
    '<img data-qc-image="$1"',
  );
  if (n !== images.length || html.includes('src="https://draft-image.invalid/'))
    throw new DraftError('unsupported');
  return {
    body: parts
      .map((p) => p.trim())
      .filter(Boolean)
      .join('\n\n'),
    images,
    blocks,
    html,
  };
}

async function imagePost(work: WorkDetail, view: VariantView, write: WriteImage): Promise<Body> {
  if (
    work.type === 'image' &&
    (!work.media ||
      work.media.front_matter_invalid ||
      work.media.images.some(
        (i) => !i.asset_id || (i.status !== 'present' && view.images.includes(i.asset_id)),
      ))
  )
    throw new DraftError('missing-image');
  if (view.images.length === 0) throw new DraftError('missing-image');
  if (view.images.length > MAX_POST_IMAGES) throw new DraftError('limits');
  const images: string[] = [];
  for (const id of view.images) images.push(await write(id));
  return { body: view.body, images, blocks: [{ text: view.body }] };
}

export async function prepareDraftMaterial(
  config: AppConfig,
  request: DraftRequest,
  signal?: AbortSignal,
): Promise<DraftMaterial> {
  let folder: string | undefined;
  const dispose = async () => {
    if (folder) await rm(folder, { recursive: true, force: true });
    folder = undefined;
  };
  try {
    if (
      !IdSchema.safeParse(request.workId).success ||
      !IdSchema.safeParse(request.workRevision).success
    )
      throw new DraftError('material');
    if (!['wechat_mp', 'xiaohongshu'].includes(request.platform))
      throw new DraftError('unsupported');
    const base = new URL(config.baseUrl);
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) ||
      base.origin !== config.baseUrl
    )
      throw new DraftError('material');
    const conn = readConnection(config, process.env);
    if (!conn.ok) throw new DraftError('material');
    const client = createClient({
      baseUrl: conn.baseUrl,
      token: conn.token,
      fetch: (input, init) => {
        const timeout = AbortSignal.timeout(30_000);
        return fetch(input, {
          ...init,
          redirect: 'error',
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      },
    });
    const { work, view } = await readVersion(client, request);
    if (!view.title.trim()) throw new DraftError('material');
    const verify = async () => {
      try {
        if (!folder) throw new DraftError('material');
        const latest = await readVersion(client, request);
        // Linked media and the default layout can change without a variant edit.
        if (JSON.stringify(latest.view) !== JSON.stringify(view)) throw new DraftError('revision');
      } catch (error) {
        throw clean(error);
      }
    };
    folder = await mkdtemp(path.join(tmpdir(), 'qc-draft-'));
    const write = imageWriter(client, conn.baseUrl, conn.token, folder, signal);
    const article = request.platform === 'wechat_mp';
    const content = article
      ? await wechat(client, conn.baseUrl, work, view, write)
      : await imagePost(work, view, write);
    let cover: string | null = null;
    if (view.cover && !('asset_id' in view.cover)) throw new DraftError('unsupported');
    if (article) {
      if (view.cover) cover = await write(view.cover.asset_id);
    } else {
      // A post's first visible picture is its cover. Never publish a hidden or separate override.
      if (view.cover_source === 'override' && view.cover && view.cover.asset_id !== view.images[0])
        throw new DraftError('unsupported');
      cover = content.images[0] ?? null;
    }
    await verify();
    return {
      ...content,
      title: view.title,
      summary: view.summary ?? '',
      tags: view.tags,
      cover,
      video: null,
      verify,
      dispose,
    };
  } catch (error) {
    await dispose().catch(() => undefined);
    throw clean(error);
  }
}
