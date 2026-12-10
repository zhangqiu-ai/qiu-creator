import { requestPage } from './navigation.js';
import { Toggle } from '@ui-sdk/react/toggle';
import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { AssetRecord } from '@qiu-creator/contracts';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@ui-sdk/react/command';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu';
import { useCallback, useEffect, useRef, useState } from 'react';
import { assetMediaUrl, thumbnailUrl } from '../shared/bridge.js';
import type { PendingInsert } from './editor-insert.js';
import { assetName } from './format.js';
import { ExitFade, useExitFade, progressStyle } from './motion.js';
import { t } from './i18n.js';
import { useFirstItemFocus } from './ui-sdk-fixes.js';
import { drawerGrid } from './drawer-grid.js';
import { createParts } from '@ui-sdk/react/primitive';
import { Icon, type IconName } from './Icon.js';
import { isV2 } from './shell.js';
import { anchorOf, ContextMenu, type MenuAnchor } from './ContextMenu.js';
import { Lightbox } from './Lightbox.js';
import { boxOf, toLightboxItem } from './image-lightbox.js';
import type { Rect } from './lightbox-math.js';

/**
 * Pieces of 「v2 · 編輯器：插入素材」 (QC-039): the 插入 menu, the `/` menu,
 * the asset drawer, pending upload cards and the drop line.
 */

/** Drag type for an asset dragged out of the drawer. */
export const ASSET_DRAG_TYPE = 'application/x-qiu-asset';

function nameOf(a: AssetRecord): string {
  const d = a.display_name ?? null;
  return d !== null && d.trim() !== '' ? d : assetName(a);
}

/** Toolbar 「插入」 menu with the routes the board lists. */
export function InsertMenu({
  disabled,
  disabledReason,
  onLibrary,
  onUpload,
}: {
  disabled: boolean;
  disabledReason: string | null;
  onLibrary: () => void;
  onUpload: () => void;
}) {
  const [open, setOpen] = useState(false);
  const content = useFirstItemFocus(open);
  // Keys, focus and dismissal come from UI SDK's Menu (QC-124).
  return (
    <div className="insert-menu">
      <Menu
        open={open}
        modal={false}
        onOpenChange={(next) => {
          setOpen(next);
        }}
      >
        <MenuTrigger className="btn" disabled={disabled} title={disabledReason ?? undefined}>
          <Icon name="image" />
          {t('editor.insert')}
          <Icon name="chevronDown" size={14} />
        </MenuTrigger>
        {open && (
          <ExitFade>
            <MenuContent
              ref={content}
              className="pop insert-menu__pop"
              aria-label={t('editor.insert')}
              side="bottom"
              align="end"
              sideOffset={4}
            >
              <MenuItem
                value="library"
                label={t('editor.insertFromLibrary')}
                className="pop__item"
                onSelect={onLibrary}
              >
                <Icon name="assets" size={16} />
                {t('editor.insertFromLibrary')}
                <kbd>⌘⇧I</kbd>
              </MenuItem>
              <MenuItem
                value="upload"
                label={t('editor.uploadImage')}
                className="pop__item"
                onSelect={onUpload}
              >
                <Icon name="upload" size={16} />
                {t('editor.uploadImage')}
                <kbd>⌘⇧U</kbd>
              </MenuItem>
              <MenuSeparator className="pop__sep" />
              <div className="pop__hint">
                <span>{t('editor.hintPaste')}</span>
                <span>{t('editor.hintDrag')}</span>
                <span>{t('editor.hintSlash')}</span>
              </div>
            </MenuContent>
          </ExitFade>
        )}
      </Menu>
    </div>
  );
}

export interface SlashCommand {
  key: string;
  label: string;
  hint: string;
  icon: IconName;
  run: () => void;
}

