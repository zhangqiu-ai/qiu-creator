import { SegmentedControl, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import { currentMotionMode } from './motion-mode.js';
import { STAGE_KEY_ARIA } from './work-keys.js';
import { useWorkFrameOf, WORK_MODES, type WorkMode } from './work-v2.js';

/*
 * QC-191 (PT-20261203-001): the work's stage, 創作／適配／發布, as one small pill in the middle of
 * the window's top bar. At rest it shows the stage it is in (68×28); a pointer that stays, keyboard
 * focus, a click or a stage key opens it into the three (174×28), floating over the tabs. The
 * three are UI SDK's SegmentedControl (radio group, one tab stop, ←→ Home End); the hover intent
 * is timers of our own: SDK has none for a control that is not a tooltip or a preview.
 */

/** Waits before opening (a pointer passing on its way to a tab) and before closing. */
export const STAGE_OPEN_DELAY_MS = 140;
export const STAGE_CLOSE_DELAY_MS = 280;
/** After a stage key: open this long to show where it went. */
export const STAGE_PULSE_MS = 900;

const LABEL = {
  create: 'ui.modeCreate',
  adapt: 'ui.modeAdapt',
  publish: 'ui.modePublish',
} as const;

const PULSE = 'qc-stage-pulse';

/** A stage key was pressed: the pill opens a moment to show it (StagePill listens). */
export function pulseStagePill(): void {
  window.dispatchEvent(new Event(PULSE));
}

export function StagePill({ workId, away }: { workId: string; away: boolean }) {
  const frame = useWorkFrameOf((f) => f.mode(workId));
  const mode = frame.mode(workId);
  const index = WORK_MODES.indexOf(mode);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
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

  // ⌥⌘1–3 anywhere: open to show the new stage, then close (not while the pointer is on it).
  useEffect(() => {
    if (away) return;
    const onPulse = () => {
      setOpen(true);
      closeSoon(STAGE_PULSE_MS);
    };
    window.addEventListener(PULSE, onPulse);
    return () => {
      window.removeEventListener(PULSE, onPulse);
    };
  }, [away]);

  // Opened by a click (no hover, as on iPad later): a press outside closes it.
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
    }
  }, [away]);

  const style = { '--stage-i': String(index) } as CSSProperties;
  return (
    <div
      ref={root}
      className="v2-pill"
      data-open={open ? '' : undefined}
      data-away={away ? '' : undefined}
      inert={away}
      style={style}
      onPointerEnter={() => {
        hovering.current = true;
        if (open) {
          clear();
          return;
        }
        clear();
        const wait = currentMotionMode() === 'reduced' ? 0 : STAGE_OPEN_DELAY_MS;
        timer.current = setTimeout(() => {
          timer.current = null;
          setOpen(true);
        }, wait);
      }}
      onPointerLeave={() => {
        hovering.current = false;
        closeSoon(STAGE_CLOSE_DELAY_MS);
      }}
      onFocus={() => {
        if (!focused()) return;
        clear();
        setOpen(true);
      }}
      onBlur={() => {
        // Focus moving between the three stays inside.
        setTimeout(() => {
          if (!focused() && !hovering.current) setOpen(false);
        }, 0);
      }}
      onClick={() => {
        if (!open) {
          clear();
          setOpen(true);
        }
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open || e.nativeEvent.isComposing) return;
        // Esc only closes it; focus stays on the stage.
        e.preventDefault();
        e.stopPropagation();
        clear();
        setOpen(false);
      }}
    >
      {/* What is not the window's drag region: the pill as it is now (68 or 174 wide). */}
      <div className="v2-pill__hit" aria-hidden="true" />
      <div className="v2-pill__clip">
        <span className="v2-pill__track" aria-hidden="true" />
        <span className="v2-pill__ind" aria-hidden="true" />
        <SegmentedControl
          className="v2-pill__seg"
          aria-label={t('workV2.stages')}
          value={mode}
          onValueChange={(next) => {
            const m = WORK_MODES.find((x) => x === next);
            if (m !== undefined) frame.setMode(workId, m satisfies WorkMode);
          }}
        >
          {WORK_MODES.map((m, i) => (
            <SegmentedControlItem
              key={m}
              value={m}
              className="v2-pill__item"
              aria-keyshortcuts={STAGE_KEY_ARIA(i + 1)}
            >
              {t(LABEL[m])}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>
      <span className="v2-pill__chev">
        <Icon name="chevronDown" size={12} />
      </span>
    </div>
  );
}
