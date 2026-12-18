import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import type { HealthResponse, WorkDetail, WorkType } from '@qiu-creator/contracts';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { connect, type ConnectResult } from './api.js';
import { AssetsPage } from './AssetsPage.js';
import { BackupSession, type BackupState } from './backups.js';
import { onRestoringSeen } from './restoring.js';
import { EditorTabs } from './EditorTabs.js';
import { useChangeEvents, useEventStatus, useRefreshOn, useUploads } from './events.js';
import { useImportJobs } from './import-jobs.js';
import { focusHeading } from './page-focus.js';
import { failedTasks, runningTasks } from './tasks.js';
import { Icon } from './Icon.js';
import { ImportsPage } from './ImportsPage.js';
import { LibraryPage } from './LibraryPage.js';
import { PromptsPage } from './PromptsPage.js';
import { ProposalsPage } from './ProposalsPage.js';
import { ProposalCountsContext } from './ProposalsSideTab.js';
import { AgentLiveStore, FixedSource, NO_SOURCE } from './agent-live.js';
import { ServiceLiveSource } from './agent-live-service.js';
import { AgentLiveContext } from './AgentLive.js';
import { countsStore, isProposalEvent } from './proposals.js';
import type { SideTab } from './editor-side.js';
import { AiLibrary, AiLibraryContext } from './ai-library.js';
import { CreatorBot } from './CreatorBot.js';
import { AiWorkbenchPage } from './AiWorkbenchPage.js';
import { SettingsPage } from './SettingsPage.js';
import { Sidebar, useSidebarState, type NavPage } from './Sidebar.js';
import { FrameV2, NewWorkMenu, SidebarV2, TopBarV2 } from './ShellV2.js';
import { SearchPalette, type PaletteTarget } from './SearchPalette.js';
import { isV2 } from './shell.js';
import { SidebarProjects, SidebarTrash, type LibraryScope } from './SidebarProjects.js';
import { ProjectsStore } from './projects-store.js';
import { ProjectsContext } from './ProjectTags.js';
import { ProjectsDnd } from './projects-dnd.js';
import { AppMotion, hasOpenLayer, ShellMain } from './motion.js';
import { installSegmentGlide } from './segment-glide.js';
import { serviceSummary } from './sidebar-prefs.js';
import { t, useLocale } from './i18n.js';
import { persistTabs } from './tab-persist.js';
import { TabsModel } from './tabs.js';
import type { EditorHandles } from './work-actions.js';
import { ImageCopyLayer } from './ImageCopyLayer.js';
import { ToastHost, toastQueue } from './toasts.js';
import { TipHost } from './Tip.js';
import { DraftWorkspace } from './DraftBrowser.js';
import { DraftStoreProvider } from './draft/context.js';
import {
  usePageRequests,
  useCitationRequests,
  useSettingsRequests,
  type PageRequest,
  type SettingsSection,
} from './navigation.js';
import { NavHistory } from './nav-history.js';
import { workFrame } from './work-v2.js';
import { placeIcon, placeKey, placeLabel, placeTag, type Place } from './app-places.js';
import { restorePageScroll, trackPageScroll } from './history-scroll.js';
import { ChromeRegion, useFullscreenFlag, WindowChrome, type HistoryRow } from './WindowChrome.js';

type Connection = { state: 'connecting' } | ConnectResult;
type Route =
  | { page: 'library' }
  | { page: 'editor' }
  | {
      page: 'assets';
      focusAssetId: string | null;
      startAt?: number;
      /** 用到的素材 of a project (QC-062): the assets its works use. */
      projectId?: string;
      /** 前進／後退 back into 找相似 of this asset (QC-143). */
      similarId?: string;
    }
  | { page: 'ai' }
  | { page: 'prompts' }
  | { page: 'imports' }
  | { page: 'proposals' }
  | { page: 'settings'; section?: SettingsSection }
  /**
   * 前進／後退 reached a work in 回收站 (QC-141): 還原並打開, or carry on in
   * the direction the person was going.
   */
  | { page: 'gone'; work: { id: string; title: string }; direction: 'back' | 'forward' };

/** `/health` for the sidebar's service dot: on connect, every 30 s, and on 重新檢查. */
function useServiceHealth(client: CreatorHubClient | null) {
  const [health, setHealth] = useState<HealthResponse | 'down' | null>(null);
  const checkHealth = useCallback(() => {
    if (client === null) {
      setHealth(null);
      return;
    }
    client
      .health()
      .then(setHealth)
      .catch(() => {
        setHealth('down');
      });
  }, [client]);
  useEffect(() => {
    checkHealth();
    const timer = setInterval(checkHealth, 30_000);
    return () => {
      clearInterval(timer);
    };
  }, [checkHealth]);
  return { health, checkHealth };
}

const NO_BACKUPS = (): (() => void) => () => undefined;

/**
 * Backups for this connection (QC-031). Kept at the app level so a restore
 * keeps being followed when the user leaves 設定, and so the whole app can
 * refetch once the service runs on the restored database.
 */
function useBackupSession(client: CreatorHubClient | null, onDataReplaced: () => void) {
  const [session, setSession] = useState<BackupSession | null>(null);
  useEffect(() => {
    if (client === null) {
      setSession(null);
      return;
    }
    // Created in the effect: StrictMode would dispose a memoized instance (QC-025).
    const s = new BackupSession({
      client,
      onDataReplaced,
      wakeEvents: () => {
        void window.creatorhub?.eventStatus();
      },
    });
    setSession(s);
    return () => {
      s.dispose();
    };
  }, [client, onDataReplaced]);
  useChangeEvents((event) => {
    session?.onEvent(event);
  });
  // Any page's write that met 503 `restoring` means a restore is being applied.
  useEffect(() => {
    if (session === null) return;
    return onRestoringSeen(() => {
      session.noteRestoring();
    });
  }, [session]);
  const state = useSyncExternalStore<BackupState | null>(
    session?.subscribe ?? NO_BACKUPS,
    () => session?.getSnapshot() ?? null,
  );
  return { session, state };
}

