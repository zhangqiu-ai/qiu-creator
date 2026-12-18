import type { TokenScope } from '@qiu-creator/contracts';
import { TUS_UPLOAD_PATH } from '@qiu-creator/contracts';

/**
 * `owner` = only the main token (token management).
 * `read_or_own_import` = `read`, or an `import` token reading a job it created
 * itself (the route checks ownership), so import-only agents can follow their work.
 * `any` = every valid token (QC-087: a token reading its own session).
 * `report` = an agent token with `import`, `write` or `propose` (QC-096:
 * reporting its own live status; any token that can change something may
 * say what it is doing).
 */
export type RequiredAccess = TokenScope | 'owner' | 'read_or_own_import' | 'any' | 'report';

/** Scopes that may report agent status (QC-096). */
export const REPORT_SCOPES: readonly TokenScope[] = ['import', 'write', 'propose'];

const WRITE_ROUTES = new Set([
  'PATCH /api/v1/works/:id',
  // QC-051: 最近刪除 keeps works for 30 days, so deleting is reversible. Purging
  // (`/api/v1/trash/works…`) and moving a file to the macOS Trash stay owner-only.
  'DELETE /api/v1/works/:id',
  'POST /api/v1/works/:id/restore',
  'POST /api/v1/works/batch',
  // QC-061: a captured video frame for a card image; writes only the cache.
  'PUT /api/v1/works/:id/thumbnail-frame',
  // QC-062: projects. Deleting one is reversible and never deletes works.
  'POST /api/v1/projects',
  'PUT /api/v1/projects/order',
  'PATCH /api/v1/projects/:id',
  'DELETE /api/v1/projects/:id',
  'POST /api/v1/projects/:id/restore',
  'POST /api/v1/works/batch/projects',
  // QC-113: groups and series inside a project. Metadata only; deleting a
  // group puts its works back in 未分組 and deletes nothing else.
  'POST /api/v1/projects/:id/groups',
  'PATCH /api/v1/projects/:id/groups/:groupId',
  'DELETE /api/v1/projects/:id/groups/:groupId',
  'POST /api/v1/projects/:id/groups/assign',
  'POST /api/v1/works/:id/assets',
  // QC-039: copies an asset into the work's own folder and links it (like linking an asset).
  'POST /api/v1/works/:id/media/attach',
  'DELETE /api/v1/works/:id/assets/:assetId',
  'PUT /api/v1/works/:id/assets/order',
  'POST /api/v1/works/:id/revisions/:rid/restore',
  'POST /api/v1/works/:id/variants',
  'PATCH /api/v1/works/:id/variants/:platform',
  // QC-138: undo fields, and copy fields to other platforms.
  'POST /api/v1/works/:id/variants/:platform/revert',
  'POST /api/v1/works/:id/variants/apply',
  // QC-161 G1: undo a sync or an AI fill, keeping later changes.
  'POST /api/v1/works/:id/variants/undo',
  'POST /api/v1/works/:id/variants/:platform/draft',
  'DELETE /api/v1/works/:id/variants/:platform',
]);

/** Non-GET routes that only read (they sign URLs for files the caller can already read). */
const READ_ROUTES = new Set([
  'POST /api/v1/media/signed-urls',
  // QC-092: scoring content against project rules writes nothing.
  'POST /api/v1/projects/suggestions',
  'POST /api/v1/projects/:id/rules/preview',
]);

/**
 * QC-089: proposing a change to a work's text. Accepting or discarding a
 * proposal is the user's decision, so those routes are not listed (owner only).
 */
const PROPOSE_ROUTES = new Set(['POST /api/v1/works/:id/proposals']);

const IMPORT_ROUTES = new Set([
  'POST /api/v1/works',
  'POST /api/v1/assets/uploads',
  'POST /api/v1/imports/urls',
  'POST /api/v1/jobs/:id/retry',
]);

/**
 * Access needed for an `/api` route, keyed by the matched route pattern.
 * Anything not listed (including future routes) is owner-only, so a new
 * endpoint is never silently opened to agent tokens.
 */
