import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CreatePublicationRequestSchema,
  DraftFieldsSchema,
  PublishErrorSchema,
  ResolvePublicationRequestSchema,
  WechatLayoutThemeSchema,
  type CreatePublicationRequest,
  type DraftFields,
  type Publication,
  type PublicationImage,
  type PublicationStatus,
  type PublicationStep,
  type PublicationSummary,
  type PublishError,
  type PublishErrorCode,
  type ResolvePublicationRequest,
  type WechatLayoutTheme,
  placeholderCount,
} from '@qiu-creator/contracts';
import { renderWechatArticle, type WechatLabels } from './wechat-render.js';
import type { AssetService } from '../assets/asset-service.js';
import type { Db } from '../db/database.js';
import { notFound, ServiceError } from '../errors.js';
import type { ChangeFeed } from '../events/change-feed.js';
import type { WorkMediaService } from '../media/work-media.js';
import type { VariantService } from '../variants/variant-service.js';
import type { TextScriptService } from '../works/text-script-service.js';
import type { WorkService } from '../works/work-service.js';
import type { PublishAccountService, RelayTarget } from './accounts.js';
import { PublishFailure } from './errors.js';
import {
  BODY_IMAGE_MAX_BYTES,
  COVER_IMAGE_MAX_BYTES,
  prepareImage,
  sha256,
  UnsupportedImage,
  type Prepared,
} from './images.js';
import type { RelayArticle } from './relay-client.js';

/** One picture of the article, as stored (the API shows the public part). */
interface StoredImage extends PublicationImage {
  /** Image: the Markdown target; figures: their TeX or Mermaid source. */
  source: string;
  /** Placeholder URL in the rendered HTML, replaced by 公眾號's once uploaded. */
  token: string | null;
  /** 公眾號's URL once uploaded or reused. */
  url: string | null;
  inline: boolean;
}

interface PublicationRow {
  id: string;
  work_id: string;
  account_id: string;
  account_name: string;
  work_revision_id: string;
  theme: string;
  action: 'create' | 'update';
  target_media_id: string | null;
  fields: string;
  cover_asset_id: string;
  status: PublicationStatus;
  step: PublicationStep;
  images: string;
  images_reused: number;
  needs: 'images_failed' | 'image_quality' | null;
  decision: string | null;
  error: string | null;
  media_id: string | null;
  relay_version: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** One drawn formula or diagram, decoded. */
const FIGURE_MAX_BYTES = 2 * 1024 * 1024;

/** Placeholder URLs the renderer accepts (`https:`) and nothing else can produce. */
const TOKEN_HOST = 'https://qc-publish.invalid/';

/** Errors that stop the whole send (the relay or 公眾號 is not usable), not one picture. */
const FATAL = new Set<PublishErrorCode>([
  'relay_not_deployed',
  'relay_outdated',
  'relay_token_invalid',
  'relay_unreachable',
  'network_unavailable',
  'wechat_credentials_invalid',
  'wechat_ip_not_whitelisted',
  'wechat_api_unauthorized',
  'wechat_quota_exceeded',
]);

class Cancelled extends Error {}

/**
 * 傳到草稿箱 (QC-137): a long task in this service, so closing the window
 * does not stop it. One send at a time; each step's state is in SQLite, and a
 * send interrupted by a restart starts again from where it was (pictures
 * already on 公眾號 are reused by content hash, so nothing is sent twice).
 */
export class PublicationService {
  private running: { id: string; abort: AbortController } | null = null;
  private loop: Promise<void> | null = null;
  private stopped = true;

  constructor(
    private readonly db: Db,
    private readonly feed: ChangeFeed,
    private readonly deps: {
      accounts: PublishAccountService;
      works: WorkService;
      variants: VariantService;
      media: WorkMediaService;
      assets: AssetService;
      textScripts: TextScriptService;
      /** Figures the App drew, per send: `<dir>/<id>/`. */
      dir: string;
      /** Tests: smaller body-image limit to exercise compression. */
      bodyImageMaxBytes?: number;
    },
  ) {}

  /** Resume sends left `running` by a restart, then work through the queue. */
  start(): void {
    this.stopped = false;
    this.db.prepare("UPDATE publications SET status = 'queued' WHERE status = 'running'").run();
    this.kick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.running?.abort.abort();
    await this.loop;
  }

  // ---- API ------------------------------------------------------------------------

