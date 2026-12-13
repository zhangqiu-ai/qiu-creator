import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { AssetRecord, Project, Prompt, WorkListItem, WorkType } from '@qiu-creator/contracts';
import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from '@ui-sdk/react/command';
import { DialogTitle } from '@ui-sdk/react/dialog';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ModalShell } from './Dialog.js';
import { ASSET_KIND, WORK_TYPE } from './format.js';
import { Icon, type IconName } from './Icon.js';
import type { MessageKey } from '@qiu-creator/i18n';
import { t } from './i18n.js';
import { m } from './memory/messages.js';
import type { SettingsSection } from './navigation.js';

/*
 * QC-180: the one search, ⌘K or the sidebar's search, wherever the window is.
 * It finds works (title and text, the service's search), projects, assets
 * (the service's asset search), prompts, 設定 pages and a few commands, in
 * groups; ↑↓ and ↩ are UI SDK's Command, Esc and Tab staying inside are the
 * app's modal layer. The search runs once typing pauses (150 ms) and never in
 * the middle of an input-method composition; until the next results arrive
 * the last ones stay, and a slow search says so in the field after 300 ms.
 * 作品庫's own search (⌘F, the filter of that page) is unchanged.
 */

export type PaletteTarget =
  | { kind: 'work'; id: string }
  | { kind: 'project'; id: string }
  | { kind: 'asset'; id: string }
  | { kind: 'prompts' }
  | { kind: 'settings'; section: SettingsSection | null }
  | { kind: 'new'; type: WorkType }
  | { kind: 'page'; page: 'library' | 'assets' | 'imports' | 'ai' | 'proposals' | 'trash' };

const SEARCH_AFTER_MS = 150;
const BUSY_AFTER_MS = 300;
const PER_GROUP = 5;

interface Found {
  works: readonly WorkListItem[];
  assets: readonly AssetRecord[];
}
const NOTHING: Found = { works: [], assets: [] };

interface Static {
  value: string;
  label: string;
  icon: IconName;
  target: PaletteTarget;
}

const SETTINGS: readonly [SettingsSection | null, MessageKey | (() => string), IconName][] = [
  [null, 'shell.navSettings', 'settings'],
  ['appearance', 'settings.catAppearance', 'appearance'],
  ['ai', 'settings.catAi', 'spark'],
  ['memory', () => m('title'), 'follow'],
  ['publish', 'draft.catPublish', 'send'],
  ['agents', 'agents.catAgents', 'robot'],
  ['search', 'settings.catSearch', 'search'],
];

const COMMANDS: readonly [string, MessageKey, IconName, PaletteTarget][] = [
  ['new-article', 'library.newArticle', 'doc', { kind: 'new', type: 'article' }],
  ['new-image', 'library.newImage', 'image', { kind: 'new', type: 'image' }],
  ['new-video', 'library.newVideo', 'video', { kind: 'new', type: 'video' }],
  ['library', 'shell.navAllWorks', 'library', { kind: 'page', page: 'library' }],
  ['assets', 'shell.navAssets', 'image', { kind: 'page', page: 'assets' }],
  ['imports', 'shellV2.openImports', 'imports', { kind: 'page', page: 'imports' }],
  ['ai', 'shell.navAi', 'spark', { kind: 'page', page: 'ai' }],
  ['prompts', 'shellV2.openPrompts', 'prompt', { kind: 'prompts' }],
  ['proposals', 'agents.nav', 'agentInbox', { kind: 'page', page: 'proposals' }],
  ['trash', 'shell.navTrash', 'trash', { kind: 'page', page: 'trash' }],
];

/** Folded for matching names here: case and full-width letters (the service folds its own). */
const fold = (s: string): string => s.normalize('NFKC').toLowerCase();

