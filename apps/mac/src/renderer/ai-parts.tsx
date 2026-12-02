import { isV2 } from './shell.js';
import type { RewriteMode } from '@qiu-creator/contracts';
import type { MessageKey } from '@qiu-creator/i18n';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { AI_BLOCK_LABEL, FAILURE_LABEL, type AiBlock } from './ai-session.js';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import { useExitFade } from './motion.js';
import { TechnicalDetails } from './TechnicalDetails.js';

/* Parts of the AI panel shared by v1's 改寫 tab and v2's AI inspector (QC-161 M3). */

/**
 * The rewrite styles. `mode` is what the service is sent, `label` only what
 * the button shows, so translating a label changes nothing that is sent.
 */
export const PRESETS: readonly { mode: Exclude<RewriteMode, 'custom'>; label: MessageKey }[] = [
  { mode: 'polish', label: 'ai.presetPolish' },
  { mode: 'shorten', label: 'ai.presetShorten' },
  { mode: 'expand', label: 'ai.presetExpand' },
  { mode: 'tone', label: 'ai.presetTone' },
];

export function useStore<S>(store: {
  subscribe: (l: (s: S) => void) => () => void;
  snapshot: S;
}): S {
  return useSyncExternalStore(
    useCallback((cb) => store.subscribe(cb), [store]),
    () => store.snapshot,
  );
}

export function BlockNotice({
  block,
  onOpenSettings,
}: {
  block: AiBlock;
  onOpenSettings: () => void;
}) {
  return (
    <div className="ai__notice" role="alert">
      <Icon name="key" />
      <span className="ai__notice-text">{AI_BLOCK_LABEL[block]}</span>
      <button type="button" className="btn btn--small" onClick={onOpenSettings}>
        {t('ai.goToSettings')}
      </button>
    </div>
  );
}

/** Waiting for candidates; when they come, this fades out (fast) over where they appear. */
export function Generating({ onStop }: { onStop: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useExitFade(ref);
  return (
    <div ref={ref} className="ai__box" role="status" aria-label={t('ai.generating')}>
      <div className="skel ai__skel" style={{ width: '90%' }} />
      <div className="skel ai__skel" style={{ width: '75%' }} />
      <div className="skel ai__skel" style={{ width: '82%' }} />
      <div className="skel ai__skel" style={{ width: '60%' }} />
      <button type="button" className="btn btn--ghost btn--small ai__stop" onClick={onStop}>
        {t('ai.stop')}
      </button>
    </div>
  );
}

export function Failed({
  failure,
  onRetry,
  onClose,
}: {
  failure: { code: keyof typeof FAILURE_LABEL | null; message: string; detail?: string | null };
  onRetry: () => void;
  onClose: () => void;
}) {
  return (
    <div className="ai__failed" role="alert">
      <span className="ai__failed-title">
        {t('ai.generateFailedWith', {
          reason: failure.code === null ? failure.message : FAILURE_LABEL[failure.code],
        })}
      </span>
      {/* v2 (V-10): say that nothing was changed. */}
      {isV2() && <span className="ai__failed-kept">{t('workV2.aiFailedKept')}</span>}
      <TechnicalDetails text={failure.detail} />
      <div className="ai__row">
        <button type="button" className="btn btn--small" onClick={onRetry}>
          {t('common.retry')}
        </button>
        <button type="button" className="btn btn--ghost btn--small" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
    </div>
  );
}
