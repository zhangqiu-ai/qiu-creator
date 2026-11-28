import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { Project } from '@qiu-creator/contracts';
import {
  Combobox,
  ComboboxContent,
  ComboboxCreate,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from '@ui-sdk/react/combobox';
import { createContext, useContext, useMemo, useState, useSyncExternalStore } from 'react';
import { useChangeEvents } from './events.js';
import { t } from './i18n.js';
import { Icon } from './Icon.js';
import { addToProject, removeFromProject, useNotice } from './project-actions.js';
import {
  projectColor,
  projectName,
  type ProjectsState,
  type ProjectsStore,
} from './projects-store.js';

/** The App's project list, for the editors (QC-062); null before the service answers. */
export const ProjectsContext = createContext<ProjectsStore | null>(null);

const NONE = (): (() => void) => () => undefined;
const EMPTY: ProjectsState = {
  projects: null,
  allCount: null,
  unassignedCount: null,
  trashCount: null,
  failed: false,
};
const EMPTY_STATE = () => EMPTY;

/** Live projects matching the typed text, and whether 新建「…」 is offered. */
export function filterProjects(
  projects: readonly Project[],
  query: string,
): { matches: Project[]; canCreate: boolean } {
  const q = query.trim().toLocaleLowerCase();
  const live = projects.filter((p) => !p.archived);
  const matches = q === '' ? live : live.filter((p) => p.name.toLocaleLowerCase().includes(q));
  const exact = live.some((p) => p.name.toLocaleLowerCase() === q);
  return { matches, canCreate: projectName(query) !== null && !exact };
}

/**
 * 所屬項目 in the editor's meta row: the work's projects as colour tags
 * (× takes it out of one), and 項目 opens a searchable checklist (↑↓ ↩, esc)
 * that applies at once, with 新建「…」 for a name not yet used.
 */
export function ProjectTags({
  client,
  workId,
  title,
  initial,
}: {
  client: CreatorHubClient;
  workId: string;
  title: string;
  initial: readonly string[] | undefined;
}) {
  const store = useContext(ProjectsContext);
  const s = useSyncExternalStore(store?.subscribe ?? NONE, store?.getSnapshot ?? EMPTY_STATE);
  const notify = useNotice();
  const [ids, setIds] = useState<readonly string[]>(initial ?? []);
  const [query, setQuery] = useState('');
  const [button, setButton] = useState<HTMLButtonElement | null>(null);

  const reread = () => {
    void client.works
      .get(workId)
      .then((w) => {
        setIds([...new Set(w.project_ids ?? [])]);
      })
      .catch(() => undefined);
  };
  // Changed from 作品庫, the sidebar or another device.
  useChangeEvents((event) => {
    if (event.entity === 'work' && event.entity_id === workId) {
      if (event.action === 'work.projects_changed') reread();
    } else if (event.entity === 'project') reread();
  });

  const projects = s.projects ?? [];
  const mine = ids
    .map((id) => projects.find((p) => p.id === id))
    .filter((p): p is Project => p !== undefined && !p.archived);
  const { matches, canCreate } = useMemo(() => filterProjects(projects, query), [projects, query]);
  const me = { id: workId, title, project_ids: ids };

  if (store === null) return null;

  const toggle = (p: Project) => {
    if (ids.includes(p.id)) {
      setIds((x) => x.filter((id) => id !== p.id));
      void removeFromProject(store, p, [me], notify, reread);
    } else {
      setIds((x) => (x.includes(p.id) ? x : [...x, p.id]));
      void addToProject(store, p, [me], notify).then(reread);
    }
  };
  const create = async () => {
    const name = projectName(query);
    if (name === null) return;
    try {
      const p = await store.create(name);
      await store.setMembership(p.id, [workId], true);
      setIds((x) => (x.includes(p.id) ? x : [...x, p.id]));
      setQuery('');
    } catch {
      notify({ message: t('common.cannotConnect'), tone: 'bad' });
    }
  };
  return (
    <div className="ptags">
      {mine.map((p) => (
        <span key={p.id} className="ptags__tag">
          <span className="ptags__dot" style={{ background: projectColor(p.color) }} />
          {p.name}
          <button
            type="button"
            className="ptags__x"
            aria-label={t('projects.removeFrom', { name: p.name })}
            onClick={() => {
              toggle(p);
            }}
          >
            <Icon name="close" size={10} />
          </button>
        </span>
      ))}
      {/*
        The popup, its search, ↑↓ ↩ and the chosen state are UI SDK's Combobox (QC-124):
        choosing toggles a project and keeps the list open, as before.
      */}
      <Combobox
        multiple
        keepQuery
        value={[...ids]}
        query={query}
        filter={false}
        autoHighlight
        onQueryChange={(next) => {
          setQuery(next);
        }}
        onOpenChange={(next) => {
          if (next) setQuery('');
        }}
        onOpenChangeComplete={(next) => {
          if (!next) button?.focus();
        }}
        onValueChange={(next) => {
          const changed =
            next.find((id) => !ids.includes(id)) ?? ids.find((id) => !next.includes(id));
          const p = projects.find((x) => x.id === changed);
          if (p !== undefined) toggle(p);
        }}
      >
        <ComboboxTrigger ref={setButton} className="btn btn--small btn--ghost ptags__add">
          <Icon name="plus" size={12} />
          {t('projects.projectButton')}
        </ComboboxTrigger>
        <ComboboxContent
          anchor={button}
          className="ptags__pop"
          aria-label={t('projects.addToProject')}
          side="bottom"
          align="end"
          sideOffset={4}
        >
          <ComboboxInput
            autoFocus
            className="input ptags__search"
            placeholder={t('projects.searchProjects')}
            aria-label={t('projects.searchProjects')}
          />
          <ComboboxList className="ptags__list">
            {matches.map((p) => (
              <ComboboxItem key={p.id} value={p.id} label={p.name} className="ptags__opt">
                <span
                  className={`ctx-menu__box ctx-menu__box--${String(ids.includes(p.id))}`}
                  aria-hidden="true"
                />
                <span className="ptags__dot" style={{ background: projectColor(p.color) }} />
                <span className="ptags__name">{p.name}</span>
              </ComboboxItem>
            ))}
            {canCreate && (
              <ComboboxCreate className="ptags__opt" onCreate={create}>
                <Icon name="plus" size={12} />
                <span className="ptags__name">
                  {t('projects.createNamed', { name: query.trim() })}
                </span>
              </ComboboxCreate>
            )}
          </ComboboxList>
          {matches.length === 0 && !canCreate && (
            <div className="ptags__empty faint">{t('projects.noProjects')}</div>
          )}
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
