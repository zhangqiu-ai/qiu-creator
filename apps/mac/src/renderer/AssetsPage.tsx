import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AssetKind,
  AssetFacets,
  AssetListItem,
  AssetRecord,
  AssetReferences,
  AssetSearchIndexStatus,
  AssetSemanticGroup,
  SimilarAssetsResponse,
  AssetSemanticItem,
  Mount,
  Project,
} from '@qiu-creator/contracts';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type MouseEvent,
} from 'react';
import {
  assetErrorText,
  batchInUseReferences,
  brokenLinkTitles,
  deletedToast,
  deleteImpact,
  deleteImpactText,
  type DeleteImpact,
  daysLeft,
  displayName,
  inUseReferences,
  isExternal,
  referencingTitles,
} from './asset-session.js';
import { formatStamp } from './backups.js';
import { Dialog } from './Dialog.js';
import { projectColor } from './projects-store.js';
import { assetMediaUrl, thumbnailUrl } from '../shared/bridge.js';
import { Chip } from './Chip.js';
import { useRefreshOn } from './events.js';
import { useMounts } from './mounts.js';
import { ASSET_KIND, formatDimensions, formatDuration, tildePath } from './format.js';
import { useToast } from './toasts.js';
import { Highlight, SearchHighlight } from './Highlight.js';
import { Lightbox, type LightboxItem } from './Lightbox.js';
import { PageScroll } from './PageScroll.js';
import { Toolbar, ToolbarButton } from '@ui-sdk/react/toolbar';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@ui-sdk/react/menu';
import { AssetThumb } from './AssetThumb.js';
import { AssetViewer, InfoCard, TextContent, useAssetRefs } from './AssetViewer.js';
import { nextAfterRemoval } from './asset-viewer.js';
import type { Rect } from './lightbox-math.js';
import { PLATFORM_SHORT_KEY } from '@qiu-creator/platform-preview';
import { Icon } from './Icon.js';
import { hasOpenLayer } from './motion.js';
import { formatNumber, t } from './i18n.js';
import { AssetFilterChips, IndexStatus, useSearchIndex, waiting } from './AssetFilters.js';
import { anchorOf, ContextMenu, type MenuAnchor, type MenuEntry } from './ContextMenu.js';
import {
  ModelConsent,
  ModelFailed,
  ModelInvite,
  ModelProgress,
  useSemanticModel,
  type SemanticModel,
} from './SemanticModel.js';
import {
  canFindSimilar,
  dismissInvite,
  inviteDismissed,
  needsConsent,
  scorePercent,
  SEMANTIC_FIRST,
} from './semantic.js';
import {
  activeFilters,
  filterQuery,
  FIRST_ROWS,
  MATCH_FIELD,
  matchedFields,
  NO_FILTERS,
  snippetParts,
  type SearchFilters,
} from './asset-search.js';
import { isV2 } from './shell.js';
import { useLate } from './late.js';
import { cutTipIf } from './ui/Truncate.js';

type KindFilter = 'all' | AssetKind;
const KIND_FILTERS: readonly KindFilter[] = ['all', 'image', 'video', 'audio', 'markdown', 'other'];
const PAGE_SIZE = 100;

export interface AssetGroup {
  key: string;
  /** null for the managed library. */
  mount: Mount | null;
  items: AssetRecord[];
}

/** Managed assets first, then one group per mount (QC-010 indexes mounted files in place). */
export function groupAssets(
  items: readonly AssetRecord[],
  mounts: ReadonlyMap<string, Mount>,
): AssetGroup[] {
  const managed: AssetRecord[] = [];
  const byMount = new Map<string, AssetRecord[]>();
  for (const a of items) {
    const id = a.mount_id ?? null;
    if (id === null) managed.push(a);
    else byMount.set(id, [...(byMount.get(id) ?? []), a]);
  }
  const groups: AssetGroup[] =
    managed.length > 0 ? [{ key: 'managed', mount: null, items: managed }] : [];
  for (const [id, list] of byMount) {
    const mount = mounts.get(id) ?? null;
    groups.push({ key: id, mount, items: list });
  }
  return groups;
}

interface Listing {
  items: AssetListItem[];
  total: number;
  /** With a search: how far the index is (QC-142). */
  index?: AssetSearchIndexStatus | undefined;
  /** The counts beside the filter options (QC-142). */
  facets?: AssetFacets | undefined;
  /** 語意相近 (QC-143), with a search. */
  semantic?: AssetSemanticGroup | null | undefined;
}

const NO_SEMANTIC: readonly AssetSemanticItem[] = [];

/** 找相似 (QC-143): the reference asset, and what came back. */
interface SimilarState {
  ref: AssetRecord;
  items: AssetSemanticItem[] | null;
  status: SimilarAssetsResponse['status'] | null;
  failed: boolean;
  /** Where the results were scrolled when 找相似 began (restored on the way back). */
  scrollTop: number;
}

type Scope = 'active' | 'unreferenced' | 'trash';
const SCOPES: readonly Scope[] = ['active', 'unreferenced', 'trash'];

function scopeLabel(scope: Scope): string {
  if (scope === 'active') return t('assets.all');
  return scope === 'unreferenced' ? t('assets.scopeUnreferenced') : t('assets.scopeTrash');
}

interface Toast {
  message: string;
  /** Asset ids to bring back with 復原 (⌘Z). */
  undo: string[] | null;
  tone?: 'ok' | 'bad';
}

type DeleteDialog =
  | { kind: 'referenced'; asset: AssetRecord; refs: AssetReferences }
  | { kind: 'external'; asset: AssetRecord }
  | { kind: 'batch'; ids: string[] }
  | { kind: 'purge'; asset: AssetRecord }
  | { kind: 'empty'; count: number }
  | { kind: 'tags'; ids: string[] };

/**
 * 素材庫 v2 (PT-20261119-001 「v2 · 素材庫：刪除與編輯」, QC-037): scopes
 * 全部／未引用／回收站, ⌘-click multi-select with batch tags and delete,
 * an inspector that edits name, tags, alt text and note with autosave, and
 * delete rules by case: unreferenced managed assets go to 回收站 at once
 * with 復原, referenced ones confirm with the works, external files leave the
 * library only unless the user opts in to the system Trash.
 */
