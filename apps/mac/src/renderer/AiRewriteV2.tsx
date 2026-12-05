import type { Prompt, RewriteMode } from '@qiu-creator/contracts';
import { useRef, useState, type KeyboardEvent } from 'react';
import type { AiPanelProps } from './AiPanel.js';
import { CandidateTags, LanguageModelSwitch } from './AiChoices.js';
import { BlockNotice, Failed, Generating, PRESETS, useStore } from './ai-parts.js';
import { currentModel, useAiLibrary } from './ai-library.js';
import { FullTextResults } from './FullTextResults.js';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import { revealFor, useReveal } from './RevealLayer.js';

/*
 * v2's AI inspector, 改寫 (QC-161 M3, PT-20261130-003 檢查器 board and V-02):
 * what it acts on (作用範圍) first; then what the last rewrite wrote, with its
 * diff, 撤銷 (⌘Z) and where the snapshot is; then the ways to rewrite as a list
 * that runs at once (換語氣 asks for the tone in the box below); 全文 prompts
 * show their results apart, never written (QC-151). The language, the model,
 * the box for an instruction and the note stay at the foot. The sessions and
 * every behaviour are v1's (RewriteTab): AI writes into the text and can be
 * undone (決策 2026-11-28); a rewrite that could not be written waits here as
 * a candidate, as before.
 */

type Pick =
  { kind: 'preset'; mode: Exclude<RewriteMode, 'custom'> } | { kind: 'prompt'; prompt: Prompt };

const ICON: Record<Exclude<RewriteMode, 'custom'>, IconName> = {
  polish: 'lines',
  shorten: 'shortenText',
  expand: 'expandText',
  tone: 'tone',
};