/** The `/` menu on an empty line: filter, ↑↓, ↩, esc (input-method composition ignored). */
export function SlashMenu({
  at,
  commands,
  onClose,
}: {
  at: { x: number; y: number };
  commands: readonly SlashCommand[];
  /** `ran`: a command was chosen (it runs right after). */
  onClose: (ran: boolean) => void;
}) {
  const slashRef = useRef<HTMLDivElement>(null);
  useExitFade(slashRef);
  // The field shows the `/` too; deleting it closes the menu.
  const [query, setQuery] = useState('/');
  // The highlight, typing and ↑↓ come from UI SDK's Command (QC-124).
  return (
    <div ref={slashRef} className="pop slash" style={{ left: at.x, top: at.y }}>
      <Command
        query={query}
        autoHighlight
        filter={(item, q) => {
          const text = q.replace(/^\//, '').trim();
          return text === '' || (item.label + (item.keywords ?? []).join('')).includes(text);
        }}
        onQueryChange={(next) => {
          if (!next.startsWith('/')) {
            onClose(false);
            return;
          }
          setQuery(next);
        }}
        onAction={(value) => {
          const c = commands.find((x) => x.key === value);
          onClose(c !== undefined);
          c?.run();
        }}
      >
        <CommandInput
          id="slash-input"
          className="slash__input"
          aria-label={t('editor.slashInputLabel')}
          autoFocus
          onBlur={() => {
            onClose(false);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.key !== 'Escape') return;
            e.preventDefault();
            onClose(false);
          }}
        />
        <CommandList aria-label={t('editor.slashListLabel')}>
          {commands.map((c) => (
            <CommandItem
              key={c.key}
              value={c.key}
              label={c.label}
              keywords={[c.hint]}
              className="pop__item"
            >
              <Icon name={c.icon} size={16} />
              {c.label}
              <span className="pop__item-hint">{c.hint}</span>
            </CommandItem>
          ))}
        </CommandList>
        <CommandEmpty className="pop__empty">{t('editor.slashEmpty')}</CommandEmpty>
      </Command>
      <div className="pop__sep" />
      <div className="pop__keys">
        <span>{t('editor.keySelect')}</span>
        <span>{t('editor.keyInsert')}</span>
        <span>{t('editor.keyClose')}</span>
      </div>
    </div>
  );
}

type DrawerScope = 'images' | 'work';

/** The drawer's tiles (QC-124): a UI SDK primitive with roving focus over two columns. */
const { Root: DrawerGridRoot, Tile } = createParts(drawerGrid, { root: 'div', tile: 'button' });

/**
 * 素材 drawer beside the text (⌘⇧I): search, 全部圖片／本作品, click or ↩ to
 * insert at the caret, or drag a tile to a spot in the text.
 */
