import type { CreatorHubClient } from '@qiu-creator/api-client';
import type {
  ConversationCommand,
  ConversationMessage,
  ConversationTarget,
  ConversationVariantField,
  ConversationWriteResult,
  Platform,
  Prompt,
  PublishCheckItem,
  PublishChecklist,
  PublishField,
} from '@qiu-creator/contracts';
import { PLATFORM_LIMITS } from '@qiu-creator/contracts';
import { blockNumbers } from '@qiu-creator/markdown-editor-web';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import {
  Menu,
  MenuContent,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu';
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuEmpty,
  TriggerMenuGroup,
  TriggerMenuGroupLabel,
  TriggerMenuInput,
  TriggerMenuItem,
  TriggerMenuList,
  TriggerMenuStatus,
} from '@ui-sdk/react/trigger-menu';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { AiPanelProps } from './AiPanel.js';
import { LanguageModelChip } from './AiChoices.js';
import { RewriteCards } from './AiRewriteV2.js';
import { BlockNotice, useStore } from './ai-parts.js';
import { FAILURE_LABEL, placeAmong } from './ai-session.js';
import { referenceText } from './reference-text.js';
import { currentModel, useAiLibrary } from './ai-library.js';
import { CHAR_DIFF_MAX, charDiff, graphemes } from './char-diff.js';
import { ChatMemory, Sources } from './memory/ChatMemory.js';
import type { ConversationSession, FilledField } from './conversation-session.js';
import { countWords } from './format.js';
import { FullTextResults } from './FullTextResults.js';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import { ReplyMarkdown } from './ReplyMarkdown.js';
import { currentMotionMode } from './motion-mode.js';
import { checkDetail, checkItemName, CHECK_LEVEL_ICON } from './publish/PublishCheck.js';
import { fieldName, platformName } from './publish/PublishData.js';
import { followRange } from './locked-paragraph.js';
import { paragraphRange, parseParagraphRefs } from './paragraph-ref.js';
import { revealFor, useReveal } from './RevealLayer.js';
import { TechnicalDetails } from './TechnicalDetails.js';
import { useWorkFrameOf, type WorkMode } from './work-v2.js';

/*
 * 頁間 (QC-209, PT-20261205-001): v2's side panel AI as one conversation per
 * work. The author's words sit right on a light fill; replies sit on the
 * paper, and only results that can be acted on get a frame. The newest
 * result stays open, older ones fold to one line. The input carries the
 * round's target (選取 › 全文, a paragraph the author locked, or a platform
 * field), two quick actions (those still act on the caret's paragraph, and
 * say so), / commands (UI SDK Trigger Menu), language and model.
 */

export interface YejianPanelProps extends AiPanelProps {
  conversation: ConversationSession;
  client: CreatorHubClient;
  projectIds?: readonly string[];
  workId: string;
  /** What the work is, for the questions an empty conversation starts from (QC-268). */
  about?: 'article' | 'image' | 'video';
  /** Shown above the conversation, in a part of its own (a video's analysis, QC-268). */
  lead?: ReactNode;
  /** The text is selected (not only a caret) in the editor. */
  selected: boolean;
  /** Bring a range of the text into view and mark it. */
  onLocate: (range: { start: number; end: number }) => void;
  /** Show a platform's field in 適配. */
  onLocateField: (platform: Platform, field: PublishField) => void;
  /** Characters of the whole text, for 「原稿 · 全文」. */
  bodyWords: number;
  /** Full Markdown of the work, for clickable 「第 N 段」 locators in replies (QC-216). */
  bodyMarkdown?: string;
  /** Clear the quoted selection in the editor (QC-218). */
  onClearSelection?: () => void;
}

type Choice =
  | { kind: 'auto' }
  | { kind: 'full' }
  /** A paragraph of the text, picked in the target menu. */
  | { kind: 'paragraph'; range: { start: number; end: number } }
  | { kind: 'variant'; platform: Platform; field: ConversationVariantField };

interface Shown {
  target: ConversationTarget;
  label: string;
  count: number | null;
  platform: Platform | null;
}

type CommandKey =
  | 'polish'
  | 'shorten'
  | 'expand'
  | 'tone'
  | 'full'
  | 'shortTitle'
  | 'shortSummary'
  | 'addTags'
  | 'extract'
  | 'check'
  | 'locateBody';

const COMMAND_LABEL: Record<CommandKey, Parameters<typeof t>[0]> = {
  polish: 'yejian.cmdPolish',
  shorten: 'yejian.cmdShorten',
  expand: 'yejian.cmdExpand',
  tone: 'yejian.cmdTone',
  full: 'yejian.cmdFull',
  shortTitle: 'yejian.cmdShortTitle',
  shortSummary: 'yejian.cmdShortSummary',
  addTags: 'yejian.cmdAddTags',
  extract: 'yejian.cmdExtract',
  check: 'yejian.cmdCheck',
  locateBody: 'yejian.cmdLocateBody',
};
/** A command as this platform names its fields: 摘要 on 公眾號, 描述 on the others. */
const commandLabel = (key: CommandKey, platform: Platform | null): string =>
  t(
    key === 'shortSummary' && platform !== 'wechat_mp'
      ? 'yejian.cmdShortDescription'
      : COMMAND_LABEL[key],
  );
const COMMAND_DESC: Record<CommandKey, Parameters<typeof t>[0]> = {
  polish: 'yejian.cmdPolishD',
  shorten: 'yejian.cmdShortenD',
  expand: 'yejian.cmdExpandD',
  tone: 'yejian.cmdToneD',
  full: 'yejian.cmdFullD',
  shortTitle: 'yejian.cmdShortTitleD',
  shortSummary: 'yejian.cmdShortSummaryD',
  addTags: 'yejian.cmdAddTagsD',
  extract: 'yejian.cmdExtractD',
  check: 'yejian.cmdCheckD',
  locateBody: 'yejian.cmdLocateBodyD',
};

const QUICK: Record<WorkMode, readonly CommandKey[]> = {
  create: ['polish', 'shorten'],
  adapt: ['shortTitle', 'extract'],
  publish: ['check', 'locateBody'],
};

const QUICK_ADAPT_FIELD: Record<PublishField, readonly CommandKey[]> = {
  title: ['shortTitle', 'extract'],
  summary: ['shortSummary', 'extract'],
  tags: ['addTags', 'extract'],
  cover: ['extract'],
};

const REWRITE_CMDS: readonly CommandKey[] = ['polish', 'shorten', 'expand', 'tone', 'full'];
/** A result card's title says what the command did (已縮寫 …); anything else 已改寫. */
const DONE_BODY: Partial<Record<string, Parameters<typeof t>[0]>> = {
  polish: 'yejian.doneBodyPolish',
  shorten: 'yejian.doneBodyShorten',
  expand: 'yejian.doneBodyExpand',
};
const PLATFORM_CMDS: readonly CommandKey[] = ['shortTitle', 'extract', 'check', 'locateBody'];

const PROMPT_PREFIX = 'prompt:';

/** Within this many pixels of the bottom the thread follows new text. */
const NEAR_BOTTOM = 40;

const FIELDS: readonly ConversationVariantField[] = ['title', 'summary', 'tags'];

function fieldsOf(platform: Platform): ConversationVariantField[] {
  return FIELDS.filter(
    (f) => f !== 'summary' || PLATFORM_LIMITS[platform].summaryMaxChars !== null,
  );
}

/** 「第 3 段」, or 「第 3–4 段」 when a block of Markdown covers more. */
function paragraphLabel(markdown: string, range: { start: number; end: number }): string {
  const n = blockNumbers(markdown, range);
  if (n === null) return t('editor.selectionAll');
  return n.first === n.last
    ? t('editor.selectionParagraph', { n: n.first })
    : t('editor.selectionParagraphs', { first: n.first, last: n.last });
}

function bodyLabel(target: ConversationTarget): string {
  if (target.kind === 'variant')
    return t('yejian.variantTarget', {
      platform: platformName(target.platform),
      field: fieldName(target.field, target.platform),
    });
  if (target.scope === 'full') return t('yejian.bodyFull');
  return target.label === undefined
    ? t('yejian.bodySel')
    : `${t('yejian.draftPrefix')}${target.label}`;
}

