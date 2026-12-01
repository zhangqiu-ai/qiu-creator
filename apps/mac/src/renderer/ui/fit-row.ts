import { useLayoutEffect, useState } from 'react';

/*
 * A row of controls that should stay on one line while it fits and otherwise
 * change its own layout as a whole (QC-161 M2-4): it sets `data-wrap` on the
 * element when its children's natural widths, gaps and padding exceed its
 * width, so CSS can lay it out in two columns instead of leaving one item
 * alone on a line. Widths are read while on one line and kept for the
 * wrapped layout, where the children are stretched.
 */
export function useFitRow(enabled: boolean): (el: HTMLElement | null) => void {
  const [row, setRow] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!enabled || row === null) return;
    const natural = new WeakMap<Element, number>();
    const update = () => {
      const wrapped = row.hasAttribute('data-wrap');
      const style = getComputedStyle(row);
      const gap = parseFloat(style.columnGap) || 0;
      let need = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const items = Array.from(row.children);
      for (const item of items) {
        if (!wrapped) natural.set(item, item.getBoundingClientRect().width);
        need += natural.get(item) ?? item.getBoundingClientRect().width;
      }
      need += gap * Math.max(0, items.length - 1);
      const parent = row.parentElement;
      const room = parent === null ? row.clientWidth : parent.clientWidth;
      row.toggleAttribute('data-wrap', need > room + 0.5);
    };
    update();
    const observer = new ResizeObserver(update);
    if (row.parentElement !== null) observer.observe(row.parentElement);
    return () => {
      observer.disconnect();
    };
  }, [row, enabled]);
  return setRow;
}