  async create(workId: string, input: CreatePublicationRequest): Promise<Publication> {
    const req = CreatePublicationRequestSchema.parse(input);
    const work = this.deps.works.get(workId);
    if (work.current_revision_id !== req.base_revision) {
      throw new ServiceError(409, 'revision_conflict', 'the work changed since it was confirmed', {
        current_revision: work.current_revision_id,
        base_revision: req.base_revision,
      });
    }
    // The same gaps the publish check blocks on.
    for (const [field, text] of [
      ['title', req.fields.title],
      ['digest', req.fields.digest],
      ['body', work.markdown],
    ] as const) {
      const placeholders = placeholderCount(text);
      if (placeholders > 0) {
        throw new ServiceError(400, 'validation_error', 'the text still has gaps to fill in', {
          field,
          placeholders,
        });
      }
    }
    this.deps.accounts.get(req.account_id);
    const target = await this.deps.accounts.target(req.account_id).catch((err: unknown) => {
      throw err instanceof PublishFailure ? err.toServiceError() : err;
    });
    let cover;
    try {
      cover = this.deps.assets.get(req.cover_asset_id);
    } catch {
      cover = null;
    }
    if (cover === null || cover.kind !== 'image') {
      throw new PublishFailure('cover_missing', 'a cover image is needed').toServiceError();
    }
    let targetMediaId: string | null = null;
    if (req.action === 'update') {
      targetMediaId = this.lastDraft(workId, req.account_id)?.media_id ?? null;
      if (targetMediaId === null) {
        throw new ServiceError(
          400,
          'validation_error',
          'this work has no draft on the account to update',
        );
      }
    }
    const theme =
      (await this.deps.variants.get(workId, 'wechat_mp')).layout_theme_effective ?? 'sujian';
    this.checkFigures(work.markdown, req.fields.title, theme, req.figures);
    const id = randomUUID();
    if (req.figures.length > 0) {
      const dir = this.figureDir(id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'figures.json'),
        JSON.stringify(
          req.figures.map((f, i) => ({
            kind: f.kind,
            source: f.source,
            width: f.width,
            height: f.height,
            file: `${String(i)}.png`,
          })),
        ),
      );
      req.figures.forEach((f, i) => {
        fs.writeFileSync(path.join(dir, `${String(i)}.png`), Buffer.from(f.png_base64, 'base64'));
      });
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO publications (id, work_id, account_id, account_name, work_revision_id, theme,
           action, target_media_id, fields, cover_asset_id, status, step, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'render', ?, ?)`,
      )
      .run(
        id,
        workId,
        target.account.id,
        target.account.name,
        req.base_revision,
        theme,
        req.action,
        targetMediaId,
        JSON.stringify(req.fields),
        req.cover_asset_id,
        now,
        now,
      );
    this.changed(this.row(id));
    this.kick();
    return this.get(id);
  }

  get(id: string): Publication {
    return this.toPublication(this.row(id));
  }

  /**
   * The App's figures must be real PNGs, each once, and each one a formula or
   * diagram of this revision's article (by kind and source): a figure can
   * never stand in for another picture. Otherwise 400, nothing is sent.
   */
  private checkFigures(
    markdown: string,
    title: string,
    theme: WechatLayoutTheme,
    figures: readonly { kind: string; source: string; png_base64: string }[],
  ): void {
    const bad = (message: string, index: number): ServiceError =>
      new ServiceError(400, 'validation_error', message, { field: 'figures', index });
    const wanted = new Set(
      renderWechatArticle(markdown, { theme, mode: 'clipboard', labels: this.labels(null), title })
        .uploads.filter((u) => u.kind !== 'image')
        .map(
          (u) =>
            `${u.kind === 'diagram' ? 'diagram' : u.inline ? 'math-inline' : 'math'}\u0000${u.source}`,
        ),
    );
    const seen = new Set<string>();
    figures.forEach((f, i) => {
      const bytes = Buffer.from(f.png_base64, 'base64');
      if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) throw bad('not a PNG', i);
      if (bytes.length > FIGURE_MAX_BYTES) throw bad('figure too large', i);
      const key = `${f.kind}\u0000${f.source}`;
      if (seen.has(key)) throw bad('the same figure twice', i);
      seen.add(key);
      if (!wanted.has(key)) throw bad('not a formula or diagram of this revision', i);
    });
  }

  /** Recent sends on every work, newest first (匯入任務). */
  recent(limit: number): Publication[] {
    return this.db
      .prepare<[number], PublicationRow>(
        'SELECT * FROM publications ORDER BY created_at DESC, rowid DESC LIMIT ?',
      )
      .all(limit)
      .map((r) => this.toPublication(r));
  }

  forWork(workId: string): { items: Publication[]; summary: PublicationSummary } {
    this.deps.works.get(workId);
    const rows = this.db
      .prepare<[string], PublicationRow>(
        'SELECT * FROM publications WHERE work_id = ? ORDER BY created_at DESC, rowid DESC',
      )
      .all(workId);
    return { items: rows.map((r) => this.toPublication(r)), summary: this.summaryOf(workId, rows) };
  }

  summaries(workIds: readonly string[]): PublicationSummary[] {
    return workIds.map((id) => {
      const rows = this.db
        .prepare<[string], PublicationRow>(
          'SELECT * FROM publications WHERE work_id = ? ORDER BY created_at DESC, rowid DESC',
        )
        .all(id);
      return this.summaryOf(id, rows);
    });
  }

  cancel(id: string): Publication {
    const row = this.row(id);
    if (row.status === 'succeeded' || row.status === 'failed' || row.status === 'cancelled') {
      throw new ServiceError(409, 'job_not_cancellable', 'this send has already ended');
    }
    if (this.running?.id === id) this.running.abort.abort();
    this.finish(id, 'cancelled', null);
    return this.get(id);
  }

  resolve(id: string, input: ResolvePublicationRequest): Publication {
    const { decision } = ResolvePublicationRequestSchema.parse(input);
    const row = this.row(id);
    if (row.status !== 'needs_action') {
      throw new ServiceError(409, 'validation_error', 'this send is not waiting for a decision');
    }
    const images = this.images(row).map((img): StoredImage => {
      if (img.status !== 'failed') return img;
      if (decision === 'skip') return { ...img, status: 'skipped' };
      if (decision === 'accept_quality' && img.error?.code !== 'image_quality_too_low') return img;
      return { ...img, status: 'pending', error: null };
    });
    const stillFailed = images.some((i) => i.status === 'failed');
    this.db
      .prepare(
        `UPDATE publications SET images = ?, decision = ?, needs = ?, status = ?, error = NULL,
           updated_at = ? WHERE id = ?`,
      )
      .run(
        JSON.stringify(images),
        decision === 'accept_quality' ? 'accept_quality' : row.decision,
        stillFailed ? 'images_failed' : null,
        stillFailed ? 'needs_action' : 'queued',
        new Date().toISOString(),
        id,
      );
    this.changed(this.row(id));
    this.kick();
    return this.get(id);
  }

  // ---- runner ---------------------------------------------------------------------

  private kick(): void {
    if (this.stopped || this.loop !== null) return;
    this.loop = this.drain().finally(() => {
      this.loop = null;
      // Something was queued while the last one finished.
      if (!this.stopped && this.next() !== undefined) this.kick();
    });
  }

  /** Resolves when the queue is empty (tests). */
  async idle(): Promise<void> {
    while (this.loop !== null) await this.loop;
  }

  private next(): PublicationRow | undefined {
    return this.db
      .prepare<[], PublicationRow>(
        "SELECT * FROM publications WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1",
      )
      .get();
  }

  private async drain(): Promise<void> {
    for (let row = this.next(); row !== undefined && !this.stopped; row = this.next()) {
      const abort = new AbortController();
      this.running = { id: row.id, abort };
      try {
        await this.run(row, abort.signal);
      } catch (err) {
        if (err instanceof Cancelled || abort.signal.aborted) {
          if (this.row(row.id).status !== 'cancelled') this.finish(row.id, 'cancelled', null);
        } else {
          const failure =
            err instanceof PublishFailure
              ? err
              : new PublishFailure('wechat_error', err instanceof Error ? err.message : 'failed');
          this.finish(row.id, 'failed', failure.toError());
        }
      } finally {
        this.running = null;
      }
    }
  }

  private async run(start: PublicationRow, signal: AbortSignal): Promise<void> {
    this.update(start.id, { status: 'running' });
    const target = await this.deps.accounts.target(start.account_id);
    this.db
      .prepare('UPDATE publications SET relay_version = ? WHERE id = ?')
      .run(target.version, start.id);

    // 1. Lay the article out (once; a resumed send keeps the HTML it made).
    let html = this.readArticle(start.id);
    if (html === null) {
      this.update(start.id, { step: 'render' });
      html = await this.render(start);
    }
    this.check(signal, start.id);

    // 2. Pictures in the article.
    this.update(start.id, { step: 'images' });
    const waiting = await this.uploadImages(start.id, target, signal);
    if (waiting) return;

    // 3. Cover.
    this.update(start.id, { step: 'cover' });
    const thumb = await this.uploadCover(this.row(start.id), target, signal);
    this.check(signal, start.id);

    // 4. Draft.
    this.update(start.id, { step: 'draft' });
    const row = this.row(start.id);
    const fields = DraftFieldsSchema.parse(JSON.parse(row.fields));
    const article: RelayArticle = {
      title: fields.title,
      author: fields.author,
      digest: fields.digest,
      content: this.finalHtml(html, this.images(row)),
      content_source_url: fields.content_source_url,
      thumb_media_id: thumb,
      need_open_comment: fields.need_open_comment,
      only_fans_can_comment: fields.only_fans_can_comment,
    };
    const mediaId = await target.client.saveDraft(article, row.target_media_id, signal);
    this.check(signal, start.id);
    this.db.prepare('UPDATE publications SET media_id = ? WHERE id = ?').run(mediaId, start.id);
    this.finish(start.id, 'succeeded', null);
  }

  private async render(row: PublicationRow): Promise<string> {
    const markdown = this.deps.works.revision(row.work_id, row.work_revision_id).markdown;
    const fields = DraftFieldsSchema.parse(JSON.parse(row.fields));
    const figures = this.figures(row.id);
    const tokens = new Map<string, string>();
    const token = (key: string): string => {
      let t = tokens.get(key);
      if (t === undefined) {
        t = `${TOKEN_HOST}${String(tokens.size + 1)}`;
        tokens.set(key, t);
      }
      return t;
    };
    // Which images can be read: known before rendering, so missing ones show as missing.
    const dry = renderWechatArticle(markdown, {
      theme: this.theme(row.theme),
      mode: 'clipboard',
      labels: this.labels(row.work_id),
      title: fields.title,
    });
    const readable = new Map<string, boolean>();
    for (const u of dry.uploads) {
      if (u.kind !== 'image' || readable.has(u.source)) continue;
      const got = await this.readSource(row.work_id, u.source);
      readable.set(u.source, got !== null);
    }
    const figureOf = (kind: string, source: string) =>
      figures.find((f) => f.kind === kind && f.source === source) ?? null;
    const rendered = renderWechatArticle(markdown, {
      theme: this.theme(row.theme),
      mode: 'preview',
      labels: this.labels(row.work_id),
      title: fields.title,
      image: (src) =>
        readable.get(src) === false
          ? { url: null, missing: true }
          : { url: token(`image:${src}`), missing: false },
      math: (tex, display) => {
        const f = figureOf(display ? 'math' : 'math-inline', tex);
        return f === null
          ? null
          : { src: token(`${f.kind}:${tex}`), width: f.width, height: f.height };
      },
      diagram: (code) => {
        const f = figureOf('diagram', code);
        return f === null
          ? null
          : { src: token(`diagram:${code}`), width: f.width, height: f.height };
      },
    });
    const at = new Date();
    const images: StoredImage[] = rendered.uploads.map((u) => {
      const key =
        u.kind === 'image'
          ? `image:${u.source}`
          : u.kind === 'diagram'
            ? `diagram:${u.source}`
            : `${u.inline ? 'math-inline' : 'math'}:${u.source}`;
      const t = tokens.get(key) ?? null;
      const failCode: PublishErrorCode | null =
        u.kind === 'image'
          ? u.missing
            ? 'image_missing'
            : null
          : t === null
            ? 'figure_missing'
            : null;
      return {
        n: u.n,
        kind: u.kind,
        label: u.label,
        status: failCode === null ? 'pending' : 'failed',
        compressed: false,
        original_bytes: null,
        sent_bytes: null,
        error: failCode === null ? null : new PublishFailure(failCode, failCode).toError(at),
        source: u.source,
        token: t,
        url: null,
        inline: u.inline,
      };
    });
    fs.mkdirSync(this.figureDir(row.id), { recursive: true });
    fs.writeFileSync(path.join(this.figureDir(row.id), 'article.html'), rendered.html);
    this.db
      .prepare('UPDATE publications SET images = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(images), new Date().toISOString(), row.id);
    return rendered.html;
  }

  /** Upload what is pending; true when the send now waits for the user. */
  private async uploadImages(
    id: string,
    target: RelayTarget,
    signal: AbortSignal,
  ): Promise<boolean> {
    const row = this.row(id);
    const images = this.images(row);
    const acceptPoor = row.decision === 'accept_quality';
    let reused = row.images_reused;
    for (const img of images) {
      if (img.status !== 'pending') continue;
      this.check(signal, id);
      try {
        const source = await this.pictureBytes(row, img);
        const key = sha256(source.bytes);
        const cached = this.cached(row.account_id, 'content', key);
        if (cached?.url != null) {
          Object.assign(img, {
            status: 'reused',
            url: cached.url,
            error: null,
            original_bytes: source.bytes.length,
            sent_bytes: null,
          });
          reused += 1;
        } else {
          const prepared = await this.prepare(
            source.bytes,
            source.name,
            this.deps.bodyImageMaxBytes ?? BODY_IMAGE_MAX_BYTES,
          );
          if (prepared.poor && !acceptPoor) {
            throw new PublishFailure('image_quality_too_low', 'only fits at poor quality');
          }
          const url = await target.client.uploadImage(
            prepared.bytes,
            prepared.name,
            prepared.mime,
            signal,
          );
          this.remember(row.account_id, 'content', key, url, null);
          Object.assign(img, {
            status: 'uploaded',
            url,
            original_bytes: source.bytes.length,
            sent_bytes: prepared.bytes.length,
            compressed: prepared.compressed,
            error: null,
          });
        }
      } catch (err) {
        if (signal.aborted) throw new Cancelled();
        if (!(err instanceof PublishFailure) || FATAL.has(err.code)) throw err;
        Object.assign(img, { status: 'failed', error: err.toError() });
      }
      this.db
        .prepare(
          'UPDATE publications SET images = ?, images_reused = ?, updated_at = ? WHERE id = ?',
        )
        .run(JSON.stringify(images), reused, new Date().toISOString(), id);
      this.changed(this.row(id));
    }
    const failed = images.filter((i) => i.status === 'failed');
    if (failed.length === 0) return false;
    const onlyQuality = failed.every((i) => i.error?.code === 'image_quality_too_low');
    const error = new PublishFailure(
      onlyQuality ? 'image_quality_too_low' : 'images_partial_failed',
      'some pictures need a decision',
    ).toError();
    this.db
      .prepare(
        `UPDATE publications SET status = 'needs_action', needs = ?, error = ?, updated_at = ?
         WHERE id = ? AND status = 'running'`,
      )
      .run(
        onlyQuality ? 'image_quality' : 'images_failed',
        JSON.stringify(error),
        new Date().toISOString(),
        id,
      );
    this.changed(this.row(id));
    return true;
  }

  private async uploadCover(
    row: PublicationRow,
    target: RelayTarget,
    signal: AbortSignal,
  ): Promise<string> {
    let asset;
    try {
      asset = this.deps.assets.get(row.cover_asset_id);
    } catch {
      throw new PublishFailure('cover_missing', 'the cover image is gone');
    }
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(this.deps.assets.filePath(asset));
    } catch {
      throw new PublishFailure('cover_missing', 'the cover file cannot be read');
    }
    const key = sha256(bytes);
    const cached = this.cached(row.account_id, 'cover', key);
    if (cached?.media_id != null) return cached.media_id;
    let prepared: Prepared;
    try {
      prepared = await prepareImage(
        bytes,
        asset.original_name ?? 'cover.jpg',
        COVER_IMAGE_MAX_BYTES,
      );
    } catch (err) {
      if (err instanceof UnsupportedImage)
        throw new PublishFailure('wechat_cover_rejected', 'the cover is not a readable image');
      throw err;
    }
    let mediaId: string;
    try {
      mediaId = await target.client.uploadCover(
        prepared.bytes,
        prepared.name,
        prepared.mime,
        signal,
      );
    } catch (err) {
      if (err instanceof PublishFailure && err.code === 'wechat_image_rejected') {
        throw new PublishFailure('wechat_cover_rejected', '公眾號 rejected the cover', err.wx);
      }
      throw err;
    }
    this.remember(row.account_id, 'cover', key, null, mediaId);
    return mediaId;
  }

  // ---- pictures -------------------------------------------------------------------

  private async readSource(
    workId: string,
    src: string,
  ): Promise<{ bytes: Buffer; name: string } | null> {
    if (/^data:image\/[a-z+]+;base64,/i.test(src)) {
      return { bytes: Buffer.from(src.slice(src.indexOf(',') + 1), 'base64'), name: 'image.png' };
    }
    const got = await this.deps.media.readImage(workId, src);
    return 'bytes' in got ? { bytes: got.bytes, name: got.name } : null;
  }

  private async pictureBytes(
    row: PublicationRow,
    img: StoredImage,
  ): Promise<{ bytes: Buffer; name: string }> {
    if (img.kind === 'image') {
      const got = await this.readSource(row.work_id, img.source);
      if (got === null) throw new PublishFailure('image_missing', 'the image file cannot be read');
      return got;
    }
    const kind = img.kind === 'diagram' ? 'diagram' : img.inline ? 'math-inline' : 'math';
    const f = this.figures(row.id).find((x) => x.kind === kind && x.source === img.source);
    if (f === undefined)
      throw new PublishFailure('figure_missing', 'the App did not send this figure');
    return {
      bytes: fs.readFileSync(path.join(this.figureDir(row.id), f.file)),
      name: `${kind}-${String(img.n)}.png`,
    };
  }

  private async prepare(bytes: Buffer, name: string, max: number): Promise<Prepared> {
    try {
      return await prepareImage(bytes, name, max);
    } catch (err) {
      if (err instanceof UnsupportedImage)
        throw new PublishFailure('image_unsupported', 'not a readable image');
      throw err;
    }
  }

  /** The article with 公眾號's URLs; skipped or failed pictures become their label. */
  private finalHtml(html: string, images: readonly StoredImage[]): string {
    let out = html;
    for (const img of images) {
      if (img.token === null) continue;
      const escaped = img.token.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
      if (img.url !== null) {
        out = out.replace(new RegExp(escaped, 'g'), img.url);
      } else {
        out = out.replace(
          new RegExp(`<img[^>]*src="${escaped}"[^>]*>`, 'g'),
          `<span leaf="">【${img.label}】</span>`,
        );
      }
    }
    return out;
  }

  private cached(
    accountId: string,
    kind: 'content' | 'cover',
    key: string,
  ): { url: string | null; media_id: string | null } | undefined {
    return this.db
      .prepare<[string, string, string], { url: string | null; media_id: string | null }>(
        'SELECT url, media_id FROM publish_image_cache WHERE account_id = ? AND kind = ? AND sha256 = ?',
      )
      .get(accountId, kind, key);
  }

  private remember(
    accountId: string,
    kind: 'content' | 'cover',
    key: string,
    url: string | null,
    mediaId: string | null,
  ): void {
    this.db
      .prepare(
        `INSERT INTO publish_image_cache (account_id, kind, sha256, url, media_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (account_id, kind, sha256) DO UPDATE SET url = excluded.url, media_id = excluded.media_id`,
      )
      .run(accountId, kind, key, url, mediaId, new Date().toISOString());
  }

  // ---- storage --------------------------------------------------------------------

  private figureDir(id: string): string {
    return path.join(this.deps.dir, id);
  }

  private figures(
    id: string,
  ): { kind: string; source: string; width: number; height: number; file: string }[] {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.figureDir(id), 'figures.json'), 'utf8')) as {
        kind: string;
        source: string;
        width: number;
        height: number;
        file: string;
      }[];
    } catch {
      return [];
    }
  }

  private readArticle(id: string): string | null {
    try {
      return fs.readFileSync(path.join(this.figureDir(id), 'article.html'), 'utf8');
    } catch {
      return null;
    }
  }

  private theme(raw: string): WechatLayoutTheme {
    const parsed = WechatLayoutThemeSchema.safeParse(raw);
    return parsed.success ? parsed.data : 'sujian';
  }

  /** Placeholders that stay in the article (skipped pictures) follow the work's script. */
  private labels(workId: string | null): WechatLabels {
    const hans = workId === null || this.deps.textScripts.forWork(workId) === 'zh-Hans';
    return {
      placeholder: (n, name) =>
        hans ? `【图 ${String(n)}】${name}` : `【圖 ${String(n)}】${name}`,
      placeholderNote: () => '',
      missing: (name) => (hans ? `图片遗失：${name}` : `圖片遺失：${name}`),
      formula: (n) => `公式 ${String(n)}`,
      diagram: (n) => (hans ? `图表 ${String(n)}` : `圖表 ${String(n)}`),
      footnotes: hans ? '注释' : '註釋',
    };
  }

  private row(id: string): PublicationRow {
    const row = this.db
      .prepare<[string], PublicationRow>('SELECT * FROM publications WHERE id = ?')
      .get(id);
    if (row === undefined) throw notFound('publication');
    return row;
  }

  private images(row: PublicationRow): StoredImage[] {
    return JSON.parse(row.images) as StoredImage[];
  }

  private lastDraft(workId: string, accountId: string): PublicationRow | undefined {
    return this.db
      .prepare<[string, string], PublicationRow>(
        `SELECT * FROM publications WHERE work_id = ? AND account_id = ? AND status = 'succeeded'
           AND media_id IS NOT NULL ORDER BY finished_at DESC, rowid DESC LIMIT 1`,
      )
      .get(workId, accountId);
  }

  private check(signal: AbortSignal, id: string): void {
    if (signal.aborted || this.row(id).status === 'cancelled') throw new Cancelled();
  }

  private update(id: string, change: { status?: PublicationStatus; step?: PublicationStep }): void {
    const row = this.row(id);
    if (row.status === 'cancelled') throw new Cancelled();
    this.db
      .prepare('UPDATE publications SET status = ?, step = ?, updated_at = ? WHERE id = ?')
      .run(change.status ?? row.status, change.step ?? row.step, new Date().toISOString(), id);
    this.changed(this.row(id));
  }

  private finish(
    id: string,
    status: 'succeeded' | 'failed' | 'cancelled',
    error: PublishError | null,
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE publications SET status = ?, error = ?, needs = NULL, updated_at = ?, finished_at = ?
         WHERE id = ?`,
      )
      .run(status, error === null ? null : JSON.stringify(error), now, now, id);
    if (status !== 'failed') fs.rmSync(this.figureDir(id), { recursive: true, force: true });
    this.changed(this.row(id));
  }

