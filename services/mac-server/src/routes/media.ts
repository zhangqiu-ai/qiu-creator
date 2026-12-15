import fs from 'node:fs';
import {
  ErrorResponseSchema,
  IdSchema,
  SignedAssetUrlsRequestSchema,
  SignedAssetUrlsResponseSchema,
  MediaVariantSchema,
  SIGNED_MEDIA_PREFIX,
  SignedAssetVariantSchema,
  WorkIdParamsSchema,
  WorkMediaResponseSchema,
  AttachWorkMediaRequestSchema,
  AttachWorkMediaResponseSchema,
} from '@qiu-creator/contracts';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AssetService } from '../assets/asset-service.js';
import { requirePrincipal, type TokenService } from '../auth/token-service.js';
import { ServiceError } from '../errors.js';
import type { App } from '../http/app-type.js';
import { sendRanged } from '../http/ranged.js';
import { THUMBNAIL_MIME } from '../media/thumbnails.js';
import type { MediaUrlSigner, SignedQuery } from '../media/url-signer.js';
import {
  assetMediaPath,
  workFilePath,
  workThumbnailPath,
  type WorkMediaService,
} from '../media/work-media.js';
import type { WorkAssetLinks } from '../works/work-asset-links.js';
import type { WorkService } from '../works/work-service.js';

const errorResponses = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
};

const WorkFileParamsSchema = z.object({ id: IdSchema, '*': z.string().min(1).max(4096) });
export const SignedQuerySchema = z.object({
  exp: z.string().max(16).optional(),
  p: z.string().max(64).optional(),
  sig: z.string().max(128).optional(),
});
const AssetVariantParamsSchema = z.object({
  id: IdSchema,
  variant: SignedAssetVariantSchema,
});

/** Headers for media opened through a signed URL: no caching past expiry, no sniffing, no referrer. */
export function signedHeaders(reply: FastifyReply, secondsLeft: number): void {
  reply
    .header('cache-control', `private, max-age=${String(Math.min(secondsLeft, 300))}`)
    .header('x-content-type-options', 'nosniff')
    .header('referrer-policy', 'no-referrer')
    .header('content-security-policy', "default-src 'none'; sandbox");
}

function sendWebp(reply: FastifyReply, file: string): FastifyReply {
  const body = fs.readFileSync(file);
  return reply
    .header('content-type', THUMBNAIL_MIME)
    .header('content-length', body.length)
    .send(body);
}

