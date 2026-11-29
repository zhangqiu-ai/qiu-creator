import type { MessageKey } from '@qiu-creator/i18n';
import type { IconName } from './Icon.js';
import type { LibraryScope } from './SidebarProjects.js';
import type { SettingsSection } from './navigation.js';
import type { TabKind } from './tabs.js';
import { t } from './i18n.js';

/**
 * The places 前進／後退 steps between (QC-141): a page from the sidebar, a
 * work's tab, or the asset viewer. Their key decides what counts as the same
 * step; the rest is what it takes to show the place again.
 */
export type HistoryPage =
  'library' | 'assets' | 'imports' | 'ai' | 'prompts' | 'proposals' | 'settings';

export type Place =
  | {
      kind: 'page';
      page: HistoryPage;
      /** 作品庫: 全部作品, 未分類, a project or 回收站. */
      scope?: LibraryScope;
      /** The project's name when it was visited, in case it is gone by the time the menu lists it. */
      projectName?: string;
      /** 素材庫 › 用到的素材 of a project (QC-062). */
      projectId?: string;
      /** The 設定 section a link opened (not part of the key: one 設定 step). */
      section?: SettingsSection;
    }
  | {
      kind: 'work';
      id: string;
      workKind: TabKind;
      title: string;
      /** Where its tab was, to put a closed tab back there. */
      tabIndex: number;
    }
  | {
      kind: 'asset';
      id: string;
      name: string;
      /** The 素材庫 the viewer was opened over. */
      projectId?: string;
    }
  | {
      /** 找相似 of an asset (QC-143): each reference asset is a step, so ⌘[ walks back. */
      kind: 'similar';
      id: string;
      name: string;
      projectId?: string;
    };

function scopeKey(scope: LibraryScope | undefined): string {
  if (scope === undefined) return 'all';
  return scope.kind === 'project' ? `project:${scope.id}` : scope.kind;
}

/**
 * Same key, same step: switching to the tab already in front, or paging to the
 * next picture in the viewer, is not a new step.
 */
export function placeKey(place: Place): string {
  switch (place.kind) {
    case 'work':
      return `work:${place.id}`;
    case 'asset':
      return `asset:${place.projectId ?? ''}`;
    case 'similar':
      return `similar:${place.id}`;
    case 'page':
      if (place.page === 'library') return `library:${scopeKey(place.scope)}`;
      if (place.page === 'assets') return `assets:${place.projectId ?? ''}`;
      return place.page;
  }
}

const PAGE_LABEL: Record<Exclude<HistoryPage, 'library'>, MessageKey> = {
  assets: 'shell.navAssets',
  imports: 'shell.navImports',
  ai: 'shell.navAi',
  prompts: 'shell.navPrompts',
  proposals: 'agents.nav',
  settings: 'shell.navSettings',
};

/** What the tooltip and the history menu call a place, in the language now in use. */
export function placeLabel(place: Place, projectName: (id: string) => string | null): string {
  switch (place.kind) {
    case 'work':
      return place.title.trim() === '' ? t('editor.untitled') : place.title;
    case 'asset':
      return t('shell.historyAsset', { name: place.name });
    case 'similar':
      return t('assets.similarToken', { name: place.name });
    case 'page': {
      if (place.page !== 'library') return t(PAGE_LABEL[place.page]);
      const scope = place.scope ?? { kind: 'all' };
      if (scope.kind === 'all') return t('shell.navAllWorks');
      if (scope.kind === 'trash') return t('shell.navTrash');
      if (scope.kind === 'unassigned') return t('projects.unassigned');
      return projectName(scope.id) ?? place.projectName ?? t('projects.projects');
    }
  }
}

/** The small word on the right of a history menu row. */
export function placeTag(place: Place): string | undefined {
  if (place.kind === 'work') return t('shell.historyTagWork');
  if (place.kind === 'asset' || place.kind === 'similar') return t('shell.historyTagAsset');
  if (place.page === 'library' && place.scope?.kind === 'project') {
    return t('shell.historyTagProject');
  }
  return undefined;
}

export function placeIcon(place: Place): IconName {
  if (place.kind === 'work')
    return place.workKind === 'video' ? 'video' : place.workKind === 'image' ? 'image' : 'doc';
  if (place.kind === 'asset') return 'image';
  if (place.kind === 'similar') return 'link';
  switch (place.page) {
    case 'library':
      return place.scope?.kind === 'trash' ? 'trash' : 'library';
    case 'assets':
      return 'assets';
    case 'imports':
      return 'imports';
    case 'ai':
      return 'spark';
    case 'prompts':
      return 'prompt';
    case 'proposals':
      return 'agentInbox';
    case 'settings':
      return 'settings';
  }
}
