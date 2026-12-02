import type { WorkType } from '@qiu-creator/contracts';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu';
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable';
import { useState, type ReactNode } from 'react';
import { WORK_TYPE } from './format.js';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import { NEW_TYPES } from './LibraryPage.js';
import { ServiceStatus, storage, type NavPage, type SidebarState } from './Sidebar.js';
import type { ServiceSummary } from './sidebar-prefs.js';
import { percentOf, pxOf, saveV2Prefs, V2_SIDEBAR_RAIL } from './shell-v2-prefs.js';
import { Tip, TipLayer } from './Tip.js';
import { useContainerWidth } from './ui/AdaptiveToolbar.js';
import { SaveState, type SaveStateKind } from './ui/Status.js';

/*
 * The v2 app frame (QC-161 M2-3, PT-20261130-003 boards 03, 05 and V-01).
 * One 44 px top bar runs across the window: the traffic lights and the
 * sidebar toggle with ‹ › (WindowChrome, unchanged), the work tabs (moved here
 * from the editor), 「＋」 and the active work's save state. Below it the
 * sidebar (208 px, 180–320 by dragging, a 52 px rail when collapsed or under
 * 900 px) and the page. Shown only in v2; v1 keeps Sidebar.tsx as it was.
 */

const RAIL_SIZE: `${number}px` = `${V2_SIDEBAR_RAIL}px`;

/** 文章／貼圖／視頻, as 作品庫's 新建 offers them. */
function NewWorkItems() {
  return NEW_TYPES.map((item) => (
    <MenuItem
      key={item.type}
      value={item.type}
      label={WORK_TYPE[item.type].label}
      disabled={!item.enabled}
      className="pop__item"
    >
      <Icon name={WORK_TYPE[item.type].icon} size={16} />
      {WORK_TYPE[item.type].label}
    </MenuItem>
  ));
}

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
  return (
    <Menu
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
      onAction={(value) => {
        if (isWorkType(value)) onCreate(value);
      }}
    >
      {trigger}
      <MenuContent
        className="pop v2-menu"
        side={kind === 'rail' ? 'right' : 'bottom'}
        align="start"
        sideOffset={4}
      >
        <NewWorkItems />
      </MenuContent>
    </Menu>
  );
}

export function TopBarV2({
  tabsHost,
  save,
  editor,
  newWork,
}: {
  /** Where EditorTabs puts its tab strip. */
  tabsHost: (el: HTMLDivElement | null) => void;
  save: SaveStateKind | null;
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
      {/* The tabs take what room there is; 「＋」 follows the last one. */}
      <div className="v2-top__tabs">
        <div className="v2-top__strip" ref={tabsHost} />
        <div className="v2-top__new">{newWork}</div>
      </div>
      {save !== null && (
        <div className="v2-top__save" aria-label={t('shellV2.saveStatus')} role="group">
          <SaveState state={save} />
        </div>
      )}
    </header>
  );
}

type WorkspaceAction = 'trash' | 'settings' | 'appearance' | 'recheck';
const isWorkspaceAction = (value: string): value is WorkspaceAction =>
  value === 'trash' || value === 'settings' || value === 'appearance' || value === 'recheck';