export function RewriteTabV2({
  rewrite,
  fullText,
  selection,
  selectionText,
  readOnly,
  revisionNumber,
  onOpenSettings,
  onOpenPrompts,
  onNotice,
  onExtract,
}: AiPanelProps) {
  const s = useStore(rewrite);
  const ft = useStore(fullText);
  const reveal = useReveal(rewrite);
  const { state: choices } = useAiLibrary();
  const custom = (choices.prompts ?? []).filter(
    (p) => !p.builtin && (p.scene === 'selection' || p.scene === 'full'),
  );
  const [text, setText] = useState('');
  const [composing, setComposing] = useState(false);
  // 換語氣 waits for the tone typed in the box; anything else runs at once.
  const [tone, setTone] = useState(false);
  // QC-161 M4 (M3 design call 10): a rewrite of the whole text waits for 「改寫全文？」 first.
  const [confirm, setConfirm] = useState<{ at: string; pick: Pick | null } | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const confirmFrom = useRef<HTMLElement | null>(null);
  const extra = text.trim();
  const block = s.block ?? ft.block;
  const busy = readOnly || s.phase === 'loading' || s.phase === 'busy' || ft.phase === 'loading';

  /** The whole text is rewritten (no selection) by anything but a 全文 prompt, which only answers. */
  const wholeText = (pick: Pick | null) =>
    selection.range === null && !(pick?.kind === 'prompt' && pick.prompt.scene === 'full');
  const run = (pick: Pick | null, at = 'ask', confirmed = false) => {
    if (busy) return;
    if (!confirmed && wholeText(pick)) {
      confirmFrom.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setConfirm({ at, pick });
      return;
    }
    setConfirm(null);
    const model = currentModel(choices, 'rewrite');
    // A tone typed for 語氣 is not an instruction for another way.
    const extra = tone && !(pick?.kind === 'preset' && pick.mode === 'tone') ? '' : text.trim();
    if (pick?.kind === 'prompt') {
      if (pick.prompt.scene === 'full') {
        if (ft.block !== null) return;
        void fullText.generate({
          promptId: pick.prompt.id,
          promptName: pick.prompt.name,
          ...(extra === '' ? {} : { instruction: extra }),
          model,
        });
      } else {
        if (s.block !== null) return;
        void rewrite.generate({
          promptId: pick.prompt.id,
          ...(extra === '' ? {} : { instruction: extra }),
          model,
          range: selection.range,
        });
      }
      setText('');
      setTone(false);
      return;
    }
    if (s.block !== null) return;
    const mode: RewriteMode = pick?.mode ?? 'custom';
    if ((mode === 'tone' || mode === 'custom') && extra === '') return;
    void rewrite.generate({
      mode,
      ...(mode === 'tone' ? { tone: extra } : extra === '' ? {} : { instruction: extra }),
      model,
      range: selection.range,
    });
    setText('');
    setTone(false);
  };
  const send = () => {
    run(tone ? { kind: 'preset', mode: 'tone' } : null);
  };
  const confirmRow = (at: string) =>
    confirm?.at === at ? (
      <FullConfirm
        words={selection.words}
        onGo={() => {
          run(confirm.pick, at, true);
        }}
        onCancel={() => {
          setConfirm(null);
          // Back to what was pressed, as a closed popover does.
          const from = confirmFrom.current;
          requestAnimationFrame(() => {
            from?.focus();
          });
        }}
      />
    ) : null;

  const pending = s.phase === 'pending' || s.phase === 'busy';
  const c = s.candidate;
  const checked = s.picks.filter(Boolean).length;
  const lengths = rewrite.lengths();
  const doneN = s.done === null ? undefined : revisionNumber(s.done.revisionId);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || composing) return;
    if (s.phase === 'pending') {
      if (e.key === 'Enter' && e.metaKey && checked > 0) {
        e.preventDefault();
        void rewrite.accept();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        rewrite.discard();
      }
    }
    const inField = e.target instanceof HTMLInputElement;
    if (s.done !== null && !inField && e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      void rewrite.undo();
    }
  };

  return (
    <div className="ai2" onKeyDown={onKeyDown}>
      <div className="ai2__scroll">
        {block !== null && <BlockNotice block={block} onOpenSettings={onOpenSettings} />}
        <div className="ai2__scope">
          <span className="ai2__scope-label">{t('workV2.aiScope')}</span>
          <span className="ai2__chip">
            <Icon name="lines" size={13} />
            {selection.range === null
              ? t('workV2.aiScopeAll', { count: selection.words })
              : t('workV2.aiScopeSel', { label: selection.label, count: selection.words })}
          </span>
        </div>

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
                {checked === c.hunks
                  ? t('ai.apply')
                  : t('ai.applySome', { checked, total: c.hunks })}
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
        {ft.phase === 'loading' && (
          <Generating
            onStop={() => {
              void fullText.stop();
            }}
          />
        )}
        {ft.phase === 'failed' && ft.failure !== null && (
          <Failed
            failure={ft.failure}
            onRetry={() => {
              void fullText.retry();
            }}
            onClose={() => {
              fullText.dismissFailure();
            }}
          />
        )}
        {s.phase === 'idle' && s.notice !== null && <p className="ai2__notice">{s.notice}</p>}

        <section className="ai2__suggest" aria-labelledby="ai2-suggest">
          <div className="ai2__suggest-head">
            <h3 id="ai2-suggest">{t('workV2.aiSuggest')}</h3>
            {onOpenPrompts !== undefined && (
              <button type="button" className="ai2__manage" onClick={onOpenPrompts}>
                {t('ai.panelManage')}
              </button>
            )}
          </div>
          <ul className="ai2__list">
            {PRESETS.map((p) => (
              <li key={p.mode}>
                <button
                  type="button"
                  className="ai2__row"
                  disabled={busy || s.block !== null}
                  aria-pressed={p.mode === 'tone' ? tone : undefined}
                  onClick={() => {
                    if (p.mode === 'tone') {
                      setTone(!tone);
                      box.current?.focus();
                      return;
                    }
                    run({ kind: 'preset', mode: p.mode }, `preset:${p.mode}`);
                  }}
                >
                  <Icon name={ICON[p.mode]} size={15} />
                  {t(p.label)}
                </button>
                {confirmRow(`preset:${p.mode}`)}
              </li>
            ))}
            {custom.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="ai2__row"
                  disabled={busy || (p.scene === 'full' ? ft.block !== null : s.block !== null)}
                  title={p.content}
                  onClick={() => {
                    run({ kind: 'prompt', prompt: p }, `prompt:${p.id}`);
                  }}
                >
                  <Icon name="prompt" size={15} />
                  <span className="ai2__row-name">{p.name}</span>
                  {p.scene === 'full' && <span className="ai2__tag">{t('ai.sceneFull')}</span>}
                </button>
                {confirmRow(`prompt:${p.id}`)}
              </li>
            ))}
            {onExtract !== undefined && (
              <li>
                <button
                  type="button"
                  className="ai2__row"
                  disabled={readOnly || s.block !== null}
                  onClick={onExtract}
                >
                  <Icon name="chevronRight" size={15} />
                  {t('workV2.aiExtract')}
                </button>
              </li>
            )}
          </ul>
        </section>

        <FullTextResults
          results={ft.results}
          busy={ft.phase === 'loading' || s.phase === 'loading' || s.phase === 'busy'}
          readOnly={readOnly}
          onRegenerate={(id) => {
            void fullText.regenerate(id);
          }}
          onRemove={(id) => {
            fullText.remove(id);
          }}
          onNotice={onNotice}
        />
      </div>

      <div className="ai2__foot">
        {confirmRow('ask')}
        <div className="ai2__choices ai-choices">
          <LanguageModelSwitch
            variant="panel"
            sample={selectionText}
            onError={onNotice}
            onOpenServices={onOpenSettings}
          />
        </div>
        <label className="ai2__ask">
          <span className="visually-hidden">{tone ? t('ai.presetTone') : t('ai.instruction')}</span>
          <input
            ref={box}
            type="text"
            placeholder={tone ? t('ai.tonePlaceholder') : t('workV2.aiAsk')}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
            }}
            onCompositionStart={() => {
              setComposing(true);
            }}
            onCompositionEnd={() => {
              setComposing(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && !composing && !e.metaKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          <button
            type="button"
            className="ai2__send"
            aria-label={t('ai.generate')}
            disabled={busy || s.block !== null || extra === ''}
            onClick={send}
          >
            <Icon name="send" size={14} />
          </button>
        </label>
        <p className="ai2__note">{t('workV2.aiNote')}</p>
      </div>
    </div>
  );
}

/** 「改寫全文（N 字）？」 in place of the row pressed: ↩ on 改寫全文 sends, Esc or 取消 does not. */
function FullConfirm({
  words,
  onGo,
  onCancel,
}: {
  words: number;
  onGo: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="ai2__confirm"
      role="group"
      aria-label={t('workV2.fullConfirm', { count: words })}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <p className="ai2__confirm-q">{t('workV2.fullConfirm', { count: words })}</p>
      <p className="ai2__confirm-note">{t('workV2.fullConfirmNote')}</p>
      <div className="ai2__confirm-acts">
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        {/* Focused when it appears, so ↩ confirms (the decision of 2026-12-01). */}
        <button
          type="button"
          className="ui-btn ui-btn--primary ui-btn--sm"
          autoFocus
          onClick={onGo}
        >
          {t('workV2.fullConfirmGo')}
        </button>
      </div>
    </div>
  );
}