export function AssetDrawer({
  client,
  workId,
  disabledReason,
  onInsert,
  onDragAsset,
  forPost = false,
  kind = 'image',
  onUpload,
}: {
  client: CreatorHubClient;
  workId: string;
  disabledReason: string | null;
  onInsert: (asset: AssetRecord) => void;
  onDragAsset: (asset: AssetRecord | null) => void;
  /** Image posts (QC-045): images join the grid. */
  forPost?: boolean;
  /** Videos for a video work (QC-046); images otherwise. */
  kind?: 'image' | 'video';
  /** v2 (QC-161 M6, 檢查器 board): 匯入 at the foot, choosing files to bring in. */
  onUpload?: () => void;
}) {
  const v2 = isV2();
  const panelRef = useRef<HTMLElement>(null);
  useExitFade(panelRef, 'panel');
  const [scope, setScope] = useState<DrawerScope>('images');
  const [query, setQuery] = useState('');
  const [applied, setApplied] = useState('');
  const [items, setItems] = useState<AssetRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  // v2 (QC-161 M6, 檢查器 board): 圖片／影片 and AI 生成 filters; what can be inserted is the editor's own kind.
  const [shown, setShown] = useState<'image' | 'video'>(kind);
  const [aiOnly, setAiOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ id: string; origin: Rect | null } | null>(null);
  const [menu, setMenu] = useState<{
    asset: AssetRecord;
    anchor: MenuAnchor;
    el: HTMLElement | null;
  } | null>(null);
  const returnFocusTo = useRef<string | null>(null);
  const listKind = v2 ? shown : kind;
  const insertable = listKind === kind;
  const blocked = disabledReason ?? (insertable ? null : t('workV2.assetsOtherKind'));

  const openLightbox = (asset: AssetRecord, el: HTMLElement | null | undefined) => {
    setMenu(null);
    setSelected(asset.id);
    setLightbox({ id: asset.id, origin: boxOf(el) });
  };

  useEffect(() => {
    if (lightbox !== null || returnFocusTo.current === null) return;
    const id = returnFocusTo.current;
    returnFocusTo.current = null;
    panelRef.current
      ?.querySelector<HTMLElement>(`button[data-asset-id="${CSS.escape(id)}"]`)
      ?.focus();
  }, [lightbox]);

  // QC-181: an older search answering late never replaces a newer one.
  const request = useRef(0);
  const load = useCallback(() => {
    const id = ++request.current;
    setFailed(false);
    const q = applied.trim();
    const ai = v2 && aiOnly;
    const req =
      scope === 'work'
        ? client.workAssets
            .list(workId)
            .then((r) =>
              r.items
                .map((i) => i.asset)
                .filter(
                  (a) =>
                    a.kind === listKind &&
                    (!ai || a.ai_source != null) &&
                    (q === '' || nameOf(a).includes(q)),
                ),
            )
        : client.assets
            .list({
              kind: listKind,
              q: q === '' ? undefined : q,
              limit: 60,
              ...(ai ? { ai_generated: 'true' as const } : {}),
            })
            .then((r) => r.items);
    req
      .then((list) => {
        if (id === request.current) setItems(list);
      })
      .catch(() => {
        if (id === request.current) setFailed(true);
      });
  }, [client, workId, scope, applied, listKind, aiOnly, v2]);
  // Sent once typing pauses (180 ms), never in the middle of a composition (QC-181).
  const applyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const applySoon = (value: string) => {
    if (applyTimer.current !== null) clearTimeout(applyTimer.current);
    applyTimer.current = setTimeout(() => {
      setApplied(value);
    }, 180);
  };
  useEffect(
    () => () => {
      if (applyTimer.current !== null) clearTimeout(applyTimer.current);
    },
    [],
  );
  useEffect(load, [load]);

  return (
    <aside
      ref={panelRef}
      className="panel drawer"
      aria-label={t('editor.drawerLabel')}
      id="asset-drawer"
    >
      <div className="drawer__head">
        <span className="drawer__title">{t('editor.assets')}</span>
      </div>
      <div className="drawer__controls">
        <label className="search drawer__search">
          <Icon name="search" />
          <span className="visually-hidden">{t('editor.searchAssets')}</span>
          <input
            type="search"
            placeholder={t('editor.searchAssets')}
            autoFocus
            data-side-focus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!(e.nativeEvent as InputEvent).isComposing) applySoon(e.target.value);
            }}
            onCompositionEnd={(e) => {
              applySoon(e.currentTarget.value);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                // Into the tiles, where the arrows go on.
                const tile = e.currentTarget
                  .closest('.drawer')
                  ?.querySelector<HTMLElement>('.drawer__grid [role="option"]');
                if (tile === null || tile === undefined) return;
                e.preventDefault();
                tile.focus();
              } else if (e.key === 'Enter') {
                // Typed faster than the search: the first tile is an older search's; not that one.
                if (query !== applied) return;
                const first = items?.[0];
                if (first === undefined || blocked !== null) return;
                e.preventDefault();
                onInsert(first);
              }
            }}
          />
          <kbd>⌘⇧I</kbd>
        </label>
        {v2 ? (
          <div className="drawer__chips" role="group" aria-label={t('editor.scopeLabel')}>
            <Toggle
              className="ui-chip"
              pressed={scope === 'work'}
              onPressedChange={(on) => {
                setScope(on ? 'work' : 'images');
              }}
            >
              {t('editor.scopeThisWork')}
            </Toggle>
            {(['image', 'video'] as const).map((k) => (
              <Toggle
                key={k}
                className="ui-chip"
                pressed={shown === k}
                onPressedChange={(on) => {
                  if (on) setShown(k);
                }}
              >
                <Icon name={k === 'image' ? 'image' : 'video'} size={13} />
                {t(k === 'image' ? 'workV2.assetsImages' : 'workV2.assetsVideos')}
              </Toggle>
            ))}
            <Toggle className="ui-chip" pressed={aiOnly} onPressedChange={setAiOnly}>
              <Icon name="spark" size={13} />
              {t('workV2.assetsAi')}
            </Toggle>
          </div>
        ) : (
          <div className="seg" role="group" aria-label={t('editor.scopeLabel')}>
            {(
              [
                ['images', kind === 'video' ? 'videoWork.scopeAllVideos' : 'editor.scopeAllImages'],
                ['work', 'editor.scopeThisWork'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={scope === k}
                onClick={() => {
                  setScope(k);
                }}
              >
                {t(label)}
              </button>
            ))}
          </div>
        )}
        {blocked !== null && (
          <p className="drawer__note" role="status">
            {blocked}
          </p>
        )}
      </div>
      {/* ← → ↑ ↓, Home, End and the one tab stop are UI SDK's roving focus (QC-124). */}
      <DrawerGridRoot
        className="drawer__grid"
        aria-label={t('editor.assets')}
        // v2 (QC-161 M3, 檢查器 board): three across; the arrows follow the columns shown.
        columns={isV2() ? 3 : 2}
        onActivate={(id, el) => {
          const a = items?.find((x) => x.id === id);
          if (a === undefined) return;
          if (forPost) {
            if (blocked === null) onInsert(a);
          } else {
            openLightbox(a, el);
          }
        }}
      >
        {failed ? (
          <div className="drawer__empty" role="alert">
            {t('editor.drawerLoadFailed')}
            <button type="button" className="btn btn--small" onClick={load}>
              {t('common.retry')}
            </button>
          </div>
        ) : items === null ? (
          <div className="drawer__empty" aria-busy="true">
            {t('common.loading')}
          </div>
        ) : items.length === 0 ? (
          <div className="drawer__empty">
            {t(scope === 'work' ? 'editor.drawerEmptyWork' : 'editor.drawerEmptySearch')}
          </div>
        ) : (
          items.map((a) => (
            <Tile
              key={a.id}
              value={a.id}
              type="button"
              className="drawer__tile"
              data-asset-id={a.id}
              aria-label={t(forPost ? 'editor.insertAsset' : 'editor.previewAsset', {
                name: nameOf(a),
              })}
              disabled={forPost && blocked !== null}
              draggable={blocked === null}
              aria-selected={v2 ? selected === a.id : undefined}
              onFocus={() => {
                setSelected(a.id);
              }}
              onKeyDown={(e) => {
                if (
                  forPost ||
                  e.nativeEvent.isComposing ||
                  e.metaKey ||
                  e.ctrlKey ||
                  e.altKey ||
                  e.shiftKey
                ) {
                  return;
                }
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (blocked === null) onInsert(a);
                } else if (e.key === ' ') {
                  e.preventDefault();
                  openLightbox(a, e.currentTarget);
                }
              }}
              onContextMenu={
                forPost
                  ? undefined
                  : (e) => {
                      e.preventDefault();
                      setSelected(a.id);
                      setMenu({ asset: a, anchor: anchorOf(e), el: e.currentTarget });
                    }
              }
              onDragStart={(e) => {
                e.dataTransfer.setData(ASSET_DRAG_TYPE, a.id);
                e.dataTransfer.setData('text/plain', nameOf(a));
                e.dataTransfer.effectAllowed = 'copy';
                onDragAsset(a);
              }}
              onDragEnd={() => {
                onDragAsset(null);
              }}
            >
              <span className="drawer__thumb">
                {a.kind === 'video' ? (
                  <video src={`${assetMediaUrl(a.id)}#t=0.5`} muted preload="metadata" />
                ) : (
                  <img src={thumbnailUrl(a.id)} alt="" draggable={false} loading="lazy" />
                )}
              </span>
              <span className="drawer__name">{nameOf(a)}</span>
            </Tile>
          ))
        )}
      </DrawerGridRoot>
      {v2 ? (
        // v2 (檢查器 board): a hint, then 匯入, 匯入任務 and 插入 the tile chosen.
        <>
          <p className="drawer__hint">
            {t(forPost ? 'workV2.assetsHint' : 'editor.assetsHintArticle')}
          </p>
          <div className="drawer__foot drawer__foot--v2">
            {onUpload !== undefined && (
              <button
                type="button"
                className="ui-btn ui-btn--ghost ui-btn--sm"
                disabled={disabledReason !== null}
                onClick={onUpload}
              >
                <Icon name="upload" size={14} />
                {t('workV2.assetsImport')}
              </button>
            )}
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--sm"
              onClick={() => {
                requestPage('imports');
              }}
            >
              <Icon name="imports" size={14} />
              {t('workV2.assetsJobs')}
            </button>
            <span className="drawer__grow" />
            <button
              type="button"
              className="ui-btn ui-btn--primary ui-btn--sm"
              disabled={blocked !== null || items?.some((a) => a.id === selected) !== true}
              onClick={() => {
                const a = items?.find((x) => x.id === selected);
                if (a !== undefined) onInsert(a);
              }}
            >
              {t('workV2.assetsInsert')}
            </button>
          </div>
        </>
      ) : (
        <div className="drawer__foot">
          <span>{t(forPost ? 'imagePost.footClick' : 'editor.footClickInsert')}</span>
          <span>{t(forPost ? 'imagePost.footDrag' : 'editor.footDrag')}</span>
          <span>{t('editor.footKeys')}</span>
        </div>
      )}
      {menu !== null && (
        <ContextMenu
          anchor={menu.anchor}
          label={t('assets.assetMenu', { name: nameOf(menu.asset) })}
          items={[
            {
              kind: 'item',
              id: 'insert',
              label: t('ai.imageInsert'),
              disabled: blocked !== null,
              onSelect: () => {
                onInsert(menu.asset);
              },
            },
            {
              kind: 'item',
              id: 'preview',
              label: t('editor.viewLarge'),
              onSelect: () => {
                openLightbox(menu.asset, menu.el);
              },
            },
          ]}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
      {lightbox !== null &&
        items !== null &&
        (() => {
          const at = items.findIndex((a) => a.id === lightbox.id);
          if (at < 0) return null;
          return (
            <Lightbox
              items={items.map(toLightboxItem)}
              index={at}
              origin={lightbox.origin}
              onIndex={(i) => {
                const next = items[i];
                if (next === undefined) return;
                setSelected(next.id);
                setLightbox({ id: next.id, origin: null });
              }}
              onClose={() => {
                const id = lightbox.id;
                setLightbox(null);
                returnFocusTo.current = id;
              }}
              barActions={(item) => {
                const asset = items.find((x) => x.id === item.id);
                if (asset === undefined) return null;
                return (
                  <button
                    type="button"
                    className="btn btn--primary btn--small"
                    disabled={blocked !== null}
                    title={blocked ?? undefined}
                    onClick={() => {
                      onInsert(asset);
                      setLightbox(null);
                      returnFocusTo.current = asset.id;
                    }}
                  >
                    {t('ai.imageInsert')}
                  </button>
                );
              }}
            />
          );
        })()}
    </aside>
  );
}

