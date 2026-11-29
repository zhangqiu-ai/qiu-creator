import { useEffect, useState } from 'react';
import { Dialog } from '../Dialog.js';
import { formatDateTime, formatWhen, t } from '../i18n.js';
import { Icon } from '../Icon.js';
import { ERROR_SPECS, type SendRecord } from './draft-model.js';
import { useDraftStore } from './context.js';
import './draft.css';

/**
 * 傳送紀錄 in 歷史 (QC-137, 原型 v17 紀錄): each send sits on the same
 * timeline as the revisions, with its result, and opens to the record — the
 * account and relay version, the revision and theme sent, pictures reused
 * and new, the result and the draft's media_id (an id for updating, not a
 * secret).
 */

/** This work's sends, newest first; reloaded when one ends. */
export function useSendRecords(workId: string): readonly SendRecord[] {
  const store = useDraftStore();
  const [records, setRecords] = useState<readonly SendRecord[]>([]);
  useEffect(() => {
    if (store === null) return;
    let alive = true;
    const load = () => {
      store
        .records(workId)
        .then((r) => {
          if (alive) setRecords(r);
        })
        .catch(() => undefined);
    };
    load();
    const off = store.onFinished((task) => {
      if (task.workId === workId) load();
    });
    return () => {
      alive = false;
      off();
    };
  }, [store, workId]);
  return records;
}

function themeName(id: string): string {
  return t(`wechatLayout.${id}` as 'wechatLayout.sujian');
}

export function sendTitle(r: SendRecord): string {
  if (!r.ok) return t('draft.sendPlain');
  return r.action === 'update' ? t('draft.sendUpdate') : t('draft.sendCreate');
}

export function sendResult(r: SendRecord): string {
  if (r.ok) return t('draft.resultOk');
  const code = r.code;
  return code === null
    ? t('draft.resultFailed')
    : `${t('draft.resultFailed')} · ${t(ERROR_SPECS[code].title, { ip: '', count: 1 })}`;
}

/** One send on the timeline. */
export function SendItem({
  record,
  revisionNumberOf,
  onOpen,
}: {
  record: SendRecord;
  revisionNumberOf: (revisionId: string) => number | null;
  onOpen: () => void;
}) {
  const rev = String(revisionNumberOf(record.revisionId) ?? '?');
  return (
    <button
      type="button"
      className="rev rev--button rev--send"
      data-send={record.id}
      onClick={onOpen}
    >
      <span className="rev__n rev__n--send" aria-hidden="true">
        <Icon name="send" size={12} />
      </span>
      <span className="rev__src">
        {sendTitle(record)}
        <span className={record.ok ? 'dr-chip dr-chip--ok' : 'dr-chip dr-chip--bad'}>
          {sendResult(record)}
        </span>
        <span className="rev__meta">
          {record.ok
            ? t('draft.recordMeta', {
                when: formatWhen(record.at),
                account: record.account,
                rev,
                theme: themeName(record.theme),
                count: String(record.images),
              })
            : t('draft.recordMetaFailed', {
                when: formatWhen(record.at),
                account: record.account,
                rev,
              })}
        </span>
      </span>
    </button>
  );
}

/** 傳送紀錄 · 時間 */
export function SendRecordDialog({
  record,
  currentRevision,
  revisionNumberOf,
  onClose,
  onViewRevision,
}: {
  record: SendRecord;
  currentRevision: number | null;
  revisionNumberOf: (revisionId: string) => number | null;
  onClose: () => void;
  onViewRevision: (revisionId: string) => void;
}) {
  const revN = revisionNumberOf(record.revisionId);
  const rev = String(revN ?? '?');
  return (
    <Dialog
      title={t('draft.recordTitle', { when: formatDateTime(new Date(record.at)) })}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button
            type="button"
            className="btn"
            onClick={() => {
              onViewRevision(record.revisionId);
            }}
          >
            <Icon name="history" size={13} />
            {t('draft.viewRevision', { rev })}
          </button>
          {record.ok && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                window.open('https://mp.weixin.qq.com/', '_blank');
              }}
            >
              <Icon name="link" size={13} />
              {t('draft.openBackstage')}
            </button>
          )}
        </>
      }
    >
      <dl className="ps-dl">
        <dt>{t('draft.rAccount')}</dt>
        <dd>
          {t('draft.rAccountValue', { account: record.account, version: record.relayVersion })}
        </dd>
        <dt>{t('draft.rAction')}</dt>
        <dd>{sendTitle(record)}</dd>
        <dt>{t('draft.rRevision')}</dt>
        <dd>
          {t('draft.rRevisionValue', {
            rev,
            theme: themeName(record.theme),
          })}
        </dd>
        <dt>{t('draft.rImages')}</dt>
        <dd>
          {t('draft.rImagesValue', {
            count: String(record.images),
            reused: String(record.reused),
            fresh: String(record.images - record.reused),
          })}
        </dd>
        <dt>{t('draft.rResult')}</dt>
        <dd>
          <span className={record.ok ? 'dr-chip dr-chip--ok' : 'dr-chip dr-chip--bad'}>
            {sendResult(record)}
          </span>
          {record.durationSec !== null && (
            <> {t('draft.rDuration', { sec: String(record.durationSec) })}</>
          )}
        </dd>
        {record.mediaTail !== null && (
          <>
            <dt>{t('draft.rDraft')}</dt>
            <dd>
              <code className="dr-code">{t('draft.rDraftValue', { tail: record.mediaTail })}</code>
            </dd>
          </>
        )}
      </dl>
      {record.ok && currentRevision !== null && revN !== null && currentRevision > revN && (
        <p className="dr-p dr-p--muted">
          {t('draft.rModified', { now: String(currentRevision), rev })}
        </p>
      )}
    </Dialog>
  );
}
