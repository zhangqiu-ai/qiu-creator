import { useBrowserInspector } from './draft-browser-context.js';
import { createPortal } from 'react-dom';
import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import type { WorkDetail } from '@qiu-creator/contracts';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type CSSProperties,
} from 'react';
import { motion } from 'motion/react';
import type { TabCommand } from '../shared/bridge.js';
import { dropAnimationFor, sortTransition, type Landing } from './dnd-motion.js';
import {
  DragArea,
  DragOverlay,
  SortableList,
  translateCss,
  useSortable,
  type DragEvent,
} from './drag.js';
import { TabActiveContext } from './tab-active.js';
import { springOf, tween, ExitFade, hasOpenLayer, leaveAsCopy } from './motion.js';
import { closeTopLayer } from './ui-sdk-fixes.js';
import { moves, useMotionMode } from './motion-mode.js';
import { anchorOf, ContextMenu, type MenuAnchor } from './ContextMenu.js';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@ui-sdk/react/command';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import { Dialog } from './Dialog.js';
import { RenameField } from './RenameField.js';
import { EditorPage } from './EditorPage.js';
import { SideStore, type SideTab } from './editor-side.js';
import { SideContext } from './EditorSide.js';
import { LiveDot, useWorkLive } from './AgentLive.js';
import type { EditorTabHandle } from './tab-handle.js';
import { changeWork, type EditorHandles } from './work-actions.js';
import { ImagePostEditor } from './ImagePostEditor.js';
import { VideoWorkEditor } from './VideoWorkEditor.js';
import { WORK_TYPE } from './format.js';
import { t } from './i18n.js';
import { Icon } from './Icon.js';
import { useToast } from './toasts.js';
import type { Draft } from './work-session.js';
import { type Tab, type TabsModel, type TabStatusPatch, type TabView } from './tabs.js';
import { isV2 } from './shell.js';
import { modeEntered } from './v2-motion.js';
import { ModeBar, pulseStageSwitcher, StatusBar } from './WorkFrameV2.js';
import { WORK_MODES, useWorkFrameOf, workFrame } from './work-v2.js';
import { OpenWorksMenu, shortcutFor } from './OpenWorksMenu.js';
import { stageKey } from './work-keys.js';

/** Tabs only slide sideways while dragged. */
type Notice =
  | { kind: 'closed'; title: string }
  | { kind: 'already'; title: string }
  | { kind: 'renameFailed'; message: string };

const NOTICE_MS = 8000;
/** v2's narrowest tab (board 04 ①: 220 down to 120). */
const TAB_MIN_WIDTH = 120;
/** v2's 「＋」 beside the tabs. */
const PLUS_WIDTH = 28;

function tabTitle(tab: Pick<Tab, 'title'>): string {
  return tab.title.trim() === '' ? t('tabs.untitled') : tab.title;
}

/** The states a tab shows, in words (tooltip, all-tabs menu, accessible name). */
function tabStates(tab: Tab): string[] {
  const states: string[] = [];
  if (tab.missing) states.push(t('tabs.missing'));
  if (tab.conflict) states.push(t('tabs.conflict'));
  if (tab.unsaved) states.push(t('tabs.unsaved'));
  if (tab.aiCandidate) states.push(t('tabs.aiCandidate'));
  if (!tab.loaded) states.push(t('tabs.notLoaded'));
  return states;
}

export interface EditorTabsProps {
  /**
   * v2 (QC-161 M2-3): the top bar's slot for the tab strip, so the tabs show
   * on every page; null until it mounts. Left out (v1), the strip stays here.
   */
  stripHost?: HTMLElement | null | undefined;
  model: TabsModel;
  /** Shared with 作品庫 (QC-052); this component registers each mounted editor here. */
  handles: EditorHandles;
  client: CreatorHubClient;
  userHome: string | null;
  /** The editor area is the page in front (not 作品庫, 設定, …). */
  visible: boolean;
  /** Works fetched by whoever opened them, so the first load needs no second request. */
  preloaded: Map<string, WorkDetail>;
  /** Bumped when the active tab should take the caret (a click, ⌘1–9, …). */
  focusToken: number;
  onFocusEditor: () => void;
  onOpenSettings: () => void;
  /** 管理 Prompt from the toolbar's prompt picker (QC-075). */
  onOpenPrompts: () => void;
  /** QC-097: 活動記錄 in an editor's live agent bar. */
  onOpenAgentActivity?: () => void;
  /** Bring a sidebar tab forward (QC-091: a work opened from the Agent 提案 inbox shows 提案); `n` makes each ask new. */
  sideAsk?: { tab: SideTab; n: number };
}

/**
 * The editor area with tabs (QC-047, PT-20261121-001 「多分頁編輯」): a tab bar
 * above the work's header, one mounted editor per loaded tab (the ones in the
 * background are hidden, not unmounted, so drafts, caret, scroll, mode and
 * side panel stay as they were), the all-tabs menu, the close-unsaved dialog
 * and the tab notices (重新開啟, a tab already open past the edge of the bar, a
 * failed rename). Any kind of editor can sit in a tab.
 */