/** Pasted and dropped files on their way in: progress, then gone; or failed with 重試／移除. */
export function PendingInserts({
  pending,
  onRetry,
  onRemove,
}: {
  pending: readonly PendingInsert[];
  onRetry: (key: string) => void;
  onRemove: (key: string) => void;
}) {
  if (pending.length === 0) return null;
  return (
    <div className="pending" aria-label={t('editor.pendingLabel')}>
      {pending.map((p) =>
        p.state === 'failed' ? (
          <div key={p.key} className="pending__card pending__card--bad" role="alert">
            <Icon name="alert" size={18} />
            <div className="pending__main">
              <span className="pending__title">
                {t('editor.uploadFailedWhy', { error: p.error ?? t('editor.uploadFailed') })}
              </span>
              <span className="pending__sub">{t('editor.pendingSub', { name: p.name })}</span>
            </div>
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                onRetry(p.key);
              }}
            >
              {t('common.retry')}
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => {
                onRemove(p.key);
              }}
            >
              {t('common.remove')}
            </button>
          </div>
        ) : (
          <div
            key={p.key}
            className="pending__card"
            role="status"
            aria-label={t('editor.uploadingLabel', { name: p.name })}
          >
            <span className="pending__thumb">
              {p.preview !== null && <img src={p.preview} alt="" />}
            </span>
            <div className="pending__main">
              <span className="pending__row">
                <span className="pending__title">{p.name}</span>
                <span className="pending__pct">
                  {p.state === 'attaching'
                    ? t('editor.attaching')
                    : p.progress === null
                      ? ''
                      : `${String(p.progress)}%`}
                </span>
              </span>
              <span className={p.progress === null ? 'bar bar--indeterminate' : 'bar'}>
                <span style={progressStyle(p.progress)} />
              </span>
            </div>
            {p.state === 'uploading' && (
              <button
                type="button"
                className="btn btn--ghost btn--small"
                onClick={() => {
                  onRemove(p.key);
                }}
              >
                {t('common.cancel')}
              </button>
            )}
          </div>
        ),
      )}
    </div>
  );
}

