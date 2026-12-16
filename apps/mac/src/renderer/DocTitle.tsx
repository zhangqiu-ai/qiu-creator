import type { ReactNode } from 'react';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import type { ExternalSource } from './mounts.js';

/*
 * The work's title as the first line of the text (QC-161 M3, V-01; 方案 8.1:
 * 28–32 px, 600–700). It is the same field v1 edits in the page header:
 * typing saves after the usual pause, never while composing, and it stays one
 * line of text (a pasted line break becomes a space; Return goes on into the
 * text). A work kept in an outside folder says where, under it.
 */

export function DocTitle({
  title,
  readOnly,
  source,
  onChange,
  onComposing,
  onEnter,
  children,
}: {
  title: string;
  readOnly: boolean;
  source: ExternalSource | null;
  onChange: (title: string) => void;
  onComposing: (composing: boolean) => void;
  /** Return in the title: the caret goes on into the text. */
  onEnter: () => void;
  /** The line under it (QC-268): AI for the title, and the platforms it is too long for. */
  children?: ReactNode;
}) {
  return (
    <div className="v2-doc-head">
      <textarea
        className="v2-doc-title"
        rows={1}
        // One line that grows with the title, up to four (editor-v2.css), like the adapt title.
        data-autogrow
        aria-label={t('editor.titleLabel')}
        placeholder={t('tabs.untitled')}
        readOnly={readOnly}
        value={title}
        spellCheck={false}
        onChange={(e) => {
          onChange(e.target.value.replace(/\s*[\r\n]+\s*/g, ' '));
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onEnter();
        }}
        onCompositionStart={() => {
          onComposing(true);
        }}
        onCompositionEnd={() => {
          onComposing(false);
        }}
      />
      {children}
      {source !== null && (
        <p className="v2-doc-src" title={source.file ?? undefined}>
          <Icon name="folder" size={12} />
          {source.folder === null ? (
            source.label
          ) : (
            <>
              {t('format.sourceExternal')} · <span className="mono">{source.folder}</span>
            </>
          )}
        </p>
      )}
    </div>
  );
}
