import type { ScrollMark } from './nav-history.js';

/**
 * Scroll positions for 前進／後退 (QC-141): pages are unmounted when left, so
 * where each was scrolled is remembered as it scrolls and put back, as far as
 * the content allows, when the history returns to it. Work tabs stay mounted
 * and keep their own scroll; they are not tracked here.
 */
const PAGE = '.shell__main > .page';

/** Report the page's scrolling box and offset whenever it scrolls. */
export function trackPageScroll(onScroll: (mark: ScrollMark) => void): () => void {
  const listener = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLElement) || el.closest(PAGE) === null) return;
    const box = el.classList[0];
    if (box === undefined) return;
    onScroll({ box, top: el.scrollTop });
  };
  document.addEventListener('scroll', listener, true);
  return () => {
    document.removeEventListener('scroll', listener, true);
  };
}

/** How long a page that is still loading gets to grow tall enough to scroll back. */
const RESTORE_MS = 2000;

/**
 * Scroll the page shown next back to `mark`, once its content is tall enough
 * (lists load after the page mounts). Gives up after `RESTORE_MS`, or as soon
 * as the person scrolls or types themselves.
 */
export function restorePageScroll(mark: ScrollMark | null): void {
  if (mark === null || mark.top <= 0) return;
  const until = performance.now() + RESTORE_MS;
  let stopped = false;
  const stop = () => {
    stopped = true;
    window.removeEventListener('wheel', stop, true);
    window.removeEventListener('keydown', stop, true);
  };
  window.addEventListener('wheel', stop, true);
  window.addEventListener('keydown', stop, true);
  const tick = () => {
    if (stopped) return;
    const el = document.querySelector<HTMLElement>(`${PAGE} .${CSS.escape(mark.box)}`);
    if (el !== null && el.scrollHeight - el.clientHeight >= mark.top) {
      el.scrollTop = mark.top;
      stop();
      return;
    }
    if (performance.now() > until) {
      if (el !== null) el.scrollTop = mark.top;
      stop();
      return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
