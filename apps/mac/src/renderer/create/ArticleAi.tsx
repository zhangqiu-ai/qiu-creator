import type { CreatorHubClient } from '@qiu-creator/api-client';
import {
  placeholderCount,
  type AiModelChoice,
  type RewriteMode,
  type WritingMemoryMode,
} from '@qiu-creator/contracts';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { ToolbarButton } from '@ui-sdk/react/toolbar';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { AnchoredPopover } from '../AnchoredPopover.js';
import type { ImageGenSession, ImageJobView } from '../ai-images.js';
import { currentModel, useAiLibrary } from '../ai-library.js';
import {
  FAILURE_LABEL,
  messageOf,
  onServiceAgreed,
  type AiProviders,
  type RewriteSession,
} from '../ai-session.js';
import type { DraftSession } from '../draft-session.js';
import { countWords } from '../format.js';
import { Icon, type IconName } from '../Icon.js';
import { t } from '../i18n.js';
import { isUnmetResolved, useWorkMemories } from '../memory/useWorkMemories.js';
import { MemoryMenuCheckbox, MemoryUseRow, UnmetNotice } from '../memory/WritingMemory.js';
import { codeWords, CostText, ServiceNotice } from '../publish/Fill.js';
import type { FillService } from '../publish/extract-session.js';
import { useTabActive } from '../tab-active.js';
import type { WorkSession } from '../work-session.js';
import { insertedIndex, PicturePopover, usePictureJob } from './Picture.js';
import {
  DRAFT_LENGTHS,
  GO_ON_CHARS,
  WritingService,
  type DraftLength,
  type WritingAsk,
} from './writing.js';
import './create-v2.css';

export interface ArticleAiHost {
  client: CreatorHubClient;
  workId: string;
  projectIds?: readonly string[];
  session: WorkSession;
  ai: {
    providers: AiProviders;
    rewrite: RewriteSession;
    images: ImageGenSession;
    draft: DraftSession;
  } | null;
  title: string;
  /** 未命名 or nothing: no title to write from. */
  untitled: boolean;
  markdown: string;
  readOnly: boolean;
  offline: boolean;
  model: AiModelChoice | null;
  /** Text is selected: its range. */
  selection: { start: number; end: number } | null;
  /** The rewrite under way is shown in the text itself (the selection bar's card). */
  inPlace: boolean;
  /** Where a picture goes: after the block with the caret. */
  insertOffset: () => number;
  /** 潤色, 縮短…: shown in the text, as from the selection bar. */
  rewrite: (
    input: {
      mode: RewriteMode;
      tone?: string;
      instruction?: string;
      memoryMode?: WritingMemoryMode;
    },
    range: { start: number; end: number },
  ) => void;
  fillPlatforms: () => void;
  openAssets: () => void;
  openSettings: () => void;
  /** Puts `markdown` in the editor, as typed. */
  replaceText: (markdown: string) => void;
  onNotice: (text: string) => void;
}

type Kind = 'draft' | 'goOn' | 'rewrite' | 'picture';
type Pop =
  | {
      kind: 'first';
      anchor: HTMLElement;
      label: string;
      sends: string;
      ask: WritingAsk;
      service: FillService;
      run: () => void;
    }
  | { kind: 'picture'; anchor: HTMLElement; at: number }
  | { kind: 'tone'; anchor: HTMLElement };

const NOTE_ICON = { ok: 'check', plain: 'info', bad: 'alert' } as const;

export interface ArticleAi {
  busy: boolean;
  /** The toolbar's 「AI ▾」, or 停止 while something is written. */
  menu: ReactNode;
  /** An empty article: what to write, how long, and 用 AI 起草. */
  start: ReactNode;
  /** Under the title: what AI is doing, or did, with 撤銷 and 換一版. */
  note: ReactNode;
  /** At the end of the text: 接著往下寫. */
  more: ReactNode;
  popover: ReactNode;
  /** Runs `go` once the service was agreed to (the selection bar's actions too). */
  gate: (label: string, ask: WritingAsk, go: () => void) => void;
}

