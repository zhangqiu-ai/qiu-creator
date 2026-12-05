import { useEffect, type RefObject } from 'react';

/**
 * QC-197 (qc197.md §4): while typing, the caret's line stays above the stage fan. The editor's
 * own caret-following (Lexical) reads scroll-padding on the page only, not on the scroller it
 * moves, so after a key the caret is checked against the scroller's `scroll-padding-bottom`.
 * Only keys: a click near the bottom does not scroll the text away from the pointer.
 */
export function useCaretClear(doc: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    const el = doc.current;
    if (!on || el === null) return;
    let frame = 0;
    const caretRect = (): DOMRect | null => {
      const selection = document.getSelection();
      if (selection === null || selection.rangeCount === 0) return null;
      const node = selection.focusNode;
      if (node === null || !el.contains(node)) return null;
      const range = document.createRange();
      range.setStart(node, selection.focusOffset);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      if (rect.height > 0) return rect;
      // An empty line has no text to measure: its block does.
      const block = node instanceof Element ? node : node.parentElement;
      return block?.getBoundingClientRect() ?? null;
    };
    const check = () => {
      frame = 0;
      const rect = caretRect();
      if (rect === null) return;
      const pad = parseFloat(getComputedStyle(el).scrollPaddingBottom);
      const box = el.getBoundingClientRect();
      const limit = box.bottom - (Number.isFinite(pad) ? pad : 0);
      // Only a caret on the visible text, near the bottom (not one scrolled far out of view).
      if (rect.bottom > limit && rect.top < box.bottom) el.scrollTop += rect.bottom - limit;
    };
    const onKey = () => {
      if (frame === 0) frame = requestAnimationFrame(check);
    };
    el.addEventListener('keydown', onKey);
    el.addEventListener('input', onKey);
    return () => {
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('input', onKey);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [doc, on]);
}
