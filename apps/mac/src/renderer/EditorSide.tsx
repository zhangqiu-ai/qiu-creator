import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  shownTab,
  SIDE_DEFAULT,
  SIDE_MAX,
  SIDE_MIN,
  SIDE_STEP,
  SIDE_TABS,
  SideStore,
  V2_SIDE,
  type SideTab,
} from './editor-side.js';
import { createPortal } from 'react-dom';
import { useSlot } from './slots.js';
import { PublishGlance } from './PublishGlance.js';
import { isV2 } from './shell.js';
import { useWorkFrameOf } from './work-v2.js';
import { t } from './i18n.js';
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { Toolbar, ToolbarButton } from '@ui-sdk/react/toolbar';
import { Tip } from './Tip.js';
import { SIDE_KEY_TABS, sideTabKey, sideTabKeyAria, sideTabKeyLabel } from './work-keys.js';
import { Icon, type IconName } from './Icon.js';
import { hasOpenLayer, leaveAsCopy } from './motion.js';
import { inspectorClosed, inspectorOpened, inspectorResized } from './v2-motion.js';
import './editor-side.css';

/** One store per window, given by the tab area to every editor. */
export const SideContext = createContext<SideStore | null>(null);

/** Editors outside the tab area (tests, a lone editor) get a store of their own. */
const fallback = new SideStore(null);

export function useSideStore(): SideStore {
  return useContext(SideContext) ?? fallback;
}

const ICON: Readonly<Record<SideTab, IconName>> = {
  preview: 'phone',
  ai: 'spark',
  proposals: 'agentInbox',
  history: 'history',
  assets: 'image',
  props: 'sliders',
  glance: 'eye',
};

const LABEL = {
  preview: 'editorSide.preview',
  ai: 'editorSide.ai',
  proposals: 'agents.sideTab',
  history: 'editorSide.history',
  assets: 'editorSide.assets',
  props: 'workV2.props',
  glance: 'workV2.glance',
} as const;

/** v2 calls the AI tab 頁間, named for screen readers as the work's assistant (QC-209). */
function labelOf(k: SideTab, v2: boolean): string {
  return v2 && k === 'ai' ? t('yejian.tab') : t(LABEL[k]);
}

export interface EditorSideProps {
  workId: string;
  /** The tabs this editor offers, with their content (null while it loads). */
  panels: Partial<Record<SideTab, ReactNode>>;
  /** This editor's tab is in front (Esc and outside clicks close the drawer only then). */
  active: boolean;
  /** A dialog of the editor is open: the sidebar takes no input meanwhile. */
  inert?: boolean;
  /** A number on a tab (QC-091: pending proposals on 提案). */
  badges?: Partial<Record<SideTab, number>>;
}

/**
 * The work editor's full-height right sidebar (QC-085, PT-20261123-002 A).
 * Each editor renders its own (so panels keep their state per work), but
 * which tab is in front, open or collapsed, and the width belong to the
 * window ({@link SideStore}). Tabs are 預覽, AI, 歷史, 素材; an editor offers
 * the ones it has. Collapsed, it is a 44 px icon rail; in a narrow window
 * it opens as a drawer over the text. Visited panels stay mounted while
 * hidden, so switching tabs never loses a half-written instruction.
 */