export function AssetsPage({
  client,
  home,
  userHome,
  focusAssetId,
  startAt,
  onOpenWork,
  onOpenImports,
  onOpenSettings,
  project = null,
  onClearProject,
  onBackToProject,
  onViewerChange,
  viewRequest,
  onSimilarChange,
  similarRequest,
  initialSimilarId,
}: {
  client: CreatorHubClient;
  /**
   * 前進／後退 (QC-141): the asset viewer opened (with the asset in it) or
   * closed. Paging to another picture inside it reports the new one, which the
   * history counts as the same step.
   */
  onViewerChange?: (asset: { id: string; name: string } | null) => void;
  /** 前進／後退 (QC-141): open the viewer on an asset, or go back to the grid (`id` null). */
  viewRequest?: { id: string | null; n: number };
  /** 找相似 (QC-143): the reference asset now, or null when it ends (a step in the history). */
  onSimilarChange?: (asset: { id: string; name: string } | null) => void;
  /** 前進／後退 into 找相似 of an asset, or back out of it (`id` null). */
  similarRequest?: { id: string | null; n: number };
  /** Open the page in 找相似 of this asset (前進／後退 from another page). */
  initialSimilarId?: string;
  /** Only the assets this project's works use (用到的素材, QC-062). */
  project?: Project | null;
  onClearProject?: () => void;
  onBackToProject?: (projectId: string) => void;
  home: string | null;
  userHome: string | null;
  onOpenWork: (workId: string) => void;
  /** Select this asset on open (e.g. 開啟 from the task list), even if it is not on the first page. */
  focusAssetId?: string | null;
  /** Start the focused video at this second (from an AI result's time point). */
  startAt?: number | null;
  onOpenImports: () => void;
  onOpenSettings: () => void;
}) {
  const [scope, setScope] = useState<Scope>('active');
  const [kind, setKind] = useState<KindFilter>('all');
  /** QC-142: AI 生成, 時間, 更多篩選 and, with a search, the sort. */
  const [filters, setFilters] = useState<SearchFilters>(NO_FILTERS);
  /** 符合 shows two rows until 顯示全部. */
  const [showAll, setShowAll] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [listing, setListing] = useState<Listing | null>(null);
  const [trashTotal, setTrashTotal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(focusAssetId ?? null);
  /** 素材資訊 beside the grid (⌘I, QC-142): the selected asset's card, the results stay. */
  const [infoOpen, setInfoOpen] = useState(false);
  const [picks, setPicks] = useState<readonly string[]>([]);
  const [focused, setFocused] = useState<AssetRecord | null>(null);
  const [queuedNote, setQueuedNote] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dialog, setDialog] = useState<DeleteDialog | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  /** The asset shown in the gallery view (QC-108); null shows the grid. */
  const [view, setView] = useState<{
    id: string;
    origin: Rect | null;
    startAt: number | null;
  } | null>(null);
  const limit = useRef(PAGE_SIZE);
  const request = useRef(0);

  const load = useCallback(() => {
    const id = ++request.current;
    setFailed(false);
    const q = appliedQuery.trim();
    client.assets
      .list({
        scope,
        kind: kind === 'all' || scope === 'trash' ? undefined : kind,
        q: q === '' ? undefined : q,
        ...(scope === 'trash'
          ? {}
          : { ...filterQuery(filters, q !== '', new Date()), facets: 'true' as const }),
        limit: Math.min(limit.current, 200),
        ...(project === null || scope === 'trash' ? {} : { project_id: project.id }),
      })
      .then((res) => {
        if (id !== request.current) return;
        setListing({
          items: res.items,
          total: res.total,
          index: res.index,
          facets: res.facets,
          semantic: res.semantic ?? null,
        });
        if (scope === 'trash') setTrashTotal(res.total);
      })
      .catch(() => {
        if (id !== request.current) return;
        setFailed(true);
      });
    if (scope !== 'trash') {
      client.assets
        .list({ scope: 'trash', limit: 1 })
        .then((res) => {
          setTrashTotal(res.total);
        })
        .catch(() => undefined);
    }
  }, [client, kind, filters, appliedQuery, scope, project]);

  // QC-181: only the search changed? The tiles on screen stay until the new results are in.
  const lastScope = useRef<string | null>(null);
  const [loadingSearch, setLoadingSearch] = useState(false);
  useEffect(() => {
    limit.current = PAGE_SIZE;
    const scopeKey = JSON.stringify([scope, kind, filters, project?.id ?? null]);
    if (lastScope.current !== scopeKey) setListing(null);
    else setLoadingSearch(true);
    lastScope.current = scopeKey;
    load();
  }, [load, scope, kind, filters, project]);
  useEffect(() => {
    setLoadingSearch(false);
  }, [listing]);
  const busy = useLate(loadingSearch && appliedQuery.trim() !== '', 300);
  // Sent once typing pauses (180 ms), never in the middle of an input-method composition.
  const queryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const applySoon = (value: string) => {
    if (queryTimer.current !== null) clearTimeout(queryTimer.current);
    queryTimer.current = setTimeout(() => {
      setAppliedQuery(value);
    }, 180);
  };
  useEffect(
    () => () => {
      if (queryTimer.current !== null) clearTimeout(queryTimer.current);
    },
    [],
  );

  useRefreshOn(['asset'], load);
  const mounts = useMounts(client);

  useEffect(() => {
    if (focusAssetId === undefined || focusAssetId === null) return;
    setSelectedId(focusAssetId);
    setScope('active');
    // A new time point for the same video opens it there again.
    setView({ id: focusAssetId, origin: null, startAt: startAt ?? null });
    let alive = true;
    client.assets
      .get(focusAssetId)
      .then((asset) => {
        if (alive) setFocused(asset);
      })
      .catch(() => {
        // The grid still loads; the view shows the asset once the list has it.
      });
    return () => {
      alive = false;
    };
  }, [client, focusAssetId, startAt]);

  // A toast stays 6 s, long enough to reach 復原.
  useEffect(() => {
    if (toast === null) return;
    const t = setTimeout(() => {
      setToast(null);
    }, 6000);
    return () => {
      clearTimeout(t);
    };
  }, [toast]);

  const items = listing?.items ?? [];
  const filtering =
    kind !== 'all' ||
    activeFilters(filters) > 0 ||
    appliedQuery.trim() !== '' ||
    scope === 'unreferenced';
  const searching = appliedQuery.trim() !== '' && scope !== 'trash';
  const index = useSearchIndex(client);

  // ---- 語意相近 and 找相似 (QC-143, PT-20261129-005) ----
  const model = useSemanticModel(client);
  const [consent, setConsent] = useState(false);
  const [inviteClosed, setInviteClosed] = useState(inviteDismissed);
  const [similar, setSimilar] = useState<SimilarState | null>(null);
  const [tileMenu, setTileMenu] = useState<{ asset: AssetRecord; anchor: MenuAnchor } | null>(null);
  const semanticItems = (searching ? listing?.semantic?.items : undefined) ?? NO_SEMANTIC;
  // The model became ready (or went): what it finds changes.
  const modelReady = model.phase === 'ready';
  const reloadSearch = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    reloadSearch.current = () => {
      if (searching) load();
    };
  });
  const seenReady = useRef(modelReady);
  useEffect(() => {
    if (seenReady.current === modelReady) return;
    seenReady.current = modelReady;
    reloadSearch.current();
  }, [modelReady]);
  // A new search shows two rows of 符合 again.
  useEffect(() => {
    setShowAll(false);
  }, [appliedQuery, filters, kind, scope]);
  // ⌘F puts the caret in the search box from anywhere on the page; ⌘I shows 素材資訊.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.shiftKey || e.isComposing) return;
      if (view !== null || lightbox !== null || dialog !== null) return;
      const key = e.key.toLowerCase();
      if (key === 'f') {
        e.preventDefault();
        // In 找相似, ⌘F goes back to the words (the box is the token until then).
        if (similar !== null) exitSimilar();
        requestAnimationFrame(() => {
          searchInput.current?.focus();
          searchInput.current?.select();
        });
      } else if (key === 'i' && scope !== 'trash') {
        e.preventDefault();
        setInfoOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  });

  // ---- 大圖預覽 (QC-077) ----
  const [lightbox, setLightbox] = useState<{ id: string; origin: Rect | null } | null>(null);
  /** The assets in the order the grid shows them, so ← → follow what the person sees. */
  const ordered = useMemo(
    // 找相似: the reference first, then the closest. A search: its results best first,
    // then 語意相近 (QC-143). Otherwise by folder.
    (): AssetListItem[] =>
      similar !== null
        ? [similar.ref, ...(similar.items ?? []).map((i) => i.asset)]
        : searching
          ? [...items, ...semanticItems.map((i) => i.asset)]
          : groupAssets(items, mounts).flatMap((g) => g.items),
    [items, mounts, searching, similar, semanticItems],
  );
  /**
   * What the gallery view moves through: the grid's order (回收站: its list), plus
   * an asset opened from elsewhere that is not on the loaded page.
   */
  const viewList = useMemo(() => {
    const list = scope === 'trash' ? items : ordered;
    if (view === null || list.some((a) => a.id === view.id)) return list;
    return focused?.id === view.id ? [focused, ...list] : list;
  }, [scope, items, ordered, view, focused]);
  const viewRef = useRef(view);
  viewRef.current = view;
  const viewListRef = useRef(viewList);
  viewListRef.current = viewList;
  const viewIndex = view === null ? -1 : viewList.findIndex((a) => a.id === view.id);
  const viewed = viewIndex < 0 ? null : (viewList[viewIndex] ?? null);
  // QC-141: tell the App's history which asset the viewer shows (and when it closes).
  const viewedId = view === null ? null : (viewed?.id ?? null);
  const viewedName = viewed === null ? '' : displayName(viewed);
  const onViewerChangeRef = useRef(onViewerChange);
  useEffect(() => {
    onViewerChangeRef.current = onViewerChange;
  }, [onViewerChange]);
  useEffect(() => {
    onViewerChangeRef.current?.(viewedId === null ? null : { id: viewedId, name: viewedName });
  }, [viewedId, viewedName]);
  useEffect(
    () => () => {
      onViewerChangeRef.current?.(null);
    },
    [],
  );
  /** ⌘⌫ deletes the asset in the view, else the card last opened. */
  const selected =
    picks.length > 0
      ? null
      : (viewed ??
        items.find((a) => a.id === selectedId) ??
        (focused?.id === selectedId ? focused : null));

  /** The card's picture box, for the view to grow from. */
  const tileRect = (id: string): Rect | null => {
    const r = document
      .querySelector(`[data-asset-id="${id}"] .atile__thumb, [data-asset-id="${id}"] .trash__thumb`)
      ?.getBoundingClientRect();
    return r === undefined ? null : { left: r.left, top: r.top, width: r.width, height: r.height };
  };
  const openView = (id: string) => {
    setSelectedId(id);
    setView({ id, origin: tileRect(id), startAt: null });
  };
  /** Back to the grid: it was never unmounted, so it is where it was; focus returns to the card. */
  const closeView = () => {
    const id = view?.id ?? null;
    setView(null);
    if (id !== null) returnFocusTo.current = id;
  };
  const returnFocusTo = useRef<string | null>(null);
  // 前進／後退 into or out of the viewer (QC-141): the grid stays as it was.
  const viewActions = useRef({ openView, closeView });
  useLayoutEffect(() => {
    viewActions.current = { openView, closeView };
  });
  const handledRequest = useRef(viewRequest?.n);
  useEffect(() => {
    if (viewRequest === undefined || viewRequest.n === handledRequest.current) return;
    handledRequest.current = viewRequest.n;
    if (viewRequest.id === null) viewActions.current.closeView();
    else viewActions.current.openView(viewRequest.id);
  }, [viewRequest]);

  // ---- 找相似 (QC-143) ----
  /** The results' scroll box (the grid scrolls inside the page). */
  const scrollBox = () => document.querySelector<HTMLElement>('.page__main .page__scroll');
  /**
   * 找相似 of `asset`: the search box becomes 「與某張相似」 and the grid lists
   * what looks closest. From inside 找相似 it starts again from the new asset;
   * the way back always leads to the search it began from.
   */
  /**
   * Bumped by every step into or out of 找相似: a reference still loading for
   * an earlier 前進／後退 step is dropped when a later step came first.
   */
  const similarSeq = useRef(0);
  const enterSimilar = (asset: AssetRecord) => {
    similarSeq.current += 1;
    const top = scrollBox()?.scrollTop ?? 0;
    setView(null);
    setLightbox(null);
    setTileMenu(null);
    setSelectedId(asset.id);
    setSimilar((s) => ({
      ref: asset,
      items: null,
      status: null,
      failed: false,
      scrollTop: s?.scrollTop ?? top,
    }));
    const box = scrollBox();
    if (box !== null) box.scrollTop = 0;
  };
  const exitSimilar = () => {
    similarSeq.current += 1;
    if (similar === null) return;
    const top = similar.scrollTop;
    setSimilar(null);
    requestAnimationFrame(() => {
      const box = scrollBox();
      if (box !== null) box.scrollTop = top;
    });
  };
  /** 找相似 from a card, the menu, ⌘⇧S or the viewer; without the model, its consent comes first. */
  const findSimilar = (asset: AssetRecord) => {
    if (!canFindSimilar(asset.kind)) {
      setToast({ message: t('assets.similarVisualOnly'), undo: null });
      return;
    }
    if (model.phase === 'unsupported') {
      setToast({ message: t('assets.semanticUnsupported'), undo: null });
      return;
    }
    if (model.phase !== null && needsConsent(model.phase)) {
      setConsent(true);
      return;
    }
    enterSimilar(asset);
  };
  const similarId = similar?.ref.id ?? null;
  const similarName = similar === null ? '' : displayName(similar.ref);
  useEffect(() => {
    if (similarId === null) return;
    let alive = true;
    const q = filterQuery(filters, false, new Date());
    client.assets
      .similar(similarId, {
        ...q,
        ...(kind === 'image' || kind === 'video' ? { kind } : {}),
        ...(project === null ? {} : { project_id: project.id }),
        limit: 60,
      })
      .then((res) => {
        if (!alive) return;
        setSimilar((s) =>
          s?.ref.id === similarId
            ? { ...s, items: res.items, status: res.status, failed: false }
            : s,
        );
      })
      .catch(() => {
        if (!alive) return;
        setSimilar((s) => (s?.ref.id === similarId ? { ...s, failed: true } : s));
      });
    return () => {
      alive = false;
    };
  }, [client, similarId, filters, kind, project, modelReady]);
  // The history (QC-141) counts each reference asset as a step.
  const onSimilarChangeRef = useRef(onSimilarChange);
  useEffect(() => {
    onSimilarChangeRef.current = onSimilarChange;
  }, [onSimilarChange]);
  useEffect(() => {
    onSimilarChangeRef.current?.(similarId === null ? null : { id: similarId, name: similarName });
  }, [similarId, similarName]);
  useEffect(
    () => () => {
      onSimilarChangeRef.current?.(null);
    },
    [],
  );
  // 前進／後退 into and out of 找相似.
  const similarActions = useRef({ enterSimilar, exitSimilar });
  useLayoutEffect(() => {
    similarActions.current = { enterSimilar, exitSimilar };
  });
  const startSimilar = useCallback(
    (id: string | null) => {
      if (id === null) {
        similarActions.current.exitSimilar();
        return;
      }
      const step = (similarSeq.current += 1);
      client.assets
        .get(id)
        .then((asset) => {
          if (step === similarSeq.current) similarActions.current.enterSimilar(asset);
        })
        .catch(() => undefined);
    },
    [client],
  );
  const handledSimilar = useRef(similarRequest?.n);
  useEffect(() => {
    if (similarRequest === undefined || similarRequest.n === handledSimilar.current) return;
    handledSimilar.current = similarRequest.n;
    if (similarRequest.id !== null && similarRequest.id === similarId) return;
    startSimilar(similarRequest.id);
  }, [similarRequest, similarId, startSimilar]);
  const startedSimilar = useRef(false);
  useEffect(() => {
    if (startedSimilar.current || initialSimilarId === undefined) return;
    startedSimilar.current = true;
    startSimilar(initialSimilarId);
  }, [initialSimilarId, startSimilar]);
  // ⌘⇧S: 找相似 of the asset in the viewer, or the selected one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || !e.shiftKey || e.altKey || e.ctrlKey || e.isComposing) return;
      if (e.code !== 'KeyS' || dialog !== null || scope === 'trash' || hasOpenLayer(true)) return;
      const id = view?.id ?? selectedId;
      const asset =
        id === null
          ? undefined
          : [...viewList, ...(similar === null ? [] : [similar.ref])].find((a) => a.id === id);
      if (asset === undefined) return;
      e.preventDefault();
      findSimilar(asset);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  });
  /** Right-click on a card: 打開, 找相似, 素材資訊 (and 複製圖片 for a picture, QC-145). */
  const tileMenuItems = (asset: AssetRecord): MenuEntry[] => [
    {
      kind: 'item',
      id: 'open',
      label: t('assets.menuOpen'),
      onSelect: () => {
        openView(asset.id);
      },
    },
    ...(canFindSimilar(asset.kind)
      ? [
          {
            kind: 'item' as const,
            id: 'similar',
            label: t('assets.findSimilar'),
            hint: '⌘⇧S',
            onSelect: () => {
              findSimilar(asset);
            },
          },
        ]
      : []),
    {
      kind: 'item',
      id: 'info',
      label: t('assets.menuInfo'),
      hint: '⌘I',
      onSelect: () => {
        setSelectedId(asset.id);
        setInfoOpen(true);
      },
    },
  ];
  const onTileMenu = (asset: AssetRecord, e: MouseEvent) => {
    if (picks.length > 0 || scope === 'trash') return;
    e.preventDefault();
    setSelectedId(asset.id);
    setTileMenu({ asset, anchor: anchorOf(e) });
  };
  const openLightbox = (id: string, from?: Element | null) => {
    const el = from ?? document.querySelector(`[data-asset-id="${id}"] .atile__thumb`);
    const r = el?.getBoundingClientRect();
    setSelectedId(id);
    setLightbox({
      id,
      origin:
        r === undefined ? null : { left: r.left, top: r.top, width: r.width, height: r.height },
    });
  };
  // Closing puts focus back on the card of the asset that was showing.
  useEffect(() => {
    if (lightbox !== null || view !== null || returnFocusTo.current === null) return;
    const id = returnFocusTo.current;
    returnFocusTo.current = null;
    document.querySelector<HTMLElement>(`button[data-asset-id="${id}"]`)?.focus();
  }, [lightbox, view]);
  // Space on the selected asset opens it, wherever focus is in the page (not in a field or control).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ' ' || e.isComposing || selectedId === null || lightbox !== null) return;
      // The gallery view has its own Space (play, or the full-window preview).
      if (view !== null) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        target.closest(
          'input, textarea, select, [contenteditable="true"], button, a, video, audio, [role="dialog"], [aria-modal="true"]',
        ) !== null
      ) {
        return;
      }
      if (!ordered.some((a) => a.id === selectedId)) return;
      e.preventDefault();
      openLightbox(selectedId);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  });

  const queued = (count: number) => {
    if (count > 0) setQueuedNote(t('assets.queued', { count }));
  };
  const pick = () => {
    void window.creatorhub?.pickAndUpload().then(queued);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = [...e.dataTransfer.files];
    if (files.length > 0) void window.creatorhub?.uploadFiles(files).then(queued);
  };

  const afterRemoval = (ids: readonly string[]) => {
    setPicks([]);
    if (selectedId !== null && ids.includes(selectedId)) setSelectedId(null);
    // Deleting in the view goes on to the next asset, not back to the grid. This runs when
    // the request returns, so it reads the view as it is now: if the person left it
    // meanwhile, it stays closed.
    const current = viewRef.current;
    if (current !== null && ids.includes(current.id)) {
      const next = nextAfterRemoval(
        viewListRef.current
          .filter((a) => a.id === current.id || !ids.includes(a.id))
          .map((a) => a.id),
        current.id,
      );
      setView(next === null ? null : { id: next, origin: null, startAt: null });
      if (next !== null) setSelectedId(next);
    }
    load();
  };

  /** 移到回收站 / 移出素材庫 for one asset, following the delete rules. */
  const deleteOne = (asset: AssetRecord) => {
    if (isExternal(asset)) {
      setDialog({ kind: 'external', asset });
      return;
    }
    client.assets
      .trash(asset.id)
      .then(() => {
        afterRemoval([asset.id]);
        setToast({ message: t('assets.movedToTrash'), undo: [asset.id] });
      })
      .catch((err: unknown) => {
        const refs = inUseReferences(err);
        if (refs !== null) setDialog({ kind: 'referenced', asset, refs });
        else setToast({ message: assetErrorText(err), undo: null, tone: 'bad' });
      });
  };

  const undo = (ids: readonly string[]) => {
    setToast(null);
    void Promise.all(ids.map((id) => client.assets.restore(id)))
      .then(() => {
        if (ids.length === 1 && ids[0] !== undefined) setSelectedId(ids[0]);
        load();
      })
      .catch((err: unknown) => {
        setToast({ message: assetErrorText(err), undo: null, tone: 'bad' });
      });
  };

  // ⌘⌫ deletes the selection, esc clears the multi-selection, ⌘Z takes back the last delete.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog !== null || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      const typing =
        target !== null &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      // An esc that closed the lightbox or a menu is spent: the picks stay (QC-134).
      if (e.key === 'Escape' && picks.length > 0 && !e.defaultPrevented) {
        e.preventDefault();
        setPicks([]);
      } else if (!typing && e.metaKey && (e.key === 'Backspace' || e.key === 'Delete')) {
        if (scope === 'trash') return;
        e.preventDefault();
        if (picks.length > 0) setDialog({ kind: 'batch', ids: [...picks] });
        else if (selected !== null) deleteOne(selected);
      } else if (!typing && e.metaKey && e.key.toLowerCase() === 'z' && toast?.undo != null) {
        e.preventDefault();
        undo(toast.undo);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  });

  const togglePick = (id: string) => {
    setPicks((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };

  // QC-045: through the shared queue, so it never covers another notice.
  useToast(
    toast === null
      ? null
      : {
          message: toast.message,
          tone: toast.tone === 'bad' ? 'bad' : 'ok',
          closeLabel: t('assets.dismissNotice'),
          actions:
            toast.undo === null
              ? []
              : [
                  {
                    label: t('common.undo'),
                    shortcut: 'Meta+Z',
                    onClick: () => {
                      if (toast.undo !== null) undo(toast.undo);
                    },
                  },
                ],
          onClose: () => {
            setToast(null);
          },
        },
  );

  /** A card in 語意相近 or 找相似 (QC-143): the same behaviour as the grid's, its own line. */
  const extraTile = (
    asset: AssetRecord,
    variant: 'small' | 'reference' | undefined,
    foot: ReactNode,
  ) => (
    <AssetTile
      key={asset.id}
      asset={asset}
      variant={variant}
      foot={foot}
      selected={picks.length === 0 && asset.id === selectedId}
      picked={picks.includes(asset.id)}
      multi={picks.length > 0}
      onQuickLook={() => {
        openLightbox(asset.id);
      }}
      onSelect={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || picks.length > 0) togglePick(asset.id);
        else if (infoOpen) setSelectedId(asset.id);
        else openView(asset.id);
      }}
      onTogglePick={() => {
        togglePick(asset.id);
      }}
      onMenu={(e) => {
        onTileMenu(asset, e);
      }}
    />
  );

  const semanticSlot = (
    <SemanticSlot
      group={listing?.semantic ?? null}
      model={model}
      inviteClosed={inviteClosed}
      onLearn={() => {
        setConsent(true);
      }}
      onDismissInvite={() => {
        dismissInvite();
        setInviteClosed(true);
      }}
      tile={(item) =>
        extraTile(
          item.asset,
          'small',
          <span className="atile__sem">
            <Icon name="link" size={11} />
            <span>{t('assets.semanticTitle')}</span>
            <b className="num">{scorePercent(item.score)}%</b>
          </span>,
        )
      }
    />
  );

  return (
    <SearchHighlight query={appliedQuery}>
      <main
        className="page page--split"
        aria-label={t('assets.title')}
        onDragOver={(e) => {
          if ([...e.dataTransfer.types].includes('Files')) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragging(false);
        }}
        onDrop={onDrop}
      >
        <div className="page__main" inert={view !== null && viewed !== null}>
          <header
            className={picks.length > 0 ? 'page__header page__header--picking' : 'page__header'}
          >
            {picks.length > 0 ? (
              <>
                <h1 className="page__title batchbar__count">
                  {t('assets.picked', { count: picks.length })}
                </h1>
                <span className="batchbar__hint">
                  {t('assets.pickHint')} · <kbd>esc</kbd> {t('common.cancel')}
                </span>
              </>
            ) : (
              <>
                <h1 className="page__title">{t('assets.title')}</h1>
                <span className="page__count">
                  {listing === null ? '' : formatNumber(listing.total)}
                </span>
                {/* v2 (QC-161 M2-3): 匯入任務 left the sidebar, so it is entered from here. */}
                {isV2() && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--small v2-assets__imports"
                    aria-label={t('shellV2.openImports')}
                    onClick={onOpenImports}
                  >
                    <Icon name="imports" size={14} />
                    <span className="v2-assets__imports-label">{t('shellV2.openImports')}</span>
                  </button>
                )}
              </>
            )}
            {picks.length > 0 ? (
              // ←→ and the one tab stop are UI SDK's Toolbar (QC-124).
              <Toolbar className="batchbar" aria-label={t('assets.batchActions')}>
                <ToolbarButton
                  className="btn btn--ghost btn--small"
                  onClick={() => {
                    setDialog({ kind: 'tags', ids: [...picks] });
                  }}
                >
                  <Icon name="tag" size={14} />
                  {t('assets.addTags')}
                </ToolbarButton>
                <ToolbarButton
                  className="btn btn--ghost btn--small"
                  onClick={() => {
                    // Finder shows the picked files (at most 10, so it does not flood the screen).
                    for (const id of picks.slice(0, 10)) {
                      void window.creatorhub?.reveal({ kind: 'asset', id });
                    }
                  }}
                >
                  <Icon name="folder" size={14} />
                  {t('common.revealInFinder')}
                </ToolbarButton>
                <ToolbarButton
                  className="btn btn--ghost btn--danger btn--small"
                  onClick={() => {
                    setDialog({ kind: 'batch', ids: [...picks] });
                  }}
                >
                  <Icon name="trash" size={14} />
                  {t('assets.moveToTrash')}
                </ToolbarButton>
                <ToolbarButton
                  className="btn btn--ghost btn--small"
                  aria-keyshortcuts="Escape"
                  onClick={() => {
                    setPicks([]);
                  }}
                >
                  {t('assets.cancelPick')}
                </ToolbarButton>
              </Toolbar>
            ) : (
              <>
                {similar !== null ? (
                  // 找相似 (QC-143): the box shows what the results are similar to.
                  <div
                    className="search search--token"
                    role="group"
                    aria-label={t('assets.similarToken', { name: similarName })}
                  >
                    <Icon name="search" />
                    <span className="simtoken">
                      <AssetThumb asset={similar.ref} size={14} />
                      <span className="simtoken__text">
                        {t('assets.similarToken', { name: similarName })}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="search__clear"
                      aria-label={t('assets.similarExit')}
                      onClick={exitSimilar}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  </div>
                ) : (
                  <label className="search">
                    <Icon name="search" />
                    <span className="visually-hidden">{t('assets.searchAssets')}</span>
                    <input
                      ref={searchInput}
                      type="search"
                      placeholder={t('assets.searchPlaceholder')}
                      aria-keyshortcuts="Meta+F"
                      value={query}
                      onKeyDown={(e) => {
                        // Esc empties the box (the page's own Esc still clears the picks).
                        if (e.key === 'Escape' && !e.nativeEvent.isComposing && query !== '') {
                          e.preventDefault();
                          setQuery('');
                          setAppliedQuery('');
                        }
                      }}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        if (!(e.nativeEvent as InputEvent).isComposing) applySoon(e.target.value);
                      }}
                      onCompositionEnd={(e) => {
                        applySoon(e.currentTarget.value);
                      }}
                    />
                    {busy && <span className="spin search__busy" aria-hidden="true" />}
                  </label>
                )}
                <div className="seg" role="group" aria-label={t('assets.scopeGroup')}>
                  {SCOPES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={scope === s}
                      onClick={() => {
                        setScope(s);
                        setPicks([]);
                        setSelectedId(null);
                        setView(null);
                        setSimilar(null);
                      }}
                    >
                      {scopeLabel(s)}
                      {s === 'trash' && trashTotal > 0 && (
                        <span className="seg__n">{formatNumber(trashTotal)}</span>
                      )}
                    </button>
                  ))}
                </div>
                <button type="button" className="btn btn--primary" onClick={pick}>
                  <Icon name="upload" />
                  {t('assets.upload')}
                </button>
              </>
            )}
          </header>
          {/* The kind filter stays with the header (QC-122): it is this page's filter, like 篩選 in 作品庫. */}
          {scope !== 'trash' && (
            <div className="asset-toolbar">
              <div className="seg" role="group" aria-label={t('assets.kindGroup')}>
                {KIND_FILTERS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={kind === k}
                    onClick={() => {
                      setKind(k);
                    }}
                  >
                    {k === 'all' ? t('assets.all') : ASSET_KIND[k].label}
                  </button>
                ))}
              </div>
              {isV2() ? (
                // v2 (QC-161 M2-3): the filters and the index status wrap as one group,
                // so the status is never left alone on a line (DESIGN.md 自適應收合).
                <span className="asset-toolbar__rest">
                  <AssetFilterChips
                    filters={filters}
                    facets={listing?.facets ?? null}
                    disabled={false}
                    onChange={setFilters}
                    onUnreferenced={() => {
                      setScope('unreferenced');
                    }}
                  />
                  <span className="asset-toolbar__grow" />
                  <IndexStatus client={client} status={index} owner />
                </span>
              ) : (
                <>
                  <AssetFilterChips
                    filters={filters}
                    facets={listing?.facets ?? null}
                    disabled={false}
                    onChange={setFilters}
                    onUnreferenced={() => {
                      setScope('unreferenced');
                    }}
                  />
                  <span className="asset-toolbar__grow" />
                  <IndexStatus client={client} status={index} owner />
                </>
              )}
            </div>
          )}

          <PageScroll>
            {project !== null && scope !== 'trash' && (
              <div className="proj-filter" role="status">
                <span className="fchip proj-filter__chip" aria-pressed="true">
                  <span
                    className="proj-filter__dot"
                    style={{ background: projectColor(project.color) }}
                  />
                  {t('projects.usedIn', { name: project.name })}
                  <button
                    type="button"
                    className="proj-filter__clear"
                    aria-label={t('projects.clearFilter')}
                    onClick={onClearProject}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </span>
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => {
                    onBackToProject?.(project.id);
                  }}
                >
                  <Icon name="back" size={14} />
                  {t('projects.backTo', { name: project.name })}
                </button>
              </div>
            )}

            {queuedNote !== null && (
              <div className="notice" role="status">
                <Icon name="check" />
                <span>{queuedNote}</span>
                <button type="button" className="btn btn--ghost btn--small" onClick={onOpenImports}>
                  {t('assets.viewImports')}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--icon btn--small"
                  aria-label={t('assets.dismissNotice')}
                  onClick={() => {
                    setQueuedNote(null);
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
            )}

            {scope === 'trash' ? (
              <TrashView
                client={client}
                listing={listing}
                failed={failed}
                home={home}
                mounts={mounts}
                userHome={userHome}
                onReload={load}
                onPurge={(asset) => {
                  setDialog({ kind: 'purge', asset });
                }}
                onEmpty={() => {
                  setDialog({ kind: 'empty', count: listing?.total ?? 0 });
                }}
                onOpen={openView}
              />
            ) : (
              <section
                className="page__body"
                aria-label={t('assets.grid')}
                aria-busy={listing === null && !failed}
              >
                {similar !== null ? (
                  <SimilarResults
                    similar={similar}
                    query={appliedQuery.trim()}
                    model={model}
                    onBack={exitSimilar}
                    onRetry={() => {
                      enterSimilar(similar.ref);
                    }}
                    tile={(asset, score) =>
                      extraTile(
                        asset,
                        score === null ? 'reference' : undefined,
                        <span className="atile__sem">
                          <Icon name="link" size={11} />
                          {score === null ? (
                            <span>{t('assets.similarRef')}</span>
                          ) : (
                            <span className="num">
                              {t('assets.similarScore', { n: scorePercent(score) })}
                            </span>
                          )}
                        </span>,
                      )
                    }
                  />
                ) : failed ? (
                  <div className="state-card" role="alert">
                    <Icon name="offline" size={28} />
                    <span className="state-card__title">{t('assets.loadFailed')}</span>
                    <button type="button" className="btn btn--primary" onClick={load}>
                      {t('common.retry')}
                    </button>
                  </div>
                ) : listing === null ? (
                  <div className="asset-grid" aria-label={t('assets.loading')}>
                    {Array.from({ length: 12 }, (_, i) => (
                      <div key={i} className="atile atile--skeleton" aria-hidden="true">
                        <span className="skel atile__thumb" />
                        <span className="skel skel--line" style={{ width: '70%' }} />
                      </div>
                    ))}
                  </div>
                ) : items.length === 0 && searching && semanticItems.length === 0 ? (
                  <>
                    <div className="state-card" role="status">
                      <Icon name="search" size={28} />
                      <span className="state-card__title">
                        {t('assets.searchNone', { query: appliedQuery.trim() })}
                      </span>
                      <span className="muted">{t('assets.searchNoneHint')}</span>
                      <div className="state-card__actions">
                        {kind !== 'all' ||
                        activeFilters(filters) > 0 ||
                        scope === 'unreferenced' ? (
                          <button
                            type="button"
                            className="btn"
                            onClick={() => {
                              setKind('all');
                              setFilters(NO_FILTERS);
                              setScope('active');
                            }}
                          >
                            {t('assets.clearFiltersCount', {
                              count:
                                activeFilters(filters) +
                                (kind !== 'all' ? 1 : 0) +
                                (scope === 'unreferenced' ? 1 : 0),
                            })}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="btn"
                          onClick={() => {
                            // The same words, among the assets in 回收站.
                            setScope('trash');
                            setPicks([]);
                            setSelectedId(null);
                          }}
                        >
                          {t('assets.searchTrash')}
                        </button>
                      </div>
                    </div>
                    {semanticSlot}
                  </>
                ) : items.length === 0 && !searching ? (
                  filtering ? (
                    <div className="state-card">
                      <Icon name="search" size={28} />
                      <span className="state-card__title">
                        {scope === 'unreferenced'
                          ? t('assets.emptyUnreferenced')
                          : t('assets.emptyFiltered')}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setKind('all');
                          setFilters(NO_FILTERS);
                          setQuery('');
                          setAppliedQuery('');
                          setScope('active');
                        }}
                      >
                        {t('assets.clearFilters')}
                      </button>
                    </div>
                  ) : (
                    <div className="state-card state-card--dashed">
                      <Icon name="assets" size={32} />
                      <span className="state-card__title">{t('assets.emptyTitle')}</span>
                      <span className="muted">{t('assets.emptyHint')}</span>
                      <div className="state-card__actions">
                        <button type="button" className="btn btn--primary" onClick={pick}>
                          {t('assets.upload')}
                        </button>
                        <button type="button" className="btn" onClick={onOpenSettings}>
                          {t('assets.linkFolder')}
                        </button>
                      </div>
                    </div>
                  )
                ) : searching ? (
                  <>
                    <SearchResults
                      items={items}
                      total={listing.total}
                      index={listing.index ?? index}
                      showAll={showAll}
                      sort={filters.sort}
                      onSort={(sort) => {
                        setFilters((f) => ({ ...f, sort }));
                      }}
                      onShowAll={() => {
                        setShowAll(true);
                      }}
                      onLoadMore={
                        listing.total > items.length && limit.current < 200
                          ? () => {
                              limit.current = 200;
                              load();
                            }
                          : null
                      }
                      tile={(a) => (
                        <AssetTile
                          key={a.id}
                          asset={a}
                          selected={picks.length === 0 && a.id === selectedId}
                          picked={picks.includes(a.id)}
                          multi={picks.length > 0}
                          onQuickLook={() => {
                            openLightbox(a.id);
                          }}
                          onSelect={(e) => {
                            if (e.metaKey || e.ctrlKey || e.shiftKey || picks.length > 0) {
                              togglePick(a.id);
                            } else if (infoOpen) {
                              // With 素材資訊 open, a click shows that asset's information.
                              setSelectedId(a.id);
                            } else {
                              openView(a.id);
                            }
                          }}
                          onTogglePick={() => {
                            togglePick(a.id);
                          }}
                          onMenu={(e) => {
                            onTileMenu(a, e);
                          }}
                        />
                      )}
                    />
                    {semanticSlot}
                  </>
                ) : (
                  <>
                    {groupAssets(items, mounts).map((g) => {
                      const offline = g.mount !== null && g.mount.status !== 'active';
                      const headId = `asset-group-${g.key}`;
                      return (
                        <section key={g.key} className="asset-section" aria-labelledby={headId}>
                          <div className="asset-section__head">
                            <Icon name={g.mount === null ? 'library' : 'folder'} />
                            <h2 id={headId} className="asset-section__title">
                              {g.mount === null
                                ? t('assets.managed')
                                : t('assets.groupExternal', { name: g.mount.name })}
                            </h2>
                            <span className="mono faint">
                              {g.mount === null
                                ? home === null
                                  ? ''
                                  : `${home}/library`
                                : tildePath(g.mount.root_path, userHome)}
                            </span>
                            <span className="asset-section__chip">
                              {g.mount === null ? (
                                <Chip>{t('assets.chipRestorable')}</Chip>
                              ) : offline ? (
                                <Chip tone="bad">{t('assets.chipMissingFolder')}</Chip>
                              ) : (
                                <Chip tone="warn">{t('assets.chipOriginalStays')}</Chip>
                              )}
                            </span>
                          </div>
                          <div
                            className={offline ? 'asset-grid asset-grid--offline' : 'asset-grid'}
                          >
                            {g.items.map((a) => (
                              <AssetTile
                                key={a.id}
                                asset={a}
                                selected={picks.length === 0 && a.id === selectedId}
                                picked={picks.includes(a.id)}
                                multi={picks.length > 0}
                                onQuickLook={() => {
                                  openLightbox(a.id);
                                }}
                                onSelect={(e) => {
                                  // ⌘-click picks (no view); a plain click shows the asset large.
                                  if (e.metaKey || e.ctrlKey || e.shiftKey || picks.length > 0) {
                                    togglePick(a.id);
                                  } else if (infoOpen) {
                                    setSelectedId(a.id);
                                  } else {
                                    openView(a.id);
                                  }
                                }}
                                onTogglePick={() => {
                                  togglePick(a.id);
                                }}
                                onMenu={(e) => {
                                  onTileMenu(a, e);
                                }}
                              />
                            ))}
                          </div>
                        </section>
                      );
                    })}
                    {listing.total > items.length && (
                      <div className="asset-more">
                        <span className="faint">
                          {t('assets.showing', { shown: items.length, total: listing.total })}
                        </span>
                        {limit.current < 200 && (
                          <button
                            type="button"
                            className="btn"
                            onClick={() => {
                              limit.current = 200;
                              load();
                            }}
                          >
                            {t('assets.loadMore')}
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </section>
            )}
          </PageScroll>
        </div>

        {infoOpen && view === null && scope !== 'trash' && (
          <InfoAside
            client={client}
            asset={ordered.find((a) => a.id === selectedId) ?? null}
            home={home}
            mounts={mounts}
            userHome={userHome}
            onOpenWork={onOpenWork}
            onSaved={(saved) => {
              setListing((l) =>
                l === null
                  ? l
                  : {
                      ...l,
                      items: l.items.map((a) =>
                        a.id === saved.id ? { ...saved, matches: a.matches } : a,
                      ),
                    },
              );
            }}
            onClose={() => {
              setInfoOpen(false);
            }}
          />
        )}

        {tileMenu !== null && (
          <ContextMenu
            anchor={tileMenu.anchor}
            label={t('assets.assetMenu', { name: displayName(tileMenu.asset) })}
            items={tileMenuItems(tileMenu.asset)}
            onClose={() => {
              setTileMenu(null);
            }}
          />
        )}
        {consent && model.status !== null && (
          <ModelConsent
            status={model.status}
            onCancel={() => {
              setConsent(false);
            }}
            onDownload={() => {
              setConsent(false);
              model.download();
            }}
          />
        )}

        {view !== null && viewed !== null && (
          <AssetViewer
            onFindSimilar={scope === 'trash' ? undefined : findSimilar}
            client={client}
            mode={scope === 'trash' ? 'trash' : 'active'}
            assets={viewList}
            index={viewIndex}
            origin={view.origin}
            startAt={view.startAt}
            home={home}
            mounts={mounts}
            userHome={userHome}
            onIndex={(i) => {
              const next = viewList[i];
              if (next === undefined) return;
              setSelectedId(next.id);
              setView({ id: next.id, origin: null, startAt: null });
            }}
            onBack={closeView}
            onOpenWork={onOpenWork}
            onSaved={(saved) => {
              setListing((l) =>
                l === null
                  ? l
                  : { ...l, items: l.items.map((a) => (a.id === saved.id ? saved : a)) },
              );
            }}
            onDelete={deleteOne}
            onRestore={(asset) => {
              client.assets
                .restore(asset.id)
                .then(() => {
                  afterRemoval([asset.id]);
                })
                .catch((err: unknown) => {
                  setToast({ message: assetErrorText(err), undo: null, tone: 'bad' });
                });
            }}
            onPurge={(asset) => {
              setDialog({ kind: 'purge', asset });
            }}
            onFullPreview={(asset, from) => {
              openLightbox(asset.id, from);
            }}
          />
        )}

        {lightbox !== null &&
          (() => {
            const list = view !== null ? viewList : ordered;
            const at = list.findIndex((a) => a.id === lightbox.id);
            if (at < 0) return null;
            return (
              <Lightbox
                items={list.map(toLightboxItem)}
                index={at}
                origin={lightbox.origin}
                onIndex={(i) => {
                  const next = list[i];
                  if (next === undefined) return;
                  setSelectedId(next.id);
                  setLightbox({ id: next.id, origin: null });
                  // The view behind follows, so closing lands on the same asset.
                  if (view !== null) setView({ id: next.id, origin: null, startAt: null });
                }}
                onClose={() => {
                  setLightbox(null);
                  if (view === null) {
                    returnFocusTo.current = lightbox.id;
                  } else {
                    document.querySelector<HTMLElement>('.aview')?.focus({ preventScroll: true });
                  }
                }}
                content={(item) => {
                  const asset = list.find((a) => a.id === item.id);
                  return asset?.kind === 'markdown' ? (
                    <TextContent asset={asset} raw={false} />
                  ) : null;
                }}
                extra={(item) => (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      void window.creatorhub?.reveal({ kind: 'asset', id: item.id });
                    }}
                  >
                    {t('common.revealInFinder')}
                  </button>
                )}
              />
            );
          })()}

        {dialog !== null && (
          <AssetDialogs
            client={client}
            dialog={dialog}
            items={items}
            home={home}
            mounts={mounts}
            userHome={userHome}
            onOpenWork={onOpenWork}
            onClose={() => {
              setDialog(null);
            }}
            onDone={(ids, t) => {
              setDialog(null);
              afterRemoval(ids);
              if (t !== null) setToast(t);
            }}
          />
        )}

        {dragging && (
          <div className="dropzone" aria-hidden="true">
            <Icon name="upload" size={28} />
            <span>{t('assets.dropToUpload')}</span>
          </div>
        )}
      </main>
    </SearchHighlight>
  );
}

/** Where an asset's file lives, as the user knows it. */
function assetLocation(
  asset: AssetRecord,
  home: string | null,
  mounts: ReadonlyMap<string, Mount>,
  userHome: string | null,
): string {
  if (!isExternal(asset)) return home === null ? asset.path : `${home}/${asset.path}`;
  const mount = mounts.get(asset.mount_id ?? '') ?? null;
  return mount === null ? asset.path : `${tildePath(mount.root_path, userHome)}/${asset.path}`;
}

function toLightboxItem(asset: AssetRecord): LightboxItem {
  const kind =
    asset.kind === 'image' || asset.kind === 'video' || asset.kind === 'audio'
      ? asset.kind
      : 'other';
  return {
    id: asset.id,
    kind,
    name: displayName(asset),
    width: asset.width,
    height: asset.height,
    thumbSrc:
      asset.kind === 'image' && asset.thumbnail_status !== 'failed' ? thumbnailUrl(asset.id) : null,
    src: kind === 'other' ? null : assetMediaUrl(asset.id),
    info: formatDimensions(asset.width, asset.height),
    icon: ASSET_KIND[asset.kind].icon,
  };
}

function AssetTile({
  asset,
  selected,
  picked,
  multi,
  onSelect,
  onTogglePick,
  onQuickLook,
  onMenu,
  foot,
  variant,
}: {
  asset: AssetListItem;
  selected: boolean;
  picked: boolean;
  multi: boolean;
  onSelect: (e: MouseEvent) => void;
  onTogglePick: () => void;
  /** Space: the full-window preview (QC-077, unchanged by the gallery view). */
  onQuickLook: () => void;
  /** Right-click (QC-143: 打開, 找相似, 素材資訊). */
  onMenu?: (e: MouseEvent) => void;
  /** QC-143: a line in place of the match reasons (相似度, 語意相近). */
  foot?: ReactNode;
  /** `small`: a 語意相近 tile (picture and its line); `reference`: 找相似's reference, framed. */
  variant?: 'small' | 'reference';
}) {
  const name = displayName(asset);
  return (
    <div
      className={`atile-wrap${multi ? ' atile-wrap--multi' : ''}${picked ? ' atile-wrap--picked' : ''}${variant === undefined ? '' : ` atile-wrap--${variant}`}`}
      onContextMenu={onMenu}
    >
      {cutTipIf(
        isV2() && variant !== 'small',
        [{ selector: '.atile__name', text: name }],
        <button
          type="button"
          className="atile"
          data-asset-id={asset.id}
          aria-pressed={selected}
          aria-label={t('assets.tileLabel', { name, kind: ASSET_KIND[asset.kind].label })}
          onClick={(e) => {
            onSelect(e);
          }}
          onKeyDown={(e) => {
            // Space opens the large preview (Quick Look); the button's own click is held back.
            if (e.key === ' ' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onQuickLook();
            }
          }}
          onKeyUp={(e) => {
            if (e.key === ' ') e.preventDefault();
          }}
        >
          <span className="atile__thumb">
            <AssetThumb asset={asset} size={28} />
            {asset.duration !== null && (asset.kind === 'video' || asset.kind === 'audio') && (
              <span className="atile__dur">{formatDuration(asset.duration)}</span>
            )}
            {asset.ai_source != null && (
              <span className="atile__ai" title={t('assets.aiGenerated')}>
                <Icon name="spark" size={10} />
                {t('assets.aiBadge')}
              </span>
            )}
          </span>
          {variant !== 'small' && (
            <span className="atile__name">
              <Highlight text={name} />
            </span>
          )}
          {foot !== undefined
            ? foot
            : asset.matches !== undefined &&
              asset.matches.length > 0 && (
                <MatchLine matches={asset.matches} ai={asset.ai_source ?? null} />
              )}
        </button>,
      )}
      <input
        type="checkbox"
        className="atile__check"
        aria-label={t('assets.selectAsset', { name })}
        checked={picked}
        onChange={onTogglePick}
      />
    </div>
  );
}

/**
 * Why a search found the asset (QC-142): the field's icon and name and the
 * passage around the hit, the hit marked; more reasons show as +n (all of
 * them in the tooltip). One line, so the grid keeps its rows.
 */
function MatchLine({
  matches,
  ai,
}: {
  matches: NonNullable<AssetListItem['matches']>;
  ai: AssetRecord['ai_source'];
}) {
  const [first, ...rest] = matches;
  if (first === undefined) return null;
  const field = MATCH_FIELD[first.field];
  // `ai_meta` is the index's own wording; the card says 模型 · 用途 · 平台 from the source.
  const aiText = ai == null ? null : aiMetaText(ai);
  const said = (m: (typeof matches)[number]) =>
    m.field === 'ai_meta' && aiText !== null ? aiText : m.snippet;
  const all = matches.map((m) => `${t(MATCH_FIELD[m.field].label)}：${said(m)}`).join('\n');
  return (
    <span className="atile__match" title={all}>
      <Icon name={field.icon} size={11} />
      <span className="atile__match-text">
        {t(field.label)}：
        {first.field === 'ai_meta' && aiText !== null ? (
          <Highlight text={aiText} />
        ) : (
          snippetParts(first).map((p, i) =>
            p.hit ? (
              <mark key={i} className="hit">
                {p.text}
              </mark>
            ) : (
              <span key={i}>{p.text}</span>
            ),
          )
        )}
      </span>
      {rest.length > 0 && <span className="atile__match-more">+{rest.length}</span>}
    </span>
  );
}

/** An AI image's model, purpose and platform as people read them (「gpt-image-2 · 封面 · 小紅書」). */
function aiMetaText(ai: NonNullable<AssetRecord['ai_source']>): string {
  return [
    ai.model,
    ai.purpose === 'cover' ? t('assets.aiPurposeCover') : t('assets.aiPurposeImage'),
    ai.platform === null ? null : t(PLATFORM_SHORT_KEY[ai.platform]),
  ]
    .filter((x): x is string => x !== null && x !== '')
    .join(' · ');
}

/**
 * 符合 (QC-142, PT-20261129-005): the search's results best first, two rows
 * then 顯示全部, with the fields they matched in and the sort. A note says
 * when assets are still waiting for the index (those match by name only).
 * The second group, 語意相近, comes with QC-143.
 */
function SearchResults({
  items,
  total,
  index,
  showAll,
  sort,
  onSort,
  onShowAll,
  onLoadMore,
  tile,
}: {
  items: readonly AssetListItem[];
  total: number;
  index: AssetSearchIndexStatus | null;
  showAll: boolean;
  sort: SearchFilters['sort'];
  onSort: (sort: SearchFilters['sort']) => void;
  onShowAll: () => void;
  onLoadMore: (() => void) | null;
  tile: (asset: AssetListItem) => ReactNode;
}) {
  const [sortOpen, setSortOpen] = useState(false);
  const fields = matchedFields(items).slice(0, 5);
  const shown = showAll ? items : items.slice(0, FIRST_ROWS);
  const pending = index === null ? 0 : waiting(index);
  return (
    <>
      {pending > 0 && (
        <div className="notice notice--info asearch__pending" role="status">
          <Icon name="info" />
          <span>{t('assets.searchPending', { count: formatNumber(pending) })}</span>
        </div>
      )}
      <section className="asearch" aria-labelledby="asearch-head">
        <div className="asearch__head">
          <h2 id="asearch-head" className="asearch__title">
            {t('assets.searchMatched')}
          </h2>
          <span className="faint">
            {items.length === 0
              ? t('assets.matchedNone')
              : t('assets.searchCount', { count: formatNumber(total) })}
            {fields.length > 0 &&
              ` · ${fields.map((f) => t(MATCH_FIELD[f].label)).join(t('assets.listSep'))}`}
          </span>
          <span className="asearch__grow" />
          {/* Keys, focus and dismissal are UI SDK's Menu (QC-124). */}
          {items.length > 0 && (
            <Menu open={sortOpen} modal={false} onOpenChange={setSortOpen}>
              <MenuTrigger className="asearch__sort">
                {sort === 'relevance' ? t('assets.sortRelevance') : t('assets.sortNewest')}
                <Icon name="chevronDown" size={12} />
              </MenuTrigger>
              {sortOpen && (
                <MenuContent
                  className="pop fmenu__pop"
                  aria-label={t('assets.sort')}
                  side="bottom"
                  align="end"
                  sideOffset={6}
                >
                  <MenuRadioGroup
                    value={sort}
                    onValueChange={(value) => {
                      onSort(value === 'newest' ? 'newest' : 'relevance');
                      setSortOpen(false);
                    }}
                  >
                    <MenuRadioItem
                      value="relevance"
                      label={t('assets.sortRelevance')}
                      className="fmenu__opt"
                    >
                      <span className="fmenu__radio" aria-hidden="true" />
                      {t('assets.sortRelevance')}
                    </MenuRadioItem>
                    <MenuRadioItem
                      value="newest"
                      label={t('assets.sortNewest')}
                      className="fmenu__opt"
                    >
                      <span className="fmenu__radio" aria-hidden="true" />
                      {t('assets.sortNewest')}
                    </MenuRadioItem>
                  </MenuRadioGroup>
                </MenuContent>
              )}
            </Menu>
          )}
          {!showAll && items.length > FIRST_ROWS && (
            <button type="button" className="link-btn" onClick={onShowAll}>
              {t('assets.showAll', { count: formatNumber(total) })}
            </button>
          )}
        </div>
        {items.length > 0 && <div className="asset-grid">{shown.map((a) => tile(a))}</div>}
        {showAll && onLoadMore !== null && (
          <div className="asset-more">
            <span className="faint">{t('assets.showing', { shown: items.length, total })}</span>
            <button type="button" className="btn" onClick={onLoadMore}>
              {t('assets.loadMore')}
            </button>
          </div>
        )}
      </section>
    </>
  );
}

/**
 * 語意相近 (QC-143) under 符合: one row of small tiles with their similarity,
 * then 顯示全部. Without the model this is where it is offered (closable), or
 * where its download and any failure show.
 */
function SemanticSlot({
  group,
  model,
  inviteClosed,
  onLearn,
  onDismissInvite,
  tile,
}: {
  group: AssetSemanticGroup | null;
  model: SemanticModel;
  inviteClosed: boolean;
  onLearn: () => void;
  onDismissInvite: () => void;
  tile: (item: AssetSemanticItem) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  if (group === null) return null;
  if (group.items.length === 0) {
    if (group.status === 'indexing') {
      return <p className="faint asem__note">{t('assets.semanticIndexing')}</p>;
    }
    if (group.status !== 'unavailable' || model.status === null) return null;
    switch (model.phase) {
      case 'unsupported':
        return <p className="faint asem__note">{t('assets.semanticUnsupported')}</p>;
      case 'absent':
        return inviteClosed ? null : (
          <ModelInvite status={model.status} onLearn={onLearn} onDismiss={onDismissInvite} />
        );
      case 'downloading':
      case 'paused':
      case 'verifying':
        return <ModelProgress model={model} />;
      case 'failed':
        return <ModelFailed model={model} />;
      default:
        return null;
    }
  }
  const shown = all ? group.items : group.items.slice(0, SEMANTIC_FIRST);
  return (
    <section className="asearch asem" aria-labelledby="asem-head">
      <div className="asearch__head">
        <h2 id="asem-head" className="asearch__title">
          {t('assets.semanticTitle')}
        </h2>
        <span className="faint">
          {t('assets.semanticCount', { count: formatNumber(group.items.length) })}
          {group.status === 'indexing' && ` · ${t('assets.semanticIndexing')}`}
        </span>
        <span className="asearch__grow" />
        {group.items.length > SEMANTIC_FIRST && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setAll((v) => !v);
            }}
          >
            {all
              ? t('assets.semanticLess')
              : t('assets.semanticShowAll', { count: formatNumber(group.items.length) })}
          </button>
        )}
      </div>
      <div className="asset-grid asset-grid--small">{shown.map((item) => tile(item))}</div>
    </section>
  );
}

/**
 * 找相似 (QC-143): 「回到原本的結果」, the reference framed in the first
 * place, then the closest pictures. The similarity orders them; it is not a grade.
 */
function SimilarResults({
  similar,
  query,
  model,
  onBack,
  onRetry,
  tile,
}: {
  similar: SimilarState;
  query: string;
  model: SemanticModel;
  onBack: () => void;
  onRetry: () => void;
  /** `score` null: the reference. */
  tile: (asset: AssetRecord, score: number | null) => ReactNode;
}) {
  const { items, status } = similar;
  return (
    <section className="asearch asim" aria-labelledby="asim-head">
      <h2 id="asim-head" className="visually-hidden">
        {t('assets.similarToken', { name: displayName(similar.ref) })}
      </h2>
      <div className="asearch__head">
        <button type="button" className="link-btn asim__back" onClick={onBack}>
          <Icon name="chevronLeft" size={12} />
          {query === '' ? t('assets.similarBackAll') : t('assets.similarBack', { query })}
        </button>
        <span className="faint">{t('assets.similarSort')}</span>
      </div>
      {similar.failed ? (
        <div className="state-card" role="alert">
          <Icon name="alert" size={24} />
          <span className="state-card__title">{t('assets.similarFailed')}</span>
          <button type="button" className="btn" onClick={onRetry}>
            {t('common.retry')}
          </button>
        </div>
      ) : items === null ? (
        <div className="asset-grid" aria-busy="true">
          {tile(similar.ref, null)}
        </div>
      ) : (
        <>
          <div className="asset-grid">
            {tile(similar.ref, null)}
            {items.map((item) => tile(item.asset, item.score))}
          </div>
          {items.length === 0 && (
            <div className="asim__empty" role="status">
              {status === 'unavailable' ? (
                model.phase === 'downloading' ||
                model.phase === 'paused' ||
                model.phase === 'verifying' ? (
                  <ModelProgress model={model} />
                ) : (
                  <span className="muted">{t('assets.similarUnavailable')}</span>
                )
              ) : (
                <span className="muted">
                  {status === 'indexing' ? t('assets.similarIndexing') : t('assets.similarNone')}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** 素材資訊 beside the grid (QC-142): the same card as the gallery view's, for the selected asset. */
function InfoAside({
  client,
  asset,
  home,
  mounts,
  userHome,
  onOpenWork,
  onSaved,
  onClose,
}: {
  client: CreatorHubClient;
  asset: AssetRecord | null;
  home: string | null;
  mounts: ReadonlyMap<string, Mount>;
  userHome: string | null;
  onOpenWork: (workId: string) => void;
  onSaved: (asset: AssetRecord) => void;
  onClose: () => void;
}) {
  const refs = useAssetRefs(client, asset?.id ?? null);
  // Esc closes it, unless a field or menu inside used it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        target.closest('input, textarea, [role="menu"]') !== null
      )
        return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <aside className="asset-aside" aria-label={t('assets.infoPanel')}>
      {asset === null ? (
        <div className="asset-aside__empty">
          <span className="muted">{t('assets.infoPick')}</span>
          <button
            type="button"
            className="btn btn--ghost btn--icon btn--small"
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      ) : (
        <InfoCard
          key={asset.id}
          client={client}
          asset={asset}
          refs={refs}
          home={home}
          mount={
            asset.mount_id === null || asset.mount_id === undefined
              ? null
              : (mounts.get(asset.mount_id) ?? null)
          }
          userHome={userHome}
          onOpenWork={onOpenWork}
          onSaved={onSaved}
          onClose={onClose}
        />
      )}
    </aside>
  );
}

function TrashView({
  client,
  listing,
  failed,
  home,
  mounts,
  userHome,
  onReload,
  onPurge,
  onEmpty,
  onOpen,
}: {
  client: CreatorHubClient;
  listing: Listing | null;
  failed: boolean;
  home: string | null;
  mounts: ReadonlyMap<string, Mount>;
  userHome: string | null;
  onReload: () => void;
  onPurge: (asset: AssetRecord) => void;
  onEmpty: () => void;
  /** A click on the picture or name shows it in the gallery view (還原 and 永久刪除 there too). */
  onOpen: (id: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const items = listing?.items ?? [];
  return (
    <section
      className="page__body trash"
      aria-label={t('assets.scopeTrash')}
      aria-busy={listing === null && !failed}
    >
      <div className="trash__head">
        <Icon name="history" size={16} />
        <span className="muted">{t('assets.trashHint')}</span>
        <button
          type="button"
          className="btn btn--ghost btn--danger btn--small trash__empty"
          disabled={items.length === 0}
          onClick={onEmpty}
        >
          {t('assets.emptyTrash')}
        </button>
      </div>
      {failed ? (
        <div className="state-card" role="alert">
          <Icon name="offline" size={28} />
          <span className="state-card__title">{t('assets.trashLoadFailed')}</span>
          <button type="button" className="btn btn--primary" onClick={onReload}>
            {t('common.retry')}
          </button>
        </div>
      ) : listing === null ? (
        <div className="card" aria-busy="true">
          <div className="ln">
            <span className="skel skel--line" style={{ width: '60%' }} />
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="state-card">
          <Icon name="trash" size={28} />
          <span className="state-card__title">{t('assets.trashEmpty')}</span>
        </div>
      ) : (
        <ul className="card trash__list" aria-label={t('assets.trashList')}>
          {items.map((a) => {
            const left = daysLeft(a.purge_at);
            return (
              <li key={a.id} className="trash__row" data-asset-id={a.id}>
                <span className="trash__thumb">
                  <AssetThumb asset={a} size={20} />
                </span>
                <div className="trash__main">
                  <button
                    type="button"
                    className="trash__name trash__open"
                    data-asset-id={a.id}
                    onClick={() => {
                      onOpen(a.id);
                    }}
                  >
                    {displayName(a)}
                  </button>
                  <span className="mono faint trash__from">
                    {assetLocation(a, home, mounts, userHome)}
                  </span>
                  {rowError?.id === a.id && (
                    <span className="ln__err" role="alert">
                      {rowError.message}
                    </span>
                  )}
                </div>
                <span className="faint trash__when">
                  {a.deleted_at == null
                    ? ''
                    : t('assets.deletedWhen', { when: formatStamp(a.deleted_at) })}
                </span>
                {a.removal === 'trashed' && left !== null ? (
                  <Chip tone={left <= 7 ? 'warn' : 'neutral'}>
                    {t('assets.daysLeft', { count: left })}
                  </Chip>
                ) : (
                  <Chip tone="warn">
                    {a.removal === 'original_trashed'
                      ? t('assets.originalInTrash')
                      : t('assets.removedChip')}
                  </Chip>
                )}
                <div className="trash__actions">
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={busy === a.id}
                    onClick={() => {
                      setBusy(a.id);
                      setRowError(null);
                      client.assets
                        .restore(a.id)
                        .then(() => {
                          setBusy(null);
                          onReload();
                        })
                        .catch((err: unknown) => {
                          setBusy(null);
                          setRowError({ id: a.id, message: assetErrorText(err) });
                        });
                    }}
                  >
                    <Icon name="undo" size={14} />
                    {t('common.restore')}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--danger btn--small"
                    onClick={() => {
                      onPurge(a);
                    }}
                  >
                    {t('assets.purge')}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function WorkList({
  refs,
  onOpenWork,
}: {
  refs: readonly { work_id: string; title: string }[];
  onOpenWork: (workId: string) => void;
}) {
  return (
    <ul className="refs">
      {refs.map((r) => (
        <li key={r.work_id}>
          <button
            type="button"
            className="ref"
            onClick={() => {
              onOpenWork(r.work_id);
            }}
          >
            <Icon name="library" size={14} />
            <span className="ref__title">{r.title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The confirmations of the approved board, each with a specific verb and 取消 focused first. */
function AssetDialogs({
  client,
  dialog,
  items,
  home,
  mounts,
  userHome,
  onOpenWork,
  onClose,
  onDone,
}: {
  client: CreatorHubClient;
  dialog: DeleteDialog;
  items: readonly AssetRecord[];
  home: string | null;
  mounts: ReadonlyMap<string, Mount>;
  userHome: string | null;
  onOpenWork: (workId: string) => void;
  onClose: () => void;
  onDone: (removedIds: string[], toast: Toast | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moveOriginal, setMoveOriginal] = useState(false);
  const [tagText, setTagText] = useState('');
  const [batchRefs, setBatchRefs] = useState<{ count: number; impact: DeleteImpact } | null>(null);

  const run = (p: Promise<unknown>, then: () => void) => {
    setBusy(true);
    setError(null);
    p.then(() => {
      setBusy(false);
      then();
    }).catch((err: unknown) => {
      setBusy(false);
      setError(assetErrorText(err));
    });
  };

  const cancel = (
    <button
      type="button"
      className="btn btn--ghost dialog__primary"
      data-autofocus
      onClick={onClose}
    >
      {t('common.cancel')}
    </button>
  );
  const errorLine =
    error === null ? null : (
      <p className="ln__err" role="alert">
        {error}
      </p>
    );

  if (dialog.kind === 'referenced') {
    const works = referencingTitles(dialog.refs);
    const impact = deleteImpact([dialog.refs]);
    return (
      <Dialog
        title={t('assets.confirmTrashTitle')}
        onClose={onClose}
        footer={
          <>
            {cancel}
            <button
              type="button"
              className="btn btn--danger-solid"
              disabled={busy}
              onClick={() => {
                run(client.assets.trash(dialog.asset.id, { confirm: true }), () => {
                  onDone([dialog.asset.id], {
                    message: deletedToast(impact),
                    undo: [dialog.asset.id],
                  });
                });
              }}
            >
              {t('assets.moveToTrash')}
            </button>
          </>
        }
      >
        <div className="form">
          <p>
            {t('assets.referencedBy', {
              name: displayName(dialog.asset),
              count: works.length,
              impact: deleteImpactText(impact),
            })}
          </p>
          {impact.breaking.length > 0 && impact.safe.length > 0 ? (
            <>
              <span className="dialog__group dialog__group--bad">{t('assets.groupBreaking')}</span>
              <WorkList refs={impact.breaking} onOpenWork={onOpenWork} />
              <span className="dialog__group">{t('assets.groupSafe')}</span>
              <WorkList refs={impact.safe} onOpenWork={onOpenWork} />
            </>
          ) : (
            <WorkList refs={works} onOpenWork={onOpenWork} />
          )}
          {errorLine}
        </div>
      </Dialog>
    );
  }

  if (dialog.kind === 'external') {
    return (
      <Dialog
        title={t('assets.externalTitle')}
        onClose={onClose}
        footer={
          <>
            {cancel}
            <button
              type="button"
              className={moveOriginal ? 'btn btn--danger-solid' : 'btn btn--primary'}
              disabled={busy}
              onClick={() => {
                run(
                  client.assets.trash(dialog.asset.id, {
                    confirm: true,
                    move_original_to_trash: moveOriginal,
                  }),
                  () => {
                    onDone([dialog.asset.id], {
                      message: moveOriginal
                        ? t('assets.externalTrashed')
                        : t('assets.externalKept'),
                      undo: null,
                    });
                  },
                );
              }}
            >
              {moveOriginal ? t('assets.moveToSystemTrash') : t('assets.removeOnly')}
            </button>
          </>
        }
      >
        <div className="form">
          <p className="mono faint dialog__path">
            {assetLocation(dialog.asset, home, mounts, userHome)}
          </p>
          <fieldset className="optcards">
            <legend className="visually-hidden">{t('assets.originalLegend')}</legend>
            <label className="optcard">
              <input
                type="radio"
                name="ext-original"
                checked={!moveOriginal}
                onChange={() => {
                  setMoveOriginal(false);
                }}
              />
              <span>
                <span className="optcard__title">{t('assets.optRemoveOnlyTitle')}</span>
                <span className="faint">{t('assets.optRemoveOnlyHint')}</span>
              </span>
            </label>
            <label className="optcard">
              <input
                type="radio"
                name="ext-original"
                checked={moveOriginal}
                onChange={() => {
                  setMoveOriginal(true);
                }}
              />
              <span>
                <span className="optcard__title">{t('assets.optTrashTitle')}</span>
                <span className="faint">{t('assets.optTrashHint')}</span>
              </span>
            </label>
          </fieldset>
          {errorLine}
        </div>
      </Dialog>
    );
  }

  if (dialog.kind === 'batch') {
    const chosen = items.filter((a) => dialog.ids.includes(a.id));
    const external = chosen.filter(isExternal).length;
    const managed = chosen.length - external;
    return (
      <Dialog
        title={t('assets.batchTitle', { count: dialog.ids.length })}
        onClose={onClose}
        footer={
          <>
            {cancel}
            <button
              type="button"
              className="btn btn--danger-solid"
              disabled={busy}
              onClick={() => {
                // First without confirm: the answer says how many are referenced.
                setBusy(true);
                setError(null);
                const go = (confirm: boolean) =>
                  client.assets.batch({ action: 'trash', ids: dialog.ids, confirm });
                go(batchRefs !== null)
                  .then(() => {
                    setBusy(false);
                    onDone(dialog.ids, {
                      message:
                        batchRefs === null
                          ? t('assets.batchRemoved', { count: dialog.ids.length })
                          : batchRefs.impact.breaking.length === 0
                            ? t('assets.batchRemovedSafe', { count: dialog.ids.length })
                            : t('assets.batchRemovedBreaking', { count: dialog.ids.length }),
                      undo: chosen.filter((a) => !isExternal(a)).map((a) => a.id),
                    });
                  })
                  .catch((err: unknown) => {
                    setBusy(false);
                    if (err instanceof ApiError && err.code === 'asset_in_use') {
                      const refs = batchInUseReferences(err);
                      setBatchRefs({ count: Math.max(refs.length, 1), impact: deleteImpact(refs) });
                    } else {
                      setError(assetErrorText(err));
                    }
                  });
              }}
            >
              {batchRefs === null ? t('common.remove') : t('assets.stillRemove')}
            </button>
          </>
        }
      >
        <div className="form">
          <dl className="kv">
            <dt>{t('assets.moveToTrash')}</dt>
            <dd>{t('assets.countItems', { count: managed })}</dd>
            <dt>{t('format.sourceExternal')}</dt>
            <dd>
              {external === 0
                ? t('assets.none')
                : t('assets.batchExternalNote', { count: external })}
            </dd>
          </dl>
          {batchRefs !== null && (
            <p className="dialog__warn" role="alert">
              {t('assets.batchRefWarn', {
                count: batchRefs.count,
                impact: deleteImpactText(batchRefs.impact),
              })}
            </p>
          )}
          {errorLine}
        </div>
      </Dialog>
    );
  }

  if (dialog.kind === 'tags') {
    const tags = tagText
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter((t) => t !== '');
    return (
      <Dialog
        title={t('assets.tagsTitle', { count: dialog.ids.length })}
        onClose={onClose}
        footer={
          <>
            {cancel}
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || tags.length === 0}
              onClick={() => {
                run(client.assets.batch({ action: 'add_tags', ids: dialog.ids, tags }), () => {
                  onDone([], {
                    message: t('assets.tagsAdded', { count: dialog.ids.length }),
                    undo: null,
                  });
                });
              }}
            >
              {t('assets.tagsApply')}
            </button>
          </>
        }
      >
        <div className="form">
          <label className="field-block">
            <span className="field-block__label">{t('assets.tagsField')}</span>
            <input
              className="input"
              value={tagText}
              onChange={(e) => {
                setTagText(e.target.value);
              }}
            />
          </label>
          {errorLine}
        </div>
      </Dialog>
    );
  }

  if (dialog.kind === 'purge') {
    return (
      <Dialog
        title={t('assets.purgeTitle')}
        onClose={onClose}
        footer={
          <>
            {cancel}
            <button
              type="button"
              className="btn btn--danger-solid"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                client.trash
                  .purge(dialog.asset.id)
                  .then((res) => {
                    setBusy(false);
                    const broken = brokenLinkTitles([res]);
                    onDone(
                      [dialog.asset.id],
                      broken.length === 0
                        ? null
                        : {
                            message: t('assets.purgedBroken', {
                              works: broken.join(t('common.listSeparator')),
                            }),
                            undo: null,
                            tone: 'bad',
                          },
                    );
                  })
                  .catch((err: unknown) => {
                    setBusy(false);
                    setError(assetErrorText(err));
                  });
              }}
            >
              {t('assets.purge')}
            </button>
          </>
        }
      >
        <div className="form">
          <p>{t('assets.purgeBody', { name: displayName(dialog.asset) })}</p>
          {errorLine}
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      title={t('assets.emptyTrashTitle', { count: dialog.count })}
      onClose={onClose}
      footer={
        <>
          {cancel}
          <button
            type="button"
            className="btn btn--danger-solid"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              client.trash
                .empty()
                .then((res) => {
                  setBusy(false);
                  const broken = brokenLinkTitles(res.purged);
                  onDone(
                    res.purged.map((p) => p.id),
                    broken.length === 0
                      ? null
                      : {
                          message: t('assets.emptiedBroken', {
                            works: broken.join(t('common.listSeparator')),
                          }),
                          undo: null,
                          tone: 'bad',
                        },
                  );
                })
                .catch((err: unknown) => {
                  setBusy(false);
                  setError(assetErrorText(err));
                });
            }}
          >
            {t('assets.purge')}
          </button>
        </>
      }
    >
      <div className="form">
        <p>{t('assets.emptyTrashBody')}</p>
        {errorLine}
      </div>
    </Dialog>
  );
}