export function EditorTabs(props: EditorTabsProps) {
  const { model, visible, onFocusEditor } = props;
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  const handles = useRef(props.handles);
  /** Drafts handed back by 重新開啟, consumed by the editor that mounts next for that work. */
  const reopenDrafts = useRef(new Map<string, Draft>());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; failedAgain: boolean } | null>(null);
  /** A tab closed with AI candidates not yet kept (QC-070): ask before they are dropped. */
  const [confirmCandidates, setConfirmCandidates] = useState<string | null>(null);
  /** The right sidebar's tab, width and open state belong to the window, not to a work (QC-085). */
  const [side] = useState(() => {
    let storage: Storage | null;
    try {
      storage = window.localStorage;
    } catch {
      storage = null;
    }
    return new SideStore(storage, isV2());
  });
  useBrowserInspector(side);
  const sideAsk = props.sideAsk;
  useEffect(() => {
    if (sideAsk !== undefined) side.show(sideAsk.tab);
  }, [sideAsk, side]);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = area.current;
    if (el === null) return;
    const observer = new ResizeObserver(() => {
      side.measure(el.clientWidth);
      // v2 (QC-161 M2-4): 適配 and 發布 go to one column under 860. A container query
      // cannot restyle the grid that is its own container, so the width is marked here.
      if (isV2()) el.toggleAttribute('data-narrow', el.clientWidth > 0 && el.clientWidth < 860);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [side]);

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => {
      setNotice(null);
      if (notice.kind === 'closed') model.dismissClosed();
    }, NOTICE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [notice, model]);

  // Opening a work that is already open flashes its tab; words only when the tab
  // was out of sight (QC-115).
  const sayAlreadyOpen = useCallback(
    (id: string) => {
      const tab = model.find(id);
      if (tab !== null) setNotice({ kind: 'already', title: tabTitle(tab) });
    },
    [model],
  );

  const finishClose = useCallback(
    (id: string, draft: Draft | null) => {
      const tab = model.find(id);
      if (tab === null) return;
      // QC-182 D2 (v2): the closed tab fades where it was while the others close the gap.
      const slot = isV2() ? document.getElementById(`tab-${id}`)?.closest('.tab-slot') : null;
      if (slot instanceof HTMLElement) leaveAsCopy(slot, 'fade');
      model.close(id, draft);
      setNotice({ kind: 'closed', title: tabTitle(tab) });
      if (model.active !== null) onFocusEditor();
    },
    [model, onFocusEditor],
  );

  /** ⌘W, the tab's ×, the all-tabs menu: save first; if that fails, ask. */
  const requestClose = useCallback(
    async (id: string) => {
      const tab = model.find(id);
      if (tab === null) return;
      const handle = handles.current.get(id);
      if (handle !== undefined && (tab.unsaved || tab.conflict)) {
        const clean = await handle.flush();
        if (!clean) {
          model.activate(id);
          setConfirm({ id, failedAgain: false });
          return;
        }
      }
      if (tab.aiCandidate) {
        model.activate(id);
        setConfirmCandidates(id);
        return;
      }
      finishClose(id, null);
    },
    [model, finishClose],
  );

  /**
   * 關閉全部作品分頁 (QC-197, from 「已開 N 個作品」 off the work pages): saved tabs close at once;
   * the first one that cannot (its save failed, AI candidates not kept) is shown and asked about.
   */
  const closeAll = useCallback(async () => {
    for (const tab of [...model.tabs]) {
      const handle = handles.current.get(tab.id);
      const clean =
        handle === undefined || !(tab.unsaved || tab.conflict) ? true : await handle.flush();
      if (!clean || tab.aiCandidate) {
        onFocusEditor();
        await requestClose(tab.id);
        return;
      }
      model.close(tab.id, null);
    }
    model.dismissClosed();
    setNotice(null);
  }, [model, onFocusEditor, requestClose]);

  // ⌘1–9, ⌘⇧[ ], ⌘W from the keyboard and from the menu bar.
  const run = useCallback(
    (command: TabCommand): boolean => {
      // 設定… is the App's; the tab bar leaves it alone.
      if (command === 'settings') return false;
      if (confirm !== null || confirmCandidates !== null || hasOpenLayer()) return false;
      if (command === 'close') {
        const active = model.active;
        if (!visible || active === null) return false;
        void requestClose(active.id);
        return true;
      }
      if (command === 'side-toggle' || command === 'side-preview' || command === 'side-assets') {
        if (!visible || model.active === null) return false;
        if (command === 'side-toggle') side.toggle();
        else if (command === 'side-preview' && isV2()) {
          // v2 (QC-161 M2-4): 預覽 is the 發布 mode, not an inspector; ⇧⌘P goes there and back.
          const id = model.active.id;
          workFrame().setMode(id, workFrame().mode(id) === 'publish' ? 'create' : 'publish');
        } else if (command === 'side-assets') {
          side.toggleAssetPicker();
        } else side.toggleTab('preview');
        return true;
      }
      // Any other command (後退／前進) is the App's: showing the editor for it would
      // undo the step it just took (QC-153).
      const step = command === 'next' ? 1 : command === 'previous' ? -1 : null;
      if (step === null && !command.startsWith('jump-')) return false;
      if (model.tabs.length === 0) return false;
      if (step !== null) model.step(step);
      else model.jump(Number(command.slice('jump-'.length)));
      onFocusEditor();
      return true;
    },
    [confirm, confirmCandidates, model, visible, requestClose, onFocusEditor, side],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey || e.isComposing) return;
      let command: TabCommand | null = null;
      // ⌥⌘0 (the key, whatever ⌥ makes of it).
      if (e.altKey) {
        if (!e.shiftKey && e.code === 'Digit0') command = 'side-toggle';
        // v2 (QC-161 M2-4): ⌥⌘1–3 put the work in 創作, 適配 or 發布. A work still being
        // fetched to open is the one meant (QC-173): its mode is set now, its editor opens in it.
        // QC-197: the stage fan opens a moment to show where it went.
        const key = stageKey(e);
        const mode = key === null ? undefined : WORK_MODES[key];
        const opening = workFrame().opening;
        const front = opening ?? (visible ? model.getSnapshot().activeId : null);
        if (isV2() && !hasOpenLayer() && mode !== undefined && front !== null) {
          e.preventDefault();
          workFrame().setMode(front, mode);
          if (visible) pulseStageSwitcher();
          return;
        }
      } else if (e.shiftKey && e.code === 'KeyP') command = 'side-preview';
      else if (e.shiftKey && e.code === 'KeyI') command = 'side-assets';
      else if (!e.shiftKey && e.key.toLowerCase() === 'w') command = 'close';
      else if (e.shiftKey && e.code === 'BracketRight') command = 'next';
      else if (e.shiftKey && e.code === 'BracketLeft') command = 'previous';
      else if (!e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
        command = `jump-${e.code.slice(5)}` as TabCommand;
      }
      if (command === 'close' && hasOpenLayer(true)) {
        e.preventDefault();
        closeTopLayer();
        return;
      }
      if (command !== null && run(command)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    const off = window.creatorhub?.onTabCommand((command) => {
      // ⌘W over a dialog or menu closes that, not the window (QC-134).
      if (command === 'close' && hasOpenLayer(true)) {
        closeTopLayer();
        return;
      }
      // ⌘W with no tab in front closes the window, as before tabs existed.
      if (!run(command) && command === 'close') window.close();
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      off?.();
    };
  }, [run]);

  /**
   * Double-click or 重新命名 on a tab (QC-052): an open editor renames through
   * its session; a tab that is not loaded patches the work's latest revision.
   */
  const renameTab = useCallback(
    (id: string, title: string) => {
      const tab = model.find(id);
      if (tab === null) return;
      const before = tab.title;
      model.update(id, { title });
      const handle = handles.current.get(id);
      const run =
        handle !== undefined
          ? handle.change({ title })
          : props.client.works
              .get(id)
              .then((work) => changeWork(props.client, work, { title }, handles.current))
              .then((r) => r.outcome)
              .catch(() => 'failed' as const);
      void run.then((outcome) => {
        if (outcome === 'saved' || outcome === 'pending') return;
        model.update(id, { title: before });
        setNotice({
          kind: 'renameFailed',
          message: t(
            outcome === 'conflict' ? 'workActions.renameConflict' : 'workActions.renameFailed',
            {
              title: before,
            },
          ),
        });
      });
    },
    [model, props.client],
  );

  const loaded = useMemo(
    // A stable order, so reordering tabs never moves a mounted editor in the DOM.
    () => state.tabs.filter((tab) => tab.loaded).sort((a, b) => (a.id < b.id ? -1 : 1)),
    [state.tabs],
  );
  const confirmTab = confirm === null ? null : model.find(confirm.id);

  // Tab notices go through the shared queue (QC-045), shown while the editor area is in front.
  const closeNotice = () => {
    if (notice?.kind === 'closed') model.dismissClosed();
    setNotice(null);
  };
  useToast(
    !visible || notice === null
      ? null
      : {
          message:
            notice.kind === 'closed'
              ? t('tabs.closedTab', { title: notice.title })
              : notice.kind === 'already'
                ? t('tabs.alreadyOpen', { title: notice.title })
                : notice.message,
          tone:
            notice.kind === 'already' ? 'neutral' : notice.kind === 'renameFailed' ? 'bad' : 'ok',
          actions:
            notice.kind === 'closed' && state.closed !== null
              ? [
                  {
                    label: t('tabs.reopen'),
                    onClick: () => {
                      const closed = model.reopen();
                      if (closed !== null && closed.draft !== null) {
                        reopenDrafts.current.set(closed.tab.id, closed.draft as Draft);
                      }
                      setNotice(null);
                      onFocusEditor();
                    },
                  },
                ]
              : [],
          onClose: closeNotice,
        },
  );

  const strip = (
    <TabBar
      fit={props.stripHost !== undefined}
      model={model}
      tabs={state.tabs}
      activeId={state.activeId}
      flashId={state.flashId}
      flashSeq={state.flashSeq}
      onActivate={(id, focus) => {
        model.activate(id);
        // From another page (v2's tabs show everywhere), a tab opens its editor.
        if (focus || !visible) onFocusEditor();
      }}
      onClose={(id) => {
        void requestClose(id);
      }}
      onCloseOthers={(id) => {
        // The bar shows what closed. 重新開啟 is gone with it, so its notice goes too.
        if (model.closeOthers(id) > 0) {
          setNotice((n) => (n?.kind === 'closed' ? null : n));
        }
        onFocusEditor();
      }}
      onRename={renameTab}
      onOpenedOutOfView={sayAlreadyOpen}
    />
  );
  // v2 (QC-197): off the work pages the tabs fold into 「已開 N 個作品 ⌄」; they are kept, not closed.
  const topStrip = (
    <>
      <div className="v2-tabs__strip" inert={!visible}>
        {strip}
      </div>
      {state.tabs.length > 0 && (
        <OpenWorksMenu
          tabs={state.tabs}
          activeId={state.activeId}
          away={!visible}
          onOpen={(id) => {
            model.activate(id);
            onFocusEditor();
          }}
          onCloseAll={() => {
            void closeAll();
          }}
        />
      )}
    </>
  );

  return (
    <SideContext.Provider value={side}>
      <div ref={area} className="tabs-area" hidden={!visible}>
        {props.stripHost === undefined
          ? strip
          : props.stripHost === null
            ? null
            : createPortal(topStrip, props.stripHost)}
        {loaded.map((tab) => (
          <TabActiveContext key={tab.id} value={visible && tab.id === state.activeId}>
            <TabPane
              {...props}
              tab={tab}
              active={visible && tab.id === state.activeId}
              shown={tab.id === state.activeId}
              handles={handles.current}
              reopenDrafts={reopenDrafts.current}
              onRenameTab={renameTab}
            />
          </TabActiveContext>
        ))}

        {confirmCandidates !== null && (
          <Dialog
            title={t('tabs.candidateTitle', {
              title: tabTitle(model.find(confirmCandidates) ?? { title: '' }),
            })}
            onClose={() => {
              setConfirmCandidates(null);
            }}
            footer={
              <>
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => {
                    const id = confirmCandidates;
                    setConfirmCandidates(null);
                    finishClose(id, null);
                  }}
                >
                  {t('tabs.discardCandidatesClose')}
                </button>
                <button
                  type="button"
                  className="btn dialog__primary"
                  data-autofocus
                  onClick={() => {
                    setConfirmCandidates(null);
                  }}
                >
                  {t('common.cancel')}
                </button>
              </>
            }
          >
            <p>{t('tabs.candidateBody')}</p>
          </Dialog>
        )}
        {confirm !== null && confirmTab !== null && (
          <Dialog
            title={t('tabs.unsavedTitle', { title: tabTitle(confirmTab) })}
            onClose={() => {
              setConfirm(null);
            }}
            footer={
              <>
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => {
                    const draft = handles.current.get(confirm.id)?.discard() ?? null;
                    setConfirm(null);
                    finishClose(confirm.id, draft);
                  }}
                >
                  {t('tabs.discardClose')}
                </button>
                <button
                  type="button"
                  className="btn dialog__primary"
                  data-autofocus
                  onClick={() => {
                    setConfirm(null);
                  }}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    const handle = handles.current.get(confirm.id);
                    if (handle === undefined) return;
                    void handle.flush().then((clean) => {
                      if (clean) {
                        setConfirm(null);
                        finishClose(confirm.id, null);
                      } else {
                        setConfirm({ id: confirm.id, failedAgain: true });
                      }
                    });
                  }}
                >
                  {t('tabs.retrySave')}
                </button>
              </>
            }
          >
            <p>{t(confirmTab.conflict ? 'tabs.conflictBody' : 'tabs.unsavedBody')}</p>
            {confirm.failedAgain && (
              <p className="dialog__warn" role="alert">
                {t('tabs.stillUnsaved')}
              </p>
            )}
          </Dialog>
        )}
      </div>
    </SideContext.Provider>
  );
}

