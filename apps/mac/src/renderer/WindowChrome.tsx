import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ContextMenu, type MenuAnchor, type MenuEntry } from './ContextMenu.js';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import { sidebarToggleLabels, type SidebarState } from './Sidebar.js';
import { Tip } from './Tip.js';
import type { WindowState } from '../shared/bridge.js';

/** One row of the ‹ › history menu. */
export interface HistoryRow {
  index: number;
  label: string;
  icon: IconName;
  tag?: string;
  gone: boolean;
}

export interface WindowChromeProps {
  sidebar: SidebarState;
  /** Where ‹ goes, or null when there is no step back. */
  back: string | null;
  forward: string | null;
  onBack: () => void;
  onForward: () => void;
  /** Entries for the history menu, nearest first (at most 10), and the place now shown. */
  list: (direction: 'back' | 'forward') => { rows: HistoryRow[]; current: HistoryRow | null };
  onGo: (index: number) => void;
}

/**
 * `data-fullscreen` on the root while the window is in full screen (QC-141):
 * no traffic lights, so the top row's buttons move to the left edge.
 */
export function useFullscreenFlag(): void {
  useEffect(() => {
    const bridge = window.creatorhub;
    if (bridge === undefined) return;
    const apply = (state: WindowState) => {
      document.documentElement.toggleAttribute('data-fullscreen', state.fullscreen);
    };
    let live = true;
    void bridge
      .getWindowState()
      .then((state) => {
        if (live) apply(state);
      })
      .catch(() => undefined);
    const off = bridge.onWindowState(apply);
    return () => {
      live = false;
      off();
    };
  }, []);
}

/** Holding ‹ or › this long opens the history menu instead of stepping (as in Safari). */
const LONG_PRESS_MS = 500;

/**
 * The window's top-left buttons (QC-141, PT-20261129-004): the sidebar toggle,
 * ‹ back and › forward, right of the traffic lights. They stay where they are
 * when the sidebar collapses to its icon rail or the window narrows (the top
 * row of the page makes room instead); in full screen there are no traffic
 * lights and they move to the left edge (CSS, `:root[data-fullscreen]`).
 * What makes them take the mouse is `ChromeRegion`, not their own style.
 */
export function WindowChrome({
  sidebar,
  back,
  forward,
  onBack,
  onForward,
  list,
  onGo,
}: WindowChromeProps) {
  const labels = sidebarToggleLabels(sidebar);
  const [menu, setMenu] = useState<{ direction: 'back' | 'forward'; anchor: MenuAnchor } | null>(
    null,
  );
  const openMenu = (direction: 'back' | 'forward', button: HTMLElement) => {
    const r = button.getBoundingClientRect();
    setMenu({ direction, anchor: { x: r.left, y: r.bottom + 4 } });
  };

  const entries = (direction: 'back' | 'forward'): MenuEntry[] => {
    const { rows, current } = list(direction);
    const items: MenuEntry[] = [
      {
        kind: 'note',
        id: 'heading',
        label: direction === 'back' ? t('shell.back') : t('shell.forward'),
      },
    ];
    for (const row of rows) {
      items.push({
        kind: 'item',
        id: `h-${String(row.index)}`,
        label: row.label,
        icon: row.icon,
        hint: row.gone ? t('shell.historyGone') : row.tag,
        disabled: row.gone,
        onSelect: () => {
          onGo(row.index);
        },
      });
    }
    if (current !== null) {
      items.push(
        { kind: 'sep', id: 'sep-current' },
        {
          kind: 'item',
          id: 'current',
          label: current.label,
          icon: current.icon,
          hint: t('shell.historyCurrent'),
          onSelect: () => undefined,
        },
      );
    }
    items.push(
      { kind: 'sep', id: 'sep-note' },
      { kind: 'note', id: 'note', label: t('shell.historyNote') },
    );
    return items;
  };

  return (
    <div className="chrome" role="group" aria-label={t('shell.windowControls')}>
      <Tip text={labels.tip}>
        <button
          type="button"
          className="chrome__btn"
          aria-label={labels.label}
          aria-keyshortcuts="Control+Meta+S"
          aria-disabled={sidebar.narrow || undefined}
          onClick={() => {
            if (!sidebar.narrow) sidebar.toggle();
          }}
        >
          <Icon name="sidebar" size={16} />
        </button>
      </Tip>
      <StepButton
        direction="back"
        target={back}
        onStep={onBack}
        onMenu={(button) => {
          openMenu('back', button);
        }}
      />
      <StepButton
        direction="forward"
        target={forward}
        onStep={onForward}
        onMenu={(button) => {
          openMenu('forward', button);
        }}
      />
      {menu !== null && (
        <ContextMenu
          anchor={menu.anchor}
          label={menu.direction === 'back' ? t('shell.historyBack') : t('shell.historyForward')}
          items={entries(menu.direction)}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * Cuts the buttons out of the window's drag region (QC-153). Electron builds the
 * region from `app-region` elements in document order, a later one winning, so
 * this has to come after every part of the top row that drags; the buttons
 * themselves come first, for the Tab order. It draws nothing and no event meets it.
 */
export function ChromeRegion() {
  return <div className="chrome-region" aria-hidden="true" />;
}

/**
 * ‹ or ›. Without a step it is faded and does nothing, but still says why when
 * hovered (so `aria-disabled`, not `disabled`, which would also lose the tip).
 * A click steps; right-click or a long press lists the history.
 */
function StepButton({
  direction,
  target,
  onStep,
  onMenu,
}: {
  direction: 'back' | 'forward';
  target: string | null;
  onStep: () => void;
  onMenu: (button: HTMLElement) => void;
}) {
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; opened: boolean } | null>(null);
  useEffect(
    () => () => {
      if (press.current !== null) clearTimeout(press.current.timer);
    },
    [],
  );
  const can = target !== null;
  const tip = can
    ? `${t(direction === 'back' ? 'shell.backTo' : 'shell.forwardTo', { label: target })}  ${
        direction === 'back' ? '⌘[' : '⌘]'
      }`
    : t(direction === 'back' ? 'shell.noBack' : 'shell.noForward');
  const endPress = () => {
    if (press.current === null) return false;
    clearTimeout(press.current.timer);
    const opened = press.current.opened;
    press.current = null;
    return opened;
  };
  return (
    <Tip text={tip}>
      <button
        type="button"
        className="chrome__btn"
        aria-label={t(direction === 'back' ? 'shell.back' : 'shell.forward')}
        aria-keyshortcuts={direction === 'back' ? 'Meta+BracketLeft' : 'Meta+BracketRight'}
        aria-disabled={!can || undefined}
        data-step={direction}
        onPointerDown={(e: ReactPointerEvent<HTMLButtonElement>) => {
          if (e.button !== 0 || !can) return;
          const button = e.currentTarget;
          endPress();
          const state = {
            opened: false,
            timer: setTimeout(() => {
              state.opened = true;
              onMenu(button);
            }, LONG_PRESS_MS),
          };
          press.current = state;
        }}
        onPointerLeave={() => {
          endPress();
        }}
        onPointerCancel={() => {
          endPress();
        }}
        onClick={(e) => {
          // A long press already opened the menu: the release is not a step.
          if (endPress()) {
            e.preventDefault();
            return;
          }
          if (can) onStep();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          endPress();
          if (can) onMenu(e.currentTarget);
        }}
      >
        <Icon name={direction === 'back' ? 'chevronLeft' : 'chevronRight'} size={16} />
      </button>
    </Tip>
  );
}
