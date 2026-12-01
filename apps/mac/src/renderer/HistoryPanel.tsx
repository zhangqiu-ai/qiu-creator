import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { Revision, RevisionDetail } from '@qiu-creator/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { conflictHunks } from './conflict.js';
import { formatWhen, REVISION_SOURCE_LABEL } from './format.js';
import { useExitFade } from './motion.js';
import { t } from './i18n.js';
import { Icon } from './Icon.js';
import type { RestoreResult } from './work-session.js';
import { isV2 } from './shell.js';
import { Tip } from './Tip.js';
import { Tabs, TabsList, TabsTab } from '@ui-sdk/react/tabs';
import type { SendRecord } from './draft/draft-model.js';
import { SendItem, SendRecordDialog, useSendRecords } from './draft/SendRecords.js';

function lines(text: readonly string[]): string {
  return text.join('\n');
}

/**
 * 版本歷史 with 恢復 (PT-20261117-001): pick a revision to see how it differs
 * from the current one, then 恢復此版本 → a confirm step that says the result
 * is a new revision and history stays. Read-only works can browse but not restore.
 */
export function HistoryPanel({
  client,
  workId,
  revisions,
  numbers,
  currentRevision,
  currentMarkdown,
  currentTitle,
  readOnly,
  onRestore,
}: {
  client: CreatorHubClient;
  workId: string;
  revisions: readonly Revision[];
  numbers: ReadonlyMap<string, number>;
  currentRevision: string;
  currentMarkdown: string;
  currentTitle: string;
  readOnly: boolean;
  onRestore: (revisionId: string) => Promise<RestoreResult>;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useExitFade(panelRef, 'panel');
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<RevisionDetail | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // v2: a row's 恢復 button picks the revision and goes straight to the confirm step once it loads.
  const confirmNext = useRef<string | null>(null);
  // Reached from that button, the confirm step appears once the version loads: its focus
  // goes to 取消, so a second ↩ cannot restore before the person has read it.
  const [fromRow, setFromRow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  // 傳送紀錄 (QC-137): sends to Drafts on the same timeline, newest first.
  const records = useSendRecords(workId);
  const [filter, setFilter] = useState<'all' | 'revisions' | 'sends'>('all');
  const [record, setRecord] = useState<SendRecord | null>(null);
  const timeline = useMemo(() => {
    type Item =
      | { kind: 'revision'; at: number; revision: Revision }
      | { kind: 'send'; at: number; record: SendRecord };
    const items: Item[] = [];
    if (filter !== 'sends')
      for (const r of revisions)
        items.push({ kind: 'revision', at: Date.parse(r.created_at), revision: r });
    if (filter !== 'revisions')
      for (const r of records) items.push({ kind: 'send', at: Date.parse(r.at), record: r });
    return items.sort((x, y) => y.at - x.at);
  }, [revisions, records, filter]);

  useEffect(() => {
    setDetail(null);
    setLoadFailed(false);
    setConfirming(false);
    if (selected === null) return;
    let alive = true;
    client.works
      .revision(workId, selected)
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        if (confirmNext.current === selected) {
          setFromRow(true);
          setConfirming(true);
        }
        confirmNext.current = null;
      })
      .catch(() => {
        confirmNext.current = null;
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [client, workId, selected]);

  const isCurrent = selected === currentRevision;
  const hunks = useMemo(
    () => (detail === null || isCurrent ? [] : conflictHunks(currentMarkdown, detail.markdown)),
    [detail, isCurrent, currentMarkdown],
  );
  const titleChanged = detail !== null && !isCurrent && detail.title !== currentTitle;
  const curN = numbers.get(currentRevision);
  const selN = selected === null ? undefined : numbers.get(selected);
  const nextN = revisions.length + 1;

  const restore = () => {
    if (selected === null) return;
    setBusy(true);
    setMessage(null);
    onRestore(selected)
      .then((result) => {
        setBusy(false);
        setConfirming(false);
        if (result === 'restored') {
          setMessage({
            tone: 'ok',
            text: t('editor.restoredMessage', {
              rev: selN === undefined ? '' : String(selN),
              next: nextN,
            }),
          });
          setSelected(null);
        } else if (result === 'conflict') {
          setMessage({ tone: 'bad', text: t('editor.restoreConflict') });
        } else {
          setMessage({ tone: 'bad', text: t('editor.restoreBlocked') });
        }
      })
      .catch(() => {
        setBusy(false);
        setMessage({ tone: 'bad', text: t('editor.restoreFailed') });
      });
  };

  /** One revision on the timeline (unchanged since QC-091). */
  const renderRevision = (r: Revision) => (
    <li key={r.revision_id}>
      <button
        type="button"
        className="rev rev--button"
        aria-pressed={selected === r.revision_id}
        aria-current={r.revision_id === currentRevision ? 'true' : undefined}
        onClick={() => {
          setMessage(null);
          setSelected(selected === r.revision_id ? null : r.revision_id);
        }}
      >
        <span className="mono rev__n">r{numbers.get(r.revision_id)}</span>
        <span className="rev__src">
          {r.agent == null ? (
            REVISION_SOURCE_LABEL[r.source]
          ) : (
            // QC-091: which agent made this version, and how.
            <>
              <span
                className={
                  r.agent.via === 'direct'
                    ? 'rev__agent rev__agent--direct'
                    : 'rev__agent rev__agent--proposal'
                }
              >
                <Icon name={r.agent.via === 'direct' ? 'robot' : 'agentInbox'} size={11} />
                {t(r.agent.via === 'direct' ? 'agents.histDirect' : 'agents.histProposal')}
              </span>
              <span className="rev__by">
                {t(r.agent.via === 'direct' ? 'agents.histDirectBy' : 'agents.histProposalBy', {
                  name: r.agent.name,
                })}
              </span>
            </>
          )}
          {r.revision_id === currentRevision && (
            <span className="rev__cur">{t('editor.revCurrent')}</span>
          )}
        </span>
        <time className="rev__when" dateTime={r.created_at}>
          {formatWhen(r.created_at)}
        </time>
      </button>
      {isV2() && r.revision_id !== currentRevision && !readOnly && (
        <Tip text={t('editor.restoreThis')}>
          <button
            type="button"
            className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon rev__restore"
            aria-label={t('workV2.restoreRev', { n: numbers.get(r.revision_id) ?? '' })}
            onClick={() => {
              setMessage(null);
              if (selected === r.revision_id && detail !== null) {
                setFromRow(true);
                setConfirming(true);
                return;
              }
              confirmNext.current = r.revision_id;
              setSelected(r.revision_id);
            }}
          >
            <Icon name="undo" size={14} />
          </button>
        </Tip>
      )}
    </li>
  );

  return (
    <aside
      ref={panelRef}
      id="history-panel"
      className="panel"
      aria-label={t('editor.historyTitle')}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing && confirming) setConfirming(false);
      }}
    >
      <div className="panel__head">
        <span className="panel__title">{t('editor.historyTitle')}</span>
        <span className="faint">{revisions.length}</span>
      </div>
      {records.length > 0 && (
        // 只看修訂／只看傳送 (QC-137): sends share the timeline with the revisions.
        <Tabs
          value={filter}
          onValueChange={(next) => {
            if (next !== null) setFilter(next);
          }}
        >
          <TabsList className="seg revs__filter" aria-label={t('draft.filterLabel')}>
            <TabsTab value="all">{t('draft.filterAll')}</TabsTab>
            <TabsTab value="revisions">{t('draft.filterRevisions')}</TabsTab>
            <TabsTab value="sends">{t('draft.filterSends')}</TabsTab>
          </TabsList>
        </Tabs>
      )}
      <ol className="revs">
        {timeline.map((item) =>
          item.kind === 'send' ? (
            <li key={`send-${item.record.id}`}>
              <SendItem
                record={item.record}
                revisionNumberOf={(id) => numbers.get(id) ?? null}
                onOpen={() => {
                  setRecord(item.record);
                }}
              />
            </li>
          ) : (
            renderRevision(item.revision)
          ),
        )}
      </ol>
      {record !== null && (
        <SendRecordDialog
          record={record}
          currentRevision={numbers.get(currentRevision) ?? null}
          onClose={() => {
            setRecord(null);
          }}
          revisionNumberOf={(id) => numbers.get(id) ?? null}
          onViewRevision={(id) => {
            setRecord(null);
            setFilter('all');
            setSelected(id);
          }}
        />
      )}
      {message !== null && (
        <p className={`rev-msg rev-msg--${message.tone}`} role="status">
          {message.text}
        </p>
      )}

      {selected !== null && (
        <div className="rev-detail">
          <div className="rev-detail__head">
            <span className="mono">
              r{curN ?? '?'} → r{selN ?? '?'}
            </span>
            {!isCurrent && detail !== null && (
              <span className="rev-detail__stat">
                {hunks.length === 0 && !titleChanged
                  ? t('editor.diffSame')
                  : t('editor.diffCount', { count: hunks.length })}
              </span>
            )}
          </div>
          {loadFailed ? (
            <p className="rev-msg rev-msg--bad" role="alert">
              {t('editor.revLoadFailed')}
            </p>
          ) : detail === null ? (
            <span className="skel skel--line" aria-busy="true" />
          ) : isCurrent ? (
            <div className="rev-detail__same">{t('editor.revIsCurrent')}</div>
          ) : (
            <div className="diffview rev-detail__diff" aria-label={t('editor.diffWithCurrent')}>
              {titleChanged && (
                <p className="diffview__hunk">
                  {t('editor.titleChanged')}
                  <del className="del">{currentTitle}</del>
                  <ins className="ins">{detail.title}</ins>
                </p>
              )}
              {hunks.map((h) => (
                <p key={h.index} className="diffview__hunk">
                  {h.server.length > 0 && <del className="del">{lines(h.server)}</del>}
                  {h.mine.length > 0 && <ins className="ins">{lines(h.mine)}</ins>}
                </p>
              ))}
            </div>
          )}
          {confirming ? (
            <div className="rev-confirm" role="alertdialog" aria-label={t('editor.confirmRestore')}>
              <span className="rev-confirm__title">
                {t('editor.restoreAsNew', {
                  rev: selN === undefined ? '' : String(selN),
                  next: nextN,
                })}
              </span>
              <span className="faint">{t('editor.historyKept')}</span>
              <div className="rev-detail__actions">
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={busy}
                  autoFocus={!fromRow}
                  onClick={restore}
                >
                  {t('editor.confirmRestore')}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  autoFocus={fromRow}
                  onClick={() => {
                    setConfirming(false);
                  }}
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          ) : (
            <div className="rev-detail__actions">
              <button
                type="button"
                className="btn btn--primary"
                disabled={isCurrent || readOnly || detail === null}
                title={readOnly ? t('editor.restoreDisabled') : undefined}
                onClick={() => {
                  setFromRow(false);
                  setConfirming(true);
                }}
              >
                {t('editor.restoreThis')}
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setSelected(null);
                }}
              >
                {t('common.cancel')}
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