/** 回收站, 設定, 外觀 and, when the service is not answering, 重新檢查 (board 03 ④). */
function WorkspaceMenu({
  trigger,
  trashCount,
  service,
  onAction,
}: {
  trigger: ReactNode;
  trashCount: number | null;
  service: ServiceSummary;
  onAction: (action: WorkspaceAction) => void;
}) {
  return (
    <Menu
      onAction={(value) => {
        if (isWorkspaceAction(value)) onAction(value);
      }}
    >
      {trigger}
      <MenuContent className="pop v2-menu" side="top" align="start" sideOffset={6}>
        <MenuItem value="trash" label={t('shell.navTrash')} className="pop__item">
          <Icon name="trash" size={16} />
          {t('shell.navTrash')}
          {trashCount !== null && trashCount > 0 && (
            <span className="pop__item-hint num">{trashCount}</span>
          )}
        </MenuItem>
        <MenuItem value="settings" label={t('shell.navSettings')} className="pop__item">
          <Icon name="settings" size={16} />
          {t('shell.navSettings')}
          <kbd className="pop__item-hint" aria-hidden="true">
            ⌘,
          </kbd>
        </MenuItem>
        <MenuItem value="appearance" label={t('settings.catAppearance')} className="pop__item">
          <Icon name="appearance" size={16} />
          {t('settings.catAppearance')}
        </MenuItem>
        {service.tone === 'bad' && (
          <>
            <MenuSeparator className="pop__sep" />
            <MenuItem
              value="recheck"
              label={`${service.title} · ${t('common.recheck')}`}
              className="pop__item v2-menu__bad"
            >
              <Icon name="alertCircle" size={16} />
              {service.title}
              <span className="pop__item-hint">{t('common.recheck')}</span>
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}

export interface SidebarV2Props {
  state: SidebarState;
  current: NavPage;
  onNavigate: (page: NavPage) => void;
  /** 全部作品, 未分類, Agent 提案 and 項目 (SidebarProjects). */
  projects?: (rail: boolean) => ReactNode;
  failedImports: number;
  trashCount: number | null;
  service: ServiceSummary;
  address: string;
  onRecheck: () => void;
  onOpenTrash: () => void;
  onOpenAppearance: () => void;
  onSearch: () => void;
  newWork: (rail: boolean) => ReactNode;
}

export function SidebarV2({
  state,
  current,
  onNavigate,
  projects,
  failedImports,
  trashCount,
  service,
  address,
  onRecheck,
  onOpenTrash,
  onOpenAppearance,
  onSearch,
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
  const onWorkspace = (action: WorkspaceAction) => {
    if (action === 'trash') onOpenTrash();
    else if (action === 'settings') onNavigate('settings');
    else if (action === 'appearance') onOpenAppearance();
    else onRecheck();
  };
  return (
    <nav className={rail ? 'sb v2-sb sb--rail' : 'sb v2-sb'} aria-label={t('shell.mainNav')}>
      <div className="v2-sb__head">
        {!rail && (
          <WorkspaceMenu
            trashCount={trashCount}
            service={service}
            onAction={onWorkspace}
            trigger={
              <MenuTrigger className="v2-sb__ws">
                <span className="v2-sb__mark" aria-hidden="true">
                  q
                </span>
                <span className="v2-sb__ws-name">{t('shellV2.workspace')}</span>
                <Icon name="chevronsUpDown" size={14} />
              </MenuTrigger>
            }
          />
        )}
        <Tip side="right" when={rail} text={t('shellV2.searchWorks')}>
          <button
            type="button"
            className="sb__nav v2-sb__search"
            aria-label={t('shellV2.searchWorks')}
            aria-keyshortcuts="Meta+K"
            onClick={onSearch}
          >
            <Icon name="search" />
            <span className="sb__label">{t('shellV2.searchWorks')}</span>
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
        </div>
      </div>

      <TipLayer side="right" className="sb__railtip" />
      <div className="sb__foot v2-sb__foot">
        <WorkspaceMenu
          trashCount={trashCount}
          service={service}
          onAction={onWorkspace}
          trigger={
            <Tip text={t('shellV2.workspaceMenu')} side={rail ? 'right' : 'bottom'}>
              <MenuTrigger
                className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon"
                aria-label={t('shellV2.workspaceMenu')}
              >
                <Icon name="sliders" size={16} />
              </MenuTrigger>
            </Tip>
          }
        />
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
  const total = measured ?? window.innerWidth;
  const px = state.rail ? V2_SIDEBAR_RAIL : state.prefs.width;
  const share = percentOf(px, total);
  return (
    <div ref={ref} className="v2-frame" data-dragging={dragging ? '' : undefined}>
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
          disabled={state.rail}
        />
        <ResizablePanel id="v2-main" className="v2-frame__main">
          {children}
        </ResizablePanel>
      </Resizable>
    </div>
  );
}
