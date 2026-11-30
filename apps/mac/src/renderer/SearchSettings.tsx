import type { CreatorHubClient } from '@qiu-creator/api-client';
import { useState } from 'react';
import { Dialog } from './Dialog.js';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import { connectionKey, formatBytes } from './semantic.js';
import {
  ModelConsent,
  ModelFailed,
  ModelProgress,
  sourceOrderText,
  useSemanticModel,
} from './SemanticModel.js';

/**
 * 設定 › 素材搜尋 (QC-143, PT-20261129-005 ⑤): the semantic model (download,
 * progress, delete), how indexing behaves on battery, and 重建索引.
 *
 * The battery behaviour is fixed in the service (slower on battery, never
 * stopped), so it is described rather than switched.
 */
export function SearchSettings({ client }: { client: CreatorHubClient }) {
  const model = useSemanticModel(client);
  const [consent, setConsent] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuilt, setRebuilt] = useState(false);
  const [failed, setFailed] = useState(false);
  const s = model.status;
  const phase = model.phase;

  return (
    <section className="set-sec" aria-labelledby="set-search">
      <header className="set-h">
        <h1 id="set-search" className="set-h__title" tabIndex={-1}>
          {t('assets.searchTitle')}
        </h1>
      </header>
      <section className="set-g" aria-label={t('assets.searchTitle')}>
        <div className="set-list">
          <div className="set-row set-row--top">
            <div className="set-row__k">
              <b>{t('assets.modelRow')}</b>
              {s !== null && (
                <span>
                  {phase === 'unsupported'
                    ? t('assets.modelUnsupported')
                    : phase === 'ready'
                      ? t('assets.modelReady', {
                          size: formatBytes(s.model.bytes),
                          license: s.model.license,
                        })
                      : phase === 'absent' || phase === 'failed'
                        ? t('assets.modelAbsent', { size: formatBytes(s.model.bytes) })
                        : formatBytes(s.model.bytes)}
                </span>
              )}
            </div>
            <div className="set-row__v">
              {phase === 'ready' && (
                <button
                  type="button"
                  className="btn btn--small btn--danger"
                  onClick={() => {
                    setDeleting(true);
                  }}
                >
                  <Icon name="trash" size={13} />
                  {t('assets.modelDelete')}
                </button>
              )}
              {phase === 'absent' && (
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => {
                    setConsent(true);
                  }}
                >
                  <Icon name="imports" size={13} />
                  {t('assets.modelDownload')}
                </button>
              )}
            </div>
          </div>
          {(phase === 'downloading' || phase === 'paused' || phase === 'verifying') && (
            <div className="set-row set-row--block">
              <ModelProgress model={model} compact />
            </div>
          )}
          {phase === 'failed' && (
            <div className="set-row set-row--block">
              <ModelFailed model={model} />
            </div>
          )}
          {s !== null && phase !== 'unsupported' && (
            <div className="set-row">
              <div className="set-row__k">
                <b>{t('assets.sourceRow')}</b>
                <span>{sourceOrderText(s)}</span>
                <span>{t(connectionKey(s.network))}</span>
              </div>
            </div>
          )}
          <div className="set-row">
            <div className="set-row__k">
              <b>{t('assets.powerRow')}</b>
              <span>{t('assets.powerText')}</span>
            </div>
          </div>
          <div className="set-row">
            <div className="set-row__k">
              <b>{t('assets.rebuildRow')}</b>
              <span>{rebuilt ? t('assets.rebuildStarted') : t('assets.rebuildText')}</span>
            </div>
            <div className="set-row__v">
              <button
                type="button"
                className="btn btn--small"
                onClick={() => {
                  setRebuilding(true);
                }}
              >
                <Icon name="retry" size={13} />
                {t('assets.rebuildEllipsis')}
              </button>
            </div>
          </div>
        </div>
        {failed && (
          <p className="set-err" role="alert">
            {t('assets.dlActionFailed')}
          </p>
        )}
      </section>

      {consent && s !== null && (
        <ModelConsent
          status={s}
          onCancel={() => {
            setConsent(false);
          }}
          onDownload={() => {
            setConsent(false);
            model.download();
          }}
        />
      )}
      {deleting && (
        <Dialog
          title={t('assets.modelDeleteTitle')}
          onClose={() => {
            setDeleting(false);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn dialog__primary"
                data-autofocus
                onClick={() => {
                  setDeleting(false);
                }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => {
                  setDeleting(false);
                  void model.remove().then((ok) => {
                    setFailed(!ok);
                  });
                }}
              >
                {t('assets.modelDeleteConfirm')}
              </button>
            </>
          }
        >
          <p>{t('assets.modelDeleteBody')}</p>
        </Dialog>
      )}
      {rebuilding && (
        <Dialog
          title={t('assets.rebuildRow')}
          onClose={() => {
            setRebuilding(false);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setRebuilding(false);
                }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn--primary dialog__primary"
                data-autofocus
                onClick={() => {
                  setRebuilding(false);
                  client.assets
                    .rebuildSearchIndex()
                    .then(() => {
                      setRebuilt(true);
                      setFailed(false);
                    })
                    .catch(() => {
                      setFailed(true);
                    });
                }}
              >
                {t('assets.rebuild')}
              </button>
            </>
          }
        >
          <p>{t('assets.rebuildAsk')}</p>
        </Dialog>
      )}
    </section>
  );
}
