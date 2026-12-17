import { announce } from '@ui-sdk/core';
import { useEffect, useRef, useState } from 'react';
import { copyText } from '../FullTextResults.js';
import { t } from '../i18n.js';
import { Icon } from '../Icon.js';

/** How long 「已複製」 and 「複製失敗」 stay on the button. */
const SHOWN_MS = { copied: 2000, failed: 5000 } as const;

/**
 * Copies what a platform shows now (QC-283), for publishing by hand. The answer
 * is on the button itself. Give it a `key` per platform: another platform's
 * field was not copied.
 */
export function CopyButton({
  text,
  what,
  all = false,
  keepFocus = false,
}: {
  /** '' disables it. */
  text: string;
  /** The field's name; for `all`, every field's. */
  what: string;
  all?: boolean;
  /** A press leaves the focus where it is, so a half-typed tag stays in its input. */
  keepFocus?: boolean;
}) {
  const [done, setDone] = useState<{ result: keyof typeof SHOWN_MS } | null>(null);
  // Only the last press and the text it took may answer.
  const asked = useRef(0);
  useEffect(() => {
    setDone(null);
    return () => {
      asked.current += 1;
    };
  }, [text]);
  useEffect(() => {
    if (done === null) return;
    const timer = setTimeout(() => {
      setDone(null);
    }, SHOWN_MS[done.result]);
    return () => {
      clearTimeout(timer);
    };
  }, [done]);
  const result = done?.result ?? null;
  return (
    <button
      type="button"
      className={`ui-btn ui-btn--sm copy-btn ${all ? 'ui-btn--secondary' : 'ui-btn--ghost'}`}
      data-result={result ?? undefined}
      aria-label={all ? t('workV2.copyAll') : t('workV2.copyNamed', { field: what })}
      title={all ? t('workV2.copyAllTip', { fields: what }) : undefined}
      disabled={text === ''}
      onMouseDown={(e) => {
        if (keepFocus) e.preventDefault();
      }}
      onClick={() => {
        const n = (asked.current += 1);
        void copyText(text).then((ok) => {
          if (asked.current !== n) return;
          setDone({ result: ok ? 'copied' : 'failed' });
          announce(t(ok ? 'workV2.copiedNamed' : 'workV2.copyFailedNamed', { field: what }));
        });
      }}
    >
      <Icon
        name={result === 'copied' ? 'check' : result === 'failed' ? 'alert' : 'copy'}
        size={13}
      />
      <span className="ui-btn__label">
        {result === 'copied'
          ? t('common.copied')
          : result === 'failed'
            ? t('workV2.copyFailed')
            : t(all ? 'workV2.copyAll' : 'common.copy')}
      </span>
    </button>
  );
}
