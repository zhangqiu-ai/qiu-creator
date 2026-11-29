import type {
  CloudflareConnection,
  Publication,
  PublicationSummary,
  PublishAccount,
  PublishError,
  PublishErrorCode,
  PublishTestResult,
  RelayInfo,
} from '@qiu-creator/contracts';
import type { MessageKey } from '@qiu-creator/i18n';

/**
 * 傳到草稿箱 (QC-137, PT-20261129-002 v17): what the screens show about the
 * 公眾號 account, its relay on the user's own Cloudflare, each send and its
 * records, read from the service's publishing API. The route is Mac → the
 * user's relay Worker → WeChat; only drafts are made, never published.
 * Secrets never reach the renderer except the ones typed in: a Token or an
 * AppSecret goes into one request and the field is emptied.
 */

export type PublishState =
  | { status: 'loading' }
  | {
      status: 'none';
      /** Step 1 done (Cloudflare connected) but nothing deployed: setup resumes at step 2. */
      connection: CloudflareConnection | null;
      shipped: RelayInfo | null;
    }
  | { status: 'connected'; account: PublishAccount; shipped: RelayInfo };

/** The first account (the first version has one). */
export function stateOf(res: {
  items: readonly PublishAccount[];
  connections: readonly CloudflareConnection[];
  relay: RelayInfo;
}): PublishState {
  const account = res.items[0];
  if (account !== undefined) return { status: 'connected', account, shipped: res.relay };
  return { status: 'none', connection: res.connections[0] ?? null, shipped: res.relay };
}

/** The relay can send at all (a too old protocol must be redeployed first). */
export function canSend(state: PublishState): boolean {
  return (
    state.status === 'connected' && state.account.relay !== null && state.account.relay.protocol_ok
  );
}

// ── sends ────────────────────────────────────────────────────────────

export const SEND_STEPS = ['layout', 'images', 'cover', 'draft'] as const;
export type SendStep = (typeof SEND_STEPS)[number];
export type StepState = 'waiting' | 'running' | 'done' | 'paused' | 'failed';

export interface SendImage {
  n: number;
  label: string;
  kind: 'image' | 'math' | 'diagram';
  status: 'waiting' | 'uploading' | 'done' | 'reused' | 'failed' | 'skipped';
  /** Compressed or converted on this Mac: bytes before → after (the file is never changed). */
  compressed: { from: number; to: number } | null;
  reason: PublishErrorCode | null;
}

export type SendAction = 'create' | 'update';

/** One send as the screens show it (a Publication, with its steps worked out). */
export interface SendTask {
  id: string;
  workId: string;
  title: string;
  account: string;
  action: SendAction;
  revisionId: string;
  theme: string;
  steps: Readonly<Record<SendStep, StepState>>;
  images: readonly SendImage[];
  reused: number;
  /** running, paused (waiting for a choice), and the ends. */
  state: 'running' | 'paused' | 'done' | 'failed' | 'cancelled' | 'draft_missing';
  error: DraftError | null;
  mediaTail: string | null;
  relayVersion: string | null;
  startedAt: string;
  finishedAt: string | null;
}

/** An error card's facts: only codes, the IP for 40164 and the time — never a secret. */
export interface DraftError {
  code: PublishErrorCode;
  segment: PublishError['segment'];
  at: string;
  ip: string | null;
  detail: string;
  /** image_quality_too_low and partial failures: which picture. */
  image: { n: number; label: string } | null;
}

const STEP_OF: Readonly<Record<Publication['step'], SendStep>> = {
  render: 'layout',
  images: 'images',
  cover: 'cover',
  draft: 'draft',
};

export function draftError(
  e: PublishError,
  image: { n: number; label: string } | null = null,
): DraftError {
  const wx = e.wx_errcode === null ? null : `errcode ${String(e.wx_errcode)}`;
  return {
    code: e.code,
    segment: e.segment,
    at: e.at,
    ip: e.ip,
    detail: wx === null ? e.code : `${wx} · ${e.code}`,
    image,
  };
}