export function registerMediaRoutes(
  app: App,
  media: WorkMediaService,
  assets: AssetService,
  signer: MediaUrlSigner,
  tokens: TokenService,
  links: WorkAssetLinks,
  works: WorkService,
): void {
  /** Verify a signed request and that the principal that asked for it may still read. */
  const verify = (pathname: string, query: SignedQuery): number => {
    const { principalId, secondsLeft } = signer.verify(pathname, query);
    if (tokens.readerById(principalId) === null) {
      throw new ServiceError(403, 'forbidden', 'media link is invalid or expired');
    }
    return secondsLeft;
  };

  app.get(
    '/api/v1/works/:id/media',
    {
      schema: {
        description:
          "List the image/video/audio references in the work's current Markdown and resolve each one: managed works serve `assets/…` inside the work folder; external works resolve relative to the note and may point anywhere inside the mount, never outside it, and never through a symlink. Referenced external files are registered as assets in place (never moved) and linked to the work. Each resolved item carries a short-lived signed `url` that works without an Authorization header.",
        params: WorkIdParamsSchema,
        response: { 200: WorkMediaResponseSchema, ...errorResponses },
      },
    },
    (req) => media.resolve(req.params.id, requirePrincipal(req.principal).id),
  );

  app.post(
    '/api/v1/works/:id/media/attach',
    {
      schema: {
        description:
          "Make an asset usable from a managed work's Markdown (QC-039): its file is copied into the work's own `assets/` folder (an independent copy; the same content is reused, a different file with the same name gets `-2`, `-3`… and nothing is overwritten) and the asset is linked to the work. Answers `src` for `![](src)`. An article's Markdown is not written: the editor saves it with `base_revision` as usual. A managed image or video work also gets the file in its front matter (an image joins the post's images, a video becomes the video; a new revision). 404 for an unknown work or asset, 409 `asset_in_trash`, 409 `asset_file_missing`, 409 `attach_external_unsupported` for external (mounted) works, whose folders are never written.",
        params: WorkIdParamsSchema,
        body: AttachWorkMediaRequestSchema,
        response: {
          200: AttachWorkMediaResponseSchema,
          409: ErrorResponseSchema,
          ...errorResponses,
        },
      },
    },
    (req) => links.attach(req.params.id, req.body.asset_id),
  );

  app.get(
    '/api/v1/works/:id/files/*',
    {
      schema: {
        description:
          'Stream one media file of a work (path relative to the work folder, or to the mount root for external works) with Range support. Bearer-authenticated twin of the signed `/media/v1/works/:id/files/*`.',
        params: WorkFileParamsSchema,
      },
    },
    async (req, reply) => {
      const target = await media.openWorkFile(req.params.id, req.params['*']);
      reply.header('x-content-type-options', 'nosniff');
      return sendRanged(req, reply, target);
    },
  );

  app.post(
    '/api/v1/media/signed-urls',
    {
      schema: {
        description:
          'Short-lived signed URLs for asset files, thumbnails or smaller copies (`small`, `preview`; images only), for `<img>`/`<video>` elements that cannot send an Authorization header.',
        body: SignedAssetUrlsRequestSchema,
        response: { 200: SignedAssetUrlsResponseSchema, ...errorResponses },
      },
    },
    (req) => {
      const { variant } = req.body;
      const principal = requirePrincipal(req.principal);
      const expiresAt = signer.expiry();
      const items = req.body.asset_ids.map((assetId) => {
        const { sha256 } = assets.get(assetId); // 404 for unknown assets
        return {
          asset_id: assetId,
          url: signer.sign(assetMediaPath(assetId, variant), principal.id, expiresAt).url,
          cache_key: `asset:${assetId}:${sha256.slice(0, 16)}:${variant}`,
        };
      });
      return { items, expires_at: expiresAt.toISOString() };
    },
  );

  // ---- Signed routes: no bearer token; the signature is the credential. ----

  app.get(
    `${SIGNED_MEDIA_PREFIX}/works/:id/files/*`,
    {
      schema: {
        description:
          'Signed media file of a work (from `GET /api/v1/works/:id/media`). Needs `exp`, `p` and `sig` from the signed URL; supports Range, `ETag`, `If-Range` and `If-None-Match`. With `variant` (`small`, `preview`) a smaller WebP copy of an image, without Range; whoever may open the file may open those, so the signature does not cover it.',
        security: [],
        params: WorkFileParamsSchema,
        querystring: SignedQuerySchema.extend({ variant: MediaVariantSchema.optional() }),
      },
    },
    async (req, reply) => {
      const secondsLeft = verify(workFilePath(req.params.id, req.params['*']), req.query);
      const { variant } = req.query;
      if (variant !== undefined) {
        const copy = await media.workFileVariant(req.params.id, req.params['*'], variant);
        signedHeaders(reply, secondsLeft);
        return sendWebp(reply, copy.file);
      }
      const target = await media.openWorkFile(req.params.id, req.params['*']);
      signedHeaders(reply, secondsLeft);
      return sendRanged(req, reply, target, { validate: true });
    },
  );

  app.get(
    `${SIGNED_MEDIA_PREFIX}/works/:id/thumbnail`,
    {
      schema: {
        description:
          'Signed library card image of a work (QC-061), from `card_image.url` in the works list. Same image and errors as `GET /api/v1/works/:id/thumbnail`.',
        security: [],
        params: z.object({ id: IdSchema }),
        querystring: SignedQuerySchema.extend({ v: z.string().max(32).optional() }),
      },
    },
    async (req, reply) => {
      const secondsLeft = verify(workThumbnailPath(req.params.id), req.query);
      const { file, version } = await works.cardImageFile(req.params.id);
      signedHeaders(reply, secondsLeft);
      // Same URL for the whole signing period: let the browser keep it that long.
      if (req.query.v === version) {
        reply.header('cache-control', `private, max-age=${String(secondsLeft)}, immutable`);
      }
      const body = fs.readFileSync(file);
      return reply
        .header('etag', `"${version}"`)
        .header('content-type', THUMBNAIL_MIME)
        .header('content-length', body.length)
        .send(body);
    },
  );

  app.get(
    `${SIGNED_MEDIA_PREFIX}/assets/:id/:variant`,
    {
      schema: {
        description:
          'Signed asset file (`stream`, with Range, `ETag`, `If-Range` and `If-None-Match`), thumbnail or smaller copy (`small`, `preview`) of an image (from `POST /api/v1/media/signed-urls`).',
        security: [],
        params: AssetVariantParamsSchema,
        querystring: SignedQuerySchema,
      },
    },
    async (req, reply) => {
      const { id, variant } = req.params;
      const secondsLeft = verify(assetMediaPath(id, variant), req.query);
      signedHeaders(reply, secondsLeft);
      if (variant === 'stream') {
        return sendRanged(req, reply, assets.streamTarget(id), { validate: true });
      }
      if (variant === 'thumbnail') return sendWebp(reply, await assets.thumbnailFile(id));
      return sendWebp(reply, (await assets.variantFile(id, variant)).file);
    },
  );
}
