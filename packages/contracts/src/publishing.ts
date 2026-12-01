import { z } from 'zod';
import { IdSchema, TimestampSchema } from './entities.js';
import { DELIVERY_LIMITS, WechatLayoutThemeSchema, charCount } from './variants.js';

const DRAFT = DELIVERY_LIMITS.wechat_draft;

/** At most `max` characters, counted in code points like every limit (QC-161 G3). */
const upTo = (max: number) =>
  z
    .string()
    .trim()
    .refine((s) => charCount(s) <= max, `at most ${String(max)} characters`);

/**
 * 公眾號草稿箱直傳 (QC-137, PT-20261129-002). The Mac lays the article out
 * itself and sends it, through the user's own relay Worker on Cloudflare, to
 * the 公眾號 official API, which only creates or updates a draft (never
 * publishes). The relay's source lives in this repository
 * (`services/wechat-relay`) and is deployed into the user's Cloudflare
 * account with the Cloudflare REST API.
 *
 * Secrets: the Cloudflare API Token, the relay URL and its `RELAY_TOKEN` are
 * in the Mac Keychain; the AppSecret only passes through the service on its
 * way into a Worker secret and is never stored, logged or returned. Every
 * response masks what it shows. Deploying, changing secrets and sending are
 * outward actions the owner starts in the App; agents and MCP cannot.
 */

// ---- Errors -----------------------------------------------------------------------

/**
 * Stable error codes for the App's error cards (PT-20261129-002 v17 errors
 * board, plus the deploy failures of the setup board). The HTTP error body
 * carries one of these as `error.code`; a failed send task carries it as
 * `error.code`.
 */
export const PUBLISH_ERROR_CODES = [
  // Mac → Cloudflare (connect and deploy)
  'cloudflare_token_invalid',
  'cloudflare_permission',
  'cloudflare_account_choice',
  'cloudflare_no_subdomain',
  'cloudflare_unreachable',
  'cloudflare_error',
  'relay_name_taken',
  // Mac → relay
  'relay_not_deployed',
  'relay_outdated',
  'relay_token_invalid',
  'relay_unreachable',
  'network_unavailable',
  // relay → 公眾號
  'wechat_credentials_invalid',
  'wechat_ip_not_whitelisted',
  'wechat_api_unauthorized',
  'wechat_quota_exceeded',
  'wechat_image_rejected',
  'wechat_cover_rejected',
  'wechat_draft_missing',
  'wechat_error',
  // On this Mac
  'image_missing',
  'image_unsupported',
  'image_quality_too_low',
  'figure_missing',
  'cover_missing',
  'images_partial_failed',
] as const;
export const PublishErrorCodeSchema = z.enum(PUBLISH_ERROR_CODES);
export type PublishErrorCode = z.infer<typeof PublishErrorCodeSchema>;

/** Where along the way it went wrong, for the error card's label. */
export const PublishErrorSegmentSchema = z.enum([
  'mac',
  'mac_cloudflare',
  'mac_relay',
  'relay_wechat',
]);
export type PublishErrorSegment = z.infer<typeof PublishErrorSegmentSchema>;

export const PUBLISH_ERROR_SEGMENT: Readonly<Record<PublishErrorCode, PublishErrorSegment>> = {
  cloudflare_token_invalid: 'mac_cloudflare',
  cloudflare_permission: 'mac_cloudflare',
  cloudflare_account_choice: 'mac_cloudflare',
  cloudflare_no_subdomain: 'mac_cloudflare',
  cloudflare_unreachable: 'mac_cloudflare',
  cloudflare_error: 'mac_cloudflare',
  relay_name_taken: 'mac_cloudflare',
  relay_not_deployed: 'mac_relay',
  relay_outdated: 'mac_relay',
  relay_token_invalid: 'mac_relay',
  relay_unreachable: 'mac_relay',
  network_unavailable: 'mac_relay',
  wechat_credentials_invalid: 'relay_wechat',
  wechat_ip_not_whitelisted: 'relay_wechat',
  wechat_api_unauthorized: 'relay_wechat',
  wechat_quota_exceeded: 'relay_wechat',
  wechat_image_rejected: 'relay_wechat',
  wechat_cover_rejected: 'relay_wechat',
  wechat_draft_missing: 'relay_wechat',
  wechat_error: 'relay_wechat',
  image_missing: 'mac',
  image_unsupported: 'mac',
  image_quality_too_low: 'mac',
  figure_missing: 'mac',
  cover_missing: 'mac',
  images_partial_failed: 'mac',
};

