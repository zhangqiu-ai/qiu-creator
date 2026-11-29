import type { MessageKey } from '@qiu-creator/i18n';

/**
 * 傳到草稿箱 (QC-137, PT-20261129-002 v17): what the App shows about the
 * 公眾號 publishing account, its relay on the user's own Cloudflare, each
 * send and its records. The route is Mac → the user's relay Worker → WeChat;
 * only drafts are made, never published. Secrets never reach the renderer:
 * the AppSecret is typed once, passed to the deploy call and dropped.
 *
 * These are the renderer's own shapes; `draft-gateway.ts` maps the service's
 * API onto them.
 */

/** One leg of 測試連線: Mac → relay, then relay → WeChat. */
export type TestLeg = { ok: true } | { ok: false; code: string; ip?: string | null };

export interface PublishAccount {
  id: string;
  /** 顯示名稱 (「我的账号」). */
  name: string;
  appId: string;
  cloudflare: { accountName: string; permission: string };
  relay: {
    workerName: string;
    url: string;
    version: string;
    /** The version this App needs; newer than `version` means 重新部署. */
    requiredVersion: string;
    deployedAt: string;
  };
  lastTest: { at: string; relay: TestLeg; wechat: TestLeg | null } | null;
  sends: { count: number; last: { at: string; ok: boolean } | null };
}

export type PublishState =
  { status: 'loading' } | { status: 'none' } | { status: 'connected'; account: PublishAccount };

