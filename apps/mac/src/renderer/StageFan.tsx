import { SegmentedControl, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import { currentMotionMode } from './motion-mode.js';
import { isShown } from './tab-active.js';
import { STAGE_KEY_ARIA, STAGE_KEY_LABEL } from './work-keys.js';
import { useWorkFrameOf, WORK_MODES, type WorkMode } from './work-v2.js';

/*
 * QC-197 (PT-20261204-001, docs/evidence/qc197/qc197.md, variant A): the work's stage as a fan
 * in the main column's lower-left corner, its centre on the status bar's top edge. At rest a
 * glass quarter of radius 48 shows the stage (icon and one character) and three ticks on its
 * rim; a pointer that stays, keyboard focus, a click or a stage key opens it into three 30°
 * wedges (radius 140). The lit tick and the chosen wedge are one SVG path whose `d` moves
 * between the two. The three are UI SDK's SegmentedControl (radio group, one tab stop); the
 * hover intent is timers of our own: SDK has none for a control that is not a tooltip.
 */

/** Waits before opening (a pointer passing on its way) and before closing (QC-191's). */
export const FAN_OPEN_DELAY_MS = 140;
export const FAN_CLOSE_DELAY_MS = 280;
/** After a stage key: open this long to show where it went. */
export const FAN_PULSE_MS = 900;

/** The SVG box; the fan's centre is its lower-left corner. */
const BOX = 180;
/** Radius at rest and open. */
export const FAN_REST = 48;
export const FAN_OPEN = 140;
/** Kept clear between the fan at rest and a toast (qc197.md §4). */
const TOAST_GAP = 12;

const STAGE = {
  create: { label: 'ui.modeCreate', char: 'workV2.stageCharCreate', icon: 'stageCreate' },
  adapt: { label: 'ui.modeAdapt', char: 'workV2.stageCharAdapt', icon: 'stageAdapt' },
  publish: { label: 'ui.modePublish', char: 'workV2.stageCharPublish', icon: 'stagePublish' },
} as const satisfies Record<WorkMode, { label: string; char: string; icon: IconName }>;

// Angles in degrees: 0 runs along the status bar, 90 up the main column's left edge.
const pt = (r: number, a: number): [number, number] => {
  const rad = (a * Math.PI) / 180;
  return [+(r * Math.cos(rad)).toFixed(2), +(BOX - r * Math.sin(rad)).toFixed(2)];
};
/** An annular sector, always `M L A L A Z`, so CSS can tween one into another. */
const sector = (r0: number, r1: number, a0: number, a1: number): string => {
  const [x0, y0] = pt(r0, a1);
  const [x1, y1] = pt(r1, a1);
  const [x2, y2] = pt(r1, a0);
  const [x3, y3] = pt(r0, a0);
  return `M${String(x0)} ${String(y0)} L${String(x1)} ${String(y1)} A${String(r1)} ${String(r1)} 0 0 1 ${String(x2)} ${String(y2)} L${String(x3)} ${String(y3)} A${String(r0)} ${String(r0)} 0 0 0 ${String(x0)} ${String(y0)} Z`;
};
/** 創作 60–90°, 適配 30–60°, 發布 0–30°: clockwise from the top. */
const span = (i: number): [number, number] => [90 - 30 * (i + 1), 90 - 30 * i];
const tick = (i: number): string => {
  const [a0, a1] = span(i);
  return sector(FAN_REST - 4.5, FAN_REST - 1.5, a0 + 2, a1 - 2);
};
const wedge = (i: number, inset = 2): string => {
  const [a0, a1] = span(i);
  return sector(0, FAN_OPEN - 5, a0 + inset, a1 - inset);
};
const path = (d: string): string => `path('${d}')`;

/** Each stage's label: on the wedge's middle line at radius 96, travelling out from radius 40. */
const LABEL_AT = WORK_MODES.map((_, i) => {
  const [a0, a1] = span(i);
  const mid = (a0 + a1) / 2;
  const [x, y] = pt(96, mid);
  const [ox, oy] = pt(40, mid);
  return { x, y, fx: ox - x, fy: oy - y };
});

const PULSE = 'qc-stage-pulse';

/** A wheel line in pixels (Chromium's), for wheels that count lines. */
const LINE_PX = 40;

const scrolls = (el: Element): boolean => {
  const s = getComputedStyle(el);
  const y = /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight;
  const x = /(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth;
  return x || y;
};

/** The nearest scroller under a point, looking through the fan. */
function scrollerUnder(fan: Element, x: number, y: number): HTMLElement | null {
  const under = document.elementsFromPoint(x, y).find((el) => !fan.contains(el));
  for (let el = under ?? null; el !== null; el = el.parentElement) {
    if (el instanceof HTMLElement && scrolls(el)) return el;
    if (el.classList.contains('tab-pane')) break;
  }
  return null;
}

/** A dialog, menu, popover or the selection bar is open (frame-v2.css reads the same). */
const layerOpen = (): boolean =>
  [
    ...document.querySelectorAll(
      "[aria-modal='true'], [popover]:popover-open:not(.toast-stack, [data-image-copy], [role='tooltip'])",
    ),
  ].some(isShown);

/** A stage key was pressed: the fan opens a moment to show it (StageFan listens). */
export function pulseStageFan(): void {
  window.dispatchEvent(new Event(PULSE));
}

export function StageFan({ workId, away }: { workId: string; away: boolean }) {
  const frame = useWorkFrameOf((f) => f.mode(workId));
  const mode = frame.mode(workId);
  const index = WORK_MODES.indexOf(mode);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  /** The stage with keyboard focus (its ring shows), or null. */
  const [ring, setRing] = useState<number | null>(null);
  const hovering = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  // Keyboard focus holds it open; the focus a click leaves on a stage does not.
  const focused = () => (root.current?.querySelector(':focus-visible') ?? null) !== null;
  const closeSoon = (ms: number) => {
    clear();
    timer.current = setTimeout(() => {
      timer.current = null;
      if (!hovering.current && !focused()) setOpen(false);
    }, ms);
  };
  useEffect(() => clear, []);

  // ⌥⌘1–3 anywhere: open to show the new stage, then close (not while pointer or keys are on it).
  useEffect(() => {
    if (away) return;
    const onPulse = () => {
      setOpen(true);
      closeSoon(FAN_PULSE_MS);
    };
    window.addEventListener(PULSE, onPulse);
    return () => {
      window.removeEventListener(PULSE, onPulse);
    };
  }, [away]);

  // Opened by a click (as on iPad later): a press outside closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && root.current?.contains(e.target) === true) return;
      if (focused()) return;
      clear();
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [open]);

  useEffect(() => {
    if (away) {
      clear();
      setOpen(false);
      setRing(null);
    }
  }, [away]);

  // The fan is not inside the text's scroller, so a wheel over it would scroll nothing: it goes
  // to the scroller under that point. Passive, so momentum and trackpad scrolling stay smooth.
  useEffect(() => {
    const el = root.current;
    if (away || el === null) return;
    const onWheel = (e: WheelEvent) => {
      // A trackpad pinch is a wheel with ctrlKey: it zooms, it does not scroll (QC-201).
      if (e.ctrlKey) return;
      const target = scrollerUnder(el, e.clientX, e.clientY);
      if (target === null) return;
      const unit =
        e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? LINE_PX
          : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? target.clientHeight
            : 1;
      target.scrollBy({ left: e.deltaX * unit, top: e.deltaY * unit, behavior: 'instant' });
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [away]);

  // Toasts keep clear of the fan at rest (qc197.md §4): its right edge, for .toast-stack.
  useLayoutEffect(() => {
    const el = root.current;
    const area = el?.parentElement;
    const doc = document.documentElement;
    if (away || el === null || area === null || area === undefined) return;
    const update = () => {
      const left = el.getBoundingClientRect().left;
      doc.style.setProperty(
        '--qc-fan-clear',
        `${String(Math.round(left + FAN_REST + TOAST_GAP))}px`,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(area);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      doc.style.removeProperty('--qc-fan-clear');
    };
  }, [away]);

  const choose = (m: WorkMode) => {
    frame.setMode(workId, m);
  };
  const ringOf = (target: EventTarget): number | null => {
    if (!(target instanceof HTMLElement) || !target.matches(':focus-visible')) return null;
    const i = WORK_MODES.findIndex((m) => m === target.dataset['stage']);
    return i < 0 ? null : i;
  };

  const ringPath =
    ring === null
      ? null
      : open
        ? sector(0, FAN_OPEN - 4, span(ring)[0] + 1.5, span(ring)[1] - 1.5)
        : sector(0, FAN_REST + 2, 0.01, 89.99);
  const style = { '--stage-i': String(index) } as CSSProperties;
  return (
    <div
      ref={root}
      className="v2-fan"
      data-open={open ? '' : undefined}
      data-away={away ? '' : undefined}
      inert={away}
      style={style}
    >
      <div className="v2-fan__plate v2-fan__plate--shadow" />
      <div className="v2-fan__plate v2-fan__plate--glass" />
      <svg className="v2-fan__art" viewBox={`0 0 ${String(BOX)} ${String(BOX)}`} aria-hidden="true">
        {WORK_MODES.map((m, i) => (
          <path
            key={m}
            className="v2-fan__track"
            data-current={i === index ? '' : undefined}
            d={tick(i)}
          />
        ))}
        {[30, 60].map((a) => {
          const [x0, y0] = pt(10, a);
          const [x1, y1] = pt(FAN_OPEN - 6, a);
          return <line key={a} className="v2-fan__sep" x1={x0} y1={y0} x2={x1} y2={y1} />;
        })}
        <path
          className="v2-fan__sel"
          style={{ '--d': path(open ? wedge(index) : tick(index)) } as CSSProperties}
        />
        {ringPath !== null && <path className="v2-fan__ring" d={ringPath} />}
      </svg>
      <div className="v2-fan__face" aria-hidden="true">
        <Icon name={STAGE[mode].icon} size={15} />
        <span>{t(STAGE[mode].char)}</span>
      </div>
      <SegmentedControl
        className="v2-fan__hit"
        aria-label={t('workV2.stages')}
        value={mode}
        loop={false}
        onValueChange={(next, details) => {
          // Manual activation (qc197.md §5): arrows only move the focus; Enter or Space switch.
          if (details.reason === 'list-navigation') {
            details.cancel();
            return;
          }
          const m = WORK_MODES.find((x) => x === next);
          if (m !== undefined) choose(m);
        }}
        onPointerEnter={(e) => {
          hovering.current = true;
          clear();
          // Selecting text or dragging a file, or a menu is open: it stays as it is.
          if (open || e.buttons !== 0 || layerOpen()) return;
          const wait = currentMotionMode() === 'reduced' ? 0 : FAN_OPEN_DELAY_MS;
          timer.current = setTimeout(() => {
            timer.current = null;
            setOpen(true);
          }, wait);
        }}
        onPointerLeave={() => {
          hovering.current = false;
          if (focused()) {
            clear();
            return;
          }
          closeSoon(FAN_CLOSE_DELAY_MS);
        }}
        onFocus={(e) => {
          const at = ringOf(e.target);
          setRing(at);
          if (at === null) return;
          clear();
          setOpen(true);
        }}
        onBlur={(e) => {
          if (e.relatedTarget instanceof Node && root.current?.contains(e.relatedTarget) === true)
            return;
          setRing(null);
          if (!hovering.current) closeSoon(FAN_CLOSE_DELAY_MS);
        }}
        onClick={() => {
          // At rest a click only opens it; a stage is picked once it is open.
          if (open) return;
          clear();
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const stage = e.target instanceof HTMLElement ? e.target.dataset['stage'] : undefined;
          const m = WORK_MODES.find((x) => x === stage);
          if (e.key === 'Escape') {
            if (!open) return;
            // Esc only closes it; focus stays on the stage.
            e.preventDefault();
            e.stopPropagation();
            clear();
            setOpen(false);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (!open) setOpen(true);
            else if (m !== undefined) choose(m);
          } else if (e.key.startsWith('Arrow') && !open) {
            setOpen(true);
          }
        }}
      >
        {WORK_MODES.map((m, i) => {
          const at = LABEL_AT[i];
          return (
            <SegmentedControlItem
              key={m}
              value={m}
              className="v2-fan__item"
              data-stage={m}
              aria-keyshortcuts={STAGE_KEY_ARIA(i + 1)}
              title={`${t(STAGE[m].label)}  ${STAGE_KEY_LABEL(i + 1)}`}
              style={{ clipPath: path(wedge(i, 0.6)) }}
            >
              <span
                className="v2-fan__label"
                style={
                  {
                    left: `${String(at?.x ?? 0)}px`,
                    top: `${String(at?.y ?? 0)}px`,
                    '--fx': `${String(at?.fx ?? 0)}px`,
                    '--fy': `${String(at?.fy ?? 0)}px`,
                    '--i': String(i),
                  } as CSSProperties
                }
              >
                <Icon name={STAGE[m].icon} size={16} />
                <span>{t(STAGE[m].label)}</span>
              </span>
            </SegmentedControlItem>
          );
        })}
      </SegmentedControl>
    </div>
  );
}