/** The tail of a media_id for the record (only an id for updating, not a secret). */
export function mediaTail(id: string | null): string | null {
  return id === null ? null : id.slice(-4);
}

/** A Publication as the screens show it. */
export function taskOf(p: Publication): SendTask {
  const at = SEND_STEPS.indexOf(STEP_OF[p.step]);
  const succeeded = p.status === 'succeeded';
  const paused = p.status === 'needs_action';
  const failed = p.status === 'failed';
  const running = p.status === 'running' || p.status === 'queued';
  const steps = {} as Record<SendStep, StepState>;
  for (const [i, s] of SEND_STEPS.entries()) {
    let st: StepState = 'waiting';
    if (succeeded || i < at) st = 'done';
    else if (i === at) st = paused ? 'paused' : failed ? 'failed' : running ? 'running' : 'waiting';
    steps[s] = st;
  }
  if (paused) steps.images = 'failed';
  const firstPending = p.images.find((i) => i.status === 'pending')?.n ?? null;
  const images: SendImage[] = p.images.map((i) => ({
    n: i.n,
    label: i.label,
    kind: i.kind,
    status:
      i.status === 'pending'
        ? running && p.step === 'images' && i.n === firstPending
          ? 'uploading'
          : 'waiting'
        : i.status === 'uploaded'
          ? 'done'
          : i.status,
    compressed:
      i.compressed && i.original_bytes !== null && i.sent_bytes !== null
        ? { from: i.original_bytes, to: i.sent_bytes }
        : null,
    reason: i.error?.code ?? null,
  }));
  const quality =
    p.needs === 'image_quality'
      ? p.images.find((i) => i.error?.code === 'image_quality_too_low')
      : undefined;
  const failedImages = p.images.filter((i) => i.status === 'failed');
  let error: DraftError | null = null;
  // Pictures that failed: the card says where the picture itself failed (relay → WeChat, 40005).
  const partial =
    (p.error?.code ?? null) === 'images_partial_failed' || (p.error === null && paused);
  if (partial && failedImages.length > 0) {
    const first = failedImages[0];
    const own = first?.error ?? null;
    const wx = own?.wx_errcode ?? null;
    error = {
      code: 'images_partial_failed',
      segment: own?.segment ?? 'relay_wechat',
      at: own?.at ?? p.updated_at,
      ip: null,
      detail: `${wx === null ? (own?.code ?? 'uploadimg') : `errcode ${String(wx)}`} · ${String(failedImages.length)}/${String(p.images.length)}`,
      image: first === undefined ? null : { n: first.n, label: first.label },
    };
  } else if (p.error !== null) {
    error = draftError(
      p.error,
      quality === undefined ? null : { n: quality.n, label: quality.label },
    );
  } else if (quality?.error != null) {
    error = draftError(quality.error, { n: quality.n, label: quality.label });
  }
  const state: SendTask['state'] = running
    ? 'running'
    : paused
      ? 'paused'
      : succeeded
        ? 'done'
        : p.status === 'cancelled'
          ? 'cancelled'
          : p.error?.code === 'wechat_draft_missing'
            ? 'draft_missing'
            : 'failed';
  return {
    id: p.id,
    workId: p.work_id,
    title: p.fields.title,
    account: p.account_name,
    action: p.action,
    revisionId: p.work_revision_id,
    theme: p.theme,
    steps,
    images,
    reused: p.images_reused,
    state,
    error,
    mediaTail: mediaTail(p.media_id),
    relayVersion: p.relay_version,
    startedAt: p.created_at,
    finishedAt: p.finished_at,
  };
}

/** Where a send stands for the 排版 row, the work list and 匯入任務. */
export function taskCounts(task: Pick<SendTask, 'images'>): { done: number; total: number } {
  const total = task.images.length;
  const done = task.images.filter(
    (i) => i.status === 'done' || i.status === 'reused' || i.status === 'skipped',
  ).length;
  return { done, total };
}

