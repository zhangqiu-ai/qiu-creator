import type { RewriteSession } from './ai-session.js';
import { CandidateTags } from './AiChoices.js';
import { Failed, Generating, useStore } from './ai-parts.js';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import { revealFor, useReveal } from './RevealLayer.js';
import { unmetMessage } from './memory/WritingMemory.js';

/*
 * v2 (QC-209): a rewrite asked for from the selection toolbar (source mode)
 * still runs on the panel's RewriteSession; 頁間 shows it in its thread with
 * these cards. What was written, its diff, 撤銷 (⌘Z) and 立即顯示; a rewrite
 * that could not be written waits as a candidate with 採用／插入／重試／捨棄;
 * while it runs, 停止; when it fails, 重試.
 */
export function RewriteCards({
  rewrite,
  readOnly,
  revisionNumber,
}: {
  rewrite: RewriteSession;
  readOnly: boolean;
  revisionNumber: (id: string) => number | undefined;
}) {
  const s = useStore(rewrite);
  const reveal = useReveal(rewrite);
  const pending = s.phase === 'pending' || s.phase === 'busy';
  const c = s.candidate;
  const checked = s.picks.filter(Boolean).length;
  const lengths = rewrite.lengths();
  const doneN = s.done === null ? undefined : revisionNumber(s.done.revisionId);
  return (
    <div
      className="ai2 ai2--cards"
      onKeyDown={(e) => {
        if (s.phase !== 'pending' || e.nativeEvent.isComposing) return;
        if (e.key === 'Enter' && e.metaKey && checked > 0) {
          e.preventDefault();
          void rewrite.accept();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          rewrite.discard();
        }
      }}
    >
      {s.done !== null && (
        <div className="ai2__card ai2__card--done" role="status" aria-label={t('ai.written')}>
          <div className="ai2__card-head">
            <span className="ai2__card-title">
              <Icon name="spark" size={13} />
              {s.done.label}
              {doneN !== undefined && <span className="num"> · r{String(doneN)}</span>}
            </span>
            {reveal.playing !== null && (
              // QC-210: ends the playback only; 停止 (while generating) is what cancels.
              <button
                type="button"
                className="ui-btn ui-btn--ghost ui-btn--sm ai2__reveal-now"
                onClick={() => {
                  revealFor(rewrite).skip();
                }}
              >
                {t('workV2.revealNow')}
              </button>
            )}
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--sm ai2__undo"
              aria-keyshortcuts="Meta+Z"
              onClick={() => {
                void rewrite.undo();
              }}
            >
              <Icon name="undo" size={14} />
              {t('common.undo')}
            </button>
          </div>
          {s.done.hunks > 0 && (
            <div className="ai2__diff">
              {s.done.segments.map((seg, i) =>
                seg.kind === 'same' ? null : (
                  <p key={i} className="ai2__hunk">
                    {seg.before !== '' && <del className="del">{seg.before}</del>}
                    {seg.after !== '' && <ins className="ins">{seg.after}</ins>}
                  </p>
                ),
              )}
            </div>
          )}
          {reveal.summarySeq === s.done.seq && (
            <div className="ai2__sum">
              <div className="ai2__sum-part">
                <p className="ai2__sum-label">{t('workV2.revealBefore')}</p>
                <p className="ai2__sum-text">{s.done.original}</p>
              </div>
              <div className="ai2__sum-part">
                <p className="ai2__sum-label">{t('workV2.revealAfter')}</p>
                <p className="ai2__sum-text">
                  {s.done.written.slice(s.done.range.start, s.done.range.end)}
                </p>
              </div>
            </div>
          )}
          <p className="ai2__card-foot">
            {t('workV2.aiSnapshot')}
            <span className="ai2__card-meta">
              <CandidateTags result={s.done.result} model={s.done.model} />
              {t('ai.lengthChange', {
                before: s.done.lengths.before,
                after: s.done.lengths.after,
              })}
            </span>
          </p>
          {s.done.memoryMode !== 'off' &&
            s.done.result.memory_unmet?.map((u) => (
              <p key={u.content} className="ai__warn" role="status">
                {unmetMessage(u, 'body')}
              </p>
            ))}
        </div>
      )}

      {pending && c !== null && (
        <div className="ai2__card">
          <div className="ai2__card-head">
            <span className="ai2__card-title">
              {t('ai.hunkCount', { count: c.hunks })}
              <CandidateTags result={c.result} model={c.model} />
            </span>
            {lengths !== null && (
              <span className="ai2__card-meta">
                {t('ai.lengthChange', { before: lengths.before, after: lengths.after })}
              </span>
            )}
          </div>
          <div className="ai2__diff">
            {c.segments.map((seg) =>
              seg.kind === 'same' ? null : (
                <label key={seg.index} className="ai2__hunk ai2__hunk--pick">
                  <input
                    type="checkbox"
                    checked={s.picks[seg.index] === true}
                    onChange={() => {
                      rewrite.toggle(seg.index);
                    }}
                  />
                  <span>
                    {seg.before !== '' && <del className="del">{seg.before}</del>}
                    {seg.after !== '' && <ins className="ins">{seg.after}</ins>}
                  </span>
                </label>
              ),
            )}
          </div>
          {s.notice !== null && (
            <p className="ai__warn" role="alert">
              {s.notice}
            </p>
          )}
          <div className="ai2__actions">
            <button
              type="button"
              className="ui-btn ui-btn--primary ui-btn--sm"
              aria-keyshortcuts="Meta+Enter"
              disabled={checked === 0 || s.phase === 'busy' || readOnly}
              onClick={() => {
                void rewrite.accept();
              }}
            >
              {checked === c.hunks ? t('ai.apply') : t('ai.applySome', { checked, total: c.hunks })}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              disabled={s.phase === 'busy' || readOnly}
              onClick={() => {
                void rewrite.insert();
              }}
            >
              {t('ai.insert')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--sm"
              disabled={s.phase === 'busy' || readOnly}
              onClick={() => {
                void rewrite.retry();
              }}
            >
              {t('common.retry')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--sm"
              aria-keyshortcuts="Escape"
              disabled={s.phase === 'busy'}
              onClick={() => {
                rewrite.discard();
              }}
            >
              {t('ai.discard')}
            </button>
          </div>
        </div>
      )}

      {s.phase === 'loading' && (
        <Generating
          onStop={() => {
            void rewrite.stop();
          }}
        />
      )}
      {s.phase === 'failed' && s.failure !== null && (
        <Failed
          failure={s.failure}
          onRetry={() => {
            void rewrite.retry();
          }}
          onClose={() => {
            rewrite.discard();
          }}
        />
      )}
      {s.phase === 'idle' && s.notice !== null && <p className="ai2__notice">{s.notice}</p>}
    </div>
  );
}
