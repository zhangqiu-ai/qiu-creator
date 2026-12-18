import type { WorkType } from '@qiu-creator/contracts';
import { Menu, MenuContent, MenuTrigger } from '@ui-sdk/react/menu';
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import { NEW_TYPES, NewTypeItems, pickByNumber } from './LibraryPage.js';
import { ServiceStatus, storage, type NavPage, type SidebarState } from './Sidebar.js';
import {
  morphSidebar,
  snapshotSidebar,
  stopSidebarMorph,
  type SidebarSnapshot,
} from './sidebar-morph.js';
import type { ServiceSummary } from './sidebar-prefs.js';
import {
  percentOf,
  pxOf,
  saveV2Prefs,
  V2_SIDEBAR_DEFAULT,
  V2_SIDEBAR_RAIL,
} from './shell-v2-prefs.js';
import { Tip, TipLayer } from './Tip.js';
import { ownName, useFirstItemFocus } from './ui-sdk-fixes.js';
import { useContainerWidth } from './ui/AdaptiveToolbar.js';

/*
 * The v2 app frame (QC-161 M2-3, PT-20261130-003 boards 03, 05 and V-01).
 * One 44 px top bar runs across the window: the traffic lights and the
 * sidebar toggle with ‹ › (WindowChrome, unchanged), the work tabs (moved here
 * from the editor), 「＋」 and the active work's save state. Below it the
 * sidebar (208 px, 180–320 by dragging, a 52 px rail when collapsed or under
 * 900 px) and the page. Shown only in v2; v1 keeps Sidebar.tsx as it was.
 */

const RAIL_SIZE: `${number}px` = `${V2_SIDEBAR_RAIL}px`;

const isWorkType = (value: string): value is WorkType =>
  NEW_TYPES.some((item) => item.type === value);