export function isActive(task: Pick<SendTask, 'state'> | null): boolean {
  return task !== null && (task.state === 'running' || task.state === 'paused');
}

/** The draft a work last made on the account (再傳 updates it by default). */
export interface LastDraft {
  at: string;
  revisionId: string;
  mediaTail: string;
}

/** What the work list and the 排版 row show about a work's sends. */
export interface WorkDraftSummary {
  count: number;
  last: { at: string; ok: boolean; code: PublishErrorCode | null } | null;
  lastDraft: LastDraft | null;
  /** The last send, while it runs. */
  running: SendTask | null;
  /** 「已修改，未重傳」: the work changed after the last good send. */
  modified: boolean;
}

export function summaryOf(s: PublicationSummary, accountId: string | null): WorkDraftSummary {
  const last = s.last;
  const draft = s.drafts.find((d) => accountId === null || d.account_id === accountId) ?? null;
  const task = last === null ? null : taskOf(last);
  return {
    count: s.count,
    last:
      last === null || task === null || isActive(task)
        ? null
        : {
            at: last.finished_at ?? last.updated_at,
            ok: last.status === 'succeeded',
            code: last.error?.code ?? null,
          },
    lastDraft:
      draft === null
        ? null
        : { at: draft.at, revisionId: draft.work_revision_id, mediaTail: draft.media_id.slice(-4) },
    running: task !== null && isActive(task) ? task : null,
    modified: s.changed_since,
  };
}

/** One send in the history timeline and its 傳送紀錄 detail. */
export interface SendRecord {
  id: string;
  at: string;
  action: SendAction;
  revisionId: string;
  theme: string;
  account: string;
  relayVersion: string;
  images: number;
  reused: number;
  ok: boolean;
  code: PublishErrorCode | null;
  durationSec: number | null;
  mediaTail: string | null;
}

export function recordOf(p: Publication): SendRecord {
  const end = p.finished_at;
  return {
    id: p.id,
    at: end ?? p.updated_at,
    action: p.action,
    revisionId: p.work_revision_id,
    theme: p.theme,
    account: p.account_name,
    relayVersion: p.relay_version ?? '',
    images: p.images.length,
    reused: p.images_reused,
    ok: p.status === 'succeeded',
    code: p.error?.code ?? null,
    durationSec:
      end === null
        ? null
        : Math.max(0, Math.round((Date.parse(end) - Date.parse(p.created_at)) / 1000)),
    mediaTail: mediaTail(p.media_id),
  };
}

/** The fields of the 確認單, taken from the 公眾號 version; title and cover are written back to it. */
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

/** 測試連線's two legs, and the IP to add when WeChat answered 40164. */
export function testLegs(t: PublishTestResult): {
  relay: boolean;
  wechat: boolean | null;
  code: string | null;
  ip: string | null;
} {
  const e = t.error;
  return {
    relay: t.relay_ok,
    wechat: t.wechat_ok,
    code: e === null ? null : e.wx_errcode === null ? e.code : String(e.wx_errcode),
    ip: e?.code === 'wechat_ip_not_whitelisted' ? e.ip : null,
  };
}

// ── errors ───────────────────────────────────────────────────────────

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
  | 'acceptQuality'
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

const spec = (
  owner: ErrorOwner,
  title: MessageKey,
  body: MessageKey,
  actions: readonly ErrorActionId[],
): ErrorSpec => ({ owner, title, body, actions });

/**
 * Each error: who fixes it, what it says, and what to do next (原型 v17 錯誤
 * 畫板 and the deploy failures). The Cloudflare ones show in 設定 too.
 */
