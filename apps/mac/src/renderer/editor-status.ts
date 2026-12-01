import { useEffect, useRef, useState, type RefObject } from 'react';
import { countWords } from './format.js';
import { formatTime } from './i18n.js';
import type { SaveStatus } from './work-session.js';

/*
 * What the v2 status bar says about the text (QC-161 M3, V-01 and V-02):
 * how much of it is selected (「已選取 46 字」, counted the way the word count
 * counts) and when it was last saved (「已儲存 15:20」).
 */

function selectedText(doc: HTMLElement, mode: 'visual' | 'source'): string {
  if (mode === 'source') {
    const area = doc.querySelector('textarea');
    if (area === null || document.activeElement !== area) return '';
    return area.value.slice(area.selectionStart, area.selectionEnd);
  }
  const sel = window.getSelection();
  if (sel === null || sel.isCollapsed || sel.rangeCount === 0) return '';
  const content = doc.querySelector('.qc-md-editor__content');
  const range = sel.getRangeAt(0);
  if (content === null || !content.contains(range.commonAncestorContainer)) return '';
  return sel.toString();
}

/** Words selected in the editor's text (0 for a caret or a selection elsewhere). */
export function useSelectedWords(
  doc: RefObject<HTMLElement | null>,
  mode: 'visual' | 'source',
  /** Only where it is shown (v2's status bar). */
  enabled = true,
): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const read = () => {
      const el = doc.current;
      const next = el === null ? 0 : countWords(selectedText(el, mode));
      setCount((old) => (old === next ? old : next));
    };
    read();
    // A textarea's own selection does not fire selectionchange in every case: its select event does.
    document.addEventListener('selectionchange', read);
    document.addEventListener('select', read, true);
    return () => {
      document.removeEventListener('selectionchange', read);
      document.removeEventListener('select', read, true);
    };
  }, [doc, mode, enabled]);
  return count;
}

/** The time of the last save: the work's own time at first, then each save this window makes. */
export function useSavedAt(status: SaveStatus, updatedAt: string): string {
  const [at, setAt] = useState(() => formatTime(new Date(updatedAt)));
  const last = useRef(status);
  useEffect(() => {
    if (status === 'saved' && last.current !== 'saved') setAt(formatTime(new Date()));
    last.current = status;
  }, [status]);
  return at;
}
