import { formatShortDate, formatTime } from '@qiu-creator/i18n';
import { announce } from '@ui-sdk/core';
import { Toolbar, ToolbarButton } from '@ui-sdk/react/toolbar';
import { useEffect, useRef, useState } from 'react';
import { CandidateTags } from './AiChoices.js';
import type { FullTextResult } from './ai-fulltext.js';
import { countWords } from './format.js';
import { Icon } from './Icon.js';
import { currentLocale, t } from './i18n.js';

export async function copyText(text: string): Promise<boolean> {
  try {
    if (window.creatorhub !== undefined) await window.creatorhub.copyText(text);
    else await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 「14:05」 today, the date as well on another day, in the interface language. */
function timeOf(at: number): string {
  const d = new Date(at);
  const locale = currentLocale();
  const time = formatTime(locale, d);
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${formatShortDate(locale, d)} ${time}`;
}

/** How long 已複製 stays on the button (a status, no action: Kubai 016). */
const COPIED_MS = 2000;

/**
 * Results of 全文 prompts (QC-151): each one apart from the article, with
 * 複製 (the Markdown as written), 重新生成 (the same prompt again; this one
 * stays) and 移除. Nothing here writes into the work.
 */
export function FullTextResults({
  results,
  busy,
  readOnly,
  onRegenerate,
  onRemove,
  onNotice,
}: {
  results: readonly FullTextResult[];
  /** A generation is running: 重新生成 waits. */
  busy: boolean;
  readOnly: boolean;
  onRegenerate: (id: string) => void;
  onRemove: (id: string) => void;
  onNotice: (text: string) => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const listRef = useRef<HTMLElement>(null);
  /** After 移除, focus goes to the next card's 複製 (or the previous one, or the heading). */
  const focusAfter = useRef<number | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => {
      setCopied(null);
    }, COPIED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);
  useEffect(() => {
    const at = focusAfter.current;
    if (at === null) return;
    focusAfter.current = null;
    const buttons = listRef.current?.querySelectorAll<HTMLElement>('[data-copy]') ?? [];
    const target = buttons[Math.min(at, buttons.length - 1)];
    if (target !== undefined) target.focus();
    else listRef.current?.querySelector<HTMLElement>('.ft__title')?.focus();
  }, [results]);
  if (results.length === 0) return null;
  return (
    <section ref={listRef} className="ft" aria-labelledby="ft-title">
      <div className="ft__head">
        <h3 id="ft-title" className="ft__title" tabIndex={-1}>
          {t('ai.fullResults')}
        </h3>
        <span className="ft__note">{t('ai.fullResultsNote')}</span>
      </div>
      {results.map((r, i) => (
        <article key={r.id} className="ft__card" aria-label={r.input.promptName}>
          <div className="ai__meta">
            <span>
              <b className="ft__name">{r.input.promptName}</b>
              <CandidateTags result={r.tags} model={r.model} />
            </span>
            <span className="ai__nums">
              {t('ai.fullResultMeta', { count: countWords(r.text), time: timeOf(r.at) })}
            </span>
          </div>
          <div className="ft__text">{r.text}</div>
          {/* ←→ between the card's buttons and one tab stop are UI SDK's Toolbar. */}
          <Toolbar className="ft__actions" aria-label={t('ai.fullResultActions')}>
            <ToolbarButton
              data-copy=""
              className="btn btn--small"
              onClick={() => {
                void copyText(r.text).then((ok) => {
                  if (ok) {
                    setCopied(r.id);
                    announce(t('ai.fullCopied'));
                  } else {
                    onNotice(t('ai.fullCopyFailed'));
                  }
                });
              }}
            >
              <Icon name={copied === r.id ? 'check' : 'copy'} size={14} />
              {copied === r.id ? t('ai.fullCopied') : t('ai.fullCopy')}
            </ToolbarButton>
            <ToolbarButton
              className="btn btn--ghost btn--small"
              disabled={busy || readOnly}
              onClick={() => {
                onRegenerate(r.id);
              }}
            >
              <Icon name="retry" size={14} />
              {t('ai.regenerate')}
            </ToolbarButton>
            <ToolbarButton
              className="btn btn--ghost btn--small ft__remove"
              aria-label={t('ai.fullRemove', { name: r.input.promptName })}
              onClick={() => {
                focusAfter.current = i;
                onRemove(r.id);
              }}
            >
              <Icon name="close" size={14} />
            </ToolbarButton>
          </Toolbar>
        </article>
      ))}
    </section>
  );
}
