import type { PublishErrorSegment } from '@qiu-creator/contracts';
import type { MessageKey } from '@qiu-creator/i18n';
import { formatDateTime, t } from '../i18n.js';
import { Icon } from '../Icon.js';
import {
  ERROR_SPECS,
  type DraftError,
  type ErrorActionId,
  type ErrorOwner,
} from './draft-model.js';
import './draft.css';

/**
 * One 傳送錯誤 card (QC-137, 原型 v17 錯誤畫板): where it went wrong (this
 * Mac, Mac → Cloudflare, Mac → relay, relay → WeChat), who can fix it, why,
 * the next steps (the first is the main one) and the technical details — only
 * codes and the time, never a token or the AppSecret.
 */

const OWNER: Readonly<Record<ErrorOwner, MessageKey>> = {
  you: 'draft.ownerYou',
  wait: 'draft.ownerWait',
  backstage: 'draft.ownerBackstage',
};

const SEGMENT: Readonly<Record<PublishErrorSegment, MessageKey>> = {
  mac: 'draft.segLocal',
  mac_cloudflare: 'draft.segCloudflare',
  mac_relay: 'draft.segMacRelay',
  relay_wechat: 'draft.segRelayWechat',
};

const ACTION: Readonly<Record<ErrorActionId, MessageKey>> = {
  redeploy: 'draft.actRedeploy',
  settings: 'draft.actSettings',
  createNew: 'draft.actCreateNew',
  rotateToken: 'draft.actRotateToken',
  retry: 'draft.actRetry',
  useCopy: 'draft.actUseCopy',
  rotateSecret: 'draft.actRotateSecret',
  retest: 'draft.actRetest',
  copyIp: 'draft.actCopyIp',
  openBackstage: 'draft.actOpenBackstage',
  addedRetry: 'draft.actAddedRetry',
  openPermissions: 'draft.actOpenPermissions',
  tomorrow: 'draft.actTomorrow',
  acceptQuality: 'draft.actAcceptQuality',
  changeCover: 'draft.actChangeCover',
  cancelSend: 'draft.actCancelSend',
  retryNow: 'draft.actRetryNow',
  retryFailed: 'draft.actRetryFailed',
  skipFailed: 'draft.actSkipFailed',
};

export function DraftErrorCard({
  error,
  counts = { failed: 1, ok: 0 },
  hidden = [],
  copied = false,
  busy = false,
  onAction,
}: {
  error: DraftError;
  /** For partial failures: how many pictures failed and how many went up. */
  counts?: { failed: number; ok: number };
  /** Actions that make no sense here (e.g. 到設定 while already in 設定). */
  hidden?: readonly ErrorActionId[];
  /** 複製 IP just ran. */
  copied?: boolean;
  /** An action is on its way. */
  busy?: boolean;
  onAction: (action: ErrorActionId) => void;
}) {
  const spec = ERROR_SPECS[error.code];
  const params = {
    ip: error.ip ?? '',
    count: counts.failed,
    ok: String(counts.ok),
    n: String(counts.failed),
    label: error.image?.label ?? '',
  };
  const actions = spec.actions.filter((a) => !hidden.includes(a));
  return (
    <section
      className={`dr-err dr-err--${spec.owner}`}
      role="alert"
      aria-label={t(spec.title, params)}
      data-code={error.code}
    >
      <div className="dr-err__head">
        <Icon name="alert" size={14} />
        <b className="dr-err__title">{t(spec.title, params)}</b>
        <span className={`dr-err__owner dr-err__owner--${spec.owner}`}>{t(OWNER[spec.owner])}</span>
      </div>
      <p className="dr-err__seg">{t(SEGMENT[error.segment])}</p>
      <p className="dr-err__body">{t(spec.body, params)}</p>
      <div className="dr-err__actions">
        {actions.map((a, i) => (
          <button
            key={a}
            type="button"
            className={i === 0 ? 'btn btn--small btn--primary' : 'btn btn--small'}
            disabled={busy}
            onClick={() => {
              onAction(a);
            }}
          >
            {a === 'copyIp' && copied ? t('draft.copied') : t(ACTION[a], params)}
          </button>
        ))}
      </div>
      <p className="dr-err__tech" aria-label={t('draft.techDetail')}>
        <code>
          {error.detail} · {formatDateTime(new Date(error.at))}
        </code>
      </p>
    </section>
  );
}