/** 新建作品: the sidebar's row (its menu opens with ⌘N too) or the top bar's 「＋」. */
export function NewWorkMenu({
  kind,
  open,
  onOpenChange,
  onCreate,
}: {
  kind: 'row' | 'rail' | 'top';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCreate: (type: WorkType) => void;
}) {
  const label = t('shellV2.newWork');
  const trigger =
    kind === 'row' ? (
      <MenuTrigger className="sb__nav v2-sb__new" aria-keyshortcuts="Meta+N">
        <Icon name="plus" />
        <span className="sb__label">{label}</span>
        <kbd className="v2-sb__kbd" aria-hidden="true">
          ⌘N
        </kbd>
      </MenuTrigger>
    ) : (
      <Tip text={label} side={kind === 'rail' ? 'right' : 'bottom'}>
        <MenuTrigger
          className={
            kind === 'rail' ? 'sb__nav v2-sb__new' : 'ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon'
          }
          aria-label={label}
          aria-keyshortcuts={kind === 'rail' ? 'Meta+N' : undefined}
        >
          <Icon name="plus" size={16} />
        </MenuTrigger>
      </Tip>
    );
  // The top bar's 「＋」 holds its own open state; the sidebar's comes from App (⌘N).
  const [ownOpen, setOwnOpen] = useState(false);
  const isOpen = open ?? ownOpen;
  const setOpen = (next: boolean) => {
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  // Like 作品庫's 新建 (QC-185): opens on 文章, each type says what it is for, 1–3 pick one.
  const content = useFirstItemFocus(isOpen);
  const named = ownName(label);
  const pick = (index: number) => {
    const item = NEW_TYPES[index];
    if (item?.enabled !== true) return;
    setOpen(false);
    onCreate(item.type);
  };
  return (
    <Menu
      open={isOpen}
      onOpenChange={setOpen}
      onAction={(value) => {
        if (isWorkType(value)) onCreate(value);
      }}
    >
      {trigger}
      <MenuContent
        ref={(el) => {
          content.current = el;
          named(el);
        }}
        className="pop v2-menu new-menu__pop"
        side={kind === 'rail' ? 'right' : 'bottom'}
        align="start"
        sideOffset={4}
        onKeyDown={(e) => {
          pickByNumber(e, pick);
        }}
      >
        <NewTypeItems />
      </MenuContent>
    </Menu>
  );
}

export function TopBarV2({
  tabsHost,
  editor,
  newWork,
}: {
  /** Where EditorTabs puts its tab strip. */
  tabsHost: (el: HTMLDivElement | null) => void;
  /** The editor is the page in front; elsewhere no tab looks selected. */
  editor: boolean;
  newWork: ReactNode;
}) {
  return (
    <header
      className="v2-top"
      aria-label={t('shellV2.topBar')}
      data-editor={editor ? '' : undefined}
    >
      {/* Under the traffic lights and WindowChrome's buttons, which stay where they were. */}
      <div className="v2-top__lead" />
      {/* The tabs take what room there is; 「＋」 follows the last one. Off the work pages the
          tabs fold into 「已開 N 個作品 ⌄」 and 「＋」 goes (QC-197). */}
      <div className="v2-top__tabs">
        <div className="v2-top__strip" ref={tabsHost} />
        <div className="v2-top__new" inert={!editor}>
          {newWork}
        </div>
      </div>
      <div className="v2-top__end" id="draft-browser-entry" />
      {/* QC-217: the right sidebar toggle sits at the top-right corner while on a work page. */}
      <div className="v2-top__end" id="v2-top-end" hidden={!editor} />
    </header>
  );
}

export interface SidebarV2Props {
  state: SidebarState;
  current: NavPage;
  onNavigate: (page: NavPage) => void;
  /** 全部作品, 未分類, Agent 提案 and 項目 (SidebarProjects). */
  projects?: (rail: boolean) => ReactNode;
  failedImports: number;
  service: ServiceSummary;
  address: string;
  onRecheck: () => void;
  onSearch: () => void;
  /** The search palette is open (from here or ⌘K). */
  searchOpen: boolean;
  onOpenBot?: () => void;
  newWork: (rail: boolean) => ReactNode;
}

export function SidebarV2({
  state,
  current,
  onNavigate,
  projects,
  failedImports,
  service,
  address,
  onRecheck,
  onSearch,
  searchOpen,
  onOpenBot,
  newWork,
}: SidebarV2Props) {
  const { rail } = state;
  const tool = (page: NavPage, label: string, icon: 'image' | 'spark', badge?: number) => (
    <Tip
      key={page}
      side="right"
      when={rail}
      text={
        badge !== undefined && badge > 0 ? t('shellV2.failedImportsTip', { count: badge }) : label
      }
    >
      <button
        type="button"
        className="sb__nav"
        aria-current={current === page ? 'page' : undefined}
        aria-label={label}
        onClick={() => {
          onNavigate(page);
        }}
      >
        <Icon name={icon} />
        <span className="sb__label">{label}</span>
        {badge !== undefined && badge > 0 && (
          <span className="v2-sb__fail">
            <Icon name="alertCircle" size={14} />
            <span className="sb__label">{t('shellV2.failedImports', { count: badge })}</span>
          </span>
        )}
      </button>
    </Tip>
  );
  return (
    <nav className={rail ? 'sb v2-sb sb--rail' : 'sb v2-sb'} aria-label={t('shell.mainNav')}>
      {/* QC-180: one column from the window's top: its first row is under the traffic lights,
          the sidebar toggle and ‹ › (WindowChrome), and drags the window like the top bar. */}
      <div className="v2-sb__chrome" aria-hidden="true" />
      <div className="v2-sb__head">
        {/* QC-180: the one search (works, projects, assets, prompts, 設定, commands). */}
        <Tip side="right" when={rail} text={t('shellV2.paletteTitle')}>
          <button
            type="button"
            className="sb__nav v2-sb__search"
            aria-label={t('shellV2.paletteTitle')}
            aria-keyshortcuts="Meta+K"
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
            onClick={onSearch}
          >
            <Icon name="search" />
            <span className="sb__label">{t('shellV2.paletteTitle')}</span>
            <kbd className="v2-sb__kbd" aria-hidden="true">
              ⌘K
            </kbd>
          </button>
        </Tip>
        {newWork(rail)}
      </div>

      <div className="sb__scroll">
        {projects?.(rail)}
        <div className="sb__grp" role="group" aria-label={t('shell.groupTools')}>
          <div className="sb__grp-h" aria-hidden="true">
            {t('shell.groupTools')}
          </div>
          {tool('assets', t('shell.navAssets'), 'image', failedImports)}
          {tool('ai', t('shell.navAi'), 'spark')}
          {onOpenBot && (
            <Tip side="right" when={rail} text={t('bot.open')}>
              <button
                type="button"
                className="sb__nav"
                aria-label={t('bot.open')}
                aria-haspopup="dialog"
                onClick={onOpenBot}
              >
                <Icon name="robot" />
                <span className="sb__label">{t('bot.title')}</span>
              </button>
            </Tip>
          )}
        </div>
      </div>

      <TipLayer side="right" className="sb__railtip" />
      <div className="sb__foot v2-sb__foot">
        <Tip text={t('shell.navSettings')} side={rail ? 'right' : 'bottom'}>
          <button
            type="button"
            className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon v2-sb__settings"
            aria-label={t('shell.navSettings')}
            aria-keyshortcuts="Meta+Comma"
            aria-current={current === 'settings' ? 'page' : undefined}
            onClick={() => {
              onNavigate('settings');
            }}
          >
            <Icon name="settings" size={16} />
          </button>
        </Tip>
        <ServiceStatus
          rail={rail}
          service={service}
          address={address}
          onRecheck={onRecheck}
          onOpenSettings={() => {
            onNavigate('settings');
          }}
        />
      </div>
    </nav>
  );
}

const sideNav = (frame: HTMLElement | null) =>
  frame?.querySelector<HTMLElement>('nav.v2-sb') ?? null;

/**
 * The sidebar beside the page, sized by dragging the handle between them or
 * with ← → on it (UI SDK Resizable). Its width is kept in pixels, so it does
 * not grow with the window, and saved when a drag or key press ends.
 */
export function FrameV2({
  state,
  sidebar,
  children,
}: {
  state: SidebarState;
  sidebar: ReactNode;
  children: ReactNode;
}) {
  const [ref, measured] = useContainerWidth<HTMLDivElement>();
  const [dragging, setDragging] = useState(false);
  // Collapsing to the rail or opening again (QC-182 C1–C3, DESIGN.md 動效 · 側欄收合): the
  // sidebar and the main column take their new widths at once; v1's sidebar-morph draws the
  // change with transform and opacity only, so nothing is re-laid out frame by frame.
  const { beforeToggle, rail } = state;
  const morph = useRef<SidebarSnapshot | null>(null);
  useLayoutEffect(() => {
    beforeToggle.current = () => {
      morph.current = snapshotSidebar(sideNav(ref.current));
    };
    return () => {
      beforeToggle.current = null;
    };
  }, [beforeToggle, ref]);
  useLayoutEffect(() => {
    const snap = morph.current;
    morph.current = null;
    if (snap === null) stopSidebarMorph();
    else
      morphSidebar(
        sideNav(ref.current),
        snap,
        ref.current?.querySelector<HTMLElement>('.v2-frame__main'),
        true,
      );
  }, [rail, ref]);
  const total = measured ?? window.innerWidth;
  const px = state.rail ? V2_SIDEBAR_RAIL : state.prefs.width;
  const share = percentOf(px, total);
  return (
    <div
      ref={ref}
      className="v2-frame"
      data-dragging={dragging ? '' : undefined}
      data-rail={state.rail ? '' : undefined}
    >
      <Resizable
        className="v2-frame__group"
        layout={[share, 100 - share]}
        step={percentOf(16, total)}
        largeStep={percentOf(64, total)}
        // Only the person's own drag or keys change the width; a layout the group adjusts by
        // itself (the window narrowing, the rail coming and going) is refused: the layout is
        // derived from the width in pixels, which the next render passes back (UI SDK's contract:
        // a controlled change is applied or canceled, never left standing).
        onLayoutChange={(layout, details) => {
          const first = layout[0];
          if (
            state.rail ||
            first === undefined ||
            (details.reason !== 'drag' && details.reason !== 'step-key')
          ) {
            details.cancel();
            return;
          }
          setDragging(true);
          state.setPrefs((p) => ({ ...p, width: pxOf(first, total) }));
        }}
        onLayoutCommit={(layout, details) => {
          setDragging(false);
          const first = layout[0];
          if (state.rail || first === undefined) return;
          if (details.reason !== 'drag' && details.reason !== 'step-key') return;
          const width = pxOf(first, total);
          state.setPrefs((p) => {
            const next = { ...p, width };
            saveV2Prefs(storage(), next);
            return next;
          });
        }}
      >
        <ResizablePanel
          id="v2-sidebar"
          className="v2-frame__side"
          minSize={state.rail ? RAIL_SIZE : '180px'}
          maxSize={state.rail ? RAIL_SIZE : '320px'}
        >
          {sidebar}
        </ResizablePanel>
        <ResizableHandle
          className="v2-frame__handle"
          aria-label={t('shell.resizeSidebar')}
          // The width in pixels is what is read out; aria-valuenow is the group's share of the window.
          aria-valuetext={`${String(state.rail ? V2_SIDEBAR_RAIL : state.prefs.width)} px`}
          disabled={state.rail}
          // Back to the default width, as v1's handle does (QC-187).
          onDoubleClick={() => {
            if (state.rail) return;
            state.setPrefs((p) => {
              const next = { ...p, width: V2_SIDEBAR_DEFAULT };
              saveV2Prefs(storage(), next);
              return next;
            });
          }}
        />
        <ResizablePanel id="v2-main" className="v2-frame__main">
          {children}
        </ResizablePanel>
      </Resizable>
    </div>
  );
}