export function requiredAccess(method: string, routeUrl: string | undefined): RequiredAccess {
  if (routeUrl === undefined) return 'read'; // unmatched: authenticated 404
  if (routeUrl === '/api/v1/memory' || routeUrl === '/api/v1/reminders') return 'owner';
  if (routeUrl.startsWith('/api/v1/bot/')) return 'owner';
  if (routeUrl.startsWith('/api/v1/tokens')) return 'owner';
  // QC-230: device pairing code creation and paired device listing/revocation are owner-only
  // (POST /api/v1/devices/pair is unauthenticated and bypasses the bearer hook).
  if (routeUrl === '/api/v1/devices' || routeUrl.startsWith('/api/v1/devices/')) return 'owner';
  // Remote access through the public relay: the owner's alone, reads included.
  if (routeUrl === '/api/v1/relay' || routeUrl.startsWith('/api/v1/relay/')) return 'owner';
  // QC-137: 公眾號 sends, Cloudflare deploys and their records are outward actions
  // and the owner's alone (agents and MCP cannot), reads included.
  if (
    routeUrl.startsWith('/api/v1/publishing/') ||
    routeUrl.startsWith('/api/v1/publications') ||
    routeUrl.startsWith('/api/v1/works/:id/publications')
  ) {
    return 'owner';
  }
  // Backups and restore (QC-030) replace the whole database: the owner's alone, reads included.
  if (routeUrl === '/api/v1/backups' || routeUrl.startsWith('/api/v1/backups/')) return 'owner';
  // AI: keys, consent and anything that spends money are the owner's alone, reads included.
  if (routeUrl === '/api/v1/ai' || routeUrl.startsWith('/api/v1/ai/')) return 'owner';
  // Text AI on a work (QC-022) spends money and sends content to a third party.
  if (routeUrl.startsWith('/api/v1/works/:id/ai/')) return 'owner';
  // 頁間 (QC-208): sending runs the App's AI and clearing deletes the conversation;
  // agents may read it, never drive it.
  if (
    routeUrl.startsWith('/api/v1/works/:id/conversation') &&
    method !== 'GET' &&
    method !== 'HEAD'
  ) {
    return 'owner';
  }
  // Video understanding (QC-023) uploads the user's video to Google and is billed.
  if (routeUrl.startsWith('/api/v1/assets/:id/ai/')) return 'owner';
  if (routeUrl === TUS_UPLOAD_PATH || routeUrl.startsWith(`${TUS_UPLOAD_PATH}/`)) return 'import';
  const key = `${method} ${routeUrl}`;
  // QC-096: agent live status. The app reads it; agents report their own.
  if (key === 'GET /api/v1/agents/activity' || key === 'HEAD /api/v1/agents/activity') {
    return 'owner';
  }
  if (key === 'POST /api/v1/agents/status') return 'report';
  if (key === 'GET /api/v1/session' || key === 'HEAD /api/v1/session') return 'any';
  if (key === 'GET /api/v1/jobs/:id' || key === 'HEAD /api/v1/jobs/:id')
    return 'read_or_own_import';
  if (PROPOSE_ROUTES.has(key)) return 'propose';
  if (IMPORT_ROUTES.has(key)) return 'import';
  if (WRITE_ROUTES.has(key)) return 'write';
  if (READ_ROUTES.has(key)) return 'read';
  if (method === 'GET' || method === 'HEAD') return 'read';
  return 'owner';
}

/** A device managing its own relay certificates; the rest of `/devices` is the owner's. */
const DEVICE_CERTIFICATE_ROUTES = new Set([
  'GET /api/v1/devices/self/certificates',
  'HEAD /api/v1/devices/self/certificates',
  'POST /api/v1/devices/self/certificates',
  'POST /api/v1/devices/self/certificates/renew',
]);

/**
 * Routes a paired mobile device (`kind: 'device'`, QC-230) may call in addition
 * to ordinary read/import/write/any routes. Covers daily creator workflows
 * (AI tasks, 頁間 conversation, WeChat draft sends, asset library actions,
 * proposal confirmations) while keeping Mac-admin routes strictly owner-only
 * (tokens, device management, backups, AI keys/providers, relay deploy
 * & Cloudflare secrets, external mounts, permanent trash, global settings).
 */