/** Compares dotted versions: is the relay behind what this App needs? */
export function relayOutdated(account: Pick<PublishAccount, 'relay'>): boolean {
  const a = account.relay.version.split('.').map(Number);
  const b = account.relay.requiredVersion.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

// ── sends ────────────────────────────────────────────────────────────

export const SEND_STEPS = ['layout', 'images', 'cover', 'draft'] as const;
export type SendStep = (typeof SEND_STEPS)[number];
export type StepState = 'waiting' | 'running' | 'done' | 'paused' | 'failed';

export interface SendImage {
  n: number;
  label: string;
  kind: 'image' | 'math' | 'diagram';
  status: 'waiting' | 'uploading' | 'done' | 'reused' | 'failed';
  /** Compressed on this Mac: bytes before → after (the file is never changed). */
  compressed?: { from: number; to: number };
  /** Why it failed (a DraftErrorCode). */
  reason?: DraftErrorCode;
}

export type SendAction = 'create' | 'update';

export interface SendTask {
  id: string;
  workId: string;
  title: string;
  action: SendAction;
  /** The revision sent (its number for people). */
  revision: number;
  theme: string;
  steps: Readonly<Record<SendStep, StepState>>;
  images: readonly SendImage[];
  /** running, paused (a picture failed, waiting for a choice; or offline), and the ends. */
  state: 'running' | 'paused' | 'done' | 'failed' | 'cancelled' | 'draft_missing';
  error: DraftError | null;
  startedAt: string;
  finishedAt: string | null;
}

/** Where a send stands for the 排版 row and the work list. */
export function taskCounts(task: Pick<SendTask, 'images'>): { done: number; total: number } {
  const total = task.images.length;
  const done = task.images.filter((i) => i.status === 'done' || i.status === 'reused').length;
  return { done, total };
}

export function isActive(task: Pick<SendTask, 'state'> | null): boolean {
  return task !== null && (task.state === 'running' || task.state === 'paused');
}

/** The draft a work last made (再傳 updates it by default). */
export interface LastDraft {
  at: string;
  revision: number;
  action: SendAction;
  /** The tail of media_id, for the record (it is only an id for updating, not a secret). */
  mediaTail: string;
}

/** What the work list and the 排版 row show about a work's sends. */
export interface WorkDraftSummary {
  count: number;
  last: { at: string; ok: boolean; code: DraftErrorCode | null } | null;
  lastDraft: LastDraft | null;
  running: { done: number; total: number } | null;
  /** The work changed since its draft (the service compares revisions; for the work list). */
  modified: boolean;
}

/** 「已修改，未重傳」: the work changed since the draft was made. */
export function modifiedSince(summary: WorkDraftSummary | null, currentRevision: number): boolean {
  const last = summary?.lastDraft ?? null;
  return last !== null && currentRevision > last.revision;
}

/** One send in the history timeline and its 傳送紀錄 detail. */
export interface SendRecord {
  id: string;
  at: string;
  action: SendAction;
  revision: number;
  theme: string;
  account: string;
  relayVersion: string;
  images: number;
  reused: number;
  ok: boolean;
  code: DraftErrorCode | null;
  durationSec: number | null;
  mediaTail: string | null;
}

/** The fields of the 確認單, taken from the 公眾號 version; edits are written back to it. */
export interface DraftFields {
  title: string;
  author: string;
  digest: string;
  /** The cover's asset id, or null (the send is blocked: a draft must have a cover). */
  coverAssetId: string | null;
  comments: boolean;
  fansOnlyComments: boolean;
  sourceUrl: string;
}

// ── errors ───────────────────────────────────────────────────────────

export const DRAFT_ERROR_CODES = [
  'relay_not_deployed',
  'relay_outdated',
  'relay_token',
  'relay_timeout',
  'app_secret',
  'ip_whitelist',
  'no_permission',
  'quota',
  'image_unsupported',
  'cover_ratio',
  'network',
  'partial_images',
  'draft_missing',
] as const;
export type DraftErrorCode = (typeof DRAFT_ERROR_CODES)[number];

/** Which leg it went wrong on (每張卡先標出錯在哪一段). */
export type DraftSegment = 'mac_relay' | 'relay_wechat' | 'local';

export interface DraftError {
  code: DraftErrorCode;
  segment: DraftSegment;
  at: string;
  /** 40164: the Cloudflare egress IP WeChat saw. */
  ip?: string | null;
  /** Only codes and counts, never a secret: 「errcode 40164」「relay v1.2.0 < v1.3.0」. */
  detail: string;
}

/** Who can fix it: you (here), wait (try later), or the 公眾號 back office. */
export type ErrorOwner = 'you' | 'wait' | 'backstage';

export type ErrorActionId =
  | 'redeploy'
  | 'settings'
  | 'createNew'
  | 'rotateToken'
  | 'retry'
  | 'useCopy'
  | 'rotateSecret'
  | 'retest'
  | 'copyIp'
  | 'openBackstage'
  | 'addedRetry'
  | 'openPermissions'
  | 'tomorrow'
  | 'retryImage'
  | 'skipImage'
  | 'revealImage'
  | 'adjustCrop'
  | 'changeCover'
  | 'cancelSend'
  | 'retryNow'
  | 'retryFailed'
  | 'skipFailed';

export interface ErrorSpec {
  owner: ErrorOwner;
  title: MessageKey;
  body: MessageKey;
  /** The first is the main action. */
  actions: readonly ErrorActionId[];
}

/** Each error: who fixes it, what it says, and what to do next (原型 v17 錯誤畫板). */
export const ERROR_SPECS: Readonly<Record<DraftErrorCode, ErrorSpec>> = {
  relay_not_deployed: {
    owner: 'you',
    title: 'draft.errNotDeployed',
    body: 'draft.errNotDeployedBody',
    actions: ['redeploy', 'settings'],
  },
  relay_outdated: {
    owner: 'you',
    title: 'draft.errOutdated',
    body: 'draft.errOutdatedBody',
    actions: ['redeploy', 'createNew'],
  },
  relay_token: {
    owner: 'you',
    title: 'draft.errRelayToken',
    body: 'draft.errRelayTokenBody',
    actions: ['rotateToken', 'settings'],
  },
  relay_timeout: {
    owner: 'wait',
    title: 'draft.errTimeout',
    body: 'draft.errTimeoutBody',
    actions: ['retry', 'useCopy'],
  },
  app_secret: {
    owner: 'you',
    title: 'draft.errSecret',
    body: 'draft.errSecretBody',
    actions: ['rotateSecret', 'retest'],
  },
  ip_whitelist: {
    owner: 'backstage',
    title: 'draft.errIp',
    body: 'draft.errIpBody',
    actions: ['copyIp', 'openBackstage', 'addedRetry'],
  },
  no_permission: {
    owner: 'backstage',
    title: 'draft.errPermission',
    body: 'draft.errPermissionBody',
    actions: ['openPermissions', 'useCopy'],
  },
  quota: {
    owner: 'wait',
    title: 'draft.errQuota',
    body: 'draft.errQuotaBody',
    actions: ['useCopy', 'tomorrow'],
  },
  image_unsupported: {
    owner: 'you',
    title: 'draft.errImage',
    body: 'draft.errImageBody',
    actions: ['retryImage', 'skipImage', 'revealImage'],
  },
  cover_ratio: {
    owner: 'you',
    title: 'draft.errCoverRatio',
    body: 'draft.errCoverRatioBody',
    actions: ['adjustCrop', 'changeCover'],
  },
  network: {
    owner: 'wait',
    title: 'draft.errNetwork',
    body: 'draft.errNetworkBody',
    actions: ['cancelSend', 'retryNow'],
  },
  partial_images: {
    owner: 'you',
    title: 'draft.errPartial',
    body: 'draft.errPartialBody',
    actions: ['retryFailed', 'skipFailed', 'cancelSend'],
  },
  draft_missing: {
    owner: 'wait',
    title: 'draft.errDraftMissing',
    body: 'draft.errDraftMissingBody',
    actions: ['createNew', 'openBackstage'],
  },
};

// ── the 排版 row ─────────────────────────────────────────────────────

/**
 * Which button leads (原型 v17 入口): before an account is connected 複製 is
 * the main button and 傳到草稿箱 opens a guide; once connected they swap.
 */
export function primaryAction(state: PublishState): 'copy' | 'draft' {
  return state.status === 'connected' ? 'draft' : 'copy';
}
