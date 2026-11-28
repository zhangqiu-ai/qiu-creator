import type { HTMLAttributes, Ref, UIEvent } from 'react';

/**
 * The part of a page that scrolls (QC-122, DESIGN.md 頁首固定): the page
 * header stays put above it, so the scrollbar starts below the header. While
 * content sits under the header it carries `data-scrolled="true"`, which
 * draws the thin line at its top edge; back at the top the line goes.
 * The attribute is set on the element directly, so scrolling re-renders nothing.
 */
export function PageScroll({
  className,
  onScroll,
  ref,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { ref?: Ref<HTMLDivElement> }) {
  return (
    <div
      {...rest}
      ref={ref}
      className={className === undefined ? 'page__scroll' : `page__scroll ${className}`}
      data-scrolled="false"
      onScroll={(e: UIEvent<HTMLDivElement>) => {
        markScrolled(e.currentTarget);
        onScroll?.(e);
      }}
    />
  );
}

/** Whether content has moved under the header: what the line at the header's foot follows. */
export function isScrolled(scrollTop: number): boolean {
  return scrollTop > 0.5;
}

function markScrolled(el: HTMLElement): void {
  const next = String(isScrolled(el.scrollTop));
  if (el.dataset['scrolled'] !== next) el.dataset['scrolled'] = next;
}