// ---- One tab's editor ------------------------------------------------------------------------

type Loaded =
  | { state: 'loading' }
  | { state: 'ready'; work: WorkDetail }
  | { state: 'missing' }
  | {
      state: 'failed';
    };

function TabPane({
  model,
  client,
  userHome,
  preloaded,
  focusToken,
  onOpenSettings,
  onOpenPrompts,
  onOpenAgentActivity,
  tab,
  active,
  shown,
  handles,
  reopenDrafts,
  onRenameTab,
}: EditorTabsProps & {
  tab: Tab;
  active: boolean;
  shown: boolean;
  handles: Map<string, EditorTabHandle>;
  reopenDrafts: Map<string, Draft>;
  onRenameTab: (id: string, title: string) => void;
}) {
  const id = tab.id;
  const v2 = isV2();
  const frame = useWorkFrameOf((f) => [f.mode(id), f.referenceOpen(id)]);
  const [loaded, setLoaded] = useState<Loaded>(() => {
    const work = preloaded.get(id);
    return work === undefined ? { state: 'loading' } : { state: 'ready', work };
  });
  useEffect(() => {
    preloaded.delete(id);
  }, [preloaded, id]);
  const needsLoad = loaded.state === 'loading';
  useEffect(() => {
    if (!needsLoad) return;
    let cancelled = false;
    client.works
      .get(id)
      .then((work) => {
        if (cancelled) return;
        setLoaded({ state: 'ready', work });
        model.update(id, { title: work.title, kind: work.type, missing: false });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const missing = err instanceof ApiError && err.status === 404;
        setLoaded({ state: missing ? 'missing' : 'failed' });
        if (missing) model.update(id, { missing: true });
      });
    return () => {
      cancelled = true;
    };
    // Loaded once per mount (and on 重試); later changes arrive through the editor's session.
  }, [needsLoad, client, id, model]);
  const [initialDraft] = useState(() => {
    const draft = reopenDrafts.get(id) ?? null;
    reopenDrafts.delete(id);
    return draft;
  });
  // The view this tab had when it was unloaded or restored; read once, when the editor mounts.
  const [initialView] = useState<TabView>(tab.view);

  const onTabStatus = useCallback(
    (patch: TabStatusPatch) => {
      model.update(id, patch);
    },
    [model, id],
  );
  const onViewChange = useCallback(
    (view: TabView) => {
      model.saveView(id, view);
    },
    [model, id],
  );
  const onHandle = useCallback(
    (handle: EditorTabHandle | null) => {
      if (handle === null) handles.delete(id);
      else handles.set(id, handle);
    },
    [handles, id],
  );

  // QC-182 A2, A3: the content comes in after a mode change (only in the tab in front).
  const paneRef = useRef<HTMLDivElement>(null);
  const mode = v2 ? frame.mode(id) : undefined;
  const refOpen = v2 && frame.referenceOpen(id);
  const modeWas = useRef(mode);
  useLayoutEffect(() => {
    const from = modeWas.current;
    modeWas.current = mode;
    if (from === undefined || mode === undefined || from === mode || !shown) return;
    if (paneRef.current !== null) modeEntered(paneRef.current, from, mode);
  }, [mode, shown]);

  return (
    <div
      ref={paneRef}
      className="tab-pane"
      id={`tab-pane-${id}`}
      role="tabpanel"
      aria-labelledby={`tab-${id}`}
      hidden={!shown}
      data-mode={mode}
      data-ref={refOpen ? '' : undefined}
    >
      {/* v2 (QC-161 M2-4): the mode bar, the stage the preview moves into, 發布's checklist. */}
      {v2 && loaded.state === 'ready' && (
        <ModeBar
          client={client}
          workId={id}
          kind={loaded.work.type}
          title={tab.title}
          projectIds={loaded.work.project_ids}
          shown={shown}
          onRename={(title) => {
            onRenameTab(id, title);
          }}
        />
      )}
      {v2 && <div className="v2-stage" id={`v2-stage-${id}`} />}
      {/* 適配's platform tabs go across the work (V-03); the preview draws them here. */}
      {v2 && <div className="v2-platbar" id={`v2-platbar-${id}`} />}
      {loaded.state === 'ready' && loaded.work.type === 'image' ? (
        <ImagePostEditor
          client={client}
          work={loaded.work}
          userHome={userHome}
          active={active}
          initialView={initialView}
          initialDraft={initialDraft}
          onTabStatus={onTabStatus}
          onViewChange={onViewChange}
          onHandle={onHandle}
          onOpenAgentActivity={onOpenAgentActivity}
          onOpenSettings={onOpenSettings}
          onOpenPrompts={onOpenPrompts}
        />
      ) : loaded.state === 'ready' && loaded.work.type === 'video' ? (
        <VideoWorkEditor
          client={client}
          work={loaded.work}
          userHome={userHome}
          active={active}
          initialView={initialView}
          initialDraft={initialDraft}
          onTabStatus={onTabStatus}
          onViewChange={onViewChange}
          onHandle={onHandle}
          onOpenAgentActivity={onOpenAgentActivity}
          onOpenSettings={onOpenSettings}
        />
      ) : loaded.state === 'ready' ? (
        <EditorPage
          client={client}
          work={loaded.work}
          userHome={userHome}
          active={active}
          focusToken={focusToken}
          initialView={initialView}
          initialDraft={initialDraft}
          onTabStatus={onTabStatus}
          onViewChange={onViewChange}
          onHandle={onHandle}
          onOpenAgentActivity={onOpenAgentActivity}
          onOpenSettings={onOpenSettings}
          onOpenPrompts={onOpenPrompts}
        />
      ) : loaded.state === 'loading' ? (
        <main className="page page--center" aria-busy="true" />
      ) : (
        <main className="page page--center">
          <div className="state-card" role="alert">
            <Icon name="alert" size={28} />
            <span className="state-card__title">
              {t(loaded.state === 'missing' ? 'tabs.missing' : 'tabs.loadFailed')}
            </span>
            {loaded.state === 'missing' ? (
              <span className="state-card__detail">{t('tabs.missingHint')}</span>
            ) : (
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  setLoaded({ state: 'loading' });
                }}
              >
                {t('common.retry')}
              </button>
            )}
          </div>
        </main>
      )}
      {v2 && loaded.state === 'ready' && <StatusBar workId={id} />}
    </div>
  );
}