  private changed(row: PublicationRow): void {
    this.feed.record('work', row.work_id, 'publication.changed', {
      publication_id: row.id,
      status: row.status,
      step: row.step,
    });
  }

  private summaryOf(workId: string, rows: readonly PublicationRow[]): PublicationSummary {
    const done = rows.filter((r) => r.status === 'succeeded' && r.media_id !== null);
    const drafts = new Map<string, PublicationRow>();
    for (const r of done) if (!drafts.has(r.account_id)) drafts.set(r.account_id, r);
    const lastDone = done[0];
    let current: string | null;
    try {
      current = this.deps.works.get(workId).current_revision_id;
    } catch {
      current = null;
    }
    return {
      work_id: workId,
      count: rows.length,
      last: rows[0] === undefined ? null : this.toPublication(rows[0]),
      drafts: [...drafts.values()].map((r) => ({
        account_id: r.account_id,
        media_id: r.media_id ?? '',
        work_revision_id: r.work_revision_id,
        at: r.finished_at ?? r.updated_at,
      })),
      changed_since:
        lastDone !== undefined && current !== null && lastDone.work_revision_id !== current,
    };
  }

  private toPublication(r: PublicationRow): Publication {
    const error = r.error === null ? null : PublishErrorSchema.safeParse(JSON.parse(r.error));
    return {
      id: r.id,
      work_id: r.work_id,
      account_id: r.account_id,
      account_name: r.account_name,
      work_revision_id: r.work_revision_id,
      theme: this.theme(r.theme),
      action: r.action,
      target_media_id: r.target_media_id,
      fields: DraftFieldsSchema.parse(JSON.parse(r.fields)) satisfies DraftFields,
      status: r.status,
      step: r.step,
      images: this.images(r).map((i) => ({
        n: i.n,
        kind: i.kind,
        label: i.label,
        status: i.status,
        compressed: i.compressed,
        original_bytes: i.original_bytes ?? null,
        sent_bytes: i.sent_bytes ?? null,
        error: i.error,
      })),
      images_reused: r.images_reused,
      needs: r.needs,
      error: error?.success === true ? error.data : null,
      media_id: r.media_id,
      relay_version: r.relay_version,
      created_at: r.created_at,
      updated_at: r.updated_at,
      finished_at: r.finished_at,
    };
  }
}
