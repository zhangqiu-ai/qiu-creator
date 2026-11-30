import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { SemanticModelStatus } from '@qiu-creator/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog.js';
import { useChangeEvents } from './events.js';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import {
  attemptReasonKey,
  connectionKey,
  downloadPercent,
  failureKey,
  formatBytes,
  lastAttempts,
  modelPhase,
  sourceName,
  type ModelPhase,
} from './semantic.js';
import { TechnicalDetails } from './TechnicalDetails.js';

/**
 * The local semantic model (QC-143): its status, kept fresh by the service's
 * `semantic_model.*` events, and the actions the person can take. Downloading
 * only ever starts from the consent sheet (`ModelConsent`).
 */
export interface SemanticModel {
  status: SemanticModelStatus | null;
  phase: ModelPhase | null;
  /** The last action failed (shown beside the controls). */
  actionFailed: boolean;
  download: () => void;
  pause: () => void;
  /** 取消 a download, or 刪除模型: the files and every vector go. */
  remove: () => Promise<boolean>;
}

export function useSemanticModel(client: CreatorHubClient): SemanticModel {
  const [status, setStatus] = useState<SemanticModelStatus | null>(null);
  const [actionFailed, setActionFailed] = useState(false);
  const alive = useRef(true);
  const read = useCallback(() => {
    client.assets.semanticModel
      .status()
      .then((s) => {
        if (alive.current) setStatus(s);
      })
      .catch(() => undefined);
  }, [client]);
  useEffect(() => {
    alive.current = true;
    read();
    return () => {
      alive.current = false;
    };
  }, [read]);
  useChangeEvents((event) => {
    if (event.action === 'semantic_model.changed' || event.action === 'semantic_model.progress') {
      read();
    }
  });
  // Events drive it; while a download runs, also look now and then in case one was missed.
  const running = status?.state === 'downloading' || status?.state === 'verifying';
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(read, 1500);
    return () => {
      clearInterval(timer);
    };
  }, [running, read]);

  const act = useCallback((call: () => Promise<SemanticModelStatus>): Promise<boolean> => {
    setActionFailed(false);
    return call()
      .then((s) => {
        if (alive.current) setStatus(s);
        return true;
      })
      .catch(() => {
        if (alive.current) setActionFailed(true);
        return false;
      });
  }, []);
  return {
    status,
    phase: status === null ? null : modelPhase(status),
    actionFailed,
    download: () => {
      void act(() => client.assets.semanticModel.download());
    },
    pause: () => {
      void act(() => client.assets.semanticModel.pause());
    },
    remove: () => act(() => client.assets.semanticModel.remove()),
  };
}

/**
 * The sources in the order they are tried (QC-150): 「先從 hf-mirror.com 下載，
 * 失敗時改用 Hugging Face。」 Names and order come from the service.
 */
export function sourceOrderText(status: SemanticModelStatus): string {
  const [first, ...rest] = status.model.sources;
  if (first === undefined) return '';
  return rest.length === 0
    ? t('assets.consentSourceOnly', { first: first.name })
    : t('assets.consentSourceOrder', {
        first: first.name,
        second: rest.map((r) => r.name).join(' / '),
      });
}

/**
 * 下載本機語意模型？ (PT-20261129-005 ③): everything the person needs to
 * decide, all from the service (the source in particular is configured
 * there), before a single byte is fetched.
 */
export function ModelConsent({
  status,
  onCancel,
  onDownload,
}: {
  status: SemanticModelStatus;
  onCancel: () => void;
  onDownload: () => void;
}) {
  const m = status.model;
  return (
    <Dialog
      title={t('assets.consentTitle')}
      onClose={onCancel}
      width={520}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn--primary dialog__primary"
            data-autofocus
            onClick={onDownload}
          >
            <Icon name="imports" size={14} />
            {t('assets.consentDownload')}
          </button>
        </>
      }
    >
      <p className="muted sem-consent__lead">{t('assets.consentLead')}</p>
      <dl className="sem-consent">
        <dt>{t('assets.consentModel')}</dt>
        <dd>{m.name}</dd>
        <dt>{t('assets.consentSource')}</dt>
        <dd>
          {sourceOrderText(status)}
          <ul className="sem-consent__urls">
            {m.sources.map((source) => (
              <li key={source.id} className="mono sem-consent__url">
                {source.url}
              </li>
            ))}
          </ul>
        </dd>
        <dt>{t('assets.consentConnection')}</dt>
        <dd>{t(connectionKey(status.network))}</dd>
        <dt>{t('assets.consentSize')}</dt>
        <dd>{formatBytes(m.bytes)}</dd>
        <dt>{t('assets.consentLicense')}</dt>
        <dd>
          <a
            href={m.license_url}
            target="_blank"
            rel="noreferrer"
            aria-label={t('assets.consentLicenseOpen', { license: m.license })}
          >
            {m.license}
          </a>
        </dd>
        <dt>{t('assets.consentStore')}</dt>
        <dd>{t('assets.consentStoreText', { dir: m.directory })}</dd>
        <dt>{t('assets.consentNetwork')}</dt>
        <dd>{t('assets.consentNetworkText')}</dd>
      </dl>
    </Dialog>
  );
}