// ---- Tab bar --------------------------------------------------------------------------------

function TabBar({
  model,
  tabs,
  activeId,
  flashId,
  flashSeq,
  onActivate,
  onClose,
  onCloseOthers,
  onRename,
  onOpenedOutOfView,
  fit,
}: {
  model: TabsModel;
  tabs: readonly Tab[];
  activeId: string | null;
  flashId: string | null;
  flashSeq: number;
  onActivate: (id: string, focusEditor: boolean) => void;
  onClose: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onRename: (id: string, title: string) => void;
  /** An already open work was opened again while its tab was past the edge of the bar. */
  onOpenedOutOfView: (id: string) => void;
  /**
   * v2 (QC-191, QC-197): tabs shrink from 220 to 120 px, then the strip scrolls; the all-tabs
   * list shows only then. They run up to the bar's right padding; 「＋」 always follows them.
   */
  fit?: boolean;
}) {
  const strip = useRef<HTMLDivElement>(null);
  // v2: from the tab area's width alone (not the strip's, which these change), so it never flips.
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const area = fit === true ? strip.current?.closest<HTMLElement>('.v2-top__tabs') : null;
    if (area === null || area === undefined) return;
    const update = () => {
      // Its width while shown: hidden it measures 0, which must not change the answer.
      const plus = Math.max(
        area.querySelector<HTMLElement>('.v2-top__new')?.offsetWidth ?? 0,
        PLUS_WIDTH,
      );
      const width = area.clientWidth;
      // Hidden (another page) it measures 0, which must not change the answer.
      if (width > 0) setOver(tabs.length * TAB_MIN_WIDTH + plus > width);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(area);
    return () => {
      observer.disconnect();
    };
  }, [fit, tabs.length]);
  const shownTabs = tabs;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; anchor: MenuAnchor } | null>(null);
  const menuTab = menu === null ? null : (tabs.find((tab) => tab.id === menu.id) ?? null);
  const [fade, setFade] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = strip.current;
    if (el === null) return;
    setFade({
      left: el.scrollLeft > 1,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
    });
  }, []);
  /** Scroll the active tab into view, noting the width of the bar it was done for. */
  const revealedAt = useRef(0);
  const reveal = useCallback((id: string) => {
    revealedAt.current = strip.current?.clientWidth ?? 0;
    document.getElementById(`tab-${id}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, []);
  const activeNow = useRef(activeId);
  activeNow.current = activeId;
  useEffect(() => {
    const el = strip.current;
    if (el === null) return;
    measure();
    const observer = new ResizeObserver(() => {
      // A new editor's sidebar narrows the bar after the tab was scrolled to.
      const width = el.clientWidth;
      if (width > 0 && width !== revealedAt.current && activeNow.current !== null) {
        reveal(activeNow.current);
      }
      measure();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [measure, reveal, tabs.length]);
  // Opened again: was the tab in sight (at least half of it)? A layout effect,
  // so this is measured before the effect below scrolls it into view.
  const measuredFlash = useRef(flashSeq);
  useLayoutEffect(() => {
    if (measuredFlash.current === flashSeq) return;
    measuredFlash.current = flashSeq;
    const bar = strip.current;
    const tab = flashId === null ? null : document.getElementById(`tab-${flashId}`);
    if (flashId === null || bar === null || tab === null) return;
    const view = bar.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    const middle = box.left + box.width / 2;
    if (middle < view.left || middle > view.right) onOpenedOutOfView(flashId);
  }, [flashSeq, flashId, onOpenedOutOfView]);
  // Keep the active tab in view, also when it is opened again.
  useEffect(() => {
    if (activeId !== null) reveal(activeId);
  }, [activeId, flashSeq, reveal]);

  // Drag to reorder (QC-065, DESIGN.md 動效 · 編輯分頁): dnd-kit sortable along the bar;
  // the other tabs move aside (`base`), the dropped tab settles, Esc puts it back.
  const mode = useMotionMode();
  const [dragId, setDragId] = useState<string | null>(null);
  const [landing, setLanding] = useState<Landing>('cancel');
  const dragTab = dragId === null ? null : (tabs.find((tab) => tab.id === dragId) ?? null);
  const onDragStart = (e: DragEvent) => {
    setDragId(e.active.id);
    setLanding('cancel');
  };
  const onDragOver = (e: DragEvent) => {
    setLanding(e.over === null || e.over.id === e.active.id ? 'cancel' : 'sort');
  };
  const onDragEnd = (e: DragEvent) => {
    setDragId(null);
    if (e.over === null) return;
    const from = tabs.findIndex((tab) => tab.id === e.active.id);
    const to = tabs.findIndex((tab) => tab.id === e.over?.id);
    if (from < 0 || to < 0 || from === to) return;
    // TabsModel.move puts the tab before the one at the index it is given.
    model.move(e.active.id, to > from ? to + 1 : to);
  };
  // Tabs there when the bar first showed appear as they are; later ones fade in.
  const [firstIds] = useState(() => new Set(tabs.map((tab) => tab.id)));

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.altKey || e.ctrlKey) return;
    const i = tabs.findIndex((tab) => tab.id === activeId);
    let next: Tab | undefined;
    if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
    else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
    else if (e.key === 'Home') next = tabs[0];
    else if (e.key === 'End') next = tabs[tabs.length - 1];
    else if (e.key === 'Enter' || e.key === ' ') {
      if (activeId !== null) onActivate(activeId, true);
      e.preventDefault();
      return;
    }
    if (next === undefined) return;
    e.preventDefault();
    // Arrow keys switch tabs but keep focus on the bar.
    onActivate(next.id, false);
    document.getElementById(`tab-${next.id}`)?.focus();
  };

  return (
    <div className="tabbar">
      <div
        ref={strip}
        className={[
          'tabbar__strip',
          fade.left ? 'tabbar__strip--fade-left' : '',
          fade.right ? 'tabbar__strip--fade-right' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        role="tablist"
        aria-label={t('tabs.barLabel')}
        // v2 (QC-191): scrolling sideways past 120 px tabs is the design, not an overflow.
        data-layout-scroll-x={fit === true ? '' : undefined}
        onScroll={measure}
        onKeyDown={onKeyDown}
      >
        <DragArea
          lockY
          restoreFocus={false}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            setDragId(null);
            setLanding('cancel');
          }}
        >
          <SortableList items={shownTabs.map((tab) => tab.id)} strategy="horizontal">
            {shownTabs.map((tab) => (
              // Opening or closing a tab: the others slide into place (`snappy`); a new tab fades in.
              // Only the count drives this, so a drag's new order is not animated twice.
              <motion.div
                key={tab.id}
                role="presentation"
                className="tab-slot"
                // QC-197: the order the tabs fold into 「已開 N 個作品」 and come back out of it.
                style={
                  {
                    '--n': String(tabs.indexOf(tab) + 1),
                    '--rn': String(tabs.length - tabs.indexOf(tab)),
                  } as CSSProperties
                }
                layout={moves(mode) ? 'position' : false}
                layoutDependency={tabs.length}
                transition={springOf('snappy')}
                initial={firstIds.has(tab.id) || !moves(mode) ? false : { opacity: 0 }}
                animate={{ opacity: 1, transition: tween('fast') }}
              >
                <TabItem
                  key={tab.id}
                  tab={tab}
                  index={tabs.indexOf(tab)}
                  count={tabs.length}
                  active={tab.id === activeId}
                  flash={tab.id === flashId ? flashSeq : null}
                  dragging={dragId === tab.id}
                  sortTransitionMode={mode}
                  renaming={renaming === tab.id}
                  menuOpen={menu?.id === tab.id}
                  onActivate={onActivate}
                  onClose={onClose}
                  onStartRename={() => {
                    setRenaming(tab.id);
                  }}
                  onRename={(title) => {
                    setRenaming(null);
                    if (title !== null) onRename(tab.id, title);
                    document.getElementById(`tab-${tab.id}`)?.focus();
                  }}
                  onMenu={(e) => {
                    e.preventDefault();
                    setMenu({ id: tab.id, anchor: anchorOf(e) });
                  }}
                />
              </motion.div>
            ))}
          </SortableList>
          <DragOverlay dropAnimation={dropAnimationFor(landing, mode)}>
            {dragTab === null ? null : (
              <div className="drag-ghost drag-ghost--tab">
                <Icon name={WORK_TYPE[dragTab.kind].icon} size={14} />
                {tabTitle(dragTab)}
              </div>
            )}
          </DragOverlay>
        </DragArea>
      </div>
      {menu !== null && menuTab !== null && (
        <ContextMenu
          anchor={menu.anchor}
          label={t('workActions.tabMenu', { title: tabTitle(menuTab) })}
          items={[
            {
              kind: 'item',
              id: 'rename',
              label: t('workActions.rename'),
              disabled: menuTab.missing,
              onSelect: () => {
                setRenaming(menuTab.id);
              },
            },
            { kind: 'sep', id: 'sep' },
            {
              kind: 'item',
              id: 'close',
              label: t('workActions.closeTab'),
              hint: '⌘W',
              onSelect: () => {
                onClose(menuTab.id);
              },
            },
            {
              kind: 'item',
              id: 'close-others',
              label: t('tabs.closeOthers'),
              disabled: tabs.length < 2,
              onSelect: () => {
                onCloseOthers(menuTab.id);
              },
            },
          ]}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
      {/* v2 (QC-191): 「⌄」 only once the tabs scroll. */}
      {(fit !== true || over) && (
        <AllTabsMenu
          tabs={tabs}
          compact={fit === true}
          activeId={activeId}
          onActivate={(id) => {
            onActivate(id, true);
          }}
          onCloseOthers={onCloseOthers}
        />
      )}
    </div>
  );
}

function TabItem({
  tab,
  index,
  count,
  active,
  flash,
  dragging,
  renaming,
  menuOpen,
  onActivate,
  onClose,
  onStartRename,
  onRename,
  onMenu,
  sortTransitionMode,
}: {
  tab: Tab;
  index: number;
  count: number;
  active: boolean;
  /** Non-null to flash; a new number flashes again. */
  flash: number | null;
  dragging: boolean;
  renaming: boolean;
  /** Its right-click menu is open. */
  menuOpen: boolean;
  onActivate: (id: string, focusEditor: boolean) => void;
  onClose: (id: string) => void;
  onStartRename: () => void;
  /** The new title, or null when the rename was cancelled. */
  onRename: (title: string | null) => void;
  onMenu: (e: ReactMouseEvent<HTMLDivElement>) => void;
  /** How the other tabs move aside while one is dragged. */
  sortTransitionMode: ReturnType<typeof useMotionMode>;
}) {
  const liveWorking = useWorkLive(tab.id)?.state === 'working';
  const ref = useRef<HTMLDivElement>(null);
  const sortable = useSortable({
    id: tab.id,
    disabled: renaming,
    transition: sortTransition(sortTransitionMode),
  });
  const { setNodeRef } = sortable;
  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      ref.current = node;
      setNodeRef(node);
    },
    [setNodeRef],
  );
  // The flash is also in the class list React writes: a change to the tab's other
  // classes (saved, loaded) mid-flash would otherwise drop it.
  const [flashEnded, setFlashEnded] = useState<number | null>(null);
  const flashing = flash !== null && flash !== flashEnded;
  useEffect(() => {
    const el = ref.current;
    if (flash === null || el === null) return;
    el.classList.remove('tab--flash');
    // Restart the animation: force a layout between removing and adding the class.
    el.getBoundingClientRect();
    el.classList.add('tab--flash');
  }, [flash]);
  const title = tabTitle(tab);
  const states = tabStates(tab);
  const shortcut = shortcutFor(index, count);
  const tooltip = [title, ...states].join(' · ') + (shortcut === null ? '' : ` (${shortcut})`);
  const icon = WORK_TYPE[tab.kind].icon;
  return (
    <div
      ref={setRefs}
      id={`tab-${tab.id}`}
      style={{
        transform: translateCss(sortable.transform),
        transition: sortable.transition,
      }}
      onPointerDown={sortable.listeners.onPointerDown}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && e.animationName === 'tab-flash') setFlashEnded(flash);
      }}
      className={[
        'tab',
        active ? 'tab--active' : '',
        tab.loaded ? '' : 'tab--unloaded',
        tab.unsaved ? 'tab--unsaved' : '',
        tab.missing ? 'tab--missing' : '',
        dragging ? 'tab--dragging' : '',
        renaming ? 'tab--renaming' : '',
        menuOpen ? 'tab--menu' : '',
        flashing ? 'tab--flash' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role="tab"
      aria-selected={active}
      aria-controls={tab.loaded ? `tab-pane-${tab.id}` : undefined}
      aria-description={states.join(', ') || undefined}
      tabIndex={active ? 0 : -1}
      title={renaming ? undefined : tooltip}
      onContextMenu={onMenu}
      onDoubleClick={(e) => {
        if (tab.missing || e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        onStartRename();
      }}
      onMouseDown={(e) => {
        // Middle click closes, as in browsers.
        if (e.button === 1) {
          e.preventDefault();
          onClose(tab.id);
        }
      }}
      onClick={() => {
        onActivate(tab.id, true);
      }}
    >
      {liveWorking ? (
        // QC-097: an agent is working on this work (breathing in full motion).
        <LiveDot label={t('live.tabWorking')} />
      ) : (
        <Icon name={icon} size={14} />
      )}
      {renaming ? (
        <RenameField
          value={tab.title}
          label={t('workActions.renameField', { title })}
          className="rename--tab"
          onCommit={onRename}
          onCancel={() => {
            onRename(null);
          }}
        />
      ) : (
        <span className="tab__title">{title}</span>
      )}
      {tab.conflict && (
        <span className="tab__conflict" aria-hidden="true">
          <Icon name="alert" size={12} />
        </span>
      )}
      {tab.aiCandidate && (
        <span className="tab__ai" aria-hidden="true">
          <Icon name="spark" size={12} />
        </span>
      )}
      <span className="tab__end">
        {tab.unsaved && <span className="tab__dot" aria-hidden="true" />}
        <button
          type="button"
          className="tab__close"
          tabIndex={-1}
          aria-label={t('tabs.close', { title })}
          onClick={(e) => {
            e.stopPropagation();
            onClose(tab.id);
          }}
        >
          <Icon name="close" size={12} />
        </button>
      </span>
    </div>
  );
}

function AllTabsMenu({
  tabs,
  activeId,
  onActivate,
  onCloseOthers,
  compact,
}: {
  tabs: readonly Tab[];
  /** v2 (QC-191): only 「⌄」 on the button (the count stays in its name). */
  compact: boolean;
  activeId: string | null;
  onActivate: (id: string) => void;
  onCloseOthers: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const close = () => {
    setOpen(false);
    setQuery('');
  };
  const pick = (id: string) => {
    close();
    onActivate(id);
  };
  // Opening, dismissal and focus come from UI SDK's Popover; the search and ↑↓ ↩ from its Command (QC-124).
  return (
    <div className="tabbar__all">
      <Popover
        open={open}
        modal={false}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery('');
        }}
      >
        <PopoverTrigger
          className="btn btn--ghost btn--small tabbar__all-btn"
          aria-label={t('tabs.allTabsButton', { count: tabs.length })}
          title={t('tabs.allTabs')}
        >
          {!compact && <span className="tabbar__count">{tabs.length}</span>}
          <Icon name="chevronDown" size={14} />
        </PopoverTrigger>
        {open && (
          <ExitFade>
            <PopoverContent
              className="pop tabbar__pop"
              aria-label={t('tabs.allTabs')}
              side="bottom"
              align="end"
              sideOffset={4}
              // The menu exists to find a tab: typing goes straight into the search.
              initialFocus=".tabbar__search"
              finalFocus="trigger"
              onKeyDownCapture={(e) => {
                // Esc closes it at once, even with text in the search.
                if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.stopPropagation();
                close();
              }}
            >
              <Command
                query={query}
                defaultValue={activeId}
                autoHighlight
                filter={(item, q) => {
                  const text = q.trim().toLowerCase();
                  return text === '' || item.label.toLowerCase().includes(text);
                }}
                onQueryChange={(next) => {
                  setQuery(next);
                }}
                onAction={(id) => {
                  pick(id);
                }}
              >
                <CommandInput
                  className="input tabbar__search"
                  type="search"
                  placeholder={t('tabs.search')}
                  aria-label={t('tabs.search')}
                />
                <CommandEmpty className="pop__empty">{t('tabs.noMatch')}</CommandEmpty>
                <CommandList className="tabbar__list" aria-label={t('tabs.allTabs')}>
                  {tabs.map((tab, index) => {
                    const states = tabStates(tab);
                    const shortcut = shortcutFor(index, tabs.length);
                    return (
                      <CommandItem
                        key={tab.id}
                        value={tab.id}
                        label={tabTitle(tab)}
                        aria-current={tab.id === activeId ? 'true' : undefined}
                        className={[
                          'pop__item',
                          'tabbar__item',
                          tab.loaded ? '' : 'tabbar__item--unloaded',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        <Icon name={WORK_TYPE[tab.kind].icon} size={14} />
                        <span className="tabbar__item-title">{tabTitle(tab)}</span>
                        <span className="tabbar__item-state">{states.join(' · ')}</span>
                        {shortcut === null ? <span /> : <kbd>{shortcut}</kbd>}
                      </CommandItem>
                    );
                  })}
                </CommandList>
              </Command>
              <div className="pop__sep" />
              <button
                type="button"
                className="pop__item"
                disabled={activeId === null || tabs.length < 2}
                onClick={() => {
                  close();
                  if (activeId !== null) onCloseOthers(activeId);
                }}
              >
                <Icon name="close" size={14} />
                {t('tabs.closeOthers')}
                <span className="pop__item-hint">{t('tabs.closeOthersHint')}</span>
              </button>
            </PopoverContent>
          </ExitFade>
        )}
      </Popover>
    </div>
  );
}