/** A field's command is sent as 縮寫 or 擴寫 of that field: said as the person pressed it. */
function fieldCommand(name: string, target: ConversationTarget): CommandKey | null {
  if (target.kind !== 'variant') return null;
  if (name === 'shorten' && target.field === 'title') return 'shortTitle';
  if (name === 'shorten' && target.field === 'summary') return 'shortSummary';
  return name === 'expand' && target.field === 'tags' ? 'addTags' : null;
}

function commandText(
  command: ConversationCommand | null,
  target: ConversationTarget,
  prompts: readonly Prompt[],
): string {
  if (command === null) return '';
  const own = fieldCommand(command.name, target);
  if (own !== null) return commandLabel(own, target.kind === 'variant' ? target.platform : null);
  switch (command.name) {
    case 'polish':
    case 'shorten':
    case 'expand':
      return t(COMMAND_LABEL[command.name]);
    case 'tone':
      return t('yejian.cmdTone');
    case 'prompt':
      return `/${prompts.find((p) => p.id === command.prompt_id)?.name ?? 'Prompt'}`;
    case 'extract':
      return t('yejian.cmdExtract');
    case 'check_publish':
      return t('yejian.cmdCheck');
  }
}

/** Reply text appearing a few characters at a time, by whole graphemes; at once without motion. */
function StreamText({
  text,
  streaming,
  onLocateParagraph,
}: {
  text: string;
  streaming: boolean;
  onLocateParagraph?: (index: number) => void;
}) {
  const parts = useMemo(() => graphemes(text), [text]);
  const [shown, setShown] = useState(() => (streaming ? 0 : parts.length));
  const target = parts.length;
  useEffect(() => {
    if (currentMotionMode() === 'off') {
      setShown(target);
      return;
    }
    if (shown >= target) return;
    const id = requestAnimationFrame(() => {
      setShown((n) => Math.min(target, n + Math.max(1, Math.ceil((target - n) / 6))));
    });
    return () => {
      cancelAnimationFrame(id);
    };
  }, [shown, target]);
  const visible = shown >= target ? text : parts.slice(0, shown).join('');
  const renderText = (value: string): ReactNode =>
    onLocateParagraph === undefined
      ? value
      : parseParagraphRefs(value).map((p, i) =>
          p.kind === 'text' ? (
            <span key={i}>{p.text}</span>
          ) : (
            <button
              key={i}
              type="button"
              className="yj-ploc"
              aria-label={t('yejian.locatePara', { label: p.label })}
              onClick={() => {
                onLocateParagraph(p.index);
              }}
            >
              {p.label}
            </button>
          ),
        );
  return (
    <div className="yj-a" data-streaming={streaming ? 'true' : undefined}>
      {visible !== '' && <ReplyMarkdown text={visible} renderText={renderText} />}
      {streaming && <span className="yj-caret" aria-hidden="true" />}
    </div>
  );
}

function Diff({ before, after }: { before: string; after: string }) {
  // More than one line, or long: 原文 and 改後 apart rather than marks inside one text.
  const long =
    before.includes('\n') ||
    after.includes('\n') ||
    graphemes(before).length > CHAR_DIFF_MAX ||
    graphemes(after).length > CHAR_DIFF_MAX;
  if (long)
    return (
      <div className="yj-diff yj-diff--long">
        <p className="yj-diff__label">{t('yejian.before')}</p>
        <del>{before}</del>
        <p className="yj-diff__label">{t('yejian.after')}</p>
        <ins>{after}</ins>
      </div>
    );
  return (
    <div className="yj-diff">
      {charDiff(before, after).map((run, i) =>
        run.kind === 'same' ? (
          <span key={i}>{run.text}</span>
        ) : run.kind === 'del' ? (
          <del key={i}>{run.text}</del>
        ) : (
          <ins key={i}>{run.text}</ins>
        ),
      )}
    </div>
  );
}

function StatusRow({
  icon,
  error,
  children,
  action,
}: {
  icon: IconName;
  error?: boolean;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      className={error === true ? 'yj-srow yj-srow--err' : 'yj-srow'}
      role={error === true ? 'alert' : 'status'}
    >
      <Icon name={icon} size={14} />
      <span className="yj-srow__t">{children}</span>
      {action}
    </div>
  );
}

function CheckCard({
  list,
  live,
  busy,
  onFixItem,
  onShortenOver,
}: {
  list: PublishChecklist;
  live: PublishChecklist | null;
  busy: boolean;
  onFixItem: (item: PublishCheckItem) => void;
  onShortenOver?: (field: 'title' | 'summary', limit: number) => void;
}) {
  const current = live ?? list;
  const bad = current.items.filter((i) => i.level !== 'ok');
  const ok = current.items.filter((i) => i.level === 'ok');
  const level = current.counts.blocking > 0 ? 'err' : current.counts.suggestion > 0 ? 'wn' : 'ok';
  const overField = bad.find(
    (i): i is PublishCheckItem & { id: 'title' | 'summary'; limit: number } =>
      (i.id === 'title' || i.id === 'summary') && i.code === 'too_long' && i.limit !== null,
  );
  return (
    <div className="yj-card yj-chk" data-platform={current.platform}>
      <div className="yj-card__top">
        <span className={`yj-${level}`}>
          <Icon
            name={level === 'err' ? 'xCircle' : level === 'wn' ? 'info' : 'checkCircle'}
            size={14}
          />
        </span>
        <span className="yj-card__ttl">
          <PlatformIcon platform={current.platform} size={14} />
          {t('yejian.checkTitle', { platform: platformName(current.platform) })}
        </span>
        <span className="yj-card__meta">
          {t('yejian.checkMeta', {
            suggestion: current.counts.suggestion,
            blocking: current.counts.blocking,
          })}
        </span>
      </div>
      <ul className="yj-chkl">
        {bad.map((item) => (
          <li key={item.id} className={`yj-chkl__r yj-chkl__r--${item.level}`}>
            <Icon name={CHECK_LEVEL_ICON[item.level]} size={14} />
            <span className="yj-chkl__t">
              <b>{checkItemName(item, current.platform)}</b> {checkDetail(item)}
            </span>
            <span className="yj-chkl__a">
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--sm"
                onClick={() => {
                  onFixItem(item);
                }}
              >
                {item.id === 'account' ? t('yejian.checkConnect') : t('yejian.checkFix')}
              </button>
            </span>
          </li>
        ))}
        {ok.length > 0 && (
          <li className="yj-chkl__r yj-chkl__r--ok">
            <Icon name="checkCircle" size={14} />
            <span className="yj-chkl__t">
              {t('yejian.checkOk', {
                names: ok.map((i) => checkItemName(i, current.platform)).join('、'),
              })}
            </span>
          </li>
        )}
      </ul>
      <div className="yj-card__acts">
        {overField !== undefined && onShortenOver !== undefined && (
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            disabled={busy}
            onClick={() => {
              onShortenOver(overField.id, overField.limit);
            }}
          >
            {t('yejian.checkShortenTo', { limit: overField.limit })}
          </button>
        )}
      </div>
      <p className="yj-card__note">{t('yejian.checkNote')}</p>
    </div>
  );
}

const listOf = (names: readonly string[]) => names.join(t('publish.listSep'));

/** The work's own title or description, apart from the platforms'. */
const ownName = (field: PublishField): string =>
  t(field === 'title' ? 'fill.ownTitle' : 'fill.ownDescription');

/** 「已填好標題、描述」, with the platforms when there are several. */
function extractTitle(r: Extract<ConversationWriteResult, { kind: 'extract' }>): string {
  const wrote = r.fields.filter((f) => f.status === 'written');
  const platforms = [...new Set(wrote.map((f) => f.platform ?? r.platform))];
  const own = (r.work_fields ?? [])
    .filter((f) => f.status === 'written')
    .map((f) => ownName(f.field === 'title' ? 'title' : 'summary'));
  if (wrote.length + own.length === 0) return t('fill.saidNothing');
  return t('fill.saidDone', {
    what: listOf([
      ...own,
      ...(platforms.length > 1
        ? platforms.map(platformName)
        : wrote.map((f) => fieldName(f.field, f.platform ?? r.platform))),
    ]),
  });
}

