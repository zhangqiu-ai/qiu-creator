import { SIGNED_MEDIA_PREFIX } from '@qiu-creator/contracts';
import type { TrafficClass } from './shaper.js';

/**
 * Every route reachable through the public relay (docs/mobile-relay-plan.md
 * §5.2): what the iPhone app calls today. Everything else, new routes
 * included, answers like a route that does not exist. Pairing, certificates,
 * tokens, backups, mounts and AI keys must never be added. GET includes HEAD.
 */
export const RELAY_ROUTES: ReadonlySet<string> = new Set([
  'GET /health',
  'GET /api/v1/session',
  'GET /api/v1/events',
  'GET /api/v1/changes',

  'GET /api/v1/works',
  'POST /api/v1/works',
  'GET /api/v1/works/facets',
  'GET /api/v1/works/:id',
  'PATCH /api/v1/works/:id',
  'DELETE /api/v1/works/:id',
  'GET /api/v1/works/:id/revisions',
  'GET /api/v1/works/:id/revisions/:rid',
  'POST /api/v1/works/:id/revisions/:rid/restore',

  'GET /api/v1/works/:id/media',
  'POST /api/v1/works/:id/media/attach',
  'GET /api/v1/works/:id/generated-images',
  'GET /api/v1/works/:id/assets',
  'POST /api/v1/works/:id/assets',

  'GET /api/v1/works/:id/variants',
  'GET /api/v1/works/:id/variants/:platform',
  'PATCH /api/v1/works/:id/variants/:platform',
  'GET /api/v1/works/:id/variants/:platform/checklist',
  'POST /api/v1/works/:id/variants/undo',

  'GET /api/v1/works/:id/conversation',
  'POST /api/v1/works/:id/conversation/messages',

  'POST /api/v1/works/:id/ai/extract',
  'POST /api/v1/works/:id/ai/extract/estimate',
  'POST /api/v1/works/:id/ai/rewrite',
  'POST /api/v1/works/:id/ai/rewrite/estimate',
  'POST /api/v1/works/:id/ai/jobs/:jobId/accept',
  'GET /api/v1/works/:id/ai/cover-frames',
  'POST /api/v1/works/:id/ai/images',
  'POST /api/v1/works/:id/ai/images/:jobId/keep',
  'DELETE /api/v1/works/:id/ai/images/:jobId/candidates/:index',

  'GET /api/v1/works/:id/publications',
  'POST /api/v1/works/:id/publications',
  // Only the initiating device's controls. Claim and report stay local.
  'POST /api/v1/publishing/browser-drafts',
  'GET /api/v1/publishing/browser-drafts/latest',
  'POST /api/v1/publishing/browser-drafts/:id/cancel',
  'GET /api/v1/publishing/accounts',
  'GET /api/v1/publications/:id',
  'POST /api/v1/publications/:id/cancel',
  'POST /api/v1/publications/:id/resolve',

  'GET /api/v1/projects',
  'GET /api/v1/works/:id/projects',
  'POST /api/v1/works/batch/projects',

  'GET /api/v1/assets',
  'GET /api/v1/assets/:id',
  'DELETE /api/v1/assets/:id',
  'POST /api/v1/assets/:id/ai/video-understanding',
  'POST /api/v1/assets/:id/ai/video-understanding/estimate',

  'POST /api/v1/assets/uploads',
  'POST /api/v1/assets/uploads/tus',
  'HEAD /api/v1/assets/uploads/tus/*',
  'PATCH /api/v1/assets/uploads/tus/*',
  'POST /api/v1/imports/urls',
  'GET /api/v1/jobs/:id',

  'GET /api/v1/ai/providers',
  // Agreeing only (decision 2026-12-16); never its DELETE, keys or provider settings.
  'POST /api/v1/ai/providers/:provider/consent',
  'GET /api/v1/ai/models',
  'GET /api/v1/ai/preferences',
  'PATCH /api/v1/ai/preferences',
  'GET /api/v1/ai/usage',
  'GET /api/v1/ai/jobs/:id',
  'POST /api/v1/ai/jobs/:id/cancel',
  'POST /api/v1/ai/jobs/:id/retry',

  'GET /api/v1/bot/tasks',
  'POST /api/v1/bot/tasks',
  'POST /api/v1/bot/tasks/:id/resolve',
  'POST /api/v1/bot/tasks/:id/cancel',
  'GET /api/v1/bot/tasks/:id',
  'POST /api/v1/bot/tasks/:id/retry',
  'POST /api/v1/bot/tasks/:id/messages',
  'POST /api/v1/bot/tasks/:id/undo',
  'DELETE /api/v1/bot/tasks/:id/text',
  'DELETE /api/v1/bot/tasks/:id/reply',
  'GET /api/v1/bot/brief',
  'PATCH /api/v1/bot/brief',
  'GET /api/v1/bot/schedules',
  'PATCH /api/v1/bot/schedules/:id',
  'DELETE /api/v1/bot/schedules/:id',
  'POST /api/v1/bot/schedules/:id/restore',
  'POST /api/v1/bot/schedules/:id/run',

  'GET /api/v1/memory',
  'POST /api/v1/memory',
  'GET /api/v1/reminders',
  'POST /api/v1/reminders',

  'GET /api/v1/settings/text-script',
  'GET /api/v1/settings/wechat-layout-theme',

  'POST /api/v1/media/signed-urls',
  `GET ${SIGNED_MEDIA_PREFIX}/works/:id/files/*`,
  `GET ${SIGNED_MEDIA_PREFIX}/works/:id/thumbnail`,
  `GET ${SIGNED_MEDIA_PREFIX}/assets/:id/:variant`,
  `GET ${SIGNED_MEDIA_PREFIX}/image-candidates/:jobId/:index`,
]);

export function relayAllowed(method: string, route: string | undefined): route is string {
  if (route === undefined) return false;
  return (
    RELAY_ROUTES.has(`${method} ${route}`) ||
    (method === 'HEAD' && RELAY_ROUTES.has(`GET ${route}`))
  );
}

/** Routes that receive a file. */
export const RELAY_UPLOADS: ReadonlySet<string> = new Set([
  'POST /api/v1/assets/uploads',
  'PATCH /api/v1/assets/uploads/tus/*',
]);

const MEDIA_ROUTES: ReadonlySet<string> = new Set([
  ...RELAY_UPLOADS,
  `GET ${SIGNED_MEDIA_PREFIX}/image-candidates/:jobId/:index`,
]);

export function trafficClassOf(method: string, route: string, variant: unknown): TrafficClass {
  // Only list-sized pictures go ahead of media; a `preview` waits its turn (6.1).
  if (route === `${SIGNED_MEDIA_PREFIX}/assets/:id/:variant`) {
    return variant === 'thumbnail' || variant === 'small' ? 'interactive' : 'media';
  }
  if (route === `${SIGNED_MEDIA_PREFIX}/works/:id/files/*`) {
    return variant === 'small' ? 'interactive' : 'media';
  }
  return MEDIA_ROUTES.has(`${method} ${route}`) ? 'media' : 'interactive';
}
