import { TOOLS } from './tools.js';

/**
 * Route coverage of the MCP adapter (docs/mcp-plan.md §6). Every `/api/v1`
 * route the Mac server registers must be exactly one of:
 *
 * - called by an MCP tool (`routes` in `tools.ts`);
 * - listed in `MCP_EXCLUDED` (or under an `MCP_EXCLUDED_AREAS` prefix) with
 *   the reason agents do not get it;
 * - listed in `MCP_PENDING` with the task that adds its tool.
 *
 * `test/mcp-coverage.test.ts` compares this with the routes the server
 * actually registers, so a new route without a decision here fails
 * `pnpm test`. Keys are `METHOD /pattern`; HEAD follows GET.
 */

/** Routes called by MCP tools, with the tools that call them. */
export function toolRoutes(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const t of TOOLS) {
    for (const r of t.routes) map.set(r, [...(map.get(r) ?? []), t.name]);
  }
  return map;
}

/** Single routes agents do not get through MCP, and why. */
export const MCP_EXCLUDED: Readonly<Record<string, string>> = {
  // Streams and binary media: MCP tools return JSON metadata, never file bytes.
  'GET /api/v1/events': 'SSE stream for the app; agents poll changes_since instead',
  'GET /api/v1/assets/:id/stream': 'binary media bytes; asset_get returns metadata',
  'GET /api/v1/assets/:id/thumbnail': 'binary thumbnail for the app',
  'GET /api/v1/works/:id/thumbnail': 'binary card image for the app',
  'GET /api/v1/works/:id/files/*': 'binary file inside a work folder, served to the app',
  'GET /api/v1/works/:id/media':
    'signed URLs for the app to embed images and videos; work_get lists linked assets',
  'POST /api/v1/media/signed-urls':
    'signed URLs for the app to embed media (originals, thumbnails, small and preview copies)',
  // App helpers.
  'GET /api/v1/works/facets': 'filter-chip counts for the library UI; works_search covers search',
  'GET /api/v1/works/refs': 'id list for the library UI selection; works_search covers search',
  'PUT /api/v1/works/:id/thumbnail-frame': 'internal: caches a video frame for the card image',
  'PUT /api/v1/projects/order':
    '側欄排序屬於使用者介面偏好 (sidebar order is a UI preference of the user)',
  'POST /api/v1/works/:id/variants':
    'deprecated since QC-084 (QC-084 後已棄用): variants are overrides; variant_update writes them',
  'POST /api/v1/works/:id/variants/:platform/draft':
    'deprecated since QC-084 (QC-084 後已棄用): variant_update with reset_all follows the work again',
  // QC-089: accepting or discarding a proposal is the user's decision.
  'POST /api/v1/proposals/:id/accept':
    "owner only: accepting a proposal is the user's decision (使用者確認), never an agent's",
  'POST /api/v1/proposals/:id/discard':
    "owner only: discarding a proposal is the user's decision (使用者確認)",
  // QC-096: the app's view of what agents are doing; agents report their own with agent_status_report.
  'GET /api/v1/agents/activity':
    "owner only: the app's live view of all agents (Agent 即時狀態); an agent reports its own state with agent_status_report",
  // QC-092: keeping or undoing an automatic assignment is the user's decision.
  'POST /api/v1/works/:id/projects/:projectId/keep':
    "owner only: 保留 turns an agent or rule assignment into the user's own (使用者確認)",
  'DELETE /api/v1/works/:id/projects/:projectId':
    'owner only: 復原歸入 undoes an agent or rule assignment (使用者確認); agents use works_assign_projects',
  // QC-103: 作品文字字體. Agents read it through server_status (session text_script).
  'GET /api/v1/settings/text-script':
    'server_status reports text_script (default and project overrides) from GET /api/v1/session',
  'PUT /api/v1/settings/text-script':
    "owner only: which script works are written in is the user's setting (使用者設定)",
  // QC-136: agents read a work's theme through variant_get (layout_theme_effective).
  'GET /api/v1/settings/wechat-layout-theme':
    "the user's last picked 公眾號 theme is the app's default for new works; variant_get already returns each work's effective theme",
  // QC-142: assets_search already returns the index progress (`index`) with every search.
  'GET /api/v1/assets/search-index':
    'assets_search returns the same index status (index) with every query',
  'POST /api/v1/assets/search-index/rebuild':
    'owner only: rebuilding the search index is maintenance the user starts in the app',
  // QC-142 前端: asset_get already returns the recognized text (ocr_text, ocr_status).
  'POST /api/v1/assets/:id/ocr':
    'owner only: 重新辨識 is a button in the app; asset_get returns the text agents need',
  // QC-143: the semantic model is the user's to download and delete (about 413 MB, from the network).
  // QC-150: the status now says which source and proxy the download uses; still the app's consent sheet only.
  'GET /api/v1/assets/semantic-model':
    'assets_search and asset_find_similar return status unavailable when there is no model',
  'POST /api/v1/assets/semantic-model/download':
    "owner only: downloading the semantic model (about 413 MB) needs the user's consent in the app",
  'POST /api/v1/assets/semantic-model/pause': 'owner only: part of the download the user started',
  'DELETE /api/v1/assets/semantic-model':
    "owner only: deleting the semantic model is the user's decision",
  'POST /api/v1/assets/uploads':
    'single-request upload for the app; asset_upload_file always uses the resumable tus path',
  // External folder mounts are the owner's (docs/mcp-plan.md §4).
  'GET /api/v1/mounts': 'external folder mounts are managed by the owner in the app',
  'GET /api/v1/mounts/:id': 'external folder mounts are managed by the owner in the app',
  'POST /api/v1/mounts': 'owner only: mounting external folders',
  'DELETE /api/v1/mounts/:id': 'owner only: unmounting external folders',
  'POST /api/v1/mounts/:id/rescan': 'owner only: rescanning external folders',
  // Asset library management and permanent deletion stay with the owner.
  'PATCH /api/v1/assets/:id': 'owner only: editing asset library metadata',
  'DELETE /api/v1/assets/:id':
    'owner only: deleting library assets (may move files to the macOS Trash)',
  'POST /api/v1/assets/:id/restore': 'owner only: asset 回收站',
  'POST /api/v1/assets/batch': 'owner only: batch asset deletion and restore',
  'DELETE /api/v1/trash': 'owner only: permanent deletion (empty asset 回收站)',
  'DELETE /api/v1/trash/:id': 'owner only: permanent deletion of an asset',
  'DELETE /api/v1/trash/works': 'owner only: permanent deletion (empty work 回收站)',
  'DELETE /api/v1/trash/works/:id': 'owner only: permanent deletion of a work',
  'GET /api/v1/memory': 'Private author preferences and notification permissions',
  'POST /api/v1/memory': 'Private author preferences and notification permissions',
  'GET /api/v1/reminders': 'Private author preferences and notification permissions',
  'POST /api/v1/reminders': 'Private author preferences and notification permissions',
  'GET /api/v1/bot/tasks':
    'Private cross-device assistant history for the owner and paired devices only',
  'POST /api/v1/bot/tasks':
    'Only the author may delegate work that can spend AI credits and edit drafts',
  'POST /api/v1/bot/tasks/:id/resolve': 'Private confirmation by the owner or a paired device',
  'POST /api/v1/bot/tasks/:id/cancel':
    'Only the owner and paired devices can interrupt delegated work',
  // QC-285: the author's own turn with the Bot; an agent has the tools the Bot has.
  'GET /api/v1/bot/tasks/:id':
    'Private creator conversation, only for the owner and paired devices',
  'POST /api/v1/bot/tasks/:id/retry': 'The author tries their own private turn again in the app',
  'POST /api/v1/bot/tasks/:id/messages': 'The author adds to their own private turn in the app',
  'POST /api/v1/bot/tasks/:id/undo':
    'The author takes back what their Bot did; agents restore with work_restore_revision and variants_undo',
  // mobile-bot-cleanup-api: removing Bot messages is done by hand in the app.
  'DELETE /api/v1/bot/tasks/:id/text':
    '刪除對話是使用者在介面上手動做的，不交給外部 Agent (recall: owner and paired devices only)',
  'DELETE /api/v1/bot/tasks/:id/reply':
    '刪除對話是使用者在介面上手動做的，不交給外部 Agent (delete a reply: owner and paired devices only)',
  // QC-288: zero-cost daily brief preferences and paid scheduled work management stay with owner/paired devices.
  'GET /api/v1/bot/brief':
    'Owner and paired device preference for zero-cost daily brief rules; external agents do not configure notifications',
  'PATCH /api/v1/bot/brief':
    'Owner and paired device preference for muting/enabling daily brief rules; external agents cannot change user notification settings',
  'GET /api/v1/bot/schedules':
    'Owner and paired device list of paid scheduled Bot jobs with AI spend caps',
  'PATCH /api/v1/bot/schedules/:id':
    'Owner and paired device editing/pausing of paid scheduled Bot jobs that incur AI spend',
  'DELETE /api/v1/bot/schedules/:id': 'Owner and paired device deletion of paid scheduled Bot jobs',
  'POST /api/v1/bot/schedules/:id/restore':
    'Owner and paired device undo/restore of a deleted paid scheduled Bot job',
  'POST /api/v1/bot/schedules/:id/run':
    'Owner and paired device manual trigger of a missed or scheduled paid Bot job that spends AI credits',
  // QC-208: 頁間. Agents read the conversation with work_conversation_get.
  'POST /api/v1/works/:id/conversation/messages':
    'owner only: Agent 不代替作者驅動 App 內助手，改正文走 `work_update_body`',
  'DELETE /api/v1/works/:id/conversation':
    "owner only: clearing the 頁間 conversation is the author's decision in the app",
};

