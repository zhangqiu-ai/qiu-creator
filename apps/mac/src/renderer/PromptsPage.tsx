import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import {
  PROMPT_CONTENT_MAX,
  PROMPT_NAME_MAX,
  type AiOutputLanguage,
  type Prompt,
  type PromptScene,
} from '@qiu-creator/contracts';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEventHandler,
  type ReactNode,
  type RefObject,
} from 'react';
import { languageName, modelShort } from './AiChoices.js';
import { localizedPrompt, useAiLibrary } from './ai-library.js';
import { messageOf, type AiBlock } from './ai-session.js';
import { PromptHistory } from './PromptHistory.js';
import { promptAiFor, type PromptAiState, type PromptWrite } from './prompt-ai.js';
import { TechnicalDetails } from './TechnicalDetails.js';
import { anchorOf, ContextMenu, type MenuAnchor, type MenuEntry } from './ContextMenu.js';
import { Dialog } from './Dialog.js';
import { useChangeEvents } from './events.js';
import { currentLocale, formatWhen, t } from './i18n.js';
import { Icon } from './Icon.js';
import { sortTransition } from './dnd-motion.js';
import {
  DragArea,
  SortableList,
  translateCss,
  useSortable,
  type Announcements,
  type DragEvent,
} from './drag.js';
import { useMotionMode } from './motion-mode.js';
import { useNotice } from './project-actions.js';
import { Highlighted, SCENE_ICON, SCENE_LABEL } from './PromptPicker.js';
import {
  afterRemoval,
  customIds,
  draftChanged,
  draftOf,
  dropCustom,
  emptyDraft,
  exportFileName,
  firstSelection,
  groupNames,
  groupPrompts,
  insertVariable,
  modelFromKey,
  modelKey,
  moveCustom,
  parseImport,
  previewLine,
  sameDraft,
  savable,
  splitVariables,
  VARIABLE_CHIPS,
  type PromptDraft,
} from './prompts-page.js';
import './prompts.css';
import { isV2 } from './shell.js';
import { useFitRow } from './ui/fit-row.js';
import { cutTipIf } from './ui/Truncate.js';

/**
 * Prompt 庫 (QC-075, approved prototype PT-20261122-003): the prompts the
 * toolbar and the AI panel offer. Built-ins are read-only and can be copied;
 * custom prompts are edited here, dragged into order, exported and imported,
 * and AI can draft or rewrite one — always as a candidate with a diff, kept
 * only on 保留 (DESIGN.md 互動合約: AI never overwrites what the user wrote).
 */

/** How long after the last keystroke a change is saved. */
const SAVE_AFTER_MS = 600;
/** How long an exported file's blob URL is kept, so the download can read it. */
const REVOKE_AFTER_MS = 60_000;

const SCENES: readonly PromptScene[] = ['selection', 'full', 'title', 'image'];
const LANGUAGES: readonly AiOutputLanguage[] = ['follow', 'zh-Hans', 'zh-Hant', 'en'];