/** What was written, so nobody has to look for it (QC-268, PT-20261216-001). */
function FilledList({ list, many }: { list: readonly FilledField[]; many: boolean }) {
  const shown = list.filter((f) => f.text !== '' || f.field === 'cover');
  if (shown.length === 0) return null;
  return (
    <ul className="yj-filled">
      {shown.map((f) => (
        <li key={`${f.platform ?? 'work'}/${f.field}`}>
          <b>
            {many && f.platform !== null && <PlatformIcon platform={f.platform} size={13} />}
            {f.platform === null ? ownName(f.field) : fieldName(f.field, f.platform)}
          </b>
          <span title={f.text}>{f.field === 'cover' ? t('fill.saidCover') : f.text}</span>
        </li>
      ))}
    </ul>
  );
}

export function YejianPanel(props: YejianPanelProps) {
  const {
    conversation,
    fullText,
    rewrite,
    selection,
    selectionText,
    readOnly,
    workId,
    about = 'article',
    lead,
    selected,
    onLocate,
    onLocateField,
    onOpenSettings,
    onOpenPrompts,
    onNotice,
    onExtract,
    bodyWords,
    bodyMarkdown = '',
    onClearSelection,
  } = props;
  const s = useStore(conversation);
  const ft = useStore(fullText);
  const rw = useStore(rewrite);
  const reveal = useReveal(conversation);
  const frame = useWorkFrameOf((f) => [
    f.mode(workId),
    f.currentPlatform(workId),
    f.focusedField(workId),
    f.focusedFieldSeq(workId),
    f.liveChecklist(workId, f.currentPlatform(workId) ?? 'xiaohongshu'),
  ]);
  const stage = frame.mode(workId);
  const platform: Platform = frame.currentPlatform(workId) ?? 'xiaohongshu';
  const focusedField = frame.focusedField(workId);
  const focusedFieldSeq = frame.focusedFieldSeq(workId);
  const { state: choices } = useAiLibrary();
  const prompts = choices.prompts ?? [];
  const custom = prompts.filter(
    (p) => !p.builtin && (p.scene === 'selection' || p.scene === 'full'),
  );
  // QC-218: remember the quoted selection excerpt when sent so rewrites don't alter the author bubble's quote.
  const sentQuotes = useRef(new Map<string, string>());

  // ---- target --------------------------------------------------------------------------------
  const [choice, setChoice] = useState<Choice>({ kind: 'auto' });
  // Selecting text in the editor makes it the target again (「原稿 · 選取」).
  const lastSelected = useRef(selected);
  useEffect(() => {
    if (selected && !lastSelected.current) setChoice({ kind: 'auto' });
    lastSelected.current = selected;
  }, [selected, selection.range]);
  // Focusing a field in 適配 makes that field the target again (QC-216), while switching platforms
  // keeps an explicitly chosen target (QC-209).
  const lastFocusSeq = useRef(focusedFieldSeq);
  useEffect(() => {
    if (focusedFieldSeq !== lastFocusSeq.current) {
      lastFocusSeq.current = focusedFieldSeq;
      setChoice({ kind: 'auto' });
    }
  }, [focusedFieldSeq]);
  // A locked paragraph stays the same one while the text changes; not certain, it is let go.
  const lastBody = useRef(bodyMarkdown);
  useLayoutEffect(() => {
    const before = lastBody.current;
    lastBody.current = bodyMarkdown;
    if (before === bodyMarkdown) return;
    setChoice((c) => {
      if (c.kind !== 'paragraph') return c;
      const range = followRange(before, bodyMarkdown, c.range);
      return range === null ? { kind: 'auto' } : { kind: 'paragraph', range };
    });
  }, [bodyMarkdown]);

  // 貼圖 and 視頻 have a title and a description, not a text.
  const bodyFull = t(
    about !== 'article' && stage === 'create' ? 'create.ownTarget' : 'yejian.bodyFull',
  );
  const fullShown: Shown = {
    target: { kind: 'body', scope: 'full' },
    label: bodyFull,
    count: bodyWords,
    platform: null,
  };
  const paragraphShown = (range: { start: number; end: number }): Shown => {
    const label = paragraphLabel(bodyMarkdown, range);
    return {
      target: { kind: 'body', scope: 'paragraph', range, label },
      label: `${t('yejian.draftPrefix')}${label}`,
      count: countWords(bodyMarkdown.slice(range.start, range.end)),
      platform: null,
    };
  };
  /** Words go to what is selected, else the whole text; only a command acts on the caret's paragraph. */
  const autoShown = (forCommand: boolean): Shown => {
    if (stage === 'adapt' || stage === 'publish') {
      const f: ConversationVariantField =
        stage === 'adapt' && focusedField !== 'cover' && fieldsOf(platform).includes(focusedField)
          ? focusedField
          : 'title';
      return {
        target: { kind: 'variant', platform, field: f },
        label: t('yejian.variantTarget', {
          platform: platformName(platform),
          field: fieldName(f, platform),
        }),
        count: null,
        platform,
      };
    }
    const range = selection.range;
    if (range === null || (!selected && !forCommand)) return fullShown;
    if (!selected) return paragraphShown(range);
    return {
      target: { kind: 'body', scope: 'range', range, label: t('yejian.selLabel') },
      label: t('yejian.bodySel'),
      count: selection.words,
      platform: null,
    };
  };
  const chosen = (forCommand: boolean): Shown => {
    if (choice.kind === 'auto') return autoShown(forCommand);
    if (choice.kind === 'full') return fullShown;
    if (choice.kind === 'paragraph') return paragraphShown(choice.range);
    return {
      target: { kind: 'variant', platform: choice.platform, field: choice.field },
      label: t('yejian.variantTarget', {
        platform: platformName(choice.platform),
        field: fieldName(choice.field, choice.platform),
      }),
      count: null,
      platform: choice.platform,
    };
  };
  const shown = chosen(false);
  const commandShown = chosen(true);

  // ---- composer ------------------------------------------------------------------------------
  const [text, setText] = useState('');
  const [composing, setComposing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // 取消 or Esc gives the focus back to what asked (a quick action, or the box).
  const opener = useRef<HTMLElement | null>(null);
  const cancelConfirm = () => {
    setConfirm(null);
    const back = opener.current;
    opener.current = null;
    if (back?.isConnected === true) back.focus();
    else box.current?.focus();
  };
  // Focused as it mounts, so a ↩ pressed right after the quick action lands here.
  const focusOnMount = useCallback((el: HTMLButtonElement | null) => {
    el?.focus();
  }, []);
  const [confirm, setConfirm] = useState<{
    text: string;
    command: ConversationCommand;
  } | null>(null);
  const [clearAsk, setClearAsk] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const block = s.block ?? ft.block;
  const streaming = conversation.streaming();
  const busy = readOnly || s.sending || streaming !== null || ft.phase === 'loading';

  const model = currentModel(choices, 'rewrite');
  const language = choices.preferences?.output_language;

  const send = useCallback(
    (input: { text: string; target: ConversationTarget; command?: ConversationCommand }) => {
      if (input.target.kind === 'body' && input.target.scope === 'range') {
        const excerpt = selectionText.trim().replace(/\s+/g, ' ');
        if (excerpt !== '') {
          sentQuotes.current.set(
            `${String(input.target.range.start)}:${String(input.target.range.end)}`,
            excerpt,
          );
        }
      }
      setText('');
      setConfirm(null);
      void conversation.send({
        ...input,
        model,
        ...(language === undefined ? {} : { language }),
      });
    },
    [conversation, model, language, selectionText],
  );

  /** A command on the round's target; one that rewrites the whole text asks first. */
  const runOnTarget = (
    command: ConversationCommand,
    extra: string,
    target = commandShown.target,
  ) => {
    if (busy) return;
    if (
      target.kind === 'body' &&
      target.scope === 'full' &&
      command.name !== 'check_publish' &&
      command.name !== 'extract'
    ) {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setConfirm({ text: extra, command });
      return;
    }
    send({ text: extra, target, command });
  };

  const fieldTarget = (field: ConversationVariantField): ConversationTarget => ({
    kind: 'variant',
    platform: shown.platform ?? platform,
    field,
  });

  const runCommand = (key: CommandKey, extra: string) => {
    switch (key) {
      case 'polish':
      case 'shorten':
      case 'expand':
        runOnTarget({ name: key }, extra);
        return;
      case 'tone':
        if (extra === '') {
          setText(`${t('yejian.cmdTone')} `);
          conversation.dismissNotice();
          onNotice(t('yejian.toneNeeded'));
          box.current?.focus();
          return;
        }
        runOnTarget({ name: 'tone', tone: extra }, '');
        return;
      case 'full':
        setChoice({ kind: 'full' });
        runOnTarget({ name: 'polish' }, extra, { kind: 'body', scope: 'full' });
        return;
      case 'shortTitle':
        send({ text: extra, target: fieldTarget('title'), command: { name: 'shorten' } });
        return;
      case 'shortSummary':
        send({ text: extra, target: fieldTarget('summary'), command: { name: 'shorten' } });
        return;
      case 'addTags':
        send({ text: extra, target: fieldTarget('tags'), command: { name: 'expand' } });
        return;
      case 'extract':
        if (stage === 'create' && onExtract !== undefined && shown.target.kind === 'body') {
          setText('');
          onExtract();
          return;
        }
        send({ text: extra, target: fieldTarget('title'), command: { name: 'extract' } });
        return;
      case 'check':
        send({ text: extra, target: shown.target, command: { name: 'check_publish' } });
        return;
      case 'locateBody':
        setText('');
        onLocate(selection.range ?? { start: 0, end: 0 });
        return;
    }
  };

  const locateParagraph = useCallback(
    (index: number) => {
      const range = paragraphRange(bodyMarkdown, index);
      if (range !== null) onLocate(range);
    },
    [bodyMarkdown, onLocate],
  );

  const runPrompt = (prompt: Prompt, extra: string) => {
    if (prompt.scene === 'full') {
      if (ft.block !== null || busy) return;
      setText('');
      void fullText.generate({
        promptId: prompt.id,
        promptName: prompt.name,
        ...(extra === '' ? {} : { instruction: extra }),
        model,
      });
      return;
    }
    runOnTarget({ name: 'prompt', prompt_id: prompt.id }, extra);
  };

  /** The command typed in the box, 「/潤色 再口語一點」 with the rest as its words. */
  const typed = ((): { key?: CommandKey; prompt?: Prompt; rest: string } | null => {
    const v = text.trim();
    if (!v.startsWith('/')) return null;
    const head = v.split(/\s/u)[0] ?? '';
    const rest = v.slice(head.length).trim();
    const key = (Object.keys(COMMAND_LABEL) as CommandKey[]).find(
      (k) => t(COMMAND_LABEL[k]) === head || commandLabel(k, null) === head,
    );
    if (key !== undefined) return { key, rest };
    const prompt = custom.find((p) => `/${p.name}` === head);
    return prompt === undefined ? null : { prompt, rest };
  })();
  // What sending now would act on: a command about to go shows its own scope.
  const next = typed !== null || menuOpen ? commandShown : shown;

  const submit = () => {
    const v = text.trim();
    if (v === '' || busy) return;
    if (typed?.key !== undefined) runCommand(typed.key, typed.rest);
    else if (typed?.prompt !== undefined) runPrompt(typed.prompt, typed.rest);
    else send({ text: v, target: shown.target });
  };

  const onSelectCommand = (value: string) => {
    if (value.startsWith(PROMPT_PREFIX)) {
      const prompt = custom.find((p) => p.id === value.slice(PROMPT_PREFIX.length));
      if (prompt !== undefined) runPrompt(prompt, '');
      return;
    }
    const key = value as CommandKey;
    if (key === 'tone') {
      setText(`${t('yejian.cmdTone')} `);
      requestAnimationFrame(() => {
        const el = box.current;
        if (el === null) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      });
      return;
    }
    setText('');
    runCommand(key, '');
  };

  // ---- thread and 回到最新 ----------------------------------------------------------------------
  const thread = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  const [unread, setUnread] = useState(false);
  const onScroll = () => {
    const el = thread.current;
    if (el === null) return;
    const far = el.scrollHeight - el.scrollTop - el.clientHeight > NEAR_BOTTOM;
    stick.current = !far;
    setAway(far);
    if (!far) setUnread(false);
  };
  const toBottom = () => {
    const el = thread.current;
    if (el !== null) el.scrollTop = el.scrollHeight;
  };
  useLayoutEffect(() => {
    const el = content.current;
    if (el === null) return;
    const ro = new ResizeObserver(() => {
      if (stick.current) toBottom();
      else setUnread(true);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, []);
  // Sending always shows the newest.
  const lastAuthor = s.messages.findLast((m) => m.role === 'author')?.id ?? null;
  useLayoutEffect(() => {
    stick.current = true;
    setAway(false);
    setUnread(false);
    toBottom();
  }, [lastAuthor]);

  // ---- cards ---------------------------------------------------------------------------------
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [diffOpen, setDiffOpen] = useState<ReadonlySet<string>>(new Set());
  const [diffs, setDiffs] = useState<ReadonlyMap<string, { before: string; after: string } | null>>(
    new Map(),
  );
  /** Wrote what was there already; `null` while texts of one length are still compared. */
  const unchanged = (m: ConversationMessage): boolean | null => {
    const r = m.result;
    if (r === null || r.kind === 'extract' || r.before_chars !== r.after_chars) return false;
    const d = diffs.get(m.id);
    return d === undefined ? null : d !== null && d.before === d.after;
  };
  const lastResult = s.messages.findLast(
    (m) => m.result !== null && !s.restored.has(m.id) && unchanged(m) !== true,
  )?.id;
  const [copied, setCopied] = useState<string | null>(null);

  const comparing = useRef(new Set<string>());
  const loadDiff = (m: ConversationMessage) => {
    if (diffs.has(m.id) || comparing.current.has(m.id)) return;
    comparing.current.add(m.id);
    void conversation.diffOf(m).then((d) => {
      setDiffs((old) => new Map(old).set(m.id, d));
    });
  };
  const [filled, setFilled] = useState<ReadonlyMap<string, readonly FilledField[]>>(new Map());
  const filling = useRef(new Set<string>());
  const loadFilled = (m: ConversationMessage) => {
    if (filling.current.has(m.id)) return;
    filling.current.add(m.id);
    void conversation.filledOf(m).then((list) => {
      setFilled((old) => new Map(old).set(m.id, list));
    });
  };
  const toggleDiff = (m: ConversationMessage) => {
    const next = new Set(diffOpen);
    if (next.has(m.id)) next.delete(m.id);
    else {
      next.add(m.id);
      loadDiff(m);
    }
    setDiffOpen(next);
  };
  // The newest result opens its diff; a long one (原文／改後) once the reveal says so.
  useEffect(() => {
    if (lastResult === undefined) return;
    const m = s.messages.find((x) => x.id === lastResult);
    if (m === undefined) return;
    if (m.result?.kind === 'extract') {
      loadFilled(m);
      return;
    }
    setDiffOpen((old) => (old.has(m.id) ? old : new Set(old).add(m.id)));
    loadDiff(m);
  }, [lastResult]);
  useEffect(() => {
    for (const m of s.messages) if (unchanged(m) === null) loadDiff(m);
  }, [s.messages]);

  // ⌘Z in 頁間 (outside its text box) takes the newest write back, as the old AI panel did.
  const onUndoKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || !e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return;
    if (e.key.toLowerCase() !== 'z' || readOnly || lastResult === undefined) return;
    const el = e.target;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
    const m = s.messages.find((x) => x.id === lastResult);
    if (m === undefined || !conversation.canRestore(m)) return;
    e.preventDefault();
    void conversation.restore(m.id);
  };

  const copy = (id: string, value: string) => {
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(id);
      setTimeout(() => {
        setCopied((c) => (c === id ? null : c));
      }, 2000);
    });
  };

  const locate = (m: ConversationMessage) => {
    const r = m.result;
    // A 貼圖's or 視頻's description is written as a whole, and its box counts from its own start.
    if (r?.kind === 'body')
      onLocate(about === 'article' ? r.range : { start: 0, end: bodyMarkdown.length });
    else if (r?.kind === 'variant') onLocateField(r.platform, r.field);
    else if (r?.kind === 'extract') onLocateField(r.platform, 'title');
    else if (m.target.kind === 'body')
      onLocate(m.target.scope === 'full' ? { start: 0, end: 0 } : m.target.range);
    else onLocateField(m.target.platform, m.target.field);
  };

  const retry = (m: ConversationMessage) => {
    const author = s.messages.find((x) => x.id === m.reply_to);
    if (author === undefined || busy) return;
    send({
      text: author.text,
      target: author.target,
      ...(author.command === null ? {} : { command: author.command }),
    });
  };

  const resultTitle = (m: ConversationMessage, r: ConversationWriteResult): string => {
    const same = unchanged(m);
    if (same === null) return bodyLabel(m.target);
    if (same) return t('yejian.unchanged', { target: bodyLabel(m.target) });
    const title =
      r.kind === 'body'
        ? t(DONE_BODY[m.command?.name ?? 'prompt'] ?? 'yejian.doneBody', {
            target: bodyLabel(m.target),
          })
        : r.kind === 'variant'
          ? t('yejian.doneVariant', { field: fieldName(r.field, r.platform) })
          : extractTitle(r);
    return s.restored.has(m.id) ? t('yejian.restoredTitle', { title }) : title;
  };

  const resultCard = (m: ConversationMessage, r: ConversationWriteResult) => {
    const restored = s.restored.has(m.id);
    const open = m.id === lastResult || opened.has(m.id);
    const plat = r.kind === 'body' ? null : r.platform;
    if (unchanged(m) === true)
      return (
        <div className="yj-mini" key={`r-${m.id}`} data-result="unchanged">
          <Icon name="info" size={14} />
          {plat !== null && <PlatformIcon platform={plat} size={14} />}
          <span className="yj-mini__t">{resultTitle(m, r)}</span>
        </div>
      );
    if (!open)
      return (
        <div className="yj-mini" key={`r-${m.id}`}>
          <span className={restored ? '' : 'yj-ok'}>
            <Icon name={restored ? 'undo' : 'check'} size={14} />
          </span>
          {plat !== null && <PlatformIcon platform={plat} size={14} />}
          <span className="yj-mini__t">{resultTitle(m, r)}</span>
          <button
            type="button"
            className="yj-link"
            onClick={() => {
              setOpened(new Set(opened).add(m.id));
              setDiffOpen(new Set(diffOpen).add(m.id));
              if (r.kind === 'extract') loadFilled(m);
              else loadDiff(m);
            }}
          >
            {t('yejian.view')}
          </button>
        </div>
      );
    const canRestore = conversation.canRestore(m);
    const d = diffs.get(m.id);
    const showDiff = r.kind !== 'extract' && diffOpen.has(m.id);
    return (
      <div
        className="yj-card"
        key={`r-${m.id}`}
        data-result={r.kind}
        aria-label={resultTitle(m, r)}
      >
        <div className="yj-card__top">
          <span className={restored ? '' : 'yj-ok'}>
            <Icon name={restored ? 'undo' : 'checkCircle'} size={14} />
          </span>
          <span className="yj-card__ttl">
            {plat !== null && <PlatformIcon platform={plat} size={14} />}
            {resultTitle(m, r)}
          </span>
          <span className="yj-card__meta">
            {r.kind === 'extract'
              ? t('yejian.extractFields', {
                  count: r.fields.filter((f) => f.status === 'written').length,
                })
              : t('yejian.lengths', { before: r.before_chars, after: r.after_chars })}
          </span>
        </div>
        {showDiff && d != null && <Diff before={d.before} after={d.after} />}
        {r.kind === 'extract' && (
          <FilledList list={filled.get(m.id) ?? []} many={(r.platforms ?? []).length > 1} />
        )}
        <div className="yj-card__acts">
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() => {
              locate(m);
            }}
          >
            <Icon name="follow" size={14} />
            {t('yejian.locate')}
          </button>
          {!restored && (
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              disabled={!canRestore || readOnly}
              title={canRestore ? undefined : t('yejian.restoreGone')}
              onClick={() => {
                void conversation.restore(m.id);
              }}
            >
              <Icon name="undo" size={14} />
              {t(r.kind === 'extract' ? 'fill.undoAll' : 'yejian.restore')}
            </button>
          )}
          {r.kind !== 'extract' && (
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              aria-expanded={diffOpen.has(m.id)}
              onClick={() => {
                toggleDiff(m);
              }}
            >
              {diffOpen.has(m.id) ? t('yejian.diffHide') : t('yejian.diff')}
              <Icon name={diffOpen.has(m.id) ? 'chevronUp' : 'chevronDown'} size={14} />
            </button>
          )}
          {m.id === lastResult && reveal.playing !== null && (
            // 立即顯示 only ends the playback; 停止 (while replying) is what cancels.
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--sm yj-reveal-now"
              onClick={() => {
                revealFor(conversation).skip();
              }}
            >
              {t('workV2.revealNow')}
            </button>
          )}
        </div>
      </div>
    );
  };

  const candidateCard = (m: ConversationMessage) => {
    const c = m.conflict;
    if (c === null || s.dismissed.has(m.id)) return null;
    const applied = s.applied.has(m.id);
    return (
      <div className="yj-card yj-cand" key={`c-${m.id}`}>
        <div className="yj-card__top">
          <span className="yj-wn">
            <Icon name="alert" size={14} />
          </span>
          <span className="yj-card__ttl">
            {m.target.kind === 'variant' && <PlatformIcon platform={m.target.platform} size={14} />}
            {applied ? t('yejian.candApplied') : t('yejian.candTitle')}
          </span>
        </div>
        <p className="yj-card__note">
          {c.references !== undefined
            ? t('ai.refsChanged', { changes: referenceText(c.references) })
            : m.target.kind === 'variant'
              ? t('yejian.candWhyVariant')
              : t('yejian.candWhyBody')}
        </p>
        <div className="yj-cand__text">{c.candidate}</div>
        <div className="yj-card__acts">
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() => {
              locate(m);
            }}
          >
            <Icon name="follow" size={14} />
            {t('yejian.candCheck')}
          </button>
          {!applied && (
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              disabled={readOnly}
              onClick={() => {
                void conversation.applyCandidate(m.id);
              }}
            >
              {t('yejian.candApply')}
            </button>
          )}
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() => {
              copy(m.id, c.candidate);
            }}
          >
            <Icon name="copy" size={14} />
            {copied === m.id ? t('yejian.copied') : t('yejian.copy')}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() => {
              conversation.dismiss(m.id);
            }}
          >
            {t('yejian.discard')}
          </button>
        </div>
      </div>
    );
  };

  const item = (m: ConversationMessage): ReactNode[] => {
    if (m.role === 'author') {
      const cmd = commandText(m.command, m.target, prompts);
      const words = m.command?.name === 'tone' ? (m.command.tone ?? '') : m.text;
      const range = m.target.kind === 'body' && m.target.scope === 'range' ? m.target.range : null;
      const quote =
        range === null
          ? ''
          : (sentQuotes.current.get(`${String(range.start)}:${String(range.end)}`) ??
            (range.end <= bodyMarkdown.length
              ? bodyMarkdown.slice(range.start, range.end).trim().replace(/\s+/g, ' ')
              : ''));
      return [
        <div className="yj-u" key={m.id}>
          {quote !== '' && range !== null && (
            <button
              type="button"
              className="yj-u__quote"
              title={quote}
              onClick={() => {
                onLocate(range);
              }}
            >
              <span className="yj-u__qbar" aria-hidden="true" />
              <span className="yj-u__qtext">{quote}</span>
            </button>
          )}
          <div className="yj-u__body">
            {cmd !== '' && <span className="yj-u__cmd">{cmd}</span>}
            {words}
          </div>
        </div>,
      ];
    }
    const out: ReactNode[] = [];
    const target = bodyLabel(m.target);
    // A command's card says what it did (or why it is kept): its summary line would repeat it.
    const told =
      m.command !== null &&
      (m.result !== null || m.status === 'conflict' || (m.checklists?.length ?? 0) > 0);
    if ((m.text !== '' && !told) || m.status === 'streaming')
      out.push(
        <StreamText
          key={m.id}
          text={m.text}
          streaming={m.status === 'streaming'}
          {...(bodyMarkdown === '' ? {} : { onLocateParagraph: locateParagraph })}
        />,
      );
    if (m.status === 'streaming')
      out.push(
        <StatusRow
          key={`s-${m.id}`}
          icon={s.writing.has(m.id) ? 'stageCreate' : 'spark'}
          action={
            m.ai_job_id === null ? undefined : (
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--sm"
                onClick={() => {
                  void conversation.stop(m.id);
                }}
              >
                {t('yejian.stop')}
              </button>
            )
          }
        >
          {s.writing.has(m.id) ? t('yejian.writing', { target }) : t('yejian.replying')}
        </StatusRow>,
      );
    if (m.status === 'stopped')
      out.push(
        <StatusRow
          key={`s-${m.id}`}
          icon="stageCreate"
          action={
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              disabled={busy}
              onClick={() => {
                retry(m);
              }}
            >
              {t('yejian.retry')}
            </button>
          }
        >
          {t('yejian.stopped', { target })}
        </StatusRow>,
      );
    if (m.status === 'failed') {
      const reason = FAILURE_LABEL[m.error_code ?? 'unknown'];
      out.push(
        <StatusRow
          key={`s-${m.id}`}
          icon="alertCircle"
          error
          action={
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              disabled={busy}
              onClick={() => {
                retry(m);
              }}
            >
              {t('yejian.retry')}
            </button>
          }
        >
          {m.command === null
            ? t('yejian.failedReply', { reason })
            : t('yejian.failedWrite', { reason })}
        </StatusRow>,
      );
      if (m.error_detail != null && m.error_detail.trim() !== '') {
        out.push(<TechnicalDetails key={`d-${m.id}`} text={m.error_detail} />);
      }
    }
    if (m.status === 'conflict') {
      const card = candidateCard(m);
      if (card !== null) out.push(card);
    }
    if (m.result !== null) out.push(resultCard(m, m.result));
    for (const list of m.checklists ?? []) {
      const openItem = (it: PublishCheckItem) => {
        if (it.id === 'account') {
          onOpenSettings();
          return;
        }
        const f = it.field;
        if (f === 'title' || f === 'summary' || f === 'cover' || f === 'tags') {
          onLocateField(list.platform, f);
        } else {
          onLocate(selection.range ?? { start: 0, end: 0 });
        }
      };
      out.push(
        <CheckCard
          key={`k-${m.id}-${list.platform}`}
          list={list}
          live={frame.liveChecklist(workId, list.platform)}
          busy={busy || block !== null}
          onFixItem={openItem}
          onShortenOver={(field) => {
            send({
              text: '',
              target: { kind: 'variant', platform: list.platform, field },
              command: { name: 'shorten' },
            });
          }}
        />,
      );
    }
    if (m.memory_used?.length || m.memory_sent?.length || m.memory_omitted)
      out.push(
        <Sources
          key={'sources-' + m.id}
          used={m.memory_used}
          sent={m.memory_sent}
          omitted={m.memory_omitted}
        />,
      );
    return out;
  };

  // ---- render --------------------------------------------------------------------------------
  const quoteText =
    selected && shown.target.kind === 'body' && shown.target.scope === 'range'
      ? selectionText.trim().replace(/\s+/g, ' ')
      : '';
  const rewriteActive = rw.phase !== 'idle' || rw.done !== null || rw.notice !== null;
  // One keyed list: moving the cards must not mount the messages again.
  const rows = s.messages.map((m) => item(m));
  if (rewriteActive)
    rows.splice(placeAmong(s.messages, rw.at), 0, [
      <RewriteCards
        key="rewrite"
        rewrite={rewrite}
        readOnly={readOnly}
        revisionNumber={props.revisionNumber}
      />,
    ]);
  const empty =
    s.loaded &&
    s.messages.length === 0 &&
    ft.results.length === 0 &&
    ft.phase === 'idle' &&
    !rewriteActive;
  // Under a video's analysis the conversation takes room once there is one.
  const quiet = lead !== undefined && empty && block === null;
  const quick = stage === 'adapt' ? QUICK_ADAPT_FIELD[focusedField] : QUICK[stage];
  const examples =
    about === 'image'
      ? [t('yejian.imageExample1'), t('yejian.imageExample2'), t('yejian.imageExample3')]
      : about === 'video'
        ? []
        : [t('yejian.example1'), t('yejian.example2'), t('yejian.example3')];

  return (
    <div className={lead === undefined ? 'yj' : 'yj yj--lead'} onKeyDown={onUndoKey}>
      {lead !== undefined && <div className="yj-lead">{lead}</div>}
      <div className="yjh" hidden={quiet}>
        <span className="yjh__ctx">{t('yejian.ctx')}</span>
        <Menu modal={false}>
          <MenuTrigger
            className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon"
            aria-label={t('yejian.more')}
          >
            <Icon name="more" size={16} />
          </MenuTrigger>
          <MenuContent
            className="pop yj-pop"
            aria-label={t('yejian.more')}
            side="bottom"
            align="end"
            sideOffset={4}
          >
            {onOpenPrompts !== undefined && (
              <MenuItem className="yj-pop__op" onClick={onOpenPrompts}>
                <Icon name="prompt" size={14} />
                {t('yejian.manage')}
              </MenuItem>
            )}
            <MenuSeparator className="yj-pop__sep" />
            <MenuItem
              className="yj-pop__op"
              disabled={s.messages.length === 0}
              onClick={() => {
                setClearAsk(true);
              }}
            >
              <Icon name="trash" size={14} />
              {t('yejian.clear')}
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
      {stage === 'publish' && <div id={`v2-checks-${workId}`} className="yj-checks" />}

      {clearAsk && (
        <div className="yj-confirm" role="alertdialog" aria-label={t('yejian.clear')}>
          <span>{t('yejian.clearAsk')}</span>
          <div className="yj-confirm__acts">
            <button
              type="button"
              className="ui-btn ui-btn--primary ui-btn--sm"
              onClick={() => {
                setClearAsk(false);
                void conversation.clear();
              }}
            >
              {t('yejian.clearGo')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              onClick={() => {
                setClearAsk(false);
              }}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="yj-thread" hidden={quiet} ref={thread} onScroll={onScroll} aria-live="off">
        <div className="yj-thread__in" ref={content}>
          {block !== null && <BlockNotice block={block} onOpenSettings={onOpenSettings} />}
          {s.hasMore && (
            <button
              type="button"
              className="yj-link yj-older"
              onClick={() => {
                stick.current = false;
                void conversation.loadOlder();
              }}
            >
              {t('yejian.olderLoad')}
            </button>
          )}
          {empty && stage === 'publish' ? (
            <p className="yj-empty__lead">{t('yejian.emptyPublish')}</p>
          ) : empty ? (
            <div className="yj-empty">
              <p className="yj-empty__title">{t('yejian.emptyTitle')}</p>
              <p className="yj-empty__lead">{t('yejian.emptyLead')}</p>
              {examples.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="yj-ex"
                  disabled={busy || block !== null}
                  onClick={() => {
                    send({ text: ex, target: shown.target });
                  }}
                >
                  <Icon name="stageCreate" size={14} />
                  {ex}
                </button>
              ))}
            </div>
          ) : (
            rows.flat()
          )}
          <FullTextResults
            results={ft.results}
            busy={ft.phase === 'loading' || busy}
            readOnly={readOnly}
            onRegenerate={(id) => {
              void fullText.regenerate(id);
            }}
            onRemove={(id) => {
              fullText.remove(id);
            }}
            onNotice={onNotice}
          />
          {ft.phase === 'loading' && ft.running !== null && (
            <StatusRow
              icon="spark"
              action={
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm"
                  onClick={() => {
                    void fullText.stop();
                  }}
                >
                  {t('yejian.stop')}
                </button>
              }
            >
              {ft.running.promptName}
            </StatusRow>
          )}
          {ft.phase === 'failed' && ft.failure !== null && (
            <StatusRow
              icon="alertCircle"
              error
              action={
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm"
                  onClick={() => {
                    void fullText.retry();
                  }}
                >
                  {t('yejian.retry')}
                </button>
              }
            >
              {t('yejian.failedReply', {
                reason:
                  ft.failure.code === null ? ft.failure.message : FAILURE_LABEL[ft.failure.code],
              })}
            </StatusRow>
          )}
        </div>
      </div>
      {away && unread && (
        <div className="yj-latest-wrap">
          <button
            type="button"
            className="yj-latest"
            onClick={() => {
              stick.current = true;
              setUnread(false);
              toBottom();
            }}
          >
            <Icon name="chevronDown" size={14} />
            {t('yejian.latest')}
          </button>
        </div>
      )}

      <div className="yj-composer">
        {s.notice !== null && (
          <p className="yj-notice" role="alert">
            {s.notice}
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon"
              aria-label={t('common.close')}
              onClick={() => {
                conversation.dismissNotice();
              }}
            >
              <Icon name="close" size={12} />
            </button>
          </p>
        )}
        <div className="yj-qa">
          {commandShown.label !== shown.label && (
            <span className="yj-qa__scope">
              {t('yejian.commandScope', {
                label: commandShown.label.slice(t('yejian.draftPrefix').length),
              })}
            </span>
          )}
          {quick.map((k) => (
            <button
              key={k}
              type="button"
              disabled={busy || (k !== 'check' && k !== 'locateBody' && block !== null)}
              onClick={() => {
                runCommand(k, '');
              }}
            >
              {commandLabel(k, shown.platform ?? platform)}
            </button>
          ))}
        </div>
        {confirm !== null && (
          <div className="yj-confirm" role="alertdialog" aria-label={t('yejian.fullAria')}>
            <div>
              <b>{t('yejian.fullAsk', { count: bodyWords })}</b>
              <p className="yj-confirm__note">{t('yejian.fullNote')}</p>
            </div>
            <div className="yj-confirm__acts">
              <button
                id="yj-confirm-go"
                ref={focusOnMount}
                type="button"
                className="ui-btn ui-btn--primary ui-btn--sm"
                onClick={() => {
                  send({
                    text: confirm.text,
                    target: { kind: 'body', scope: 'full' },
                    command: confirm.command,
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelConfirm();
                  } else if (e.key === 'Enter') {
                    // ↩ sends here, before anything listening on the window takes the key.
                    e.preventDefault();
                    e.stopPropagation();
                    send({
                      text: confirm.text,
                      target: { kind: 'body', scope: 'full' },
                      command: confirm.command,
                    });
                  }
                }}
              >
                {t('yejian.fullGo')} <span className="yj-kbd yj-kbd--on">↩</span>
              </button>
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--sm"
                onClick={cancelConfirm}
              >
                {t('common.cancel')} <span className="yj-kbd">Esc</span>
              </button>
            </div>
          </div>
        )}
        <div className="yj-box">
          {choice.kind === 'paragraph' && (
            <div className="yj-quote yj-lock" role="note">
              <span className="yj-quote__bar" aria-hidden="true" />
              <span className="yj-quote__text">
                <b>
                  {t('yejian.locked', {
                    label: shown.label.slice(t('yejian.draftPrefix').length),
                  })}
                </b>{' '}
                {bodyMarkdown
                  .slice(choice.range.start, choice.range.end)
                  .trim()
                  .replace(/\s+/g, ' ')}
              </span>
              <button
                type="button"
                className="ui-btn ui-btn--ghost ui-btn--sm yj-lock__x"
                onClick={() => {
                  setChoice({ kind: 'full' });
                }}
              >
                {t('yejian.toFull')}
              </button>
            </div>
          )}
          {quoteText !== '' && (
            <div className="yj-quote" title={quoteText}>
              <span className="yj-quote__bar" aria-hidden="true" />
              <span className="yj-quote__text">{quoteText}</span>
              {onClearSelection !== undefined && (
                <button
                  type="button"
                  className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon yj-quote__x"
                  aria-label={t('yejian.clearQuote')}
                  onClick={onClearSelection}
                >
                  <Icon name="close" size={12} />
                </button>
              )}
            </div>
          )}
          <TriggerMenu
            triggers={[{ char: '/', boundary: 'start' }]}
            onOpenChange={(open) => {
              setMenuOpen(open);
            }}
            onSelect={(value: string, details) => {
              details.preventDefault();
              onSelectCommand(value);
            }}
          >
            <TriggerMenuInput
              ref={box}
              aria-label={t('yejian.inputLabel')}
              placeholder={t('yejian.placeholder')}
              value={text}
              disabled={readOnly}
              onChange={(e) => {
                setText(e.currentTarget.value);
              }}
              onCompositionStart={() => {
                setComposing(true);
              }}
              onCompositionEnd={() => {
                setComposing(false);
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || menuOpen) return;
                // The Enter that picks an IME candidate never sends.
                if (e.nativeEvent.isComposing || composing) return;
                e.preventDefault();
                if (confirm !== null) {
                  send({
                    text: confirm.text,
                    target: { kind: 'body', scope: 'full' },
                    command: confirm.command,
                  });
                  return;
                }
                submit();
              }}
            />
            <div className="visually-hidden">
              <TriggerMenuStatus />
            </div>
            <TriggerMenuContent
              className="pop yj-pop yj-slash"
              side="top"
              align="start"
              sideOffset={8}
            >
              <TriggerMenuEmpty className="yj-pop__hd">{t('yejian.cmdEmpty')}</TriggerMenuEmpty>
              <TriggerMenuList aria-label={t('yejian.commandsLabel')}>
                <TriggerMenuGroup>
                  <TriggerMenuGroupLabel className="yj-pop__hd">
                    {t('yejian.groupRewrite')}
                  </TriggerMenuGroupLabel>
                  {REWRITE_CMDS.map((k) => (
                    <TriggerMenuItem
                      key={k}
                      value={k}
                      label={t(COMMAND_LABEL[k]).slice(1)}
                      keywords={[t(COMMAND_DESC[k])]}
                      className="yj-pop__op"
                      disabled={busy || block !== null}
                    >
                      <b>{t(COMMAND_LABEL[k])}</b>
                      <span className="yj-pop__d">{t(COMMAND_DESC[k])}</span>
                    </TriggerMenuItem>
                  ))}
                </TriggerMenuGroup>
                <TriggerMenuGroup>
                  <TriggerMenuGroupLabel className="yj-pop__hd">
                    {t('yejian.groupPlatform')}
                  </TriggerMenuGroupLabel>
                  {PLATFORM_CMDS.map((k) => (
                    <TriggerMenuItem
                      key={k}
                      value={k}
                      label={t(COMMAND_LABEL[k]).slice(1)}
                      keywords={[t(COMMAND_DESC[k])]}
                      className="yj-pop__op"
                      disabled={busy || (k !== 'check' && k !== 'locateBody' && block !== null)}
                    >
                      <b>{t(COMMAND_LABEL[k])}</b>
                      <span className="yj-pop__d">{t(COMMAND_DESC[k])}</span>
                    </TriggerMenuItem>
                  ))}
                </TriggerMenuGroup>
                {custom.some((p) => p.scene === 'full') && (
                  <TriggerMenuGroup>
                    <TriggerMenuGroupLabel className="yj-pop__hd">
                      {t('yejian.groupAnswer')}
                    </TriggerMenuGroupLabel>
                    {custom
                      .filter((p) => p.scene === 'full')
                      .map((p) => (
                        <TriggerMenuItem
                          key={p.id}
                          value={`${PROMPT_PREFIX}${p.id}`}
                          label={p.name}
                          className="yj-pop__op"
                          disabled={busy || ft.block !== null}
                        >
                          <b>/{p.name}</b>
                          <span className="yj-pop__d">{t('yejian.promptFull')}</span>
                        </TriggerMenuItem>
                      ))}
                  </TriggerMenuGroup>
                )}
                {custom.some((p) => p.scene === 'selection') && (
                  <TriggerMenuGroup>
                    <TriggerMenuGroupLabel className="yj-pop__hd">
                      {t('yejian.groupMine')}
                    </TriggerMenuGroupLabel>
                    {custom
                      .filter((p) => p.scene === 'selection')
                      .map((p) => (
                        <TriggerMenuItem
                          key={p.id}
                          value={`${PROMPT_PREFIX}${p.id}`}
                          label={p.name}
                          className="yj-pop__op"
                          disabled={busy || block !== null}
                        >
                          <b>/{p.name}</b>
                          <span className="yj-pop__d">{t('yejian.promptSel')}</span>
                        </TriggerMenuItem>
                      ))}
                  </TriggerMenuGroup>
                )}
              </TriggerMenuList>
              <div className="yj-pop__ft">
                <span>{t('yejian.cmdFoot')}</span>
                {onOpenPrompts !== undefined && (
                  <button
                    type="button"
                    className="yj-link yj-pop__manage"
                    // Keeps the box's focus, so the list stays open until the page changes.
                    onMouseDown={(e) => {
                      e.preventDefault();
                    }}
                    onClick={onOpenPrompts}
                  >
                    {t('yejian.manage')}
                  </button>
                )}
              </div>
            </TriggerMenuContent>
          </TriggerMenu>
          <ChatMemory
            value={s.memory}
            onChange={(next) => {
              conversation.setMemory(next);
            }}
            client={props.client}
            workId={workId}
            projectIds={props.projectIds}
            disabled={busy}
          />
          <div className="yj-bfoot">
            <TargetChip
              shown={next}
              lockedLabel={choice.kind === 'paragraph' ? shown.label : null}
              choice={choice}
              selected={selected}
              selection={selection}
              bodyWords={bodyWords}
              platform={platform}
              onChoose={setChoice}
            />
            <span className="yj-sp" />
            <div className="yj-lm">
              <LanguageModelChip
                sample={selectionText}
                onError={onNotice}
                onOpenServices={onOpenSettings}
              />
            </div>
            <button
              type="button"
              className="yj-send"
              aria-label={t('yejian.send')}
              disabled={busy || block !== null || text.trim() === ''}
              onClick={submit}
            >
              <Icon name="send" size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function TargetChip({
  shown,
  lockedLabel,
  choice,
  selected,
  selection,
  bodyWords,
  platform,
  onChoose,
}: {
  shown: Shown;
  lockedLabel: string | null;
  choice: Choice;
  selected: boolean;
  selection: AiPanelProps['selection'];
  bodyWords: number;
  platform: Platform;
  onChoose: (c: Choice) => void;
}) {
  const [open, setOpen] = useState(false);
  const count = shown.count === null ? null : t('yejian.chars', { count: shown.count });
  const value =
    choice.kind === 'variant'
      ? `v:${choice.platform}:${choice.field}`
      : choice.kind === 'paragraph'
        ? 'locked'
        : choice.kind === 'auto' && selected && selection.range !== null
          ? 'auto'
          : 'full';
  // The caret's paragraph can be locked; the one that is locked already is listed as itself.
  const caret =
    selected ||
    selection.range === null ||
    (choice.kind === 'paragraph' && choice.range.start === selection.range.start)
      ? null
      : selection.range;
  const radio = {
    value,
    onValueChange: (next: string) => {
      setOpen(false);
      if (next === 'locked') return;
      if (next === 'auto') onChoose({ kind: 'auto' });
      else if (next === 'caret') {
        if (caret !== null) onChoose({ kind: 'paragraph', range: caret });
      } else if (next === 'full') onChoose({ kind: 'full' });
      else {
        const [, p, f] = next.split(':');
        onChoose({
          kind: 'variant',
          platform: p as Platform,
          field: f as ConversationVariantField,
        });
      }
    },
  };
  const platforms: Platform[] =
    choice.kind === 'variant' && choice.platform !== platform
      ? [platform, choice.platform]
      : [platform];
  return (
    <Menu open={open} modal={false} onOpenChange={setOpen}>
      <MenuTrigger
        className="yj-tchip"
        aria-label={
          count === null
            ? t('yejian.targetAriaNoCount', { label: shown.label })
            : t('yejian.targetAria', { label: shown.label, count: shown.count ?? 0 })
        }
      >
        {shown.platform === null ? (
          <Icon name="doc" size={14} />
        ) : (
          <PlatformIcon platform={shown.platform} size={14} />
        )}
        <span className="yj-tchip__l">{shown.label}</span>
        {count !== null && <span className="yj-tchip__n">{count}</span>}
        <Icon name="chevronDown" size={12} />
      </MenuTrigger>
      {open && (
        <MenuContent
          className="pop yj-pop yj-target"
          aria-label={t('yejian.targetMenu')}
          side="top"
          align="start"
          sideOffset={6}
        >
          <MenuRadioGroup {...radio}>
            <MenuGroupLabel className="yj-pop__hd">{t('yejian.targetMenu')}</MenuGroupLabel>
            <MenuRadioItem value="sel" label={t('yejian.bodySel')} className="yj-pop__op" disabled>
              <Icon name="doc" size={14} />
              <span>{t('yejian.bodySel')}</span>
              <span className="yj-pop__r">
                {selected && selection.range !== null
                  ? t('yejian.chars', { count: selection.words })
                  : t('yejian.selNote')}
              </span>
            </MenuRadioItem>
            {selected && selection.range !== null && (
              <MenuRadioItem value="auto" label={t('yejian.bodySel')} className="yj-pop__op">
                <Icon name="doc" size={14} />
                <span>{t('yejian.bodySel')}</span>
                <span className="yj-pop__r">{t('yejian.chars', { count: selection.words })}</span>
              </MenuRadioItem>
            )}
            {lockedLabel !== null && (
              <MenuRadioItem value="locked" label={lockedLabel} className="yj-pop__op">
                <Icon name="lock" size={14} />
                <span>{lockedLabel}</span>
              </MenuRadioItem>
            )}
            {caret !== null && (
              <MenuRadioItem value="caret" label={selection.label} className="yj-pop__op">
                <Icon name="doc" size={14} />
                <span>{`${t('yejian.draftPrefix')}${selection.label}`}</span>
                <span className="yj-pop__r">{t('yejian.lockThis')}</span>
              </MenuRadioItem>
            )}
            <MenuRadioItem value="full" label={t('yejian.bodyFull')} className="yj-pop__op">
              <Icon name="doc" size={14} />
              <span>{t('yejian.bodyFull')}</span>
              <span className="yj-pop__r">{t('yejian.chars', { count: bodyWords })}</span>
            </MenuRadioItem>
          </MenuRadioGroup>
          {platforms.map((p) => (
            // One radio group per section, sharing the value, so each label keys apart.
            <MenuRadioGroup key={p} {...radio}>
              <MenuGroupLabel className="yj-pop__hd">
                {t('yejian.targetPlatform', { platform: platformName(p) })}
              </MenuGroupLabel>
              {fieldsOf(p).map((f) => (
                <MenuRadioItem
                  key={f}
                  value={`v:${p}:${f}`}
                  label={`${platformName(p)} · ${fieldName(f, p)}`}
                  className="yj-pop__op"
                >
                  <PlatformIcon platform={p} size={14} />
                  <span>
                    {t('yejian.variantTarget', {
                      platform: platformName(p),
                      field: fieldName(f, p),
                    })}
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          ))}
          <p className="yj-pop__ft">{t('yejian.targetFoot')}</p>
        </MenuContent>
      )}
    </Menu>
  );
}