/** Whole areas agents do not get, by route prefix, and why. */
export const MCP_EXCLUDED_AREAS: readonly { prefix: string; reason: string }[] = [
  // QC-137: 公眾號草稿箱直傳 (PT-20261129-002, decision: agents cannot trigger it).
  {
    prefix: '/api/v1/publishing/',
    reason:
      '對外動作，只由使用者在 App 內按 (browser draft handoff and status, local desktop claim/report, Cloudflare connect, relay deploy and secrets, connection tests)',
  },
  {
    prefix: '/api/v1/works/:id/publications',
    reason:
      '對外動作，只由使用者在 App 內按 (sending to the 公眾號 draft box); its read-only records stay owner-only too: agents have no use for draft media_ids and accounts',
  },
  {
    prefix: '/api/v1/publications',
    reason:
      '對外動作，只由使用者在 App 內按 (a send, its cancel and decisions); records are owner-only like the sends',
  },
  {
    prefix: '/api/v1/ai',
    reason:
      'cloud AI keys, consent, prompts and paid jobs are the user’s own, in the App (agreeing to a notice also on a paired phone, decision 2026-12-16); not offered to agents (decision 2026-11-24 #2)',
  },
  {
    prefix: '/api/v1/works/:id/ai/',
    reason:
      'cloud AI on a work spends money and sends content to a third party (decision 2026-11-24 #2); this includes 用 AI 起草 (rewrite mode draft, QC-161 G9), which also writes the work, and AI filling with its estimate (`extract`, `extract/estimate`, QC-266), going on writing and its estimate (`rewrite`, `rewrite/estimate`) and the free cover picks (`cover-frames`, QC-268), which serve those buttons: only the user starts it in the app',
  },
  {
    prefix: '/api/v1/assets/:id/ai/',
    reason:
      'video understanding uploads the user’s video to a third party (decision 2026-11-24 #2)',
  },
  { prefix: '/api/v1/backups', reason: 'owner only: backups and restore replace the database' },
  { prefix: '/api/v1/tokens', reason: 'owner only: agent token management' },
  {
    prefix: '/api/v1/devices',
    reason:
      'owner/mobile only: local Mac and iPhone/iPad device pairing and revocation, not an external agent tool (QC-230); relay certificates are enrolled only by the user on their own phone and Mac',
  },
  {
    prefix: '/api/v1/relay',
    reason:
      'owner only: opening the Mac to the internet and resetting its keys is done by the user in the app, never by an agent; device certificates are under /api/v1/devices',
  },
  {
    prefix: '/api/v1/assets/uploads/tus',
    reason:
      'tus protocol methods asset_upload_file does not call (it uses POST to create and PATCH to send)',
  },
];