/** The built-ins' padlock; drawn here in the shared icon style (24×24, 1.8 stroke). */
function LockMark() {
  return (
    <svg
      className="icon pl__lock"
      width={13}
      height={13}
      viewBox="0 0 24 24"
      role="img"
      aria-label={t('prompts.builtin')}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

/** What the editor is showing: a saved prompt, or a new one not yet created. */
type Selection = { kind: 'prompt'; id: string } | { kind: 'draft'; key: string } | null;

let drafts = 0;
/** Each new prompt gets its own name for the AI session, so one never takes another's text. */
const newDraftKey = (): string => `draft:${String((drafts += 1))}`;

const NO_SUBSCRIBE = () => () => undefined;
const NO_AI_STATE: PromptAiState = { running: null, write: null, problem: null, editor: null };
const NO_AI = () => NO_AI_STATE;

export function PromptsPage({
  client,
  onOpenAiServices,
}: {
  client: CreatorHubClient | null;
  onOpenAiServices: () => void;
}) {
  const { library, state } = useAiLibrary();
  const notify = useNotice();
  const prompts = state.prompts ?? [];
  const builtins = prompts.filter((p) => p.builtin);
  const customs = prompts.filter((p) => !p.builtin);

  const [selection, setSelection] = useState<Selection>(null);
  const [draft, setDraft] = useState<PromptDraft>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [conflict, setConflict] = useState<Prompt | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState('');
  const [closed, setClosed] = useState<readonly string[]>([]);
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const [confirming, setConfirming] = useState<Prompt | null>(null);
  const [description, setDescription] = useState('');
  const [block, setBlock] = useState<AiBlock | null>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const sceneRow = useFitRow(isV2());
  const started = useRef(false);

  const base = useMemo(
    () =>
      selection?.kind === 'prompt' ? (prompts.find((p) => p.id === selection.id) ?? null) : null,
    [prompts, selection],
  );
  const editing = selection?.kind === 'draft' || (base !== null && !base.builtin);
  /** The open editor, as the AI session names it. */
  const target =
    selection === null ? null : selection.kind === 'prompt' ? selection.id : selection.key;
  const assistant = useMemo(
    () => (client === null || library === null ? null : promptAiFor(client, library)),
    [client, library],
  );
  const ai = useSyncExternalStore(
    assistant?.subscribe ?? NO_SUBSCRIBE,
    assistant?.getSnapshot ?? NO_AI,
  );
  /** AI is writing into the open editor: nothing is typed over it. */
  const locked = target !== null && ai.running === target;
  const dirty =
    base === null ? selection?.kind === 'draft' && savable(draft) : draftChanged(draft, base);

  useEffect(() => {
    void library?.loadModels();
  }, [library]);

  const open = useCallback((prompt: Prompt) => {
    setSelection({ kind: 'prompt', id: prompt.id });
    setDraft(draftOf(prompt));
    setSaving(false);
    setFailed(false);
    setConflict(null);
    setDescription('');
  }, []);

  const newPrompt = useCallback(() => {
    setSelection({ kind: 'draft', key: newDraftKey() });
    setDraft(emptyDraft());
    setSaving(false);
    setFailed(false);
    setConflict(null);
    setDescription('');
  }, []);

  const openFirst = useCallback(
    (list: readonly Prompt[]) => {
      const first = list.find((p) => p.id === firstSelection(list));
      if (first !== undefined) open(first);
    },
    [open],
  );

  const seen = useRef<Prompt | null>(null);

  // What AI wrote (or 撤銷 brought back) into the open editor. Declared before the
  // next effect, which must not read the same change as one from elsewhere.
  const applied = useRef(ai.editor?.seq ?? 0);
  const justApplied = useRef(false);
  useEffect(() => {
    const update = ai.editor;
    if (update === null || update.seq === applied.current) return;
    applied.current = update.seq;
    if (update.from !== target) return;
    justApplied.current = true;
    if ('prompt' in update) {
      seen.current = update.prompt;
      setSelection({ kind: 'prompt', id: update.prompt.id });
      setDraft(draftOf(update.prompt));
      setDescription('');
    } else {
      seen.current = null;
      setSelection({ kind: 'draft', key: update.target });
      setDraft(update.draft);
    }
    setConflict(null);
    setFailed(false);
  }, [ai.editor, target]);

  // The open prompt follows changes made elsewhere (QC-140): taken over when there
  // is nothing unsaved, offered as a conflict when there is, left when deleted.
  useEffect(() => {
    if (justApplied.current) {
      justApplied.current = false;
      return;
    }
    if (saving || locked || state.prompts === null || selection?.kind !== 'prompt') return;
    const before = seen.current;
    if (base === null) {
      // A new one the list does not have yet is waited for.
      if (before?.id === selection.id) openFirst(state.prompts);
      return;
    }
    seen.current = base;
    if (before === null || before.id !== base.id) return;
    if (before.revision === base.revision && before.name === base.name) return;
    if (base.builtin || sameDraft(draft, draftOf(before))) setDraft(draftOf(base));
    else if (draftChanged(draft, base)) setConflict(base);
  }, [base, draft, locked, openFirst, saving, selection, state.prompts]);

  // The page opens on a prompt, unless a new one was already started.
  useEffect(() => {
    if (started.current || state.prompts === null) return;
    started.current = true;
    if (selection === null) openFirst(state.prompts);
  }, [openFirst, selection, state.prompts]);

  const edit = useCallback((patch: Partial<PromptDraft>) => {
    setFailed(false);
    setDraft((old) => ({ ...old, ...patch }));
  }, []);

  // ---- Saving ------------------------------------------------------------------------------

  const save = useCallback(
    async (over?: Prompt, fields: PromptDraft = draft): Promise<Prompt | null> => {
      if (client === null || library === null) return null;
      const against = over ?? base;
      if (!savable(fields)) return null;
      const sent = fields;
      setSaving(true);
      try {
        const body = {
          name: fields.name,
          content: fields.content,
          scene: fields.scene,
          group: fields.group.trim() === '' ? null : fields.group.trim(),
          model: fields.model,
          language: fields.language,
        };
        const saved =
          against === null
            ? await library.createPrompt(body)
            : await client.ai.prompts.patch(against.id, {
                ...body,
                base_revision: against.revision,
              });
        if (against !== null) await library.loadPrompts();
        // Our own save is not a change from elsewhere.
        seen.current = saved;
        // Anything typed while the save was in flight stays; it is saved next.
        setDraft((current) => (sameDraft(current, sent) ? draftOf(saved) : current));
        setSelection({ kind: 'prompt', id: saved.id });
        setConflict(null);
        setFailed(false);
        return saved;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          // Changed elsewhere (DESIGN.md 儲存衝突): nothing is overwritten and the
          // text stays in the field; the user picks which version to keep.
          await library.loadPrompts();
          const fresh = await client.ai.prompts.list().then(
            (r) => r.items.find((p) => p.id === against?.id) ?? null,
            () => null,
          );
          setConflict(fresh);
        } else {
          setFailed(true);
          notify({ message: messageOf(err), tone: 'bad' });
        }
        return null;
      } finally {
        setSaving(false);
      }
    },
    [base, client, draft, library, notify],
  );

  // Autosave: a short while after the last keystroke, never while a conflict waits.
  useEffect(() => {
    if (!editing || locked || !dirty || saving || conflict !== null || failed) return;
    if (!savable(draft)) return;
    const timer = setTimeout(() => {
      void save();
    }, SAVE_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [conflict, dirty, draft, editing, failed, locked, save, saving]);

  const saveChip = (): { label: string; tone: string } | null => {
    if (conflict !== null) return { label: t('prompts.conflict'), tone: 'chip--warn' };
    if (failed) return { label: t('prompts.saveFailed'), tone: 'chip--bad' };
    if (saving) return { label: t('prompts.saving'), tone: '' };
    if (dirty) return { label: t('prompts.unsaved'), tone: '' };
    if (base !== null) return { label: t('prompts.saved'), tone: 'chip--ok' };
    return null;
  };

  // ---- List actions ------------------------------------------------------------------------

  const reorder = async (ids: readonly string[]): Promise<void> => {
    if (client === null || library === null) return;
    try {
      await client.ai.prompts.reorder([...ids]);
      await library.loadPrompts();
    } catch (err) {
      notify({ message: messageOf(err), tone: 'bad' });
    }
  };

  const duplicate = async (prompt: Prompt): Promise<void> => {
    if (client === null || library === null) return;
    try {
      const copy = await client.ai.prompts.duplicate(prompt.id);
      await library.loadPrompts();
      open(copy);
    } catch (err) {
      notify({ message: messageOf(err), tone: 'bad' });
    }
  };

  const remove = async (prompt: Prompt): Promise<void> => {
    if (client === null || library === null) return;
    const next = afterRemoval(prompts, prompt.id);
    try {
      await client.ai.prompts.remove(prompt.id);
      await library.loadPrompts();
      const list = (await client.ai.prompts.list()).items.map((p) =>
        localizedPrompt(p, currentLocale()),
      );
      const pick = next === null ? null : (list.find((p) => p.id === next) ?? null);
      if (pick === null) openFirst(list);
      else open(pick);
    } catch (err) {
      notify({ message: messageOf(err), tone: 'bad' });
    }
  };

  // ---- Export and import -------------------------------------------------------------------

  const exportAll = async (): Promise<void> => {
    if (client === null) return;
    try {
      const file = await client.ai.prompts.exportAll();
      const url = URL.createObjectURL(
        new Blob([`${JSON.stringify(file, null, 2)}\n`], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = exportFileName(new Date());
      link.click();
      // The download reads the blob after the click returns, so it is let go of later.
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, REVOKE_AFTER_MS);
    } catch (err) {
      notify({ message: messageOf(err), tone: 'bad' });
    }
  };

  const importFile = async (file: File): Promise<void> => {
    if (client === null || library === null) return;
    const parsed = parseImport(await file.text());
    if (parsed === null) {
      notify({ message: t('prompts.importFailed'), tone: 'bad' });
      return;
    }
    try {
      const result = await client.ai.prompts.import(parsed);
      await library.loadPrompts();
      const first = result.items[0];
      if (first !== undefined) open(first);
      // Only the renamed copies are news: the list shows what came in.
      if (result.renamed > 0) {
        notify({
          message: t('prompts.importedRenamed', {
            count: result.imported,
            renamed: result.renamed,
          }),
        });
      }
    } catch (err) {
      notify({ message: messageOf(err), tone: 'bad' });
    }
  };

  // ---- AI (QC-144) ------------------------------------------------------------------------

  useChangeEvents((event) => {
    if (event.entity !== 'job' || !event.action.startsWith('ai_job.')) return;
    assistant?.jobChanged(event.entity_id);
  });

  const asking = useRef(false);
  const generate = async (): Promise<void> => {
    const words = description.trim();
    if (assistant === null || target === null || words === '') return;
    if (ai.running !== null || asking.current) return;
    asking.current = true;
    setBlock(null);
    try {
      // The AI reads the saved prompt, so what is typed is saved first. A new one
      // with text but no name gets one to be saved under, which the AI replaces.
      const unnamed = base === null && draft.content.trim() !== '' && draft.name.trim() === '';
      const fields = unnamed ? { ...draft, name: t('prompts.untitled') } : draft;
      let against = base;
      let from = target;
      if (savable(fields) && (against === null || draftChanged(fields, against))) {
        against = await save(undefined, fields);
        if (against === null) return;
        from = against.id;
        if (unnamed) setDraft(draftOf(against));
      }
      setBlock(
        await assistant.ask({
          target: from,
          against,
          draft: fields,
          description: words,
          placeholderName: unnamed,
        }),
      );
    } catch (err) {
      notify({ message: messageOf(err), tone: 'bad' });
    } finally {
      asking.current = false;
    }
  };

  const attempt = (work: Promise<void> | undefined): void => {
    work?.catch((err: unknown) => {
      notify({ message: messageOf(err), tone: 'bad' });
    });
  };

  /** The bar's 撤銷 is offered while the editor still shows exactly what was written. */
  const written =
    ai.write !== null &&
    base !== null &&
    ai.write.after.id === base.id &&
    ai.write.after.revision === base.revision &&
    !draftChanged(draft, ai.write.after)
      ? ai.write
      : null;
  const problem = ai.problem !== null && ai.problem.target === target ? ai.problem : null;

  // ---- List ---------------------------------------------------------------------------------

  const groups = groupPrompts(prompts, hits, {
    builtin: t('prompts.builtin'),
    ungrouped: t('prompts.ungrouped'),
  });
  const ids = customIds(prompts);
  const sortableIds = groups.flatMap((g) =>
    g.builtin || closed.includes(g.key) ? [] : g.items.map((p) => p.id),
  );
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('prompts.dndPicked', { name: nameOf(prompts, active.id) }),
    onDragOver: ({ active, over }) =>
      over === null
        ? t('prompts.dndPicked', { name: nameOf(prompts, active.id) })
        : t('prompts.dndPosition', {
            name: nameOf(prompts, active.id),
            position: ids.indexOf(over.id) + 1,
            total: ids.length,
          }),
    onDragEnd: ({ active }) => t('prompts.dndDropped', { name: nameOf(prompts, active.id) }),
    onDragCancel: ({ active }) => t('prompts.dndCancelled', { name: nameOf(prompts, active.id) }),
  };

  const onRowKey = (e: ReactKeyboardEvent<HTMLButtonElement>, prompt: Prompt): void => {
    if (e.nativeEvent.isComposing || prompt.builtin) return;
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const order = moveCustom(prompts, prompt.id, e.key === 'ArrowUp' ? -1 : 1);
    if (order.join() === ids.join()) return;
    void reorder(order).then(() => {
      requestAnimationFrame(() => {
        // Only give focus back if moving the row lost it. By the time the
        // order is saved and reloaded the user may be typing in the search box
        // or elsewhere; pulling focus back to the row would eat their keys
        // (QC-199).
        const active = document.activeElement;
        if (active !== null && active !== document.body) return;
        document.querySelector<HTMLElement>(`[data-prompt-row="${prompt.id}"]`)?.focus();
      });
    });
  };

  const row = (prompt: Prompt, drag: RowDrag | null): ReactNode =>
    cutTipIf(
      isV2(),
      [{ selector: '.pl__tx > b', text: prompt.name }],
      <button
        ref={drag?.ref}
        type="button"
        data-prompt-row={prompt.id}
        className={[
          'pl__row',
          drag?.dragging === true ? 'pl__row--dragging' : '',
          !prompt.builtin ? 'pl__row--sortable' : '',
        ]
          .filter((c) => c !== '')
          .join(' ')}
        style={drag?.style}
        aria-current={selection?.kind === 'prompt' && selection.id === prompt.id}
        {...(prompt.builtin ? {} : { 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown' })}
        onPointerDown={drag?.onPointerDown}
        onKeyDown={(e) => {
          onRowKey(e, prompt);
        }}
        onClick={() => {
          open(prompt);
        }}
      >
        <span className="pl__icon">
          <Icon name={SCENE_ICON[prompt.scene]} size={14} />
        </span>
        <span className="pl__tx">
          <b>
            <Highlighted text={prompt.name} query={hits} />
          </b>
          <span>
            <Highlighted text={previewLine(prompt.content)} query={hits} />
          </span>
        </span>
        {prompt.builtin && <LockMark />}
      </button>,
    );

  const list = (
    <section className="pl__list" aria-label={t('prompts.listLabel')}>
      <div className="pl__top">
        <label className="search">
          <Icon name="search" />
          <span className="visually-hidden">{t('prompts.search')}</span>
          <input
            type="search"
            placeholder={t('prompts.search')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!(e.nativeEvent as InputEvent).isComposing) setHits(e.target.value);
            }}
            onCompositionEnd={(e) => {
              setHits(e.currentTarget.value);
            }}
          />
        </label>
      </div>
      <div className="pl__scroll">
        {groups.map((group) => {
          const shut = closed.includes(group.key);
          return (
            <div key={group.key}>
              <div className="pl__group">
                <button
                  type="button"
                  aria-expanded={!shut}
                  aria-label={t('prompts.groupToggle', { name: group.name })}
                  onClick={() => {
                    setClosed((old) =>
                      old.includes(group.key)
                        ? old.filter((k) => k !== group.key)
                        : [...old, group.key],
                    );
                  }}
                >
                  <Icon name={shut ? 'chevronRight' : 'chevronDown'} size={12} />
                  {group.name}
                </button>
                <span className="pl__group-n">{group.items.length}</span>
              </div>
              {!shut && (
                <ul className="pl__items">
                  {group.items.map((prompt) => (
                    <li key={prompt.id}>
                      {prompt.builtin ? (
                        row(prompt, null)
                      ) : (
                        <SortableRow id={prompt.id}>{(drag) => row(prompt, drag)}</SortableRow>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        {groups.length === 0 && (
          <div className="pl__none">
            {t('prompts.noHits', { q: hits.trim() })}
            <div className="pl__empty-acts">
              <button
                type="button"
                className="btn btn--small"
                onClick={() => {
                  setQuery('');
                  setHits('');
                }}
              >
                {t('prompts.clearSearch')}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );

  const chip = saveChip();

  const variableChip = (chipDef: (typeof VARIABLE_CHIPS)[number]) => (
    <button
      key={chipDef.token}
      type="button"
      className="pl__var"
      disabled={!editing || locked}
      title={t(VARIABLE_HINT[chipDef.variable])}
      aria-label={t('prompts.insertVariable', { name: chipDef.token })}
      onClick={() => {
        const field = contentRef.current;
        const at = field?.selectionStart ?? draft.content.length;
        const to = field?.selectionEnd ?? at;
        const next = insertVariable(draft.content, at, to, chipDef.token);
        edit({ content: next.content });
        // The caret is put back in the same commit as the text, so
        // typing straight after a chip lands after it.
        setCaret(next.caret);
      }}
    >
      {chipDef.token}
    </button>
  );
  return (
    <main className="page page--prompts" aria-label={t('prompts.title')}>
      <header className="page__header">
        <h1 className="page__title" tabIndex={-1}>
          {t('prompts.title')}
        </h1>
        <span className="page__count">
          {t('prompts.counts', { builtin: builtins.length, custom: customs.length })}
        </span>
        <div className="page__tools">
          <button
            type="button"
            className="btn btn--ghost btn--icon"
            aria-label={t('prompts.moreActions')}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            onClick={(e) => {
              setMenu(menu === null ? anchorOf(e) : null);
            }}
          >
            <Icon name="more" />
          </button>
          <button type="button" className="btn btn--primary" onClick={newPrompt}>
            <Icon name="plus" />
            {t('prompts.newPrompt')}
          </button>
        </div>
      </header>

      <div className="pl">
        <DragArea
          announcements={announcements}
          onDragEnd={(e: DragEvent) => {
            if (e.over === null) return;
            const order = dropCustom(prompts, e.active.id, e.over.id);
            if (order !== null) void reorder(order);
          }}
        >
          <SortableList items={sortableIds} strategy="vertical">
            {list}
          </SortableList>
        </DragArea>

        <section className="pl__editor" aria-label={t('prompts.editorLabel')}>
          {selection === null || (base === null && selection.kind === 'prompt') ? null : (
            <div className="pl__in">
              <div className="pl__head">
                <input
                  className="pl__name"
                  value={draft.name}
                  maxLength={PROMPT_NAME_MAX}
                  readOnly={!editing || locked}
                  aria-label={t('prompts.name')}
                  placeholder={t('prompts.namePlaceholder')}
                  onChange={(e) => {
                    edit({ name: e.target.value });
                  }}
                />
                {base?.builtin === true && (
                  <>
                    <span className="chip">{t('prompts.builtin')}</span>
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => {
                        void duplicate(base);
                      }}
                    >
                      <Icon name="copy" size={14} />
                      {t('prompts.duplicate')}
                    </button>
                  </>
                )}
                {editing && chip !== null && (
                  <span className={`chip ${chip.tone}`} role="status">
                    {chip.label}
                  </span>
                )}
                {base !== null && !base.builtin && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--icon btn--small"
                    aria-label={t('common.delete')}
                    onClick={() => {
                      setConfirming(base);
                    }}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </div>

              {conflict !== null && (
                <div className="pl__conflict" role="alert">
                  <Icon name="alert" size={14} />
                  <span>{t('prompts.conflict')}</span>
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() => {
                      const theirs = conflict;
                      setConflict(null);
                      setDraft(draftOf(theirs));
                      setSelection({ kind: 'prompt', id: theirs.id });
                    }}
                  >
                    {t('prompts.conflictTheirs')}
                  </button>
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() => {
                      const theirs = conflict;
                      setConflict(null);
                      void save(theirs);
                    }}
                  >
                    {t('prompts.conflictMine')}
                  </button>
                </div>
              )}

              <div className="pl__field">
                <div className="pl__label">
                  {t('prompts.content')}
                  {editing && base !== null && assistant !== null && client !== null && (
                    <PromptHistory
                      key={base.id}
                      client={client}
                      promptId={base.id}
                      disabled={ai.running !== null || dirty || saving}
                      onRestore={(before) => {
                        attempt(assistant.restore(base, before));
                      }}
                    />
                  )}
                  <span className="pl__vars">
                    {(isV2() ? VARIABLE_CHIPS.slice(0, -2) : VARIABLE_CHIPS).map(variableChip)}
                    {isV2() && (
                      // v2 (QC-161 M2-4): the last two wrap as a pair, never one alone on a line.
                      <span className="tags__tail">
                        {VARIABLE_CHIPS.slice(-2).map(variableChip)}
                      </span>
                    )}
                  </span>
                </div>
                <div className="pl__box">
                  <ContentField
                    ref={contentRef}
                    value={draft.content}
                    readOnly={!editing || locked}
                    placeholder={editing ? t('prompts.contentPlaceholder') : ''}
                    caret={caret}
                    onCaretApplied={() => {
                      setCaret(null);
                    }}
                    onChange={(content) => {
                      edit({ content });
                    }}
                  />
                  {editing && (
                    <>
                      <PromptStatus
                        write={written}
                        problem={problem}
                        onUndo={() => {
                          attempt(assistant?.undo());
                        }}
                      />
                      {block === null ? (
                        <div className="pl__ask">
                          <Icon name="spark" size={14} />
                          <input
                            className="pl__ask-input"
                            data-prompt-description=""
                            value={description}
                            maxLength={2000}
                            readOnly={locked}
                            aria-label={t('prompts.askLabel')}
                            placeholder={t('prompts.askPlaceholder')}
                            onChange={(e) => {
                              setDescription(e.target.value);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                void generate();
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="btn btn--primary btn--small"
                            disabled={ai.running !== null || description.trim() === ''}
                            onClick={() => {
                              void generate();
                            }}
                          >
                            {locked && <span className="spin" aria-hidden="true" />}
                            {locked ? t('prompts.generating') : t('prompts.generate')}
                          </button>
                        </div>
                      ) : (
                        <div className="pl__ask">
                          <span className="muted">{t('prompts.aiNoService')}</span>
                          <button
                            type="button"
                            className="btn btn--small"
                            onClick={onOpenAiServices}
                          >
                            {t('prompts.openAiServices')}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div className="pl__field">
                <span className="pl__label">{t('prompts.scene')}</span>
                <div ref={sceneRow} className="seg" role="group" aria-label={t('prompts.scene')}>
                  {SCENES.map((scene) => (
                    <button
                      key={scene}
                      type="button"
                      aria-pressed={draft.scene === scene}
                      disabled={!editing || locked}
                      onClick={() => {
                        edit({ scene });
                      }}
                    >
                      <Icon name={SCENE_ICON[scene]} size={14} />
                      {t(SCENE_LABEL[scene])}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pl__row2">
                <div className="pl__field">
                  <label className="pl__label" htmlFor="pl-model">
                    {t('prompts.model')}
                  </label>
                  <select
                    id="pl-model"
                    className="pl__select"
                    disabled={!editing || locked}
                    value={modelKey(draft.model)}
                    onChange={(e) => {
                      edit({ model: modelFromKey(e.target.value) });
                    }}
                  >
                    <option value="">{t('prompts.modelToolbar')}</option>
                    {(state.models?.items ?? [])
                      .filter((m) => m.kind !== 'image')
                      .map((m) => (
                        <option
                          key={modelKey({ provider: m.provider, model: m.model })}
                          value={modelKey({ provider: m.provider, model: m.model })}
                        >
                          {modelShort({ provider: m.provider, model: m.model })}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="pl__field">
                  <label className="pl__label" htmlFor="pl-lang">
                    {t('ai.langLabel')}
                  </label>
                  <select
                    id="pl-lang"
                    className="pl__select"
                    disabled={!editing || locked}
                    value={draft.language ?? ''}
                    onChange={(e) => {
                      const value = e.target.value;
                      edit({
                        language: LANGUAGES.find((l) => l === value) ?? null,
                      });
                    }}
                  >
                    <option value="">{t('prompts.languageGlobal')}</option>
                    {LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang === 'follow' ? t('ai.langFollow') : languageName(lang)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="pl__row2">
                <div className="pl__field">
                  <label className="pl__label" htmlFor="pl-group">
                    {t('prompts.group')}
                  </label>
                  <input
                    id="pl-group"
                    className="pl__text"
                    list="pl-groups"
                    value={draft.group}
                    readOnly={!editing || locked}
                    placeholder={t('prompts.groupPlaceholder')}
                    onChange={(e) => {
                      edit({ group: e.target.value });
                    }}
                  />
                  <datalist id="pl-groups">
                    {groupNames(prompts).map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </div>
                <div className="pl__field">
                  <span className="pl__label">{t('prompts.used')}</span>
                  <span className="pl__used">
                    {base === null || base.use_count === 0
                      ? t('prompts.usedNever')
                      : base.last_used_at === null
                        ? t('prompts.usedTimes', { count: base.use_count })
                        : t('prompts.usedWhen', {
                            count: base.use_count,
                            when: formatWhen(base.last_used_at),
                          })}
                  </span>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {menu !== null && (
        <ContextMenu
          anchor={menu}
          label={t('prompts.moreActions')}
          items={menuItems(
            () => {
              void exportAll();
            },
            () => {
              fileInput.current?.click();
            },
            customs.length,
          )}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        className="visually-hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file !== undefined) void importFile(file);
        }}
      />
      {confirming !== null && (
        <Dialog
          title={t('prompts.deleteTitle', { name: confirming.name })}
          onClose={() => {
            setConfirming(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn"
                data-autofocus=""
                onClick={() => {
                  setConfirming(null);
                }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn--danger-solid"
                onClick={() => {
                  const target = confirming;
                  setConfirming(null);
                  void remove(target);
                }}
              >
                {t('common.delete')}
              </button>
            </>
          }
        >
          <p className="muted">{t('prompts.deleteBody')}</p>
        </Dialog>
      )}
    </main>
  );
}

/** Hints on the variable chips, in the order the prompts catalog lists them. */
const VARIABLE_HINT = {
  selection: 'prompts.varSelection',
  title: 'prompts.varTitle',
  text: 'prompts.varText',
  platform: 'prompts.varPlatform',
  language: 'prompts.varLanguage',
} as const;

function nameOf(prompts: readonly Prompt[], id: string | number): string {
  return prompts.find((p) => p.id === String(id))?.name ?? '';
}

function menuItems(
  onExport: () => void,
  onImport: () => void,
  customs: number,
): readonly MenuEntry[] {
  return [
    {
      kind: 'item',
      id: 'export',
      label: t('prompts.exportAll'),
      hint: 'JSON',
      disabled: customs === 0,
      onSelect: onExport,
    },
    { kind: 'item', id: 'import', label: t('prompts.importJson'), onSelect: onImport },
  ];
}

interface RowDrag {
  ref: (node: HTMLElement | null) => void;
  onPointerDown: PointerEventHandler<HTMLButtonElement>;
  style: { transform: string | undefined; transition: string | undefined };
  dragging: boolean;
}

/** A custom prompt's row: drag it to a new place in the library (drag.tsx, QC-124). */
function SortableRow({ id, children }: { id: string; children: (drag: RowDrag) => ReactNode }) {
  const mode = useMotionMode();
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id,
    transition: sortTransition(mode),
  });
  return children({
    ref: setNodeRef,
    onPointerDown: listeners.onPointerDown,
    style: { transform: translateCss(transform), transition },
    dragging: isDragging,
  });
}

/**
 * The content field: a textarea the person types in, over a backdrop that
 * draws the variables' blue blocks. The text itself always comes from the
 * textarea, so an input method's composition stays visible while typing.
 */
function ContentField({
  ref,
  value,
  readOnly,
  placeholder,
  caret,
  onCaretApplied,
  onChange,
}: {
  ref: RefObject<HTMLTextAreaElement | null>;
  value: string;
  readOnly: boolean;
  placeholder: string;
  /** Where the caret belongs after a chip was put in, or null. */
  caret: number | null;
  onCaretApplied: () => void;
  onChange: (value: string) => void;
}) {
  const backdrop = useRef<HTMLDivElement>(null);
  // In the same commit as the new text, before the frame is painted: typing
  // right after a chip is never inserted at the old caret.
  useLayoutEffect(() => {
    if (caret === null) return;
    const field = ref.current;
    if (field !== null) {
      field.focus();
      field.setSelectionRange(caret, caret);
    }
    onCaretApplied();
  }, [caret, onCaretApplied, ref]);
  return (
    <div className="pl__content">
      <div ref={backdrop} className="pl__backdrop" aria-hidden="true">
        {splitVariables(value).map((part, i) =>
          part.variable ? (
            <mark key={i} className="pl__mark">
              {part.text}
            </mark>
          ) : (
            <span key={i}>{part.text}</span>
          ),
        )}
        {'\n'}
      </div>
      <textarea
        ref={ref}
        className="pl__textarea"
        value={value}
        readOnly={readOnly}
        placeholder={placeholder}
        maxLength={PROMPT_CONTENT_MAX}
        aria-label={t('prompts.content')}
        spellCheck={false}
        onScroll={(e) => {
          const el = backdrop.current;
          if (el !== null) el.scrollTop = e.currentTarget.scrollTop;
        }}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </div>
  );
}

/** What AI last did to this editor, at the foot of the content box. */
function PromptStatus({
  write,
  problem,
  onUndo,
}: {
  write: PromptWrite | null;
  problem: PromptAiState['problem'];
  onUndo: () => void;
}) {
  if (problem !== null) {
    return (
      <div className="pl__status pl__status--bad" role="status">
        <Icon name="alert" size={13} />
        <span>{t(PROBLEM_TEXT[problem.kind])}</span>
        <TechnicalDetails text={problem.detail} />
      </div>
    );
  }
  if (write === null) return null;
  const label =
    write.kind === 'restore'
      ? 'prompts.restored'
      : write.createdFrom !== null || write.before.content === ''
        ? 'prompts.aiWrote'
        : 'prompts.aiRewrote';
  return (
    <div className="pl__status" role="status">
      <Icon name="check" size={13} />
      <span>
        {t(label)}
        {write.model !== null && <span className="pl__status-model"> · {write.model}</span>}
      </span>
      <button type="button" className="btn btn--ghost btn--small" onClick={onUndo}>
        {t('prompts.undoAi')}
      </button>
    </div>
  );
}

const PROBLEM_TEXT = {
  failed: 'ai.generateFailed',
  conflict: 'prompts.writeConflict',
  undo_conflict: 'prompts.undoConflict',
} as const;
