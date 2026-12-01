import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import { isV2 } from './shell.js';
import { Toolbar, ToolbarButton } from '@ui-sdk/react/toolbar';
import type { Prompt, RewriteMode } from '@qiu-creator/contracts';
import {
  NO_FORMATTING,
  type EditorFormatting,
  type EditorMode,
  type MarkdownEditorHandle,
  type MarkdownRange,
} from '@qiu-creator/markdown-editor-web';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { Toggle } from '@ui-sdk/react/toggle';
import { ToolbarSeparator } from '@ui-sdk/react/toolbar';
import { countWords } from './format.js';
import type { MessageKey } from '@qiu-creator/i18n';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useId,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { t } from './i18n.js';
import { Icon, type IconName } from './Icon.js';
import { LanguageModelSwitch } from './AiChoices.js';
import { Animated, Presence } from './motion.js';
import { PromptPicker } from './PromptPicker.js';

/**
 * The prompt picker's shortcut: ⌘K, or ⇧⌘K in v2, where ⌘K is global search
 * (QC-161 M2-3). Read when used: the shell is known only once the window starts.
 */
const promptShift = (): boolean => isV2();
const promptKeys = (): string => (isV2() ? 'Meta+Shift+K' : 'Meta+K');

/** What a toolbar button asks for. */
export type ToolbarAction =
  | { kind: 'rewrite'; mode: Exclude<RewriteMode, 'custom' | 'tone'> }
  | { kind: 'rewrite'; mode: 'tone'; tone: string }
  | { kind: 'rewrite'; mode: 'custom'; instruction: string }
  /** A prompt from the library (QC-075). */
  | { kind: 'prompt'; prompt: Prompt }
  | { kind: 'image' };

type Button =
  | { id: 'polish' | 'expand' | 'shorten'; label: MessageKey; icon: IconName }
  | { id: 'tone' | 'prompt' | 'image'; label: MessageKey; icon: IconName };

const TONE: Button = { id: 'tone', label: 'ai.presetTone', icon: 'tone' };
const REWRITE: readonly Button[] = [
  { id: 'polish', label: 'ai.presetPolish', icon: 'spark' },
  { id: 'expand', label: 'ai.presetExpand', icon: 'expandText' },
  { id: 'shorten', label: 'ai.presetShorten', icon: 'shortenText' },
];
const IMAGE: Button = { id: 'image', label: 'ai.actImage', icon: 'image' };
/** 「更多」 became 「Prompt」 (QC-075): it is mostly a prompt picker now (⌘K). */
const PROMPT: Button = { id: 'prompt', label: 'ai.promptButton', icon: 'prompt' };

/** A selection's box on screen. */
interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Where the toolbar stands for a selection's box. Source mode: upright inside
 * the text area's left padding, beside the line. Visual mode: above the
 * selection when there is room, else below it. What opens from it (語氣,
 * Prompt) is a popover of its own, so it never moves the toolbar (QC-140).
 */
function placeFor(rect: Box, mode: EditorMode, ceiling = 0): Place {
  if (mode === 'source') return { left: rect.left + 2, top: rect.top - 4, side: 'left' };
  // Above needs the bar's height (about 44 with the gap) clear of the window's top and of
  // what must stay readable above the text (v2: the title, QC-161 M3).
  const above = rect.top > Math.max(72, ceiling + 44);
  return {
    left: rect.left + rect.width / 2,
    top: above ? rect.top - 8 : rect.top + rect.height + 8,
    side: above ? 'above' : 'below',
  };
}

const noSubscribe = (): (() => void) => () => undefined;
const noFormatting = () => NO_FORMATTING;
/** A click on the bar must not take the selection away from the text. */
const keepSelection = (e: { preventDefault: () => void }) => {
  e.preventDefault();
};

/** How long a finished selection waits before the toolbar appears (PT-20261122-002). */
export const TOOLBAR_DELAY_MS = 200;

interface Place {
  left: number;
  top: number;
  /** Visual mode: above the selection (or below it near the top). Source: beside the line. */
  side: 'above' | 'below' | 'left';
}