export function SearchPalette({
  client,
  from,
  projects,
  onPick,
  onClose,
}: {
  client: CreatorHubClient;
  /** How it was opened: the sidebar's 搜尋 field, or ⌘K. */
  from: 'field' | 'key';
  projects: readonly Project[];
  onPick: (target: PaletteTarget) => void;
  onClose: () => void;
}) {
  // What the field shows, and what is searched: the latter only after a composition ends.
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const composing = useRef(false);
  const [found, setFound] = useState<Found>(NOTHING);
  const [busy, setBusy] = useState(false);
  const [prompts, setPrompts] = useState<readonly Prompt[]>([]);
  const panel = useRef<HTMLDivElement>(null);
  // Esc or a press beside it gives focus back to what opened it (as the app's dialogs do);
  // picking a result leaves focus to the page it opens.
  const opener = useRef(document.activeElement);
  const picked = useRef(false);
  // QC-182 F1: opened from the sidebar's 搜尋, it grows from there (its top left); from ⌘K (F2),
  // from the top centre, as dialogs do.
  useLayoutEffect(() => {
    const field = from === 'field' ? document.querySelector('.v2-sb__search') : null;
    const box = panel.current;
    if (!(field instanceof HTMLElement) || box === null) return;
    const a = field.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    box.style.transformOrigin = `${String(Math.round(a.left - b.left))}px ${String(Math.round(a.top - b.top))}px`;
    box.dataset['from'] = 'field';
  }, [from]);
  useEffect(() => {
    const back = opener.current;
    return () => {
      if (!picked.current && back instanceof HTMLElement) back.focus();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void client.ai.prompts.list().then(
      (r) => {
        if (alive) setPrompts(r.items);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [client]);

  // The service's search: after a pause; a newer term cancels the older request, and the
  // results on screen stay until the new ones are in (no blank list in between).
  useEffect(() => {
    const q = term.trim();
    if (q === '') {
      setFound(NOTHING);
      setBusy(false);
      return;
    }
    // A request for an older term may still answer: it is dropped, never shown over a newer one.
    let stale = false;
    const slow = setTimeout(() => {
      setBusy(true);
    }, BUSY_AFTER_MS);
    void Promise.all([
      client.works.list({ q, limit: PER_GROUP }),
      client.assets.list({ q, limit: PER_GROUP }),
    ]).then(
      ([works, assets]) => {
        if (stale) return;
        clearTimeout(slow);
        setBusy(false);
        setFound({ works: works.items, assets: assets.items });
      },
      () => {
        if (stale) return;
        clearTimeout(slow);
        setBusy(false);
      },
    );
    return () => {
      stale = true;
      clearTimeout(slow);
    };
  }, [client, term]);

  const schedule = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (schedule.current !== null) clearTimeout(schedule.current);
    },
    [],
  );
  const searchSoon = (next: string) => {
    if (schedule.current !== null) clearTimeout(schedule.current);
    schedule.current = setTimeout(() => {
      setTerm(next);
    }, SEARCH_AFTER_MS);
  };

  const needle = fold(query.trim());
  const matches = (label: string) => needle === '' || fold(label).includes(needle);
  const projectRows = useMemo(
    () =>
      needle === ''
        ? []
        : projects.filter((p) => p.archived_at == null && fold(p.name).includes(needle)),
    [projects, needle],
  );
  const promptRows = needle === '' ? [] : prompts.filter((p) => fold(p.name).includes(needle));
  const settingRows: Static[] = SETTINGS.map(([section, key, icon]) => ({
    value: `settings:${section ?? ''}`,
    label: typeof key === 'function' ? key() : t(key),
    icon,
    target: { kind: 'settings' as const, section },
  })).filter((s) => matches(s.label));
  const commandRows: Static[] = COMMANDS.map(([id, key, icon, target]) => ({
    value: `cmd:${id}`,
    label: t(key),
    icon,
    target,
  })).filter((c) => matches(c.label));

  const targets = new Map<string, PaletteTarget>();
  for (const w of found.works) targets.set(`work:${w.id}`, { kind: 'work', id: w.id });
  for (const p of projectRows.slice(0, PER_GROUP))
    targets.set(`project:${p.id}`, { kind: 'project', id: p.id });
  for (const a of found.assets) targets.set(`asset:${a.id}`, { kind: 'asset', id: a.id });
  for (const p of promptRows.slice(0, PER_GROUP))
    targets.set(`prompt:${p.id}`, { kind: 'prompts' });
  for (const s of [...settingRows, ...commandRows]) targets.set(s.value, s.target);

  const group = (label: string, children: React.ReactNode[]) =>
    children.length === 0 ? null : (
      <CommandGroup className="palette__group">
        <CommandGroupLabel className="palette__group-h">{label}</CommandGroupLabel>
        {children}
      </CommandGroup>
    );
  const row = (value: string, label: string, icon: IconName, detail?: string) => (
    <CommandItem key={value} value={value} label={label} className="pop__item palette__item">
      <Icon name={icon} size={16} />
      <span className="palette__label">{label}</span>
      {detail !== undefined && detail !== '' && <span className="palette__detail">{detail}</span>}
    </CommandItem>
  );
  const nothing = needle !== '' && targets.size === 0 && !busy;

  return (
    <ModalShell
      dismissible
      onClose={onClose}
      initialFocus={() => panel.current?.querySelector<HTMLElement>('input')}
    >
      {/* A press beside the palette closes it, as Esc does. */}
      <div className="palette__away" aria-hidden="true" onPointerDown={onClose} />
      <div
        ref={panel}
        className="dialog palette"
        // Esc closes it at once, text in the field or not (as the tab list's search does);
        // never while an input method is composing.
        onKeyDownCapture={(e) => {
          if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      >
        <DialogTitle className="visually-hidden">{t('shellV2.paletteTitle')}</DialogTitle>
        <Command
          query={query}
          filter={false}
          autoHighlight
          onQueryChange={(next) => {
            setQuery(next);
            if (!composing.current) searchSoon(next);
          }}
          onAction={(value) => {
            const target = targets.get(value);
            if (target === undefined) return;
            picked.current = true;
            onPick(target);
          }}
        >
          <div className="palette__field" data-busy={busy ? '' : undefined}>
            <Icon name="search" size={16} />
            <CommandInput
              className="palette__input"
              aria-label={t('shellV2.paletteTitle')}
              placeholder={t('shellV2.palettePlaceholder')}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={(e) => {
                composing.current = false;
                searchSoon(e.currentTarget.value);
              }}
            />
            {busy && <span className="spin palette__busy" aria-hidden="true" />}
          </div>
          <CommandList className="palette__list" aria-label={t('shellV2.paletteTitle')}>
            {group(
              t('shell.groupWorks'),
              found.works.map((w) =>
                row(`work:${w.id}`, w.title, WORK_TYPE[w.type].icon, WORK_TYPE[w.type].label),
              ),
            )}
            {group(
              t('projects.projects'),
              projectRows.slice(0, PER_GROUP).map((p) => row(`project:${p.id}`, p.name, 'folder')),
            )}
            {group(
              t('shellV2.paletteAssets'),
              found.assets.map((a) =>
                row(
                  `asset:${a.id}`,
                  a.original_name ?? a.path.split('/').pop() ?? a.id,
                  'image',
                  ASSET_KIND[a.kind].label,
                ),
              ),
            )}
            {group(
              t('shellV2.palettePrompts'),
              promptRows
                .slice(0, PER_GROUP)
                .map((p) => row(`prompt:${p.id}`, p.name, 'prompt', t('shellV2.openPrompts'))),
            )}
            {group(
              t('shellV2.paletteCommands'),
              commandRows.map((c) => row(c.value, c.label, c.icon)),
            )}
            {group(
              t('shell.navSettings'),
              settingRows.map((s) => row(s.value, s.label, s.icon)),
            )}
          </CommandList>
          {nothing && (
            <p className="palette__empty" role="status">
              {t('shellV2.paletteNothing', { query: query.trim() })}
            </p>
          )}
        </Command>
      </div>
    </ModalShell>
  );
}