const DEVICE_EXTRA_ROUTES = new Set([
  'GET /api/v1/memory',
  'POST /api/v1/memory',
  'GET /api/v1/reminders',
  'POST /api/v1/reminders',
  'GET /api/v1/bot/tasks',
  'POST /api/v1/bot/tasks',
  'GET /api/v1/bot/tasks/:id',
  'POST /api/v1/bot/tasks/:id/cancel',
  'POST /api/v1/bot/tasks/:id/retry',
  'POST /api/v1/bot/tasks/:id/messages',
  'POST /api/v1/bot/tasks/:id/undo',
  'POST /api/v1/bot/tasks/:id/resolve',
  'DELETE /api/v1/bot/tasks/:id/text',
  'DELETE /api/v1/bot/tasks/:id/reply',
  'GET /api/v1/bot/brief',
  'HEAD /api/v1/bot/brief',
  'PATCH /api/v1/bot/brief',
  'GET /api/v1/bot/schedules',
  'HEAD /api/v1/bot/schedules',
  'PATCH /api/v1/bot/schedules/:id',
  'DELETE /api/v1/bot/schedules/:id',
  'POST /api/v1/bot/schedules/:id/restore',
  'POST /api/v1/bot/schedules/:id/run',
  // The phone's owner may agree to a provider's notice (decision 2026-12-16).
  // Withdrawing it, keys and provider settings stay on the Mac.
  'POST /api/v1/ai/providers/:provider/consent',
  // Read-only AI provider/defaults/settings/usage status (no secrets, no key mutations)
  'GET /api/v1/ai/providers',
  'HEAD /api/v1/ai/providers',
  'GET /api/v1/ai/defaults',
  'HEAD /api/v1/ai/defaults',
  'GET /api/v1/ai/settings',
  'HEAD /api/v1/ai/settings',
  'GET /api/v1/ai/usage',
  'HEAD /api/v1/ai/usage',
  // Shared non-secret AI model switcher and output-language / last-model preferences
  'GET /api/v1/ai/models',
  'HEAD /api/v1/ai/models',
  'GET /api/v1/ai/preferences',
  'HEAD /api/v1/ai/preferences',
  'PATCH /api/v1/ai/preferences',
  // AI estimation and job lifecycle
  'POST /api/v1/ai/estimate',
  'POST /api/v1/ai/jobs',
  'GET /api/v1/ai/jobs',
  'HEAD /api/v1/ai/jobs',
  'GET /api/v1/ai/jobs/:id',
  'HEAD /api/v1/ai/jobs/:id',
  'POST /api/v1/ai/jobs/:id/cancel',
  'POST /api/v1/ai/jobs/:id/retry',
  // Prompt library reads and variable preview for mobile AI workflows
  'GET /api/v1/ai/prompts',
  'HEAD /api/v1/ai/prompts',
  'GET /api/v1/ai/prompts/:id',
  'HEAD /api/v1/ai/prompts/:id',
  'POST /api/v1/ai/prompts/preview',
  // Only the initiating device's controls. Claim and report stay local.
  'POST /api/v1/publishing/browser-drafts',
  'GET /api/v1/publishing/browser-drafts/latest',
  'POST /api/v1/publishing/browser-drafts/:id/cancel',
  'HEAD /api/v1/publishing/browser-drafts/latest',
  // WeChat draft send & status (masked account list + publications; never Cloudflare/relay deploy/secrets)
  'GET /api/v1/publishing/accounts',
  'HEAD /api/v1/publishing/accounts',
  'POST /api/v1/works/:id/publications',
  'GET /api/v1/works/:id/publications',
  'HEAD /api/v1/works/:id/publications',
  'GET /api/v1/publications',
  'HEAD /api/v1/publications',
  'GET /api/v1/publications/summary',
  'HEAD /api/v1/publications/summary',
  'GET /api/v1/publications/:id',
  'HEAD /api/v1/publications/:id',
  'POST /api/v1/publications/:id/cancel',
  'POST /api/v1/publications/:id/resolve',
  // Daily creator confirmations & asset library management
  'GET /api/v1/agents/activity',
  'HEAD /api/v1/agents/activity',
  'POST /api/v1/works/:id/projects/:projectId/keep',
  'DELETE /api/v1/works/:id/projects/:projectId',
  'PATCH /api/v1/assets/:id',
  'DELETE /api/v1/assets/:id',
  'POST /api/v1/assets/:id/restore',
  'POST /api/v1/assets/batch',
  'POST /api/v1/proposals/:id/accept',
  'POST /api/v1/proposals/:id/discard',
]);

/** Whether a paired mobile device (`kind: 'device'`) is allowed on an `/api` route (QC-230). */
export function deviceAllowed(method: string, routeUrl: string | undefined): boolean {
  if (routeUrl === undefined) return true; // unmatched: authenticated 404
  if (DEVICE_CERTIFICATE_ROUTES.has(`${method} ${routeUrl}`)) return true;
  // Mac-admin areas explicitly denied to paired devices (even GET where applicable).
  if (routeUrl.startsWith('/api/v1/tokens')) return false;
  if (routeUrl === '/api/v1/devices' || routeUrl.startsWith('/api/v1/devices/')) return false;
  if (routeUrl === '/api/v1/backups' || routeUrl.startsWith('/api/v1/backups/')) return false;
  if (routeUrl === '/api/v1/mounts' || routeUrl.startsWith('/api/v1/mounts/')) return false;
  if (routeUrl === '/api/v1/trash' || routeUrl.startsWith('/api/v1/trash/')) return false;

  // Work/asset AI tasks and 頁間 conversation are core daily creator workflows.
  if (routeUrl.startsWith('/api/v1/works/:id/ai/')) return true;
  if (routeUrl.startsWith('/api/v1/works/:id/conversation')) return true;
  if (routeUrl.startsWith('/api/v1/assets/:id/ai/')) return true;

  const key = `${method} ${routeUrl}`;
  if (DEVICE_EXTRA_ROUTES.has(key)) return true;

  const access = requiredAccess(method, routeUrl);
  return (
    access === 'any' ||
    access === 'read' ||
    access === 'read_or_own_import' ||
    access === 'import' ||
    access === 'write'
  );
}