const LENGTHS: readonly DraftLength[] = ['short', 'medium', 'long'];
const LENGTH_LABEL = {
  short: 'create.lengthShort',
  medium: 'create.lengthMedium',
  long: 'create.lengthLong',
} as const;

const never = () => () => undefined;

export function useArticleAi(host: ArticleAiHost): ArticleAi {
  const { client, workId, session, ai, markdown, offline, model } = host;
  const providers = ai?.providers ?? null;
  const writing = useMemo(
    () => (providers === null ? null : new WritingService(client, workId, providers)),
    [client, workId, providers],
  );
  const rewrite = useSyncExternalStore(
    useCallback((cb: () => void) => ai?.rewrite.subscribe(cb) ?? never(), [ai]),
    () => ai?.rewrite.snapshot ?? null,
  );
  const draft = useSyncExternalStore(
    useCallback((cb: () => void) => ai?.draft.subscribe(cb) ?? never(), [ai]),
    () => ai?.draft.snapshot ?? null,
  );
  const imageUndo = useSyncExternalStore(
    useCallback((cb: () => void) => ai?.images.subscribe(cb) ?? never(), [ai]),
    () => ai?.images.snapshot.undo ?? null,
  );

  // The service: read when the tab comes to the front, the model changes, or one is agreed to.
  const front = useTabActive();
  const [service, setService] = useState<FillService | null | undefined>(undefined);
  const reading = useRef(0);
  const reload = useCallback(() => {
    if (writing === null) return;
    const n = ++reading.current;
    void writing.load(model, true).then(
      (s) => {
        if (n === reading.current) setService(s);
      },
      () => undefined,
    );
  }, [writing, model]);
  useEffect(() => {
    if (front) reload();
    return onServiceAgreed(reload);
  }, [front, reload]);

  const [kind, setKind] = useState<Kind | null>(null);
  const [stopped, setStopped] = useState(false);
  const [notes, setNotes] = useState('');
  const [length, setLength] = useState<DraftLength>('medium');
  const [useMemory, setUseMemory] = useState(true);
  const [menuUseMemory, setMenuUseMemory] = useState(true);
  const [dismissedUnmet, setDismissedUnmet] = useState<ReadonlySet<string>>(new Set());
  const [pop, setPop] = useState<Pop | null>(null);
  const mem = useWorkMemories(client, workId, host.projectIds, offline);
  const button = useRef<HTMLButtonElement>(null);
  const pressing = useRef(false);

  useEffect(() => {
    setUseMemory(true);
    setMenuUseMemory(true);
    setDismissedUnmet(new Set());
  }, [workId]);

  const pictureAt = useRef({ offset: 0, before: '' });
  const [pictureFailed, setPictureFailed] = useState<string | null>(null);
  const place = (job: ImageJobView) => {
    const index = insertedIndex(job);
    if (ai === null || index === null) return;
    const { offset, before } = pictureAt.current;
    const now = session.snapshot.draft.markdown;
    // Still after the same paragraph when only what follows changed; else where the caret is.
    const at = now.startsWith(before) ? offset : host.insertOffset();
    void ai.images.keep(job.key, index, { type: 'insert', offset: at }).then((r) => {
      if (r !== 'kept') setPictureFailed(t('library.actionFailed'));
    });
  };
  const picture = usePictureJob(ai?.images ?? null, place);

  const drafting = draft?.phase === 'running';
  const rewriting = rewrite?.phase === 'loading' || rewrite?.phase === 'busy';
  const drawing = picture.job?.phase === 'generating';
  const busy = drafting || rewriting || drawing;
  const empty = markdown.trim() === '';
  const noAi = service === null;
  const off = ai === null || host.readOnly || offline || service == null || busy;

  const gate: ArticleAi['gate'] = (label, ask, go) => {
    const anchor = button.current;
    if (writing === null || anchor === null) {
      go();
      return;
    }
    void request(anchor, label, t('create.sends', { count: countWords(markdown) }), ask, go);
  };
  const request = async (
    anchor: HTMLElement,
    label: string,
    sends: string,
    ask: WritingAsk,
    run: () => void,
  ) => {
    if (writing === null || pressing.current) return;
    pressing.current = true;
    try {
      // AI reads and writes over the saved work.
      await session.save();
      if (session.hasUnsavedChanges()) {
        host.onNotice(t('create.unsaved'));
        return;
      }
      const now = await writing.load(model);
      if (now === null) {
        setService(null);
        host.openSettings();
        return;
      }
      if (now.agreed) run();
      else setPop({ kind: 'first', anchor, label, sends, ask, service: now, run });
    } catch (err) {
      host.onNotice(messageOf(err));
    } finally {
      pressing.current = false;
    }
  };

  const begin = (next: Kind) => {
    setKind(next);
    setStopped(false);
    setPictureFailed(null);
    setDismissedUnmet(new Set());
    if (next !== 'picture') picture.clear();
    if (next !== 'draft') ai?.draft.dismiss();
    if (next !== 'goOn' && next !== 'rewrite') ai?.rewrite.dismiss();
  };
  const draftMemoryMode: WritingMemoryMode = useMemory ? 'normal' : 'off';
  const draftInput = () => {
    const instruction = notes.trim();
    return {
      ...(instruction === '' ? {} : { instruction }),
      targetChars: DRAFT_LENGTHS[length],
      memoryMode: draftMemoryMode,
    };
  };
  const draftAsk = (): WritingAsk => {
    const { targetChars, memoryMode, ...rest } = draftInput();
    return {
      mode: 'draft',
      base_revision: session.snapshot.baseRevision,
      target_chars: targetChars,
      memory_mode: memoryMode,
      ...rest,
    };
  };
  const runDraft = () => {
    begin('draft');
    void ai?.draft.start(session.snapshot.baseRevision, model, draftInput());
  };
  const runGoOn = (memoryMode: WritingMemoryMode = 'normal') => {
    begin('goOn');
    void ai?.rewrite.generate({
      mode: 'continue',
      targetChars: GO_ON_CHARS,
      model,
      range: null,
      memoryMode,
    });
  };
  const goOn = (anchor: HTMLElement, memoryMode: WritingMemoryMode = 'normal') => {
    void request(
      anchor,
      t('create.goOn'),
      t('create.sends', { count: countWords(markdown) }),
      { mode: 'continue', target_chars: GO_ON_CHARS, memory_mode: memoryMode },
      () => {
        runGoOn(memoryMode);
      },
    );
  };
  const range = host.selection ?? { start: 0, end: markdown.length };
  const change = (
    mode: 'polish' | 'shorten' | 'expand' | 'tone' | 'custom',
    options: { tone?: string; instruction?: string; memoryMode?: WritingMemoryMode } = {},
  ) => {
    const memoryMode = options.memoryMode ?? 'normal';
    const input = {
      mode,
      ...(options.tone === undefined ? {} : { tone: options.tone }),
      ...(options.instruction === undefined ? {} : { instruction: options.instruction }),
      memoryMode,
    };
    const labelKey =
      mode === 'custom'
        ? ('ai.actMore' as const)
        : mode === 'polish'
          ? ('create.polish' as const)
          : mode === 'shorten'
            ? ('create.shorten' as const)
            : mode === 'expand'
              ? ('create.expand' as const)
              : ('create.tone' as const);
    gate(
      t(labelKey),
      {
        mode,
        ...(options.tone === undefined ? {} : { tone: options.tone }),
        ...(options.instruction === undefined ? {} : { instruction: options.instruction }),
        memory_mode: memoryMode,
        selection: range,
      },
      () => {
        begin('rewrite');
        host.rewrite(input, range);
      },
    );
  };
  const stop = () => {
    setStopped(true);
    if (drafting) void ai?.draft.stop();
    if (rewriting) void ai?.rewrite.stop();
    if (picture.job !== null) void ai?.images.stop(picture.job.key);
  };

  // ---- What it did, and taking it back ------------------------------------------------------
  /** The text is still the draft: 撤銷 can take it back. */
  const draftAsWritten = draft?.written != null && markdown.trim() === draft.written.trim();
  const undo = async (): Promise<boolean> => {
    if (ai === null) return false;
    const kept = () => {
      host.onNotice(t('create.undoKept'));
      return false;
    };
    if (kind === 'draft') {
      if (!draftAsWritten) return kept();
      host.replaceText('');
      ai.draft.dismiss();
      await session.save();
      return !session.hasUnsavedChanges();
    }
    if (kind === 'picture') {
      if (!ai.images.canUndoByKey()) return kept();
      if ((await ai.images.undo()) !== 'restored') return kept();
      picture.clear();
      return true;
    }
    if (!ai.rewrite.canUndoByKey()) return kept();
    return (await ai.rewrite.undo()) === 'restored' || kept();
  };
  const during = (work: Promise<unknown>) => {
    void work.catch((err: unknown) => {
      host.onNotice(messageOf(err));
    });
  };

  const said = ((): {
    text: string;
    tone: 'run' | 'ok' | 'plain' | 'bad';
    undo?: boolean;
    again?: () => void;
    apply?: () => void;
  } | null => {
    const failed = (reason: string) => t('create.failed', { reason });
    // An empty article says so beside its button.
    if (drafting) return empty ? null : { text: t('create.drafting'), tone: 'run' };
    if (drawing) return { text: t('create.drawing'), tone: 'run' };
    if (rewriting && !host.inPlace)
      return { text: t(kind === 'goOn' ? 'create.goingOn' : 'create.rewriting'), tone: 'run' };
    // Wherever it was asked from, the selection's bar too: this is where its results are said.
    if (rewrite?.nothing === 'unchanged') return { text: t('create.unchanged'), tone: 'plain' };
    if (rewrite?.nothing === 'finished')
      return { text: t('ai.nothingToAdd'), tone: 'plain', again: runGoOn };
    if (kind === null) return null;
    if (stopped) return { text: t('create.stopped'), tone: 'ok' };
    if (kind === 'draft') {
      if (draft?.phase === 'failed' && !empty)
        return { text: failed(draft.error ?? t('ai.generateFailed')), tone: 'bad' };
      return draft?.phase === 'written' && draft.written !== null
        ? {
            text: [
              t('create.drafted', { count: countWords(draft.written) }),
              ...(draft.short
                ? [t(draftAsWritten ? 'create.draftShortRedo' : 'create.draftShort')]
                : []),
            ].join(' · '),
            tone: 'ok',
            undo: true,
            again: runDraft,
          }
        : null;
    }
    if (kind === 'picture') {
      const reason =
        pictureFailed ??
        (picture.job?.phase === 'failed'
          ? picture.job.failure?.code == null
            ? (picture.job.failure?.message ?? t('ai.generateFailed'))
            : FAILURE_LABEL[picture.job.failure.code]
          : null);
      if (reason !== null) return { text: t('create.drawFailed', { reason }), tone: 'bad' };
      return picture.job?.phase === 'ready' && imageUndo?.placement === 'insert'
        ? { text: t('create.drew'), tone: 'ok', undo: true }
        : null;
    }
    if (host.inPlace || rewrite === null) return null;
    if (rewrite.phase === 'failed')
      return {
        text: failed(
          rewrite.failure?.code == null
            ? (rewrite.failure?.message ?? t('ai.generateFailed'))
            : codeWords(rewrite.failure.code),
        ),
        tone: 'bad',
        ...(kind === 'goOn' ? { again: runGoOn } : {}),
      };
    if (rewrite.phase === 'pending' && rewrite.references !== null && rewrite.notice !== null)
      return {
        text: rewrite.notice,
        tone: 'bad',
        apply: () => {
          void ai?.rewrite.accept();
        },
      };
    if (rewrite.done === null) return null;
    return kind === 'goOn'
      ? {
          text: t('create.wentOn', { count: countWords(rewrite.done.result.text) }),
          tone: 'ok',
          undo: true,
          again: runGoOn,
        }
      : { text: t('create.rewrote'), tone: 'ok', undo: true };
  })();
  const bodyUnmet = useMemo(() => {
    if (kind === 'draft' && draft?.phase === 'written' && draft.memoryMode !== 'off')
      return draft.memoryUnmet ?? [];
    if (
      (kind === 'goOn' || kind === 'rewrite') &&
      rewrite?.done != null &&
      rewrite.done.memoryMode !== 'off'
    )
      return rewrite.done.result.memory_unmet ?? [];
    return [];
  }, [kind, draft, rewrite]);
  const visibleBodyUnmet = bodyUnmet.filter(
    (u) => !dismissedUnmet.has(u.content) && !isUnmetResolved(u, 'body', markdown),
  );
  const gaps = kind === 'draft' && said?.undo === true ? placeholderCount(markdown) : 0;
  const note = (said !== null || visibleBodyUnmet.length > 0) && (
    <>
      {said !== null && (
        <div
          className="cr-note"
          data-tone={said.tone}
          role={said.tone === 'bad' ? 'alert' : 'status'}
        >
          {said.tone === 'run' ? (
            <span className="spin fill-spin" aria-hidden="true" />
          ) : (
            <Icon name={NOTE_ICON[said.tone]} size={13} />
          )}
          <span>
            {said.text}
            {said.undo === true &&
              (kind === 'draft' || kind === 'goOn') &&
              ` · ${t('create.checkFacts')}`}
            {gaps > 0 && (
              <b className="cr-note__gaps">{` · ${t('create.gaps', { count: gaps })}`}</b>
            )}
          </span>
          {said.undo === true && (
            <button
              type="button"
              className="link-btn"
              disabled={offline}
              onClick={() => {
                during(
                  undo().then((done) => {
                    if (done) setKind(null);
                  }),
                );
              }}
            >
              {t('create.undo')}
            </button>
          )}
          {said.apply !== undefined && (
            <button type="button" className="link-btn" disabled={offline} onClick={said.apply}>
              {t('ai.apply')}
            </button>
          )}
          {said.again !== undefined && (
            <button
              type="button"
              className="link-btn"
              disabled={off}
              onClick={() => {
                const { again } = said;
                if (said.undo !== true) again?.();
                else
                  during(
                    undo().then((done) => {
                      if (done) again?.();
                    }),
                  );
              }}
            >
              {t(said.undo === true ? 'create.again' : 'common.retry')}
            </button>
          )}
          {said.tone !== 'run' && (
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon cr-note__x"
              aria-label={t('common.close')}
              onClick={() => {
                begin('draft');
                setKind(null);
                ai?.draft.dismiss();
              }}
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
      )}
      {visibleBodyUnmet.map((u) => (
        <UnmetNotice
          key={u.content}
          unmet={u}
          field="body"
          disabled={off}
          onFix={() => {
            change('custom', {
              instruction:
                u.limit !== undefined
                  ? t('memory.fixBodyLength', { limit: u.limit })
                  : t('memory.fixBodyRule', { rule: u.content }),
            });
          }}
          onDismiss={() => {
            setDismissedUnmet((prev) => new Set(prev).add(u.content));
          }}
        />
      ))}
    </>
  );

  // ---- The toolbar's menu -------------------------------------------------------------------
  const item = (
    value: string,
    icon: IconName,
    label: string,
    onSelect: (anchor: HTMLElement) => void,
    disabled = false,
  ) => (
    <MenuItem
      key={value}
      value={value}
      label={label}
      className="pop__item"
      disabled={disabled}
      onSelect={() => {
        // The menu closes first; what opens next hangs from its button.
        requestAnimationFrame(() => {
          if (button.current !== null) onSelect(button.current);
        });
      }}
    >
      <Icon name={icon} size={16} />
      {label}
    </MenuItem>
  );
  const menu =
    ai === null ? null : busy ? (
      <ToolbarButton className="ui-btn ui-btn--secondary ui-btn--sm" data-tb="ai" onClick={stop}>
        <Icon name="close" size={14} />
        {t('publish.stop')}
      </ToolbarButton>
    ) : (
      <Menu
        onOpenChange={(open) => {
          if (open) setMenuUseMemory(true);
        }}
      >
        <ToolbarButton
          ref={button}
          render={<MenuTrigger />}
          className="ui-btn ui-btn--ai ui-btn--sm"
          data-tb="ai"
          aria-label={t('create.menuLabel')}
          disabled={off || empty}
        >
          <Icon name="spark" size={14} />
          {t('create.menu')}
          <Icon name="chevronDown" size={12} />
        </ToolbarButton>
        <MenuContent
          className="pop v2-edtb__pop"
          aria-label={t('create.menuLabel')}
          side="bottom"
          align="end"
          sideOffset={4}
        >
          <p className="cr-menu__head">
            {host.selection === null
              ? t('create.scopeAll', { count: countWords(markdown) })
              : t('create.scopePart', {
                  count: countWords(markdown.slice(range.start, range.end)),
                })}
          </p>
          {item('goOn', 'lines', t('create.goOn'), (anchor) => {
            goOn(anchor, menuUseMemory ? 'normal' : 'off');
          })}
          {item('polish', 'spark', t('create.polish'), () => {
            change('polish', { memoryMode: menuUseMemory ? 'normal' : 'off' });
          })}
          {item('shorten', 'shortenText', t('create.shorten'), () => {
            change('shorten', { memoryMode: menuUseMemory ? 'normal' : 'off' });
          })}
          {item('expand', 'expandText', t('create.expand'), () => {
            change('expand', { memoryMode: menuUseMemory ? 'normal' : 'off' });
          })}
          {item('tone', 'tone', t('create.tone'), (anchor) => {
            setPop({ kind: 'tone', anchor });
          })}
          <MenuSeparator className="pop__sep" />
          {item('picture', 'image', t('create.picture'), (anchor) => {
            setPop({ kind: 'picture', anchor, at: host.insertOffset() });
          })}
          {item('platforms', 'grid', t('create.fillPlatforms'), host.fillPlatforms)}
          <MemoryMenuCheckbox
            count={mem.items.length}
            offline={offline}
            checked={menuUseMemory}
            onCheckedChange={setMenuUseMemory}
          />
        </MenuContent>
      </Menu>
    );

  // ---- An empty article ---------------------------------------------------------------------
  const canStart = !host.untitled || notes.trim() !== '';
  const [cost, setCost] = useState<{ key: string; usd: number | null } | null>(null);
  const costKey = JSON.stringify([
    host.title,
    notes.trim(),
    length,
    draftMemoryMode,
    service?.provider.provider,
    service?.model,
  ]);
  const asked = useRef({ draftAsk, service });
  useEffect(() => {
    asked.current = { draftAsk, service };
  });
  const costing = empty && canStart && !offline && !host.readOnly && service != null;
  useEffect(() => {
    if (!costing || writing === null) return;
    const alive = { now: true };
    const id = setTimeout(() => {
      void (async () => {
        // The title it would be written from is the saved one.
        await session.save();
        const { draftAsk: ask, service: to } = asked.current;
        if (to == null) return;
        const usd = await writing.cost(ask(), to);
        if (alive.now) setCost({ key: costKey, usd });
      })().catch(() => undefined);
    }, 500);
    return () => {
      alive.now = false;
      clearTimeout(id);
    };
  }, [costing, costKey, writing, session]);
  const startButton = useRef<HTMLButtonElement>(null);
  const start = empty && !host.readOnly && (
    <div className="v2-start cr-start" role="group" aria-label={t('create.startTitle')}>
      <Icon name="doc" size={28} />
      <b className="v2-start__title">{t('create.startTitle')}</b>
      <textarea
        className="input cr-start__notes"
        aria-label={t('create.startLabel')}
        rows={3}
        maxLength={2000}
        placeholder={t('create.startPlaceholder')}
        value={notes}
        disabled={drafting}
        onChange={(e) => {
          setNotes(e.target.value);
        }}
      />
      <div className="cr-start__row">
        <span className="cr-start__length">
          {t('create.length')}
          <SegmentedControl
            className="ui-seg ui-seg--sm"
            aria-label={t('create.length')}
            value={length}
            disabled={drafting}
            onValueChange={(next) => {
              const l = LENGTHS.find((x) => x === next);
              if (l !== undefined) setLength(l);
            }}
          >
            <SegmentedControlIndicator className="ui-seg__indicator" />
            {LENGTHS.map((l) => (
              <SegmentedControlItem key={l} value={l} className="ui-seg__item">
                {t(LENGTH_LABEL[l])}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          <span className="num">{t('create.lengthAbout', { count: DRAFT_LENGTHS[length] })}</span>
        </span>
        <button
          ref={startButton}
          type="button"
          className="ui-btn ui-btn--ai"
          disabled={off || !canStart}
          onClick={() => {
            if (startButton.current !== null)
              void request(
                startButton.current,
                t('create.startGo'),
                t('create.sendsDraft'),
                draftAsk(),
                runDraft,
              );
          }}
        >
          <Icon name={drafting ? 'loader' : 'spark'} size={14} />
          {t(drafting ? 'create.drafting' : 'create.startGo')}
        </button>
      </div>
      <MemoryUseRow
        items={mem.items}
        failed={mem.failed}
        offline={offline}
        checked={useMemory}
        onCheckedChange={setUseMemory}
        scopeLabel={mem.scopeLabel}
      />
      <p className="cr-start__line">
        {offline ? (
          t('create.startOffline')
        ) : noAi ? (
          <>
            {t('create.noAi')}
            {' · '}
            <button type="button" className="link-btn" onClick={host.openSettings}>
              {t('fill.goSettings')}
            </button>
          </>
        ) : !canStart ? (
          t('create.startNeeds')
        ) : service == null ? null : (
          <>
            {t('create.startSends', { service: service.provider.name })}
            {' · '}
            <CostText
              loading={cost?.key !== costKey}
              cost={cost?.key === costKey ? cost.usd : null}
              calls={1}
            />
          </>
        )}
      </p>
      {draft?.phase === 'failed' && (
        <p className="v2-start__fail" role="alert">
          {t('create.failed', { reason: draft.error ?? t('ai.generateFailed') })}
        </p>
      )}
      <p className="cr-start__or">
        {t('create.startOr')}
        <button type="button" className="link-btn" onClick={host.openAssets}>
          {t('create.startInsert')}
        </button>
      </p>
    </div>
  );

  const moreButton = useRef<HTMLButtonElement>(null);
  const more = !empty && !host.readOnly && !busy && service != null && (
    <div className="cr-more">
      <button
        ref={moreButton}
        type="button"
        className="ui-btn ui-btn--ghost ui-btn--sm fill-quiet"
        disabled={off}
        onClick={() => {
          if (moreButton.current !== null) goOn(moreButton.current);
        }}
      >
        <Icon name="spark" size={13} />
        {t('create.goOn')}
      </button>
    </div>
  );

  const close = () => {
    const back = pop?.anchor;
    setPop(null);
    if (back?.isConnected === true && document.activeElement?.closest('.fill-pop') != null)
      back.focus();
  };
  const popover =
    pop === null || ai === null || writing === null ? null : pop.kind === 'first' ? (
      <WritingNotice
        {...pop}
        writing={writing}
        onClose={close}
        onGo={(to) => {
          close();
          during(
            (async () => {
              if (!to.agreed) await writing.agree(to.provider);
              pop.run();
            })(),
          );
        }}
      />
    ) : pop.kind === 'picture' ? (
      <PicturePopover
        anchor={pop.anchor}
        images={ai.images}
        title={t('create.pictureTitle')}
        place={t('create.picturePlace')}
        ratio="16:9"
        agree={async () => {
          const p = ai.images.snapshot.provider;
          if (p !== null) await writing.agree(p);
          await ai.images.load();
        }}
        onClose={close}
        onOpenSettings={() => {
          close();
          host.openSettings();
        }}
        onGo={(request) => {
          close();
          begin('picture');
          pictureAt.current = { offset: pop.at, before: markdown.slice(0, pop.at) };
          picture.start(request);
        }}
      />
    ) : (
      <TonePopover
        anchor={pop.anchor}
        onClose={close}
        onGo={(tone) => {
          close();
          change('tone', { tone, memoryMode: menuUseMemory ? 'normal' : 'off' });
        }}
      />
    );

  return { busy, menu, start, note, more, popover, gate };
}

/** The first time a service writes here; another model may be chosen in it. */
function WritingNotice({
  anchor,
  label,
  sends,
  ask,
  service: first,
  writing,
  onClose,
  onGo,
}: Extract<Pop, { kind: 'first' }> & {
  writing: WritingService;
  onClose: () => void;
  onGo: (service: FillService) => void;
}) {
  const { state } = useAiLibrary();
  const chosen = currentModel(state, 'rewrite');
  const [now, setNow] = useState(first);
  const [cost, setCost] = useState<number | null | undefined>(undefined);
  const choice = chosen === null ? '' : `${chosen.provider}/${chosen.model}`;
  const was = useRef(choice);
  useEffect(() => {
    if (was.current === choice) return;
    was.current = choice;
    void writing.load(chosen, true).then(
      (s) => {
        if (s !== null) setNow(s);
      },
      () => undefined,
    );
  }, [choice, chosen, writing]);
  const asked = useRef(ask);
  useEffect(() => {
    const alive = { now: true };
    setCost(undefined);
    void writing.cost(asked.current, now).then((usd) => {
      if (alive.now) setCost(usd);
    });
    return () => {
      alive.now = false;
    };
  }, [writing, now]);
  return (
    <ServiceNotice
      anchor={anchor}
      label={label}
      service={now}
      task="rewrite"
      sends={sends}
      cost={cost ?? null}
      calls={1}
      loading={cost === undefined}
      onClose={onClose}
      onGo={onGo}
    />
  );
}

function TonePopover({
  anchor,
  onClose,
  onGo,
}: {
  anchor: HTMLElement;
  onClose: () => void;
  onGo: (tone: string) => void;
}) {
  const [tone, setTone] = useState('');
  return (
    <AnchoredPopover
      anchor={anchor}
      side="bottom"
      align="end"
      sideOffset={6}
      label={t('create.toneTitle')}
      className="fill-pop pic-pop"
      initialFocus="input"
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (tone.trim() !== '') onGo(tone.trim());
        }}
      >
        <div className="fill-pop__body">
          <label className="pic-pop__field">
            <span>{t('create.toneTitle')}</span>
            <input
              className="input"
              maxLength={200}
              value={tone}
              placeholder={t('ai.tonePlaceholderShort')}
              onChange={(e) => {
                setTone(e.target.value);
              }}
            />
          </label>
        </div>
        <div className="fill-pop__foot">
          <span />
          <button type="submit" className="ui-btn ui-btn--primary" disabled={tone.trim() === ''}>
            {t('create.toneGo')}
          </button>
        </div>
      </form>
    </AnchoredPopover>
  );
}