/** Where a drop will land: an accent line between blocks and a badge saying what happens. */
/** The drop frame, in the scroll container's content coordinates. */
export interface DropFrame {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Gap between the frame and the visible area's edges (and the toolbar). */
export const DROP_INSET = 8;
/** Distance from the frame's top or bottom edge where dragging scrolls. */
export const DROP_SCROLL_ZONE = 48;

/**
 * The visible part of the scroll container below its sticky toolbar, inset
 * evenly on all four sides. It is placed at the current scroll offset so it
 * covers what is on screen, not the top of the document (QC-039 review).
 */
export function dropFrame(doc: HTMLElement): DropFrame {
  const top = doc.getBoundingClientRect().top + doc.clientTop;
  const bar = doc.querySelector('[role="toolbar"]');
  const barBottom =
    bar === null
      ? top
      : Math.min(Math.max(bar.getBoundingClientRect().bottom, top), top + doc.clientHeight);
  const head = barBottom - top;
  return {
    top: doc.scrollTop + head + DROP_INSET,
    left: doc.scrollLeft + DROP_INSET,
    width: Math.max(0, doc.clientWidth - 2 * DROP_INSET),
    height: Math.max(0, doc.clientHeight - head - 2 * DROP_INSET),
  };
}

/**
 * How far to scroll for a pointer at `clientY` while dragging: negative near
 * the frame's top edge, positive near its bottom, faster closer to the edge.
 */
export function dropScrollStep(clientY: number, frameTop: number, frameBottom: number): number {
  const fromTop = clientY - frameTop;
  const fromBottom = frameBottom - clientY;
  const speed = (d: number) =>
    Math.ceil(((DROP_SCROLL_ZONE - Math.max(0, d)) / DROP_SCROLL_ZONE) * 24);
  if (fromTop < DROP_SCROLL_ZONE && fromTop <= fromBottom) return -speed(fromTop);
  if (fromBottom < DROP_SCROLL_ZONE) return speed(fromBottom);
  return 0;
}

export function DropIndicator({
  frame,
  y,
  label,
}: {
  frame: DropFrame;
  /** Insertion line in content coordinates; null when there is no block boundary. */
  y: number | null;
  label: string;
}) {
  const line = y === null ? null : y - frame.top;
  const shown = line !== null && line >= 0 && line <= frame.height ? line : null;
  return (
    <div
      className="drop"
      aria-hidden="true"
      style={{ top: frame.top, left: frame.left, width: frame.width, height: frame.height }}
    >
      {shown !== null && <div className="drop__line" style={{ top: shown }} />}
      <div
        className="drop__badge"
        style={shown === null ? undefined : { top: Math.min(shown + 10, frame.height - 34) }}
      >
        <Icon name="upload" size={14} />
        {label}
      </div>
    </div>
  );
}