/** 想用描述畫面或「找相似」來搜尋？ in the place of 語意相近 (closable). */
export function ModelInvite({
  status,
  onLearn,
  onDismiss,
}: {
  status: SemanticModelStatus;
  onLearn: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="sem-card sem-card--invite" role="region" aria-label={t('assets.inviteTitle')}>
      <Icon name="link" size={18} />
      <div className="sem-card__text">
        <b>{t('assets.inviteTitle')}</b>
        <span>{t('assets.inviteBody', { size: formatBytes(status.model.bytes) })}</span>
      </div>
      <button type="button" className="btn btn--primary btn--small" onClick={onLearn}>
        {t('assets.inviteAction')}
      </button>
      <button
        type="button"
        className="btn btn--ghost btn--icon btn--small"
        aria-label={t('assets.inviteDismiss')}
        onClick={onDismiss}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

/**
 * 下載語意模型 (④): progress you can trust (bytes from the service), 暫停 and
 * 取消; paused it offers 繼續下載 from where it stopped; then 驗證.
 */
export function ModelProgress({
  model,
  compact = false,
}: {
  model: SemanticModel;
  /** In Settings: no explanation under it. */
  compact?: boolean;
}) {
  const s = model.status;
  if (s === null) return null;
  const phase = model.phase;
  const verifying = phase === 'verifying';
  const paused = phase === 'paused';
  const pct = downloadPercent(s);
  return (
    <div className="sem-card sem-card--progress" role="group" aria-label={t('assets.dlTitle')}>
      <div className="sem-card__row">
        <b>{paused ? t('assets.dlPausedTitle') : t('assets.dlTitle')}</b>
        <span className="num faint" role="status" aria-live="polite">
          {verifying
            ? t('assets.dlVerifying')
            : t('assets.dlBytes', {
                done: formatBytes(s.bytes_done),
                total: formatBytes(s.bytes_total),
              })}
        </span>
      </div>
      <div
        className="sem-bar"
        role="progressbar"
        aria-label={t('assets.dlTitle')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={verifying ? 100 : pct}
      >
        <i style={{ width: `${String(verifying ? 100 : pct)}%` }} />
      </div>
      {s.network.source !== null && (
        <p className="sem-card__via">
          {t('assets.dlVia', {
            source: sourceName(s, s.network.source),
            connection: t(connectionKey(s.network)),
          })}
        </p>
      )}
      {!verifying && (
        <div className="sem-card__acts">
          {paused ? (
            <button type="button" className="btn btn--small" onClick={model.download}>
              <Icon name="retry" size={13} />
              {t('assets.dlResume')}
            </button>
          ) : (
            <button type="button" className="btn btn--small" onClick={model.pause}>
              {t('assets.dlPause')}
            </button>
          )}
          <button
            type="button"
            className="btn btn--small btn--ghost"
            onClick={() => {
              void model.remove();
            }}
          >
            {t('assets.dlCancel')}
          </button>
        </div>
      )}
      {model.actionFailed && (
        <p className="sem-card__error" role="alert">
          {t('assets.dlActionFailed')}
        </p>
      )}
      {!compact && <p className="sem-card__note">{t('assets.dlNote')}</p>}
    </div>
  );
}

/** 語意模型下載失敗: why, that words still work, and 重新下載. */
export function ModelFailed({ model }: { model: SemanticModel }) {
  const s = model.status;
  if (s === null) return null;
  // QC-150: when both sources failed, what each one answered.
  const answers = s.error?.code === 'download_failed' ? lastAttempts(s) : [];
  return (
    <div className="sem-card sem-card--failed" role="alert">
      <Icon name="alert" size={16} />
      <div className="sem-card__text">
        <b>{t('assets.dlFailedTitle')}</b>
        <span>
          {t(failureKey(s.error?.code))} {t('assets.dlTextUnaffected')}
        </span>
        {answers.length > 0 && (
          <ul className="sem-card__attempts" aria-label={t('assets.dlAttempts')}>
            {answers.map(({ name, attempt }) => (
              <li key={attempt.source}>
                {t('assets.dlAttempt', {
                  source: name,
                  reason: t(attemptReasonKey(attempt.code)),
                  file: attempt.file,
                })}
              </li>
            ))}
          </ul>
        )}
        <span className="sem-card__via">{t(connectionKey(s.network))}</span>
        <TechnicalDetails
          text={answers.map(({ name, attempt }) => `${name}: ${attempt.message}`).join('\n')}
        />
      </div>
      <button type="button" className="btn btn--small" onClick={model.download}>
        <Icon name="retry" size={13} />
        {t('assets.dlRetry')}
      </button>
    </div>
  );
}