/**
 * Routes whose tools come in a later task. Empty since QC-088; keep the
 * mechanism for routes added before their tools.
 */
export const MCP_PENDING: Readonly<Record<string, string>> = {};

export const MCP_PENDING_AREAS: readonly { prefix: string; reason: string }[] = [];

export type Coverage =
  | { kind: 'tool'; tools: string[] }
  | { kind: 'excluded'; reason: string }
  | { kind: 'pending'; reason: string };

/** How one route is covered, or null when it is not classified. */
export function coverageOf(method: string, url: string): Coverage | null {
  const key = `${method === 'HEAD' ? 'GET' : method} ${url}`;
  const tools = toolRoutes().get(key);
  if (tools !== undefined) return { kind: 'tool', tools };
  const excluded = MCP_EXCLUDED[key];
  if (excluded !== undefined) return { kind: 'excluded', reason: excluded };
  const pending = MCP_PENDING[key];
  if (pending !== undefined) return { kind: 'pending', reason: pending };
  const area = MCP_EXCLUDED_AREAS.find((a) => url === a.prefix || url.startsWith(a.prefix));
  if (area !== undefined) return { kind: 'excluded', reason: area.reason };
  const pendingArea = MCP_PENDING_AREAS.find((a) => url === a.prefix || url.startsWith(a.prefix));
  if (pendingArea !== undefined) return { kind: 'pending', reason: pendingArea.reason };
  return null;
}