export function EditorSide({
  workId,
  panels,
  active,
  inert = false,
  badges = {},
}: EditorSideProps) {
  const store = useSideStore();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  // v2 (QC-161 M2-4): the inspector. 預覽 moved to the 適配 and 發布 modes' stage;
  // 發布快覽 is built in; 屬性 comes from the editor.
  const v2 = isV2();
  const frame = useWorkFrameOf((f) => f.mode(workId));
  const mode = frame.mode(workId);
  const all: Partial<Record<SideTab, ReactNode>> = v2
    ? { ...panels, glance: <PublishGlance workId={workId} /> }
    : panels;
  // v2 (QC-191): in the order of their keys, ⌃⌘1–6 left to right, so 提案 comes last.
  const offered = v2 ? SIDE_KEY_TABS.filter((k) => k in all) : SIDE_TABS.filter((k) => k in all);
  // Followed, not read once: the stage may mount after this, or again (QC-173).
  const stage = useSlot(v2 ? `v2-stage-${workId}` : null);
  useEffect(() => {
    if (v2 && active) store.setForcedDrawer(mode !== 'create');
  }, [v2, active, mode, store]);
  const tab = shownTab(state.prefs.tab, offered);
  const expanded = state.drawer ? state.drawerOpen : state.prefs.open;
  // 預覽 is always mounted: its limits drive the orange dot even while collapsed.
  const [visited, setVisited] = useState<ReadonlySet<SideTab>>(() => new Set(['preview', tab]));
  if (expanded && !visited.has(tab)) setVisited(new Set([...visited, tab]));

  // The drawer closes on Esc (when nothing inside took it) and on a click in the text.
  const drawerOut = state.drawer && state.drawerOpen && active;
  useEffect(() => {
    if (!drawerOut) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || hasOpenLayer()) return;
      store.collapse();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target;
      // Only a click in the editor column (menus and popovers live elsewhere and stay open).
      if (target instanceof Element && target.closest('.tab-pane > main') !== null) {
        store.collapse();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [drawerOut, store]);

  // v2 (QC-191): ⌃⌘1–6 open the sidebar on that tab, or close it when that tab is already in
  // front (as a click on it did in the mode bar). Only the editor in front, only its tabs.
  useEffect(() => {
    if (!v2 || !active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || hasOpenLayer()) return;
      const k = sideTabKey(e);
      if (k === null) return;
      e.preventDefault();
      if (offered.some((o) => o === k)) store.toggleTab(k);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [v2, active, offered.join(' '), store]);

  // A tab brought forward (⌘⇧I, 插入 → 從素材庫, a click) puts the caret in its search field,
  // if it has one. Switching work tabs is not bringing it forward.
  const shownKey = expanded ? tab : null;
  const lastKey = useRef(shownKey);
  const live = useRef(active);
  live.current = active;
  useEffect(() => {
    if (lastKey.current === shownKey) return;
    lastKey.current = shownKey;
    if (shownKey === null || !live.current) return;
    const frame = requestAnimationFrame(() => {
      document
        .getElementById(`side-pane-${workId}-${shownKey}`)
        ?.querySelector<HTMLElement>('[data-side-focus]')
        ?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [shownKey, workId]);

  // QC-182 B1, B2, B5, B6: the inspector comes and goes drawn with transform and opacity. Only
  // when it is opened or closed (not when a mode change turns it into a drawer).
  const sectionRef = useRef<HTMLElement>(null);
  const change = useRef<{ width: number } | null>(null);
  useLayoutEffect(() => {
    if (!v2 || !active) return;
    const before = (on: boolean) => {
      const section = sectionRef.current;
      const docked = !store.getSnapshot().drawer;
      change.current = {
        width: section !== null && docked ? section.getBoundingClientRect().width : 0,
      };
      const panel = section?.querySelector<HTMLElement>(':scope > .side__panel') ?? null;
      if (!on && panel !== null) leaveAsCopy(panel, 'panel');
    };
    store.beforeExpand = before;
    return () => {
      if (store.beforeExpand === before) store.beforeExpand = null;
    };
  }, [v2, active, store]);
  useLayoutEffect(() => {
    const was = change.current;
    change.current = null;
    const section = sectionRef.current;
    if (was === null || section === null) return;
    const docked = !state.drawer;
    const work = docked ? section.parentElement?.querySelector<HTMLElement>(':scope > main') : null;
    if (expanded)
      inspectorOpened(
        section.querySelector<HTMLElement>(':scope > .side__panel'),
        work ?? null,
        docked ? section.getBoundingClientRect().width : 0,
      );
    else inspectorClosed(work ?? null, was.width);
  }, [expanded, state.drawer]);

  // QC-182 B8: back to the default width by a double-click, drawn as a slide.
  const resetFrom = useRef<number | null>(null);
  useLayoutEffect(() => {
    const from = resetFrom.current;
    resetFrom.current = null;
    const section = sectionRef.current;
    if (from === null || section === null || !v2) return;
    inspectorResized(
      section.querySelector<HTMLElement>(':scope > .side__panel'),
      section.parentElement?.querySelector<HTMLElement>(':scope > main') ?? null,
      state.shown - from,
    );
  }, [state.shown, v2]);

  const over = state.over.has(workId);
  const tabId = (k: SideTab) => `side-tab-${workId}-${k}`;
  const paneId = (k: SideTab) => `side-pane-${workId}-${k}`;
  const docked = !state.drawer;
  const cls = [
    'side',
    expanded ? 'side--open' : 'side--collapsed',
    state.drawer ? 'side--drawer' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      ref={sectionRef}
      className={cls}
      aria-label={t('editorSide.label')}
      inert={inert}
      style={docked && expanded ? { width: state.shown } : undefined}
    >
      {!v2 && (!expanded || state.drawer) && (
        // ↑↓ and the one tab stop are UI SDK's Toolbar (QC-124).
        <Toolbar className="side__rail" aria-label={t('editorSide.tabs')} orientation="vertical">
          <Tip side="left" text={t(expanded ? 'editorSide.collapse' : 'editorSide.expand')}>
            <ToolbarButton
              className="side__rail-btn"
              aria-label={t(expanded ? 'editorSide.collapse' : 'editorSide.expand')}
              aria-keyshortcuts="Alt+Meta+0"
              aria-expanded={expanded}
              onClick={() => {
                store.toggle();
              }}
            >
              <Icon name="sideRight" size={16} />
            </ToolbarButton>
          </Tip>
          {offered.map((k) => (
            <Tip key={k} side="left" text={labelOf(k, v2)}>
              <ToolbarButton
                className="side__rail-btn"
                aria-label={`${labelOf(k, v2)}${k === 'preview' && over ? ` · ${t('editorSide.overLimit')}` : ''}`}
                aria-pressed={expanded && k === tab}
                onClick={() => {
                  store.show(k);
                }}
              >
                <Icon name={ICON[k]} size={16} />
                {k === 'preview' && over && <span className="side__dot" aria-hidden="true" />}
                {(badges[k] ?? 0) > 0 && (
                  <span className="side__badge side__badge--rail num" aria-hidden="true">
                    {badges[k]}
                  </span>
                )}
              </ToolbarButton>
            </Tip>
          ))}
        </Toolbar>
      )}
      <div className="side__panel" hidden={!expanded}>
        {docked && (
          <ResizeHandle
            {...(v2 ? { bounds: V2_SIDE } : {})}
            width={state.shown}
            onWidth={(w, from) => {
              store.resize(w, from);
            }}
            onReset={(w) => {
              resetFrom.current = state.shown;
              store.resize(w);
            }}
          />
        )}
        {/* Tab keys, ARIA and the panels' hiding are UI SDK's Tabs (QC-124). */}
        <Tabs
          className="side__tabset"
          value={tab}
          loop
          onValueChange={(next) => {
            if (next !== null) store.show(next);
          }}
        >
          <div className="side__head">
            <TabsList className="side__tabs" aria-label={t('editorSide.tabs')}>
              {/* v2 (QC-182 B3): the chosen tab's background slides to the next one. */}
              {v2 && <TabsIndicator className="side__ind" />}
              {offered.map((k) => {
                const tabEl = (
                  <TabsTab
                    key={k}
                    value={k}
                    id={tabId(k)}
                    className="side__tab"
                    aria-keyshortcuts={v2 && k !== 'preview' ? sideTabKeyAria(k) : undefined}
                    aria-label={v2 && k === 'ai' ? t('yejian.panelLabel') : undefined}
                  >
                    <Icon name={ICON[k]} size={14} />
                    {labelOf(k, v2)}
                    {k === 'preview' && over && (
                      <span
                        className="side__dot"
                        role="img"
                        aria-label={t('editorSide.overLimit')}
                      />
                    )}
                    {(badges[k] ?? 0) > 0 && <span className="side__badge num">{badges[k]}</span>}
                  </TabsTab>
                );
                // v2: the name and its key, e.g. 「歷史 ⌃⌘2」 (QC-191: the only entry to each tab).
                return v2 && k !== 'preview' ? (
                  <Tip key={k} side="bottom" text={`${labelOf(k, v2)}  ${sideTabKeyLabel(k)}`}>
                    {tabEl}
                  </Tip>
                ) : (
                  tabEl
                );
              })}
            </TabsList>
            {/* v2 (QC-191): the mode bar's one 側邊欄 toggle, right above, is how it closes. */}
            {!v2 && (
              <button
                type="button"
                className="btn btn--ghost btn--icon btn--small side__collapse"
                aria-label={t('editorSide.collapse')}
                title={`${t('editorSide.collapse')} ⌥⌘0`}
                aria-keyshortcuts="Alt+Meta+0"
                onClick={() => {
                  store.collapse();
                }}
              >
                <Icon name="sideRight" size={16} />
              </button>
            )}
          </div>
          <div className="side__body">
            {offered
              .filter((k) => visited.has(k))
              .map((k) => (
                <TabsPanel key={k} value={k} keepMounted id={paneId(k)} className="side__pane">
                  {all[k]}
                </TabsPanel>
              ))}
          </div>
        </Tabs>
      </div>
      {/* v2: the preview lives in the stage of 適配 and 發布, always mounted (it drives the limits). */}
      {v2 && stage !== null && panels.preview !== undefined && createPortal(panels.preview, stage)}
    </section>
  );
}

/** The sidebar's left edge: drag 400–760, double-click 520, ←/→ by 16 when focused. */
function ResizeHandle({
  width,
  onWidth,
  onReset,
  bounds = { min: SIDE_MIN, max: SIDE_MAX, default: SIDE_DEFAULT },
}: {
  /** v2's inspector: 320–480, 380 by default. */
  bounds?: { min: number; max: number; default: number };
  width: number;
  /** `from`: the width when a drag began (a snap shut keeps it). */
  onWidth: (w: number, from?: number) => void;
  /** A double-click: back to the default width (animated in v2). */
  onReset?: (w: number) => void;
}) {
  return (
    <div
      className="side__resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('editorSide.resize')}
      aria-valuemin={bounds.min}
      aria-valuemax={bounds.max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        const startX = e.clientX;
        const startW = width;
        document.body.classList.add('is-resizing');
        const move = (ev: PointerEvent) => {
          onWidth(startW + (startX - ev.clientX), startW);
        };
        const up = () => {
          document.body.classList.remove('is-resizing');
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
      onDoubleClick={() => {
        if (onReset !== undefined) onReset(bounds.default);
        else onWidth(bounds.default);
      }}
      onKeyDown={(e) => {
        // The handle is on the left: ← widens the sidebar.
        if (e.key === 'ArrowLeft') onWidth(Math.min(bounds.max, width + SIDE_STEP));
        else if (e.key === 'ArrowRight') onWidth(Math.max(bounds.min, width - SIDE_STEP));
        else if (e.key === 'Home') onWidth(bounds.min);
        else if (e.key === 'End') onWidth(bounds.max);
        else return;
        e.preventDefault();
      }}
    />
  );
}