/**
 * Technical details of an error: codes and the time only (no secrets, no
 * content). `ip` is the caller IP 公眾號 reported with 40164 (Cloudflare's
 * egress), for the 「加進 IP 白名單」 step.
 */
export const PublishErrorSchema = z.object({
  code: PublishErrorCodeSchema,
  segment: PublishErrorSegmentSchema,
  /** 公眾號's own errcode and errmsg when it answered with one. */
  wx_errcode: z.number().int().nullable(),
  wx_errmsg: z.string().nullable(),
  ip: z.string().nullable(),
  at: TimestampSchema,
});
export type PublishError = z.infer<typeof PublishErrorSchema>;

// ---- Accounts and the relay --------------------------------------------------------

/** The relay this App ships; a deployed one with another version is out of date. */
export const RelayInfoSchema = z.object({
  /** `<app version>+<script hash>`, e.g. `0.1.0+3f2a9c1d0b7e`. */
  version: z.string(),
  /** Requests the relay understands; a deployed relay below this cannot be used. */
  protocol: z.number().int().positive(),
});
export type RelayInfo = z.infer<typeof RelayInfoSchema>;

/** A Cloudflare connection: an API Token (in the Keychain) and the account it reaches. */
export const CloudflareConnectionSchema = z.object({
  id: IdSchema,
  account_id: z.string(),
  account_name: z.string(),
  /** The token, masked: `••••1a2b`. */
  token_masked: z.string(),
  /** The account's workers.dev subdomain; null when none is registered yet. */
  workers_subdomain: z.string().nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type CloudflareConnection = z.infer<typeof CloudflareConnectionSchema>;

export const PublishRelaySchema = z.object({
  id: IdSchema,
  connection_id: IdSchema,
  /** The Worker's name in the Cloudflare account. */
  script_name: z.string(),
  /** Masked: `https://qc-wechat-relay.••••.workers.dev`. */
  url_masked: z.string(),
  version: z.string(),
  protocol: z.number().int().positive(),
  deployed_at: TimestampSchema,
  /** Deployed version differs from the one this App ships: offer 重新部署. */
  outdated: z.boolean(),
  /** Deployed protocol is too old to send with: redeploy first. */
  protocol_ok: z.boolean(),
});
export type PublishRelay = z.infer<typeof PublishRelaySchema>;

export const PublishTestResultSchema = z.object({
  at: TimestampSchema,
  /** Mac → relay: reachable, token accepted. */
  relay_ok: z.boolean(),
  /** relay → 公眾號: an access token was issued. Null when the relay step failed. */
  wechat_ok: z.boolean().nullable(),
  error: PublishErrorSchema.nullable(),
});
export type PublishTestResult = z.infer<typeof PublishTestResultSchema>;

export const PublishPlatformSchema = z.enum(['wechat_mp']);
export type PublishPlatform = z.infer<typeof PublishPlatformSchema>;

/**
 * A 公眾號 account the App can send drafts to. The first version has one;
 * the model allows several sharing one relay, each with its own secrets.
 * The AppSecret is nowhere on the Mac.
 */
export const PublishAccountSchema = z.object({
  id: IdSchema,
  platform: PublishPlatformSchema,
  /** The user's name for it (defaults to the Cloudflare account name). */
  name: z.string(),
  /** Masked: `wx12••••cdef`. */
  app_id_masked: z.string(),
  connection: CloudflareConnectionSchema,
  relay: PublishRelaySchema.nullable(),
  last_test: PublishTestResultSchema.nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type PublishAccount = z.infer<typeof PublishAccountSchema>;

/** `GET /api/v1/publishing/accounts`. */
export const PublishAccountsResponseSchema = z.object({
  items: z.array(PublishAccountSchema),
  /** Connections without an account yet (step 1 done, not deployed). */
  connections: z.array(CloudflareConnectionSchema),
  /** The relay this App ships. */
  relay: RelayInfoSchema,
});
export type PublishAccountsResponse = z.infer<typeof PublishAccountsResponseSchema>;

const SecretText = z.string().trim().min(1).max(512);

/** `POST /api/v1/publishing/cloudflare/connect`: step 1 (owner only). */
export const ConnectCloudflareRequestSchema = z.object({
  api_token: SecretText,
  /** Needed when the token reaches several accounts (409 `cloudflare_account_choice` lists them). */
  account_id: z.string().trim().min(1).max(64).optional(),
});
export type ConnectCloudflareRequest = z.input<typeof ConnectCloudflareRequestSchema>;

/** Details of 409 `cloudflare_account_choice`. */
export const CloudflareAccountChoiceSchema = z.object({
  accounts: z.array(z.object({ id: z.string(), name: z.string() })),
});

/** `PUT /api/v1/publishing/cloudflare/:id/token`: 更換 Token (same account). */
export const ReplaceCloudflareTokenRequestSchema = z.object({ api_token: SecretText });
export type ReplaceCloudflareTokenRequest = z.input<typeof ReplaceCloudflareTokenRequestSchema>;

export const WECHAT_APP_ID_PATTERN = /^wx[0-9a-f]{16}$/i;

/** Default Worker name; taken by someone else's Worker → `-2`, `-3`… */
export const RELAY_SCRIPT_NAME = 'qc-wechat-relay';

/** `POST /api/v1/publishing/accounts/deploy`: steps 2 and 3 (owner only). */
export const DeployRelayRequestSchema = z.object({
  connection_id: IdSchema,
  app_id: z.string().trim().regex(WECHAT_APP_ID_PATTERN, 'not a 公眾號 AppID (wx + 16 hex)'),
  /** Passed straight into the Worker secret; never stored on the Mac. */
  app_secret: SecretText,
  name: z.string().trim().min(1).max(60).optional(),
  /** Default `qc-wechat-relay`. */
  script_name: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'lowercase letters, digits and dashes')
    .optional(),
  /**
   * A Worker with this name exists and was not deployed by this App. By
   * default the App deploys under a new name; true replaces it, only after
   * the user confirmed it is theirs.
   */
  overwrite_foreign: z.boolean().default(false),
});
export type DeployRelayRequest = z.input<typeof DeployRelayRequestSchema>;

export const DeployStepSchema = z.enum([
  'check_token',
  'check_name',
  'upload_script',
  'enable_workers_dev',
  'check_relay',
]);
export type DeployStep = z.infer<typeof DeployStepSchema>;

/** Deploy, redeploy and secret changes answer with this. */
export const DeployRelayResponseSchema = z.object({
  account: PublishAccountSchema,
  steps: z.array(DeployStepSchema),
  /** The name asked for was taken by a Worker this App did not deploy; this is the one used. */
  renamed_from: z.string().nullable(),
});
export type DeployRelayResponse = z.infer<typeof DeployRelayResponseSchema>;

/**
 * `GET /api/v1/publishing/cloudflare/:id/name-check?script_name=`: before the
 * AppSecret is asked for, whether the Worker name is free, already this App's
 * relay, or someone else's Worker (then `suggested` is the name a deploy
 * would use instead; deploy it, or deploy `script_name` with
 * `overwrite_foreign` once the user confirmed it is theirs).
 */
export const RelayNameCheckSchema = z.object({
  script_name: z.string(),
  status: z.enum(['free', 'ours', 'foreign']),
  suggested: z.string(),
});
export type RelayNameCheck = z.infer<typeof RelayNameCheckSchema>;

export const RelayNameCheckQuerySchema = z.object({
  script_name: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
    .default(RELAY_SCRIPT_NAME),
});

/** `PUT /api/v1/publishing/accounts/:id/app-secret`: 更換 AppSecret. */
export const ReplaceAppSecretRequestSchema = z.object({ app_secret: SecretText });
export type ReplaceAppSecretRequest = z.input<typeof ReplaceAppSecretRequestSchema>;

/** `DELETE /api/v1/publishing/accounts/:id?delete_worker=true`: 解除連接. */
export const DisconnectQuerySchema = z.object({
  delete_worker: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

// ---- Sending ----------------------------------------------------------------------

/** What the confirm sheet sends along with the article (PT-20261129-002 確認單). */
export const DraftFieldsSchema = z.object({
  /**
   * Limits from `DELIVERY_LIMITS.wechat_draft`, the same the 發布檢查 blocks
   * on (QC-161 G3); counted in code points.
   */
  title: upTo(DRAFT.titleMaxChars).refine((s) => s !== '', 'a title is required'),
  author: upTo(DRAFT.authorMaxChars).default(''),
  /** 摘要; may be empty. */
  digest: upTo(DRAFT.digestMaxChars).default(''),
  content_source_url: z
    .string()
    .trim()
    .max(1024)
    .refine((u) => u === '' || /^https?:\/\//i.test(u), 'an http(s) URL')
    .default(''),
  need_open_comment: z.boolean().default(false),
  only_fans_can_comment: z.boolean().default(false),
});
export type DraftFields = z.infer<typeof DraftFieldsSchema>;

/**
 * A formula or Mermaid diagram the App drew as PNG (the server cannot draw
 * them): matched to the article by kind and source.
 */
export const PublishFigureSchema = z.object({
  kind: z.enum(['math', 'math-inline', 'diagram']),
  source: z.string().max(20_000),
  png_base64: z.string().max(4 * 1024 * 1024),
  width: z.number().positive().max(4000),
  height: z.number().positive().max(4000),
});
export type PublishFigure = z.infer<typeof PublishFigureSchema>;

export const PublishActionSchema = z.enum(['create', 'update']);
export type PublishAction = z.infer<typeof PublishActionSchema>;

/** `POST /api/v1/works/:id/publications` (owner only): 202 with the task. */
export const CreatePublicationRequestSchema = z.object({
  account_id: IdSchema,
  /** The work revision the user confirmed; a newer one returns 409 (nothing is sent). */
  base_revision: IdSchema,
  /**
   * `update` (default when this work already has a draft on the account)
   * rewrites that draft, overwriting edits made in the 公眾號 editor;
   * `create` makes another one.
   */
  action: PublishActionSchema,
  fields: DraftFieldsSchema,
  /** Required: an image asset (公眾號 needs a cover). */
  cover_asset_id: IdSchema,
  figures: z.array(PublishFigureSchema).max(100).default([]),
});
export type CreatePublicationRequest = z.input<typeof CreatePublicationRequestSchema>;

export const PublicationStatusSchema = z.enum([
  'queued',
  'running',
  /** Waiting for the user: some images failed, or one only fits at poor quality. */
  'needs_action',
  'succeeded',
  'failed',
  'cancelled',
]);
export type PublicationStatus = z.infer<typeof PublicationStatusSchema>;

export const PublicationStepSchema = z.enum(['render', 'images', 'cover', 'draft']);
export type PublicationStep = z.infer<typeof PublicationStepSchema>;

export const PublicationImageStatusSchema = z.enum([
  'pending',
  'uploaded',
  /** Already on 公眾號 from an earlier send (same content). */
  'reused',
  'failed',
  /** Left out by the user: a placeholder line stays in the article. */
  'skipped',
]);

export const PublicationImageSchema = z.object({
  /** 1-based, in reading order. */
  n: z.number().int().positive(),
  kind: z.enum(['image', 'math', 'diagram']),
  /** File name, or 「公式 1」-style label from the App's figure. */
  label: z.string(),
  status: PublicationImageStatusSchema,
  /** Shrunk or converted to fit (the original file is untouched). */
  compressed: z.boolean(),
  /** Size of the picture as it is on this Mac, once read. */
  original_bytes: z.number().int().nonnegative().nullable(),
  /** Size sent to 公眾號 (after shrinking); null when reused or not sent. */
  sent_bytes: z.number().int().nonnegative().nullable(),
  error: PublishErrorSchema.nullable(),
});
export type PublicationImage = z.infer<typeof PublicationImageSchema>;

/** What the task waits for while `needs_action`. */
export const PublicationNeedSchema = z.enum(['images_failed', 'image_quality']);

export const PublicationSchema = z.object({
  id: IdSchema,
  work_id: IdSchema,
  account_id: IdSchema,
  /** Account name at the time (accounts can be renamed or removed). */
  account_name: z.string(),
  work_revision_id: IdSchema,
  theme: WechatLayoutThemeSchema,
  action: PublishActionSchema,
  /** The draft an `update` rewrites. */
  target_media_id: z.string().nullable(),
  fields: DraftFieldsSchema,
  status: PublicationStatusSchema,
  step: PublicationStepSchema,
  /** Real counts only. */
  images: z.array(PublicationImageSchema),
  images_reused: z.number().int().nonnegative(),
  needs: PublicationNeedSchema.nullable(),
  error: PublishErrorSchema.nullable(),
  /** The draft's media_id once created or updated. */
  media_id: z.string().nullable(),
  relay_version: z.string().nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  finished_at: TimestampSchema.nullable(),
});
export type Publication = z.infer<typeof PublicationSchema>;

/** `POST /api/v1/publications/:id/resolve` while `needs_action`. */
export const ResolvePublicationRequestSchema = z.object({
  /**
   * `retry` failed images; `skip` them (placeholders stay); `accept_quality`
   * sends an image that only fits at poor quality.
   */
  decision: z.enum(['retry', 'skip', 'accept_quality']),
});
export type ResolvePublicationRequest = z.input<typeof ResolvePublicationRequestSchema>;

/** `GET /api/v1/publications?limit=`: recent sends on every work, newest first (匯入任務). */
export const PublicationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export const PublicationListResponseSchema = z.object({ items: z.array(PublicationSchema) });
export type PublicationListResponse = z.infer<typeof PublicationListResponseSchema>;

/** A work's sends on all accounts: count, the last one and whether it changed since. */
export const PublicationSummarySchema = z.object({
  work_id: IdSchema,
  count: z.number().int().nonnegative(),
  last: PublicationSchema.nullable(),
  /** The last successful send's draft (what `update` would rewrite), per account. */
  drafts: z.array(
    z.object({
      account_id: IdSchema,
      media_id: z.string(),
      work_revision_id: IdSchema,
      at: TimestampSchema,
    }),
  ),
  /** The work changed after the last successful send (已修改未重傳). */
  changed_since: z.boolean(),
});
export type PublicationSummary = z.infer<typeof PublicationSummarySchema>;

/** `GET /api/v1/works/:id/publications`: newest first. */
export const WorkPublicationsResponseSchema = z.object({
  items: z.array(PublicationSchema),
  summary: PublicationSummarySchema,
});
export type WorkPublicationsResponse = z.infer<typeof WorkPublicationsResponseSchema>;

export const PUBLICATION_SUMMARY_WORKS_MAX = 200;

/** `GET /api/v1/publications/summary?work_ids=a,b`: for the works list. */
export const PublicationSummaryQuerySchema = z.object({
  work_ids: z
    .string()
    .transform((v) => [...new Set(v.split(',').map((s) => s.trim()))].filter((s) => s !== ''))
    .pipe(z.array(IdSchema).min(1).max(PUBLICATION_SUMMARY_WORKS_MAX)),
});
export const PublicationSummaryResponseSchema = z.object({
  items: z.array(PublicationSummarySchema),
});
export type PublicationSummaryResponse = z.infer<typeof PublicationSummaryResponseSchema>;