/**
 * 選取浮動工具列 (QC-070, PT-20261122-002): after a selection is made, a row of
 * actions appears above it (潤色 擴寫 縮寫 語氣 ｜ 配圖 ｜ Prompt ｜ 語言 模型,
 * QC-075, PT-20261122-003). ⌘K opens the prompt picker. It never takes
 * focus by itself, so typing goes on into the text; ⌘J moves into it, ←→
 * (↑↓ when upright) move along it, esc closes it and puts the selection back.
 * Not while dragging a selection, typing or composing with an IME. In source
 * mode it stands upright beside the selected line, never over the text.
 */
export function SelectionToolbar({
  editor,
  scroller,
  mode,
  active,
  disabled,
  imageDisabledReason,
  onAction,
  onManagePrompts,
  onOpenAiServices,
  onNotice,
  onError,
  formatting = null,
  scope = null,
}: {
  editor: RefObject<MarkdownEditorHandle | null>;
  /** The scrolling document area: the toolbar follows its scroll. */
  scroller: RefObject<HTMLElement | null>;
  mode: EditorMode;
  /** This editor is the tab in front. */
  active: boolean;
  /** Nothing can be generated (read-only, or a generation is already running). */
  disabled: boolean;
  /** Why 配圖 is unavailable (no image model, New API not set up), or null. */
  imageDisabledReason: string | null;
  onAction: (action: ToolbarAction, range: MarkdownRange) => void;
  onManagePrompts: () => void;
  onOpenAiServices: () => void;
  onNotice: (text: string) => void;
  onError: (text: string) => void;
  /**
   * v2 (QC-161 M3, V-02): the visual editor's formatting, for the bar's 粗體,
   * 斜體 and 連結 in front of 「問 AI」, which holds the AI actions above.
   */
  formatting?: EditorFormatting | null;
  /** v2: what an AI action will act on, as the AI inspector says it (「第 1 段」, its 字). */
  scope?: { label: string; words: number } | null;
}) {
  const v2 = isV2();
  const [place, setPlace] = useState<Place | null>(null);
  // v2: 「問 AI」 is open (its list, or 語氣 or Prompt in its place).
  const [ask, setAsk] = useState(false);
  const fmt = useSyncExternalStore(
    formatting?.subscribe ?? noSubscribe,
    formatting?.getState ?? noFormatting,
  );
  const [extra, setExtra] = useState<'tone' | 'prompt' | null>(null);
  const [text, setText] = useState('');
  const [composing, setComposing] = useState(false);
  const range = useRef<MarkdownRange | null>(null);
  /** The selection an action was just taken on: no toolbar again until the selection changes. */
  const used = useRef<string | null>(null);
  /** The DOM selection when the toolbar appeared, to put back on esc (visual mode). */
  const saved = useRef<Range | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragging = useRef(false);
  const open = place !== null;
  const hintId = useId();
  const openRef = useRef(open);
  openRef.current = open;

  const hide = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setPlace(null);
    setExtra(null);
    setAsk(false);
    setText('');
  }, []);

  /** Where the toolbar stands for the selection now, or null when there is none to act on. */
  const measure = useCallback((): Place | null => {
    const ed = editor.current;
    if (ed === null || ed.isComposing()) return null;
    // Only for a selection the person is working in (not one left behind in the text
    // while they use the side panel).
    const focused = document.activeElement;
    if (focused?.closest('.qc-md-editor') == null) return null;
    const rect = ed.selectionRect();
    const r = ed.getSelectionRange();
    if (rect === null || r === null) {
      used.current = null;
      return null;
    }
    const key = `${String(r.start)}-${String(r.end)}:${window.getSelection()?.toString() ?? ''}`;
    if (used.current === key) return null;
    used.current = null;
    range.current = r;
    // v2: the bar does not sit over the work's title (V-02: never over text).
    const head = isV2() ? document.querySelector('.tab-pane:not([hidden]) .v2-doc-head') : null;
    return placeFor(rect, mode, head?.getBoundingClientRect().bottom ?? 0);
  }, [editor, mode]);

  const show = useCallback((): Place | null => {
    const p = measure();
    if (p === null) {
      hide();
      return null;
    }
    const sel = window.getSelection();
    saved.current =
      mode === 'visual' && sel !== null && sel.rangeCount > 0
        ? sel.getRangeAt(0).cloneRange()
        : null;
    setPlace(p);
    return p;
  }, [measure, hide, mode]);

  // A finished selection (mouse up, ⇧ released, or any selection change) shows it after a pause.
  useEffect(() => {
    if (!active || disabled) {
      hide();
      return;
    }
    const schedule = () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        if (dragging.current) return;
        // Focus inside the toolbar (⌘J, 更多): keep it where it is.
        if (bar.current?.contains(document.activeElement) === true) return;
        show();
      }, TOOLBAR_DELAY_MS);
    };
    const area = scroller.current;
    const onDown = (e: MouseEvent) => {
      if (bar.current?.contains(e.target as Node) === true) return;
      // A new selection begins: whatever it becomes, it may have the toolbar.
      used.current = null;
      dragging.current = true;
      hide();
    };
    const onUp = () => {
      dragging.current = false;
      schedule();
    };
    const onSelection = () => {
      if (bar.current?.contains(document.activeElement) === true) return;
      if (!openRef.current) {
        schedule();
        return;
      }
      // Already showing: follow the selection, or go when it is gone.
      if (measure() === null) hide();
      else schedule();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (bar.current?.contains(e.target as Node) === true) return;
      // Typing (not moving the selection with ⇧ and arrows) puts the toolbar away.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.startsWith('Arrow') || e.key === 'Shift') {
        schedule();
        return;
      }
      hide();
    };
    area?.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    document.addEventListener('selectionchange', onSelection);
    area?.addEventListener('keydown', onKey);
    return () => {
      area?.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
      document.removeEventListener('selectionchange', onSelection);
      area?.removeEventListener('keydown', onKey);
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [active, disabled, scroller, show, hide, measure]);

  // It follows the text while the document scrolls or the window resizes.
  useEffect(() => {
    if (!open) return;
    const area = scroller.current;
    const follow = () => {
      const p = measure();
      if (p === null) hide();
      else setPlace(p);
    };
    area?.addEventListener('scroll', follow, { passive: true });
    window.addEventListener('resize', follow);
    return () => {
      area?.removeEventListener('scroll', follow);
      window.removeEventListener('resize', follow);
    };
  }, [open, scroller, measure, hide]);

  // ⌘J: into the toolbar (showing it first if a selection is there).
  useEffect(() => {
    if (!active || disabled) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.isComposing) return;
      const key = e.key.toLowerCase();
      // v2 (QC-161 M2-3): ⌘K is global search, so the prompt picker moves to ⇧⌘K.
      const prompt = key === 'k' && e.shiftKey === promptShift();
      if (key === 'j' ? e.shiftKey : !prompt) return;
      if (!openRef.current && show() === null) return;
      e.preventDefault();
      // ⌘K (⇧⌘K in v2): straight into the prompt picker.
      if (prompt) {
        e.stopPropagation();
        setExtra('prompt');
        if (isV2()) setAsk(true);
        return;
      }
      requestAnimationFrame(() => {
        bar.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
      });
    };
    // Capture: the editor would otherwise take ⌘K (its link shortcut) first.
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [active, disabled, show]);

  /** Back to the text with the selection as it was. */
  const backToText = useCallback(() => {
    hide();
    // Esc dismisses the toolbar for the selection it was shown for. Putting the
    // selection back fires selectionchange, which must not bring it up again, so
    // the selection is marked used as it stands once restored (the DOM selection
    // can be empty until then, e.g. after a popover closed).
    const markUsed = () => {
      const at = editor.current?.getSelectionRange() ?? null;
      if (at !== null)
        used.current = `${String(at.start)}-${String(at.end)}:${window.getSelection()?.toString() ?? ''}`;
    };
    if (mode === 'source') {
      document.querySelector<HTMLTextAreaElement>('.qc-md-editor__source')?.focus();
      markUsed();
      return;
    }
    const r = saved.current;
    const content = document.querySelector<HTMLElement>('.qc-md-editor__content');
    content?.focus({ preventScroll: true });
    if (r !== null) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
    }
    markUsed();
  }, [hide, mode, editor]);

  const run = (action: ToolbarAction) => {
    const r = range.current;
    if (r !== null)
      used.current = `${String(r.start)}-${String(r.end)}:${window.getSelection()?.toString() ?? ''}`;
    hide();
    if (r !== null) onAction(action, r);
  };

  /** The buttons that act at once; 語氣 and Prompt are popover triggers. */
  const pick = (b: Button) => {
    if (b.id === 'tone' || b.id === 'prompt') return;
    if (b.id === 'image') run({ kind: 'image' });
    else run({ kind: 'rewrite', mode: b.id });
  };

  const sendExtra = () => {
    const value = text.trim();
    if (value === '' || extra === null) return;
    run({ kind: 'rewrite', mode: 'tone', tone: value });
  };

  const upright = place?.side === 'left';
  /** The selected text, for what 跟隨原文 detects. */
  const selectedText = () => {
    const r = range.current;
    const md = editor.current?.getMarkdown() ?? '';
    return r === null ? '' : md.slice(r.start, r.end);
  };
  const onBarKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || composing) return;
    if (e.key !== 'Escape') return;
    // Inside a popover (語氣, Prompt, 語言, 模型) Esc closes that, not the toolbar.
    if (e.target instanceof HTMLElement && e.target.closest('.qpop') !== null) return;
    e.preventDefault();
    e.stopPropagation();
    backToText();
  };

  const button = (b: Button) => {
    const imageOff = b.id === 'image' && imageDisabledReason !== null;
    return (
      <ToolbarButton
        key={b.id}
        className="ftb__btn"
        aria-keyshortcuts={b.id === 'prompt' ? promptKeys() : undefined}
        disabled={imageOff}
        aria-label={t(b.label)}
        title={imageOff ? imageDisabledReason : place?.side === 'left' ? t(b.label) : undefined}
        onMouseDown={(e) => {
          // Keep the text selection while clicking the toolbar.
          e.preventDefault();
        }}
        onClick={() => {
          pick(b);
        }}
      >
        <Icon name={b.icon} size={14} />
        <span className="ftb__label" aria-hidden="true">
          {t(b.label)}
        </span>
      </ToolbarButton>
    );
  };

  /** v2: 語氣 or Prompt closes back to 問 AI's list, its first action focused. */
  const backToList = () => {
    setExtra(null);
    requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>('.ftb2__list button:not(:disabled)')?.focus();
    });
  };
  const toneForm = () => (
    <form
      className="ftb__more"
      onSubmit={(e) => {
        e.preventDefault();
        sendExtra();
      }}
      onKeyDownCapture={(e) => {
        // v2: esc in 語氣 goes back to 問 AI's list, as Prompt's does.
        if (!v2 || upright || e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        backToList();
      }}
    >
      <input
        type="text"
        // v2: it replaces the button that opened it, so it takes the focus.
        autoFocus={v2 && !upright}
        className="ftb__input"
        aria-label={t('ai.presetTone')}
        placeholder={t('ai.tonePlaceholderShort')}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
        }}
        onCompositionStart={() => {
          setComposing(true);
        }}
        onCompositionEnd={() => {
          setComposing(false);
        }}
      />
      <button type="submit" className="btn btn--primary btn--small" disabled={text.trim() === ''}>
        {t('ai.send')}
      </button>
    </form>
  );
  const picker = () => (
    <PromptPicker
      scene="selection"
      onApply={(prompt) => {
        run({ kind: 'prompt', prompt });
      }}
      onSend={(instruction) => {
        run({ kind: 'rewrite', mode: 'custom', instruction });
      }}
      onManage={() => {
        hide();
        onManagePrompts();
      }}
      onSaved={(name) => {
        onNotice(t('ai.promptSaved', { name }));
      }}
      onClose={() => {
        if (v2 && !upright) {
          backToList();
          return;
        }
        setExtra(null);
        requestAnimationFrame(() => {
          bar.current
            ?.querySelector<HTMLButtonElement>(`[aria-keyshortcuts="${promptKeys()}"]`)
            ?.focus();
        });
      }}
    />
  );
  /** A popover opens away from the selected text; it flips when there is no room. */
  const popSide =
    place?.side === 'left' ? 'right' : place?.side === 'above' ? 'top' : ('bottom' as const);
  const popover = (
    id: 'tone' | 'prompt',
    trigger: Button,
    label: string,
    className: string,
    children: () => ReactNode,
  ) => (
    <Popover
      open={extra === id}
      modal={false}
      onOpenChange={(next) => {
        setExtra((cur) => (next ? id : cur === id ? null : cur));
        if (next) setText('');
      }}
    >
      <PopoverTrigger render={button(trigger)} />
      {extra === id && (
        <PopoverContent
          side={popSide}
          align="start"
          sideOffset={8}
          collisionPadding={8}
          initialFocus="input"
          finalFocus="trigger"
          aria-label={label}
          render={
            <Animated
              preset={{
                kind: 'popover',
                origin: popSide === 'top' ? 'bottom left' : 'top left',
              }}
              className={className}
            />
          }
        >
          {children()}
        </PopoverContent>
      )}
    </Popover>
  );

  // v2 (V-02): 粗體 斜體 連結 | 問 AI (the actions above, in one list) | 更多.
  const askList = () => (
    <div className="ftb2__menu">
      <p className="ftb2__head">
        {t('workV2.askScope', {
          label: scope?.label ?? '',
          count: scope?.words ?? countWords(selectedText()),
        })}
      </p>
      {/* ↑↓ and the one tab stop are UI SDK's Toolbar, as in the bar itself. */}
      <Toolbar orientation="vertical" loop aria-label={t('workV2.askAi')} className="ftb2__list">
        {[...REWRITE, TONE, IMAGE].map((b) => {
          const imageOff = b.id === 'image' && imageDisabledReason !== null;
          return (
            <ToolbarButton
              key={b.id}
              className="ftb2__item"
              disabled={imageOff}
              title={imageOff ? imageDisabledReason : undefined}
              onMouseDown={keepSelection}
              onClick={() => {
                if (b.id === 'tone') {
                  setText('');
                  setExtra('tone');
                } else pick(b);
              }}
            >
              <Icon name={b.icon} size={14} />
              {t(b.label)}
            </ToolbarButton>
          );
        })}
        <ToolbarSeparator className="ftb2__sep" />
        <ToolbarButton
          className="ftb2__item"
          aria-keyshortcuts={promptKeys()}
          onMouseDown={keepSelection}
          onClick={() => {
            setExtra('prompt');
          }}
        >
          <Icon name="prompt" size={14} />
          {t('workV2.askPrompt')}
          <kbd>{promptShift() ? '⇧⌘K' : '⌘K'}</kbd>
        </ToolbarButton>
      </Toolbar>
      <div className="ftb2__lm">
        <LanguageModelSwitch
          variant="panel"
          sample={selectedText()}
          onError={onError}
          onOpenServices={onOpenAiServices}
        />
      </div>
    </div>
  );
  const rowV2 = (
    <div className="ftb__row ftb2">
      {fmt.available && (
        <>
          {(['bold', 'italic'] as const).map((id) => (
            <Toggle
              key={id}
              className="ftb__btn ftb2__icon"
              aria-label={t(id === 'bold' ? 'ui.tbBold' : 'ui.tbItalic')}
              aria-keyshortcuts={id === 'bold' ? 'Meta+B' : 'Meta+I'}
              pressed={fmt[id]}
              onMouseDown={keepSelection}
              onPressedChange={() => {
                formatting?.run(id);
              }}
            >
              <Icon name={id} size={14} />
            </Toggle>
          ))}
          <ToolbarButton
            className="ftb__btn ftb2__icon"
            aria-label={t('ui.tbLink')}
            aria-keyshortcuts="Alt+Meta+K"
            onMouseDown={keepSelection}
            onClick={() => {
              hide();
              formatting?.run('link');
            }}
          >
            <Icon name="link" size={14} />
          </ToolbarButton>
          <ToolbarSeparator className="ftb__sep" />
        </>
      )}
      <Popover
        open={ask}
        modal={false}
        onOpenChange={(next) => {
          setAsk(next);
          if (!next) {
            setExtra(null);
            setText('');
          }
        }}
      >
        <PopoverTrigger
          render={
            <ToolbarButton className="ftb__btn ftb2__ask" onMouseDown={keepSelection}>
              <Icon name="spark" size={14} />
              {t('workV2.askAi')}
            </ToolbarButton>
          }
        />
        {ask && (
          <PopoverContent
            side={popSide === 'right' ? 'bottom' : popSide}
            align="start"
            sideOffset={8}
            collisionPadding={8}
            finalFocus="trigger"
            aria-label={t('workV2.askAi')}
            render={
              <Animated
                preset={{
                  kind: 'popover',
                  origin: popSide === 'top' ? 'bottom left' : 'top left',
                }}
                className={
                  extra === 'prompt'
                    ? 'qpop ftb__picker'
                    : extra === 'tone'
                      ? 'qpop ftb__tone'
                      : 'qpop ftb2__pop'
                }
              />
            }
          >
            {extra === 'tone' ? toneForm() : extra === 'prompt' ? picker() : askList()}
          </PopoverContent>
        )}
      </Popover>
      {fmt.available && (
        <Menu>
          <ToolbarButton
            render={<MenuTrigger />}
            className="ftb__btn ftb2__icon"
            aria-label={t('ui.more')}
            onMouseDown={keepSelection}
          >
            <Icon name="more" size={14} />
          </ToolbarButton>
          <MenuContent className="pop" side="bottom" align="start" sideOffset={6}>
            <MenuItem
              value="underline"
              label={t('ui.tbUnderline')}
              className="pop__item"
              onSelect={() => {
                formatting?.run('underline');
              }}
            >
              <Icon name="underline" size={16} />
              {t('ui.tbUnderline')}
              <kbd>⌘U</kbd>
            </MenuItem>
            <MenuItem
              value="code"
              label={t('ui.tbInlineCode')}
              className="pop__item"
              onSelect={() => {
                formatting?.run('code');
              }}
            >
              <Icon name="code" size={16} />
              {t('ui.tbInlineCode')}
            </MenuItem>
          </MenuContent>
        </Menu>
      )}
    </div>
  );

  const anchor: CSSProperties | undefined =
    place === null
      ? undefined
      : {
          left: place.left,
          top: place.top,
          transform:
            place.side === 'above'
              ? 'translate(-50%, -100%)'
              : place.side === 'below'
                ? 'translate(-50%, 0)'
                : 'none',
        };

  return (
    <Presence>
      {place !== null && (
        <div key="ftb" className="ftb-anchor" style={anchor}>
          {/* ←→ (↑↓ upright) and the one tab stop are UI SDK's Toolbar (QC-124); Esc stays ours. */}
          <Toolbar
            aria-label={t('ai.toolbarLabel')}
            orientation={upright ? 'vertical' : 'horizontal'}
            loop
            aria-keyshortcuts="Meta+J"
            aria-describedby={hintId}
            onKeyDown={onBarKey}
            render={
              <Animated
                ref={bar}
                preset={{
                  kind: 'popover',
                  origin:
                    place.side === 'above'
                      ? 'bottom center'
                      : place.side === 'below'
                        ? 'center'
                        : 'top right',
                }}
                className={upright ? 'ftb ftb--upright' : 'ftb'}
              />
            }
          >
            <span id={hintId} className="visually-hidden">
              {t('ai.toolbarHint')}
            </span>
            {v2 && !upright ? (
              rowV2
            ) : (
              <div className="ftb__row">
                {REWRITE.map(button)}
                {popover('tone', TONE, t('ai.presetTone'), 'qpop ftb__tone', toneForm)}
                <span className="ftb__sep" aria-hidden="true" />
                {button(IMAGE)}
                <span className="ftb__sep" aria-hidden="true" />
                {popover('prompt', PROMPT, t('ai.promptButton'), 'qpop ftb__picker', picker)}
                {!upright && (
                  <>
                    <span className="ftb__sep" aria-hidden="true" />
                    <LanguageModelSwitch
                      variant="toolbar"
                      sample={selectedText()}
                      onError={onError}
                      onOpenServices={onOpenAiServices}
                    />
                  </>
                )}
              </div>
            )}
          </Toolbar>
        </div>
      )}
    </Presence>
  );
}