/**
 * Editor tabs (QC-047): restored from the app preferences once per launch,
 * and saved there whenever they change.
 */
function useTabs(client: CreatorHubClient | null, onRestored: () => void) {
  const [model] = useState(() => new TabsModel());
  const restored = useRef(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (client === null || restored.current) return;
    restored.current = true;
    const bridge = window.creatorhub;
    if (bridge === undefined) {
      setReady(true);
      return;
    }
    void bridge
      .getTabs()
      .then((saved) => {
        if (saved !== null && saved.items.length > 0 && model.tabs.length === 0) {
          model.restore(saved);
          onRestored();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        setReady(true);
      });
  }, [client, model, onRestored]);
  useEffect(() => {
    // Nothing is written before the saved tabs were read, so they are never overwritten by none.
    if (!ready) return;
    return persistTabs(model, (next) => {
      void window.creatorhub?.setTabs(next).catch(() => undefined);
    });
  }, [ready, model]);
  return [model, ready] as const;
}

/**
 * App shell from the approved prototype (PT-20261116-001): a left navigation
 * column and one page at a time. 發布中心 is phase two. The editor area keeps
 * its tabs mounted while another page is in front (QC-047).
 */
export function App() {
  // Re-render the whole tree in place when the language changes (QC-042).
  useLocale();
  const [connection, setConnection] = useState<Connection>({ state: 'connecting' });
  /** Agents at work, live (QC-097); the service source plugs in with QC-096. */
  const [liveStore] = useState(() => new AgentLiveStore(NO_SOURCE));
  /** e2e set the records by hand: keep the service source out (QC-097). */
  const fixedLive = useRef(false);
  const [route, setRoute] = useState<Route>({ page: 'library' });
  const [home, setHome] = useState<string | null>(null);
  const [userHome, setUserHome] = useState<string | null>(null);

  const tryConnect = useCallback(() => {
    const bridge = window.creatorhub;
    if (bridge === undefined) {
      setConnection({ ok: false, reason: 'service_down', baseUrl: '' });
      return;
    }
    setConnection({ state: 'connecting' });
    void connect(bridge).then(setConnection);
    void bridge.appInfo().then((info) => {
      // QC-097: e2e may set the live agent status by hand (deterministic states and times);
      // the first call swaps the service source for a fixed one.
      if (info.e2e === true) {
        const source = new FixedSource();
        window.qcAgentLive = {
          set: (records) => {
            if (!fixedLive.current) {
              fixedLive.current = true;
              liveStore.use(source);
            }
            source.set(records);
          },
        };
      }
      setHome(info.home);
      setUserHome(info.userHome);
    });
  }, [liveStore]);

  useEffect(tryConnect, [tryConnect]);

  const client = 'state' in connection || !connection.ok ? null : connection.client;
  // QC-097: the live agent status from the service (QC-096) once connected.
  useEffect(() => {
    const bridge = window.creatorhub;
    if (client === null || bridge === undefined || fixedLive.current) return;
    liveStore.use(new ServiceLiveSource(client, bridge));
  }, [client, liveStore]);
  // Bumped when a backup restore replaced the database: every page refetches.
  const [dataEpoch, setDataEpoch] = useState(0);
  const onDataReplaced = useCallback(() => {
    setDataEpoch((n) => n + 1);
  }, []);
  const backups = useBackupSession(client, onDataReplaced);
  const projects = useProjects(client, dataEpoch);
  const aiLibrary = useAiLibraryStore(client, dataEpoch);
  const projectsState = useSyncExternalStore(
    projects?.subscribe ?? NO_PROJECTS,
    projects?.getSnapshot ?? EMPTY_PROJECTS,
  );
  // Agent proposals (QC-091): the pending counts behind the sidebar badge and the editor tab.
  const proposalCounts = useMemo(() => (client === null ? null : countsStore(client)), [client]);
  const proposalState = useSyncExternalStore(
    proposalCounts?.subscribe ?? NO_PROJECTS,
    () => proposalCounts?.getSnapshot().pending ?? 0,
  );
  useEffect(() => {
    void proposalCounts?.refresh();
  }, [proposalCounts, dataEpoch]);
  useChangeEvents((event) => {
    if (
      event.entity === 'work' &&
      (isProposalEvent(event.action) ||
        event.action === 'work.deleted' ||
        event.action === 'work.trashed')
    ) {
      void proposalCounts?.refresh();
    }
  });
  /** Bring a sidebar tab of the editor forward (opening a work from the inbox shows 提案). */
  const [sideAsk, setSideAsk] = useState<{ tab: SideTab; n: number } | undefined>(undefined);
  // Segments and the AI tabs: the chosen highlight glides to its new place (QC-065).
  useEffect(() => installSegmentGlide(), []);
  const [scope, setScope] = useState<LibraryScope>({ kind: 'all' });
  // A project that went away (deleted, archived elsewhere): back to 全部作品.
  const scopedProject =
    scope.kind === 'project'
      ? (projectsState.projects?.find((p) => p.id === scope.id) ?? null)
      : null;
  useEffect(() => {
    if (scope.kind === 'project' && projectsState.projects !== null && scopedProject === null)
      setScope({ kind: 'all' });
  }, [scope, projectsState.projects, scopedProject]);
  const restoring =
    backups.state !== null &&
    (backups.state.restore.phase === 'sending' ||
      backups.state.restore.phase === 'reloading' ||
      backups.state.externalRestore);
  const serviceUp = client !== null;
  const importJobs = useImportJobs(client, dataEpoch);
  const uploads = useUploads();
  const activeTasks = runningTasks(importJobs.jobs, uploads) ?? 0;
  const failedImports = failedTasks(importJobs.jobs, uploads) ?? 0;
  const events = useEventStatus();
  const { health, checkHealth } = useServiceHealth(client);
  // Live updates dropped: find out right away whether the service itself is gone.
  useEffect(() => {
    if (events === 'reconnecting') checkHealth();
  }, [events, checkHealth]);
  const service = serviceSummary({
    serviceUp: serviceUp && health !== 'down',
    events,
    health: health === 'down' ? null : health,
    restoring,
  });
  const address = 'state' in connection ? '' : connection.baseUrl.replace(/^https?:\/\//, '');

  // 「前往 設定 › 發布帳號」 and the like from inside a screen (QC-137).
  const openSettingsSection = useCallback((section: SettingsSection) => {
    setRoute({ page: 'settings', section });
  }, []);
  useSettingsRequests(openSettingsSection);
  const openPage = useCallback((page: PageRequest) => {
    setRoute({ page });
  }, []);
  usePageRequests(openPage);

  const showEditor = useCallback(() => {
    setRoute({ page: 'editor' });
  }, []);
  const [tabs, tabsReady] = useTabs(client, showEditor);
  const tabsState = useSyncExternalStore(tabs.subscribe, tabs.getSnapshot);
  /** Works fetched to open a tab, handed to its editor so it does not fetch them again. */
  const [preloaded] = useState(() => new Map<string, WorkDetail>());
  const [focusToken, setFocusToken] = useState(0);
  const focusEditor = useCallback(() => {
    setFocusToken((n) => n + 1);
    setRoute({ page: 'editor' });
  }, []);
  // Editors mounted in tabs, so 作品庫 renames an open work through its editor (QC-052).
  const [editorHandles] = useState<EditorHandles>(() => new Map());
  const openTab = useCallback(
    (work: WorkDetail) => {
      if (tabs.find(work.id) === null) preloaded.set(work.id, work);
      tabs.open({ id: work.id, kind: work.type, title: work.title });
      focusEditor();
    },
    [tabs, preloaded, focusEditor],
  );
  const openWork = useCallback(
    (id: string) => {
      if (client === null) return;
      // Already open: focus (and flash) its tab, with whatever is unsaved in it.
      const open = tabs.find(id);
      if (open !== null) {
        tabs.open(open);
        focusEditor();
        return;
      }
      // Fetching: ⌥⌘1–3 pressed meanwhile set this work's mode (QC-173).
      workFrame().setOpening(id);
      void client.works
        .get(id)
        .then(openTab)
        .finally(() => {
          if (workFrame().opening === id) workFrame().setOpening(null);
        });
    },
    [client, tabs, openTab, focusEditor],
  );
  // The last tab closed: back to 作品庫.
  useEffect(() => {
    if (route.page === 'editor' && tabsState.tabs.length === 0) setRoute({ page: 'library' });
  }, [route.page, tabsState.tabs.length]);

  // 設定… (⌘,) from the app menu (QC-057).
  useEffect(
    () =>
      window.creatorhub?.onTabCommand((command) => {
        if (command === 'settings') setRoute({ page: 'settings' });
      }),
    [],
  );

  // ---- 前進／後退 (QC-141, PT-20261129-004) ----
  // QC-161 M2: the shell is read once before the first render and only changes by reloading.
  const v2 = isV2();
  const [coveredSidebar, setCoveredSidebar] = useState<{ reveal: () => void } | null>(null);
  const sidebar = useSidebarState(v2, coveredSidebar?.reveal);
  useLayoutEffect(() => window.creatorhub?.onDraftSidebarToggle(sidebar.toggle), [sidebar.toggle]);
  useFullscreenFlag();
  const [history] = useState(() => new NavHistory<Place>(placeKey));
  const hist = useSyncExternalStore(history.subscribe, history.getSnapshot);
  /** The asset the viewer in 素材庫 shows, reported by the page. */
  const [assetView, setAssetView] = useState<{ id: string; name: string } | null>(null);
  /** 找相似's reference asset in 素材庫 (QC-143), reported by the page. */
  const [similarView, setSimilarView] = useState<{ id: string; name: string } | null>(null);
  const [similarRequest, setSimilarRequest] = useState<
    { id: string | null; n: number } | undefined
  >(undefined);
  const [viewRequest, setViewRequest] = useState<{ id: string | null; n: number } | undefined>(
    undefined,
  );
  // The tab's own fields, not the tab object: its badges change while typing.
  const activeTab = tabsState.tabs.find((tab) => tab.id === tabsState.activeId) ?? null;
  const tabId = activeTab?.id ?? null;
  const tabKind = activeTab?.kind ?? 'article';
  const tabTitle = activeTab?.title ?? '';
  const tabIndex = activeTab === null ? -1 : tabsState.tabs.indexOf(activeTab);
  const projectName = scopedProject?.name;
  const routeProjectId = route.page === 'assets' ? route.projectId : undefined;
  const settingsSection = route.page === 'settings' ? route.section : undefined;
  /** Where the window is now, as the history sees it; null while there is nothing to record. */
  const place = useMemo((): Place | null => {
    switch (route.page) {
      case 'editor':
        return tabId === null
          ? null
          : { kind: 'work', id: tabId, workKind: tabKind, title: tabTitle, tabIndex };
      case 'gone':
        return null;
      case 'library':
        return { kind: 'page', page: 'library', scope, projectName };
      case 'assets':
        return assetView !== null
          ? { kind: 'asset', id: assetView.id, name: assetView.name, projectId: routeProjectId }
          : similarView !== null
            ? {
                kind: 'similar',
                id: similarView.id,
                name: similarView.name,
                projectId: routeProjectId,
              }
            : { kind: 'page', page: 'assets', projectId: routeProjectId };
      case 'settings':
        return { kind: 'page', page: 'settings', section: settingsSection };
      default:
        return { kind: 'page', page: route.page };
    }
  }, [
    route.page,
    tabId,
    tabKind,
    tabTitle,
    tabIndex,
    scope,
    projectName,
    assetView,
    similarView,
    routeProjectId,
    settingsSection,
  ]);
  /**
   * A 前進／後退 step onto the asset page (素材庫, a viewer or a 找相似
   * reference): the page may show other places on the way (素材庫 before its
   * viewer opens, the reference an earlier step was still loading), and those
   * are not new steps. Every other step shows its place at once, so nothing
   * the person does right after it is held back.
   */
  const arriving = useRef<{ key: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const latestPlace = useRef<Place | null>(null);
  // Nothing is recorded until the saved tabs are back: a launch starts with no history.
  const recording = client !== null && tabsReady;
  useEffect(() => {
    latestPlace.current = place;
    if (!recording || place === null) return;
    const pending = arriving.current;
    if (pending !== null) {
      if (placeKey(place) !== pending.key) return;
      clearTimeout(pending.timer);
      arriving.current = null;
    }
    history.visit(place);
  }, [history, place, recording]);
  const arrive = useCallback(
    (target: Place) => {
      if (arriving.current !== null) clearTimeout(arriving.current.timer);
      const key = placeKey(target);
      arriving.current = {
        key,
        // A place that never showed (a viewer that could not open): record what did.
        timer: setTimeout(() => {
          arriving.current = null;
          if (latestPlace.current !== null) history.visit(latestPlace.current);
        }, 1500),
      };
    },
    [history],
  );
  useEffect(
    () => () => {
      if (arriving.current !== null) clearTimeout(arriving.current.timer);
    },
    [],
  );
  // Where each page was scrolled, for the way back.
  useEffect(
    () =>
      trackPageScroll((mark) => {
        history.setScroll(mark);
      }),
    [history],
  );
  // 前往 › 後退／前進 in the menu bar follow the buttons.
  const canBack = hist.back >= 0;
  const canForward = hist.forward >= 0;
  useEffect(() => {
    window.creatorhub?.setNavState({ back: canBack, forward: canForward });
  }, [canBack, canForward]);

  /** Show a page or the asset viewer the history went to. */
  const showPlace = (target: Place) => {
    if (target.kind === 'work') return;
    const here = route.page === 'assets' && route.projectId === target.projectId;
    if (target.kind === 'similar') {
      if (here) {
        setViewRequest((r) => ({ id: null, n: (r?.n ?? 0) + 1 }));
        setSimilarRequest((r) => ({ id: target.id, n: (r?.n ?? 0) + 1 }));
      } else {
        setRoute({
          page: 'assets',
          focusAssetId: null,
          projectId: target.projectId,
          similarId: target.id,
        });
      }
      return;
    }
    if (target.kind === 'asset') {
      if (route.page === 'assets' && route.projectId === target.projectId) {
        setViewRequest((r) => ({ id: target.id, n: (r?.n ?? 0) + 1 }));
      } else {
        setRoute({ page: 'assets', focusAssetId: target.id, projectId: target.projectId });
      }
      return;
    }
    switch (target.page) {
      case 'library':
        setScope(target.scope ?? { kind: 'all' });
        setRoute({ page: 'library' });
        return;
      case 'assets':
        if (route.page === 'assets' && route.projectId === target.projectId) {
          setViewRequest((r) => ({ id: null, n: (r?.n ?? 0) + 1 }));
          setSimilarRequest((r) => ({ id: null, n: (r?.n ?? 0) + 1 }));
        } else {
          setRoute({ page: 'assets', focusAssetId: null, projectId: target.projectId });
        }
        return;
      case 'settings':
        setRoute({ page: 'settings', section: target.section });
        return;
      default:
        setRoute({ page: target.page });
    }
  };

  /**
   * Step to entry `index`. A work whose tab was closed opens again where it
   * was; one in 回收站 stops on an explanation; one deleted for good is
   * skipped (and greyed in the menu).
   */
  const travel = (index: number, direction: 'back' | 'forward'): void => {
    const entry = history.at(index);
    if (entry === null) return;
    const target = entry.place;
    if (target.kind !== 'work') {
      // The asset page shows a viewer or a 找相似 reference after loading it, and
      // may still report the place an earlier step asked for: until the target
      // shows, other places are not new steps (they would cut off 前進).
      if (target.kind === 'asset' || target.kind === 'similar' || target.page === 'assets') {
        arrive(target);
      }
      history.go(index);
      showPlace(target);
      restorePageScroll(entry.scroll);
      return;
    }
    const open = tabs.find(target.id);
    if (open !== null && !open.missing) {
      history.go(index);
      tabs.activate(target.id);
      focusEditor();
      return;
    }
    if (client === null) return;
    client.works
      .get(target.id)
      .then((work) => {
        if (work.deleted_at !== null && work.deleted_at !== undefined) {
          history.go(index);
          setRoute({ page: 'gone', work: { id: work.id, title: work.title }, direction });
          return;
        }
        history.go(index);
        if (tabs.find(work.id) === null) preloaded.set(work.id, work);
        tabs.openAt({ id: work.id, kind: work.type, title: work.title }, target.tabIndex);
        focusEditor();
      })
      .catch((err: unknown) => {
        if (!(err instanceof ApiError) || err.status !== 404) return;
        history.markGone((p) => p.kind === 'work' && p.id === target.id);
        const next = history.target(direction, index);
        if (next >= 0) travelRef.current(next, direction);
      });
  };
  const travelRef = useRef(travel);
  useLayoutEffect(() => {
    travelRef.current = travel;
  });
  const step = useCallback(
    (direction: 'back' | 'forward') => {
      const index = history.target(direction);
      if (index >= 0) travelRef.current(index, direction);
    },
    [history],
  );
  // ⌘[ ⌘] before an editor sees them (neither Lexical nor the source view binds them),
  // and the mouse's side buttons (4 back, 5 forward). Never over a dialog or menu.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return;
      if (e.code !== 'BracketLeft' && e.code !== 'BracketRight') return;
      e.preventDefault();
      if (hasOpenLayer(true)) return;
      step(e.code === 'BracketLeft' ? 'back' : 'forward');
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) e.preventDefault();
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (hasOpenLayer(true)) return;
      step(e.button === 3 ? 'back' : 'forward');
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mouseup', onMouseUp, true);
    const off = window.creatorhub?.onTabCommand((command) => {
      if (command !== 'back' && command !== 'forward') return;
      if (hasOpenLayer(true)) return;
      step(command);
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('mouseup', onMouseUp, true);
      off?.();
    };
  }, [step]);

  const labelOf = (target: Place) =>
    placeLabel(target, (id) => projectsState.projects?.find((p) => p.id === id)?.name ?? null);
  const rowOf = (index: number): HistoryRow | null => {
    const entry = hist.entries[index];
    if (entry === undefined) return null;
    return {
      index,
      label: labelOf(entry.place),
      icon: placeIcon(entry.place),
      tag: placeTag(entry.place),
      gone: entry.gone,
    };
  };
  const backEntry = canBack ? hist.entries[hist.back] : undefined;
  const forwardEntry = canForward ? hist.entries[hist.forward] : undefined;

  const go = (page: NavPage) => {
    if (page === 'library') setScope({ kind: 'all' });
    if (page === 'assets') setRoute({ page, focusAssetId: null });
    else setRoute({ page });
  };
  /**
   * A page change from inside a page or the editor, not from the sidebar (QC-187): the new page's
   * title takes focus as it does after the sidebar, so the keyboard and a screen reader start there
   * and not on a button of the page that is gone.
   */
  const goFrom = (next: Route) => {
    setRoute(next);
    focusPageTitle();
  };
  const current: NavPage =
    route.page === 'editor' || route.page === 'proposals' || route.page === 'gone'
      ? 'library'
      : route.page;
  const openScope = (next: LibraryScope) => {
    setScope(next);
    setRoute({ page: 'library' });
  };

  // ---- v2 frame (QC-161 M2-3): top bar, sidebar, ⌘K and ⌘N ----
  const [tabsHost, setTabsHost] = useState<HTMLDivElement | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const createWork = (kind: WorkType) => {
    if (client === null) return;
    const projectId = route.page === 'library' && scope.kind === 'project' ? scope.id : null;
    const inProject = projectId === null ? {} : { project_ids: [projectId] };
    client.works
      .create(
        kind === 'article'
          ? { title: t('library.untitledWork'), markdown: '', source: 'mac-app', ...inProject }
          : { title: t('library.untitledWork'), type: kind, source: 'mac-app', ...inProject },
      )
      .then(openTab)
      .catch(() => {
        const id = `new-work-failed-${String(Date.now())}`;
        toastQueue.set(id, {
          message: t('library.actionFailed'),
          tone: 'bad',
          onClose: () => {
            toastQueue.remove(id);
          },
        });
      });
  };
  const [botOpen, setBotOpen] = useState(false);
  useCitationRequests(({ kind, id }) => {
    setBotOpen(false);
    if (kind === 'work') openWork(id);
    else setRoute({ page: 'assets', focusAssetId: id });
  });
  const openBot = () => {
    setBotOpen(true);
  };
  // QC-180: ⌘K and the sidebar's search open the one search (SearchPalette).
  // Which way it was opened (QC-182): from the sidebar's 搜尋 it grows from that field, from ⌘K
  // from the top centre.
  const [paletteFrom, setPaletteFrom] = useState<'field' | 'key' | null>(null);
  const pickFromPalette = (target: PaletteTarget) => {
    setPaletteFrom(null);
    switch (target.kind) {
      case 'work':
        openWork(target.id);
        return;
      case 'project':
        openScope({ kind: 'project', id: target.id });
        focusPageTitle();
        return;
      case 'asset':
        setRoute({ page: 'assets', focusAssetId: target.id });
        return;
      case 'prompts':
        goFrom({ page: 'prompts' });
        return;
      case 'settings':
        goFrom(
          target.section === null
            ? { page: 'settings' }
            : { page: 'settings', section: target.section },
        );
        return;
      case 'new':
        createWork(target.type);
        return;
      case 'page':
        if (target.page === 'library') openScope({ kind: 'all' });
        else if (target.page === 'trash') openScope({ kind: 'trash' });
        else if (target.page === 'assets') go('assets');
        else setRoute({ page: target.page });
        focusPageTitle();
        return;
    }
  };
  useEffect(() => {
    if (!v2) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || e.isComposing) return;
      const key = e.key.toLowerCase();
      if (key !== 'k' && key !== 'n') return;
      // A dialog or menu keeps its own keys.
      if (hasOpenLayer()) return;
      e.preventDefault();
      // Capture, so the editor's own ⌘K (insert link) does not take it first.
      e.stopPropagation();
      if (key === 'k') setPaletteFrom('key');
      else setNewOpen(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [v2]);
  // v2 (QC-161 M2-4, board V-01): the projects holding the work being edited, shown selected.
  const [holding, setHolding] = useState<readonly string[]>([]);
  const [holdingSeq, setHoldingSeq] = useState(0);
  useChangeEvents((event) => {
    if (
      (event.entity === 'work' &&
        event.entity_id === tabId &&
        event.action === 'work.projects_changed') ||
      event.entity === 'project'
    )
      setHoldingSeq((n) => n + 1);
  });
  useEffect(() => {
    if (!v2 || client === null || route.page !== 'editor' || tabId === null) {
      setHolding([]);
      return;
    }
    let alive = true;
    client.works
      .get(tabId)
      .then((w) => {
        if (alive) setHolding([...new Set(w.project_ids ?? [])]);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [v2, client, route.page, tabId, holdingSeq]);

  const main = (
    <ShellMain>
      {'state' in connection ? (
        <main className="page page--center" aria-busy="true" />
      ) : !connection.ok ? (
        <main className="page page--center">
          <ServiceProblem
            reason={connection.reason}
            address={connection.baseUrl.replace(/^https?:\/\//, '')}
            onRetry={tryConnect}
          />
        </main>
      ) : route.page === 'library' ? (
        <LibraryPage
          key={`library:${String(dataEpoch)}`}
          client={connection.client}
          scope={scope}
          projects={projects}
          projectsState={projectsState}
          onScope={openScope}
          onOpenProposals={() => {
            goFrom({ page: 'proposals' });
          }}
          onOpenImports={() => {
            goFrom({ page: 'imports' });
          }}
          onOpenProjectAssets={(id) => {
            goFrom({ page: 'assets', focusAssetId: null, projectId: id });
          }}
          userHome={userHome}
          onOpen={openWork}
          onCreated={openTab}
          handles={editorHandles}
          onOpenInBackground={(work) => {
            tabs.openInBackground({
              id: work.id,
              kind: work.type,
              title: work.title,
            });
          }}
          onRenamed={(id, title) => {
            if (tabs.find(id) !== null) tabs.update(id, { title });
          }}
          onTrashed={(ids) => {
            // Saved before deleting, so nothing unsaved is lost; 復原 does not reopen them.
            for (const id of ids) if (tabs.find(id) !== null) tabs.close(id);
          }}
        />
      ) : route.page === 'editor' ? null : route.page === 'gone' ? (
        <GonePage
          key={route.work.id}
          client={connection.client}
          work={route.work}
          direction={route.direction}
          onRestored={(work) => {
            if (tabs.find(work.id) === null) preloaded.set(work.id, work);
            openTab(work);
          }}
          onContinue={() => {
            step(route.direction);
          }}
        />
      ) : route.page === 'assets' ? (
        <AssetsPage
          key={`${route.focusAssetId ?? 'assets'}:${String(route.startAt ?? '')}:${route.projectId ?? ''}:${route.similarId ?? ''}:${String(dataEpoch)}`}
          client={connection.client}
          project={
            route.projectId === undefined
              ? null
              : (projectsState.projects?.find((p) => p.id === route.projectId) ?? null)
          }
          onClearProject={() => {
            setRoute({ page: 'assets', focusAssetId: null });
          }}
          onBackToProject={(id) => {
            openScope({ kind: 'project', id });
            focusPageTitle();
          }}
          home={home}
          userHome={userHome}
          focusAssetId={route.focusAssetId}
          startAt={route.startAt ?? null}
          onOpenWork={openWork}
          onOpenImports={() => {
            goFrom({ page: 'imports' });
          }}
          onOpenSettings={() => {
            goFrom({ page: 'settings' });
          }}
          onViewerChange={setAssetView}
          viewRequest={viewRequest}
          onSimilarChange={setSimilarView}
          similarRequest={similarRequest}
          initialSimilarId={route.similarId}
        />
      ) : route.page === 'proposals' ? (
        <ProposalsPage
          key={`proposals:${String(dataEpoch)}`}
          client={connection.client}
          onOpenWork={(id) => {
            setSideAsk((a) => ({ tab: 'proposals', n: (a?.n ?? 0) + 1 }));
            openWork(id);
          }}
        />
      ) : route.page === 'prompts' ? (
        <PromptsPage
          key={`prompts:${String(dataEpoch)}`}
          client={connection.client}
          onOpenAiServices={() => {
            goFrom({ page: 'settings', section: 'ai' });
          }}
        />
      ) : route.page === 'ai' ? (
        <AiWorkbenchPage
          key={`ai:${String(dataEpoch)}`}
          onOpenBot={openBot}
          client={connection.client}
          onOpenSettings={() => {
            goFrom({ page: 'settings', section: 'ai' });
          }}
          onOpenAssets={() => {
            goFrom({ page: 'assets', focusAssetId: null });
          }}
          onOpenPrompts={() => {
            goFrom({ page: 'prompts' });
          }}
          onOpenAsset={(id, at) => {
            setRoute({ page: 'assets', focusAssetId: id, startAt: at });
          }}
        />
      ) : route.page === 'imports' ? (
        <ImportsPage
          key={`imports:${String(dataEpoch)}`}
          client={connection.client}
          imports={importJobs}
          onOpenAsset={(id) => {
            setRoute({ page: 'assets', focusAssetId: id });
          }}
          onOpenAgentSettings={() => {
            goFrom({ page: 'settings', section: 'agents' });
          }}
        />
      ) : (
        <SettingsPage
          key={route.section ?? 'settings'}
          client={connection.client}
          home={home}
          userHome={userHome}
          baseUrl={connection.baseUrl}
          focusSection={route.section}
          backups={backups.session}
          dataEpoch={dataEpoch}
          health={health}
          eventStatus={events}
          service={service}
          checkHealth={checkHealth}
        />
      )}
      {client !== null && (
        <EditorTabs
          stripHost={v2 ? tabsHost : undefined}
          model={tabs}
          handles={editorHandles}
          client={client}
          userHome={userHome}
          visible={route.page === 'editor'}
          preloaded={preloaded}
          focusToken={focusToken}
          onFocusEditor={focusEditor}
          onOpenSettings={() => {
            goFrom({ page: 'settings', section: 'ai' });
          }}
          onOpenPrompts={() => {
            goFrom({ page: 'prompts' });
          }}
          onOpenAgentActivity={() => {
            goFrom({ page: 'settings', section: 'agents' });
          }}
          sideAsk={sideAsk}
        />
      )}
    </ShellMain>
  );
  const sidebarV1 = (
    <Sidebar
      state={sidebar}
      current={current}
      onNavigate={(page) => {
        go(page);
        focusPageTitle();
      }}
      importsCount={activeTasks}
      service={service}
      address={address}
      onRecheck={() => {
        if (client === null) tryConnect();
        else checkHealth();
      }}
      projects={
        projects === null || client === null
          ? undefined
          : (rail) => (
              <SidebarProjects
                store={projects}
                s={projectsState}
                rail={rail}
                scope={scope}
                active={current === 'library' && route.page === 'library'}
                onOpen={(next) => {
                  openScope(next);
                  focusPageTitle();
                }}
                onOpenAgentActivity={() => {
                  setRoute({ page: 'settings', section: 'agents' });
                }}
                proposals={{
                  count: proposalState,
                  current: route.page === 'proposals',
                  onOpen: () => {
                    setRoute({ page: 'proposals' });
                    focusPageTitle();
                  },
                }}
              />
            )
      }
      foot={
        projects === null || client === null
          ? undefined
          : (rail) => (
              <SidebarTrash
                rail={rail}
                count={projectsState.trashCount}
                current={route.page === 'library' && scope.kind === 'trash'}
                onOpen={() => {
                  openScope({ kind: 'trash' });
                  focusPageTitle();
                }}
              />
            )
      }
    />
  );
  const sidebarV2 = (
    <SidebarV2
      state={sidebar}
      current={current}
      onNavigate={(page) => {
        go(page);
        focusPageTitle();
      }}
      failedImports={failedImports}
      service={service}
      address={address}
      onRecheck={() => {
        if (client === null) tryConnect();
        else checkHealth();
      }}
      onSearch={() => {
        setPaletteFrom('field');
      }}
      onOpenBot={client === null ? undefined : openBot}
      searchOpen={paletteFrom !== null && client !== null}
      newWork={(rail) => (
        <NewWorkMenu
          kind={rail ? 'rail' : 'row'}
          open={newOpen}
          onOpenChange={setNewOpen}
          onCreate={createWork}
        />
      )}
      projects={
        projects === null || client === null
          ? undefined
          : (rail) => (
              <SidebarProjects
                store={projects}
                s={projectsState}
                rail={rail}
                heading
                railMenu
                holding={holding}
                scope={scope}
                active={current === 'library' && route.page === 'library'}
                onOpen={(next) => {
                  openScope(next);
                  focusPageTitle();
                }}
                onOpenAgentActivity={() => {
                  setRoute({ page: 'settings', section: 'agents' });
                }}
                proposals={{
                  count: proposalState,
                  current: route.page === 'proposals',
                  onOpen: () => {
                    setRoute({ page: 'proposals' });
                    focusPageTitle();
                  },
                }}
                trash={{
                  count: projectsState.trashCount,
                  current: route.page === 'library' && scope.kind === 'trash',
                  onOpen: () => {
                    openScope({ kind: 'trash' });
                    focusPageTitle();
                  },
                }}
              />
            )
      }
    />
  );

  return (
    <AppMotion>
      <DraftStoreProvider client={client}>
        <AgentLiveContext.Provider value={liveStore}>
          <ProposalCountsContext.Provider value={proposalCounts}>
            <AiLibraryContext.Provider value={aiLibrary}>
              <ProjectsContext.Provider value={projects}>
                <ProjectsDnd store={projects}>
                  <div className="shell">
                    <WindowChrome
                      sidebar={coveredSidebar ? { ...sidebar, rail: true, narrow: false } : sidebar}
                      back={backEntry === undefined ? null : labelOf(backEntry.place)}
                      forward={forwardEntry === undefined ? null : labelOf(forwardEntry.place)}
                      onBack={() => {
                        step('back');
                      }}
                      onForward={() => {
                        step('forward');
                      }}
                      list={(direction) => ({
                        rows: history
                          .list(direction)
                          .map((r) => rowOf(r.index))
                          .filter((r): r is HistoryRow => r !== null),
                        current: rowOf(hist.index),
                      })}
                      onGo={(index) => {
                        travelRef.current(index, index < hist.index ? 'back' : 'forward');
                      }}
                    />
                    {v2 ? (
                      <>
                        {/* QC-180: the sidebar is one column from the window's top; the top
                            bar (tabs) and the page are the column beside it; the save state is
                            the status bar's alone (QC-196). */}
                        <DraftWorkspace
                          openWork={openTab}
                          onSidebarCover={setCoveredSidebar}
                          client={client}
                          handles={editorHandles}
                          tab={route.page === 'editor' ? activeTab : null}
                        >
                          <FrameV2 state={sidebar} sidebar={sidebarV2}>
                            <TopBarV2
                              tabsHost={setTabsHost}
                              editor={route.page === 'editor'}
                              newWork={<NewWorkMenu kind="top" onCreate={createWork} />}
                            />
                            {main}
                          </FrameV2>
                        </DraftWorkspace>
                      </>
                    ) : (
                      <>
                        {sidebarV1}
                        {main}
                      </>
                    )}
                    {v2 && paletteFrom !== null && client !== null && (
                      <SearchPalette
                        client={client}
                        from={paletteFrom}
                        projects={projectsState.projects ?? []}
                        onPick={pickFromPalette}
                        onClose={() => {
                          setPaletteFrom(null);
                        }}
                      />
                    )}
                    {client !== null && (
                      <CreatorBot
                        key={dataEpoch}
                        client={client}
                        open={botOpen}
                        onClose={() => {
                          setBotOpen(false);
                        }}
                        onOpenWork={openTab}
                        onOpenHistory={(work) => {
                          openTab(work);
                          setSideAsk((a) => ({ tab: 'history', n: (a?.n ?? 0) + 1 }));
                        }}
                        onOpenServices={() => {
                          setBotOpen(false);
                          goFrom({ page: 'settings', section: 'ai' });
                        }}
                      />
                    )}
                    <ToastHost />
                    <ImageCopyLayer />
                    <TipHost />
                    {/* Last: it must follow everything that drags the window. */}
                    <ChromeRegion />
                  </div>
                </ProjectsDnd>
              </ProjectsContext.Provider>
            </AiLibraryContext.Provider>
          </ProposalCountsContext.Provider>
        </AgentLiveContext.Provider>
      </DraftStoreProvider>
    </AppMotion>
  );
}

/**
 * 前進／後退 reached a work in 回收站 (QC-141, PT-20261129-004 狀態 ②): it
 * stops here rather than skip it, so the person can bring it back.
 */
function GonePage({
  client,
  work,
  direction,
  onRestored,
  onContinue,
}: {
  client: CreatorHubClient;
  work: { id: string; title: string };
  direction: 'back' | 'forward';
  onRestored: (work: WorkDetail) => void;
  onContinue: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const title = work.title.trim() === '' ? t('editor.untitled') : work.title;
  return (
    <main className="page page--center">
      <div className="state-card gone-card" role="status">
        <Icon name="trash" size={28} />
        <h1 className="state-card__title" tabIndex={-1}>
          {t('shell.goneTitle', { title })}
        </h1>
        <span className="state-card__detail">
          {t(direction === 'back' ? 'shell.goneBody' : 'shell.goneBodyForward')}
        </span>
        <div className="gone-card__actions">
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setFailed(false);
              void client.works
                .get(work.id)
                .then((latest) =>
                  client.works.restoreFromTrash(work.id, {
                    base_revision: latest.current_revision_id,
                  }),
                )
                .then(onRestored)
                .catch(() => {
                  setFailed(true);
                  setBusy(false);
                });
            }}
          >
            <Icon name="undo" size={14} />
            {t('shell.goneRestore')}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onContinue}>
            {t(direction === 'back' ? 'shell.goneContinueBack' : 'shell.goneContinueForward')}
          </button>
        </div>
        {failed && (
          <span className="state-card__detail gone-card__error" role="alert">
            {t('shell.goneRestoreFailed')}
          </span>
        )}
        <span className="state-card__detail faint">{t('shell.goneNote')}</span>
      </div>
    </main>
  );
}

function ServiceProblem({
  reason,
  address,
  onRetry,
}: {
  reason: Exclude<ConnectResult, { ok: true }>['reason'];
  address: string;
  onRetry: () => void;
}) {
  const title =
    reason === 'service_down'
      ? t('shell.connectServiceDown')
      : reason === 'unauthorized'
        ? t('shell.connectUnauthorized')
        : t('shell.connectHomeMissing');
  return (
    <div className="state-card" role="alert">
      <Icon name="offline" size={28} />
      <span className="state-card__title">{title}</span>
      {reason === 'service_down' && address !== '' && (
        <span className="mono state-card__detail">{address}</span>
      )}
      <button type="button" className="btn btn--primary" onClick={onRetry}>
        {t('common.retry')}
      </button>
    </div>
  );
}

const NO_PROJECTS = (): (() => void) => () => undefined;
const EMPTY: ReturnType<ProjectsStore['getSnapshot']> = {
  projects: null,
  allCount: null,
  unassignedCount: null,
  trashCount: null,
  failed: false,
};
const EMPTY_PROJECTS = () => EMPTY;

/** The AI preferences and prompt library (QC-075), one per connection. */
function useAiLibraryStore(client: CreatorHubClient | null, dataEpoch: number): AiLibrary | null {
  const [store, setStore] = useState<AiLibrary | null>(null);
  useEffect(() => {
    setStore(client === null ? null : new AiLibrary(client));
  }, [client]);
  useEffect(() => {
    void store?.load();
  }, [store, dataEpoch]);
  // The prompt library changed anywhere (this window, another one, an agent): QC-140.
  useRefreshOn(['system'], () => {
    void store?.loadPrompts();
  });
  return store;
}

/** One project list per connection, loaded at once and kept fresh by SSE (QC-062). */
function useProjects(client: CreatorHubClient | null, dataEpoch: number): ProjectsStore | null {
  const [store, setStore] = useState<ProjectsStore | null>(null);
  useEffect(() => {
    setStore(client === null ? null : new ProjectsStore(client));
  }, [client]);
  useEffect(() => {
    void store?.load();
  }, [store, dataEpoch]);
  useRefreshOn(
    ['project', 'work'],
    () => {
      void store?.load();
    },
    300,
  );
  return store;
}

/**
 * After the sidebar switches pages, focus goes to the new page's title at once
 * (DESIGN.md 動效 · 頁面切換), so a screen reader and the keyboard start there.
 */
function focusPageTitle(): void {
  // Only if nothing else took focus meanwhile (a rename field, a menu, a typed search).
  const before = document.activeElement;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (now !== before && now !== document.body && now !== null) return;
      const title = document.querySelector<HTMLElement>('.shell__main > .page h1');
      if (title === null) return;
      if (!title.hasAttribute('tabindex')) title.tabIndex = -1;
      focusHeading(title, { preventScroll: true });
    });
  });
}