export const ERROR_SPECS: Readonly<Record<PublishErrorCode, ErrorSpec>> = {
  cloudflare_token_invalid: spec('you', 'draft.failInvalid', 'draft.failInvalidBody', ['settings']),
  cloudflare_permission: spec('you', 'draft.failForbidden', 'draft.failForbiddenBody', [
    'settings',
  ]),
  cloudflare_account_choice: spec('you', 'draft.accountChoice', 'draft.s1Check', ['settings']),
  cloudflare_no_subdomain: spec('you', 'draft.failNoSubdomain', 'draft.failNoSubdomainBody', [
    'settings',
  ]),
  cloudflare_unreachable: spec('wait', 'draft.failUnreachable', 'draft.failUnreachableBody', [
    'retry',
  ]),
  cloudflare_error: spec('wait', 'draft.failCloudflare', 'draft.failCloudflareBody', ['retry']),
  relay_name_taken: spec('you', 'draft.failExists', 'draft.failExistsBody', ['settings']),
  relay_not_deployed: spec('you', 'draft.errNotDeployed', 'draft.errNotDeployedBody', [
    'redeploy',
    'settings',
  ]),
  relay_outdated: spec('you', 'draft.errOutdated', 'draft.errOutdatedBody', [
    'redeploy',
    'createNew',
  ]),
  relay_token_invalid: spec('you', 'draft.errRelayToken', 'draft.errRelayTokenBody', [
    'rotateToken',
    'settings',
  ]),
  relay_unreachable: spec('wait', 'draft.errTimeout', 'draft.errTimeoutBody', ['retry', 'useCopy']),
  network_unavailable: spec('wait', 'draft.errNetwork', 'draft.errNetworkBody', [
    'retryNow',
    'cancelSend',
  ]),
  wechat_credentials_invalid: spec('you', 'draft.errSecret', 'draft.errSecretBody', [
    'rotateSecret',
    'retest',
  ]),
  wechat_ip_not_whitelisted: spec('backstage', 'draft.errIp', 'draft.errIpBody', [
    'copyIp',
    'openBackstage',
    'addedRetry',
  ]),
  wechat_api_unauthorized: spec('backstage', 'draft.errPermission', 'draft.errPermissionBody', [
    'openPermissions',
    'useCopy',
  ]),
  wechat_quota_exceeded: spec('wait', 'draft.errQuota', 'draft.errQuotaBody', [
    'useCopy',
    'tomorrow',
  ]),
  wechat_image_rejected: spec('you', 'draft.errImage', 'draft.errImageBody', [
    'retryFailed',
    'skipFailed',
    'cancelSend',
  ]),
  wechat_cover_rejected: spec('you', 'draft.errCoverRejected', 'draft.errCoverRejectedBody', [
    'changeCover',
  ]),
  wechat_draft_missing: spec('wait', 'draft.errDraftMissing', 'draft.errDraftMissingBody', [
    'createNew',
    'openBackstage',
  ]),
  wechat_error: spec('wait', 'draft.errWechat', 'draft.errWechatBody', ['retry', 'useCopy']),
  image_missing: spec('you', 'draft.errImageMissing', 'draft.errImageMissingBody', [
    'skipFailed',
    'cancelSend',
  ]),
  image_unsupported: spec('you', 'draft.errImage', 'draft.errImageBody', [
    'skipFailed',
    'cancelSend',
  ]),
  image_quality_too_low: spec('you', 'draft.errQuality', 'draft.errQualityBody', [
    'acceptQuality',
    'skipFailed',
    'cancelSend',
  ]),
  figure_missing: spec('you', 'draft.errFigure', 'draft.errFigureBody', ['retry']),
  cover_missing: spec('you', 'draft.noCoverTitle', 'draft.noCoverBody', ['changeCover']),
  images_partial_failed: spec('you', 'draft.errPartial', 'draft.errPartialBody', [
    'retryFailed',
    'skipFailed',
    'cancelSend',
  ]),
};

// ── the 排版 row ─────────────────────────────────────────────────────

/**
 * Which button leads (原型 v17 入口): before an account is connected 複製 is
 * the main button and 傳到草稿箱 opens a guide; once connected they swap.
 */
export function primaryAction(state: PublishState): 'copy' | 'draft' {
  return state.status === 'connected' ? 'draft' : 'copy';
}
