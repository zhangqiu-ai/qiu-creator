import type { CreatorHubClient } from '@qiu-creator/api-client';
import {
  charCount,
  PLATFORM_LIMITS,
  platformFields,
  type AiModelChoice,
  type Platform,
  type PublishField,
  type SuggestionField,
  type TitleDirection,
  type WorkDetail,
} from '@qiu-creator/contracts';
import type { MessageKey } from '@qiu-creator/i18n';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { PLATFORM_SHORT_KEY } from '@qiu-creator/platform-preview';
import { Listbox, ListboxItem } from '@ui-sdk/react/listbox';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select';
import { Radio, RadioGroup } from '@ui-sdk/react/radio';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type RefObject,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { AI_BLOCK_LABEL } from '../ai-session.js';
import type { CoverGenSession } from '../preview-cover.js';
import { Dialog } from '../Dialog.js';
import { t } from '../i18n.js';
import { Icon } from '../Icon.js';
import type { OverrideSession, OverrideState } from '../preview/override-session.js';
import type { PhoneImage } from '../preview/phone-model.js';
import { addTags } from '../TagEditor.js';
import { ApplyDialog } from './ApplyDialog.js';
import { CopyButton } from './CopyButton.js';
import { CoverCard } from './CoverCard.js';
import {
  FieldAi,
  FieldOffer,
  FieldUnmet,
  FillBanners,
  fillLine,
  isWriting,
  type Fill,
} from './Fill.js';
import type { ExtractSession, ExtractState, RevertResult } from './extract-session.js';
import {
  copyOf,
  fieldsShown,
  frequentTags,
  gapsOf,
  limitOf,
  markOf,
  overOf,
  sizeOf,
  textOf,
  type Gap,
  type PublishValues,
} from './publish-model.js';
import type { SuggestSession } from './suggest-session.js';
import './publish-data.css';
import './adapt-v2.css';
import { hasOpenLayer } from '../motion.js';
import { isV2 } from '../shell.js';
import { isShown, useTabActive } from '../tab-active.js';
import { unmetMessage } from '../memory/WritingMemory.js';

/**
 * 發布資料 (QC-138, PT-20261129-003): the first screen of a platform in the
 * preview split. Four cards — 標題, 摘要／描述 (not 小紅書), 標籤, 封面 — and a
 * small 刷到時 at the bottom; no phone around them. 「AI 從正文提取」 writes
 * straight into the fields (each its own revision): every field it wrote says
 * 「AI 填入 · 撤銷」, the run's line offers 全部撤銷, and fields the person
 * changed are left alone with faint suggestions instead. Each card can be
 * copied to the other platforms, fitted to their limits.
 */

export function useStore<S>(store: { subscribe: (l: () => void) => () => void; snapshot: S }): S {
  return useSyncExternalStore(
    useCallback((cb: () => void) => store.subscribe(cb), [store]),
    () => store.snapshot,
  );
}

export function platformName(platform: Platform): string {
  return t(PLATFORM_SHORT_KEY[platform]);
}

/** A platform's own icon and its short name side by side (QC-198). */
export function PlatformName({ platform, size = 14 }: { platform: Platform; size?: number }) {
  return (
    <span className="pi-name">
      <PlatformIcon platform={platform} size={size} />
      {platformName(platform)}
    </span>
  );
}

/** The field's name on this platform (摘要 on 公眾號, 描述 on 抖音 and 視頻號). */
export function fieldName(field: PublishField, platform: Platform): string {
  if (field === 'summary')
    return platform === 'wechat_mp' ? t('publish.summary') : t('publish.description');
  const key: Record<Exclude<PublishField, 'summary'>, MessageKey> = {
    title: 'publish.title',
    tags: 'publish.tags',
    cover: 'publish.cover',
  };
  return t(key[field]);
}

/** A platform's tab in 適配 (QC-268): the one thing it lacks, or how many. */
export function gapsLabel(platform: Platform, gaps: readonly Gap[]): string {
  const [gap] = gaps;
  if (gap === undefined) return t('workV2.gapsNone');
  if (gaps.length > 1) return t('workV2.gapsMany', { count: gaps.length });
  const field = fieldName(gap.field, platform);
  if (gap.kind === 'empty') return t('workV2.gapEmpty', { field });
  return gap.field === 'tags'
    ? t('workV2.gapTags', { count: gap.by })
    : t('workV2.gapOver', { field, count: gap.by });
}

/** One gap inside a list that already says these are missing. */
export function gapItem(platform: Platform, gap: Gap): string {
  const field = fieldName(gap.field, platform);
  if (gap.kind === 'empty') return field;
  return gap.field === 'tags'
    ? t('workV2.gapTags', { count: gap.by })
    : t('workV2.gapOverLong', { field, count: gap.by });
}

export function gapsDetail(platform: Platform, gaps: readonly Gap[]): string {
  if (gaps.length === 0) return t('workV2.gapsNoneLong');
  return (
    t('workV2.gapsLead', { count: gaps.length }) +
    gaps.map((g) => gapItem(platform, g)).join(t('publish.listSep'))
  );
}

/** What the extraction, the history and the person did to a field, as its card's chip says. */
type Chip =
  | { kind: 'queued' }
  | { kind: 'writing' }
  | { kind: 'failed' }
  /** `fresh`: written by this platform's last run, so it is shown with a short tint (QC-182 G3). */
  | { kind: 'ai'; fresh?: boolean }
  | { kind: 'undone' }
  | { kind: 'kept' }
  /** v2 (QC-161 M4): set by the person or an agent; batch AI and 只填空白 leave it alone. */
  | { kind: 'user' }
  | { kind: 'agent' }
  | null;

function chipOf(
  field: PublishField,
  platform: Platform,
  run: ExtractState,
  marks: OverrideState['view']['field_marks'],
): Chip {
  const mine = run.fields.find((f) => f.platform === platform && f.field === field);
  if (!isV2() && mine !== undefined && run.phase === 'running') {
    if (mine.status === 'pending') return { kind: 'queued' };
    if (mine.status === 'running') return { kind: 'writing' };
  }
  if (!isV2() && mine?.status === 'failed') return { kind: 'failed' };
  if (run.undone[platform]?.[field] !== undefined) return { kind: 'undone' };
  if (markOf(marks, field) === 'ai') return { kind: 'ai', fresh: mine?.status === 'written' };
  if (!isV2() && mine?.status === 'skipped') return { kind: 'kept' };
  if (isV2()) {
    const mark = markOf(marks, field);
    if (mark === 'user') return { kind: 'user' };
    if (mark === 'agent') return { kind: 'agent' };
  }
  return null;
}

function FieldChip({
  chip,
  field,
  busy,
  onUndo,
  onRedo,
}: {
  chip: Chip;
  field: PublishField;
  busy: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  if (chip === null) return null;
  switch (chip.kind) {
    case 'queued':
      return <span className="pd-chip pd-chip--muted">{t('publish.queued')}</span>;
    case 'writing':
      return (
        <span className="pd-chip pd-chip--ai" role="status">
          <Icon name="spark" size={11} />
          {t('publish.writing')}
        </span>
      );
    case 'failed':
      return <span className="pd-chip pd-chip--bad">{t('publish.fieldFailed')}</span>;
    case 'kept':
      return <span className="pd-chip pd-chip--muted">{t('publish.keptYours')}</span>;
    case 'user':
    case 'agent':
      return (
        <span className="pd-chip pd-chip--mark" title={t('workV2.markProtected')}>
          <Icon name="lock" size={11} />
          {t(chip.kind === 'user' ? 'workV2.markUser' : 'workV2.markAgent')}
        </span>
      );
    case 'undone':
      return (
        <span className="pd-chip pd-chip--muted">
          {t('publish.undone')}
          <button type="button" className="pd-chip__act" disabled={busy} onClick={onRedo}>
            {t('publish.redo')}
          </button>
        </span>
      );
    case 'ai':
      return (
        <span className="pd-chip pd-chip--ai" data-fresh={chip.fresh === true ? '' : undefined}>
          <Icon name="spark" size={11} />
          {field === 'cover' ? t('publish.aiPicked') : t('publish.aiFilled')}
          <button type="button" className="pd-chip__act" disabled={busy} onClick={onUndo}>
            {t('publish.undo')}
          </button>
        </span>
      );
  }
}

/** The length bar under a text field: red over the limit (only a hint, never blocking). */
function Meter({
  count,
  limit,
  reference = false,
}: {
  count: number;
  limit: number | null;
  reference?: boolean;
}) {
  const over = limit !== null && count > limit;
  const pct = limit === null ? 0 : Math.min(100, (count / limit) * 100);
  return (
    <div className={over ? 'pd-meter pd-meter--over' : 'pd-meter'}>
      {limit !== null && (
        <span className="pd-meter__bar" aria-hidden="true">
          <i style={{ width: `${String(pct)}%` }} />
        </span>
      )}
      <span className="pd-meter__n num">
        {limit === null ? String(count) : `${String(count)} / ${String(limit)}`}
        {reference && limit !== null ? ` ${t('publish.reference')}` : ''}
      </span>
    </div>
  );
}

/** v2 (QC-161 M4): the count under a field, right-aligned and light (方案 10.4). */
function Count({
  count,
  limit,
  reference = false,
}: {
  count: number;
  limit: number | null;
  reference?: boolean;
}) {
  const over = limit !== null && count > limit;
  if (over && reference)
    return (
      <span className="pd-count pd-count--over num">
        <Icon name="alertCircle" size={12} />
        {t('workV2.overBy', { count: count - limit })}
      </span>
    );
  return (
    <span className={over ? 'pd-count pd-count--over num' : 'pd-count num'}>
      {limit === null ? String(count) : `${String(count)} / ${String(limit)}`}
      {reference && limit !== null ? t('publish.reference') : ''}
    </span>
  );
}

const FIELD_ICON = { title: 'doc', summary: 'lines', tags: 'tag', cover: 'image' } as const;

/** v2: the field's name with its icon, as the field groups show it (V-03). */
function FieldName({ field, platform }: { field: PublishField; platform: Platform }) {
  return (
    <h3 className="pd-card__title">
      {isV2() && <Icon name={FIELD_ICON[field]} size={14} />}
      {fieldName(field, platform)}
    </h3>
  );
}

/** v2: a field's 更多 menu: sync it, follow the original again. */
function FieldMenu({
  field,
  platform,
  onSync,
  onFollow,
}: {
  field: PublishField;
  platform: Platform;
  onSync?: () => void;
  onFollow?: () => void;
}) {
  const name = fieldName(field, platform);
  return (
    <Menu>
      <MenuTrigger
        className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon pd-more"
        aria-label={t('workV2.fieldMore', { field: name })}
      >
        <Icon name="more" size={15} />
      </MenuTrigger>
      <MenuContent
        className="pop"
        aria-label={t('workV2.fieldMore', { field: name })}
        side="bottom"
        align="end"
        sideOffset={4}
      >
        {onSync !== undefined && (
          <MenuItem
            value="sync"
            label={t('workV2.syncField')}
            className="pop__item"
            onSelect={onSync}
          >
            <Icon name="sync" size={15} />
            {t('workV2.syncField')}
          </MenuItem>
        )}
        {onFollow !== undefined && (
          <>
            <MenuSeparator className="pop__sep" />
            <MenuItem
              value="follow"
              label={t('workV2.backToFollow')}
              className="pop__item"
              onSelect={onFollow}
            >
              <Icon name="undo" size={15} />
              {t('workV2.backToFollow')}
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}

export interface PublishDataProps {
  client: CreatorHubClient;
  work: WorkDetail;
  platform: Platform;
  platforms: readonly Platform[];
  session: OverrideSession;
  state: OverrideState;
  states: ReadonlyMap<Platform, OverrideState>;
  sessions: ReadonlyMap<Platform, OverrideSession>;
  /** What a platform shows now (pending first), for this card and 套用到其他平台. */
  valuesOf: (platform: Platform) => PublishValues | null;
  /** The work's own title (what 跟隨原稿 shows). */
  sourceTitle: string;
  bodyEmpty: boolean;
  /** The work's images (body pictures, or a 貼圖's images in order). */
  images: readonly PhoneImage[];
  workCoverAssetId: string | null;
  /** Video works: the video, for picking a frame. */
  videoAssetId: string | null;
  extract: ExtractSession;
  suggest: SuggestSession;
  covers: CoverGenSession;
  /** Video works: title suggestions from the understanding result (QC-076). */
  extraTitles: readonly string[];
  /** The model last used for suggestions (QC-075). */
  model: AiModelChoice | null;
  offline: boolean;
  onOpenSettings: () => void;
  onShowFeed: () => void;
  /** A tap on 刷到時 or 正文 brought this field here (`n` makes each ask new). */
  focus?: { field: 'title' | 'summary' | 'cover' | 'tags'; n: number } | null;
  onNotice: (text: string) => void;
  /** v2 (QC-161 M4): 同步到其他平台 for one field, instead of v1's 套用 dialog. */
  onSync?: (field: PublishField) => void;
  /** v2: lines above the fields from the host (a sync's result with its undo). */
  notices?: React.ReactNode;
  /** v2 適配 (QC-215): the tools at the end of the field tools strip (智能完善, 同步到其他平台). */
  tools?: React.ReactNode;
  /** v2 適配 (QC-216): notify the frame when focus moves to another field. */
  onFocusField?: (field: PublishField) => void;
  /** v2 適配: 查看原稿 opens the read-only original (and closes it again). */
  onToggleSource?: () => void;
  sourceOpen?: boolean;
  /** v2 適配: the work's text length, for the 正文 row. */
  bodyChars?: number;
  /** v2 適配 (QC-268): AI on the fields; null while 適配 is not the stage. */
  fill?: Fill | null;
  /** v2 適配: a 貼圖's own description, edited from its 描述 on 小紅書. */
  onDescription?: (text: string) => void;
  /** v2 適配: 告訴 AI 怎麼改…, the conversation about a field. */
  onTellAi?: (field: PublishField) => void;
}

/** Where the focus goes for a field: the title, the tag input, or the cover's source tab. */
function fieldControl(root: HTMLElement | null, field: PublishField): HTMLElement | null {
  const card = root?.querySelector(`[data-field="${field}"]`);
  return (
    // Not the first textarea: v2's 標題來源 Select has a hidden one that hands the focus
    // back to its button.
    card?.querySelector<HTMLElement>('textarea.pd-input, .pd-tags__input') ??
    card?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
    null
  );
}

export function PublishData(props: PublishDataProps) {
  const {
    client,
    work,
    platform,
    session,
    state,
    sessions,
    states,
    valuesOf,
    sourceTitle,
    bodyEmpty,
    extract,
    suggest,
    model,
    offline,
    onShowFeed,
    onNotice,
  } = props;
  const run = useStore(extract);
  const sug = useStore(suggest);
  const values = valuesOf(platform);
  const [busy, setBusy] = useState(false);
  const [apply, setApply] = useState<PublishField | null>(null);
  const marks = state.view.field_marks;
  const fields = values === null ? platformFields(platform) : fieldsShown(platform, values);
  // v2 適配: the field in focus drives the tools strip above the form (QC-215).
  const [current, setCurrent] = useState<PublishField>('title');
  const over = values === null ? {} : overOf(platform, values);

  useEffect(() => {
    suggest.show(platform);
  }, [suggest, platform]);

  // Arriving from a tap on 刷到時 or 正文: bring that field into view and focus it.
  const root = useRef<HTMLDivElement>(null);
  const focusAsk = props.focus ?? null;
  useEffect(() => {
    if (focusAsk === null) return;
    // After the screen switch has settled (the tabs keep focus while they change). From another
    // v2 mode the fields are not on screen yet: try again on the next frames until they are
    // (QC-179).
    let id = 0;
    const tryFocus = (left: number) => {
      const el = fieldControl(root.current, focusAsk.field);
      if (el !== null && el.getClientRects().length > 0) {
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: 'nearest' });
      }
      // Done once it took the focus; a stage still coming in (inert, not on screen) does not.
      if (el !== null && document.activeElement === el) return;
      if (left > 0) {
        id = requestAnimationFrame(() => {
          tryFocus(left - 1);
        });
      }
    };
    id = requestAnimationFrame(() => {
      tryFocus(60);
    });
    return () => {
      cancelAnimationFrame(id);
    };
  }, [focusAsk]);

  // Fields the person changed are left alone by a run: suggest instead (faint, never written).
  const skipped = useMemo(
    () =>
      !isV2() && run.platform === platform && run.phase === 'done'
        ? run.fields
            .filter((f) => f.status === 'skipped')
            .map((f) => f.field)
            .filter((f): f is SuggestionField => f !== 'cover')
        : [],
    [run, platform],
  );
  const askedFor = useRef<string | null>(null);
  useEffect(() => {
    if (skipped.length === 0 || offline || run.jobId === null) return;
    if (askedFor.current === run.jobId) return;
    askedFor.current = run.jobId;
    void suggest.generate(platform, skipped, model);
  }, [skipped, offline, run.jobId, suggest, platform, model]);

  const report = (r: RevertResult) => {
    if (r === 'kept') onNotice(t('publish.undoKept'));
    else if (r === 'conflict') onNotice(t('publish.revertConflict'));
    else if (r === 'failed') onNotice(t('library.actionFailed'));
    void session.refresh();
  };
  const undone = run.undone[platform];
  useEffect(() => {
    if (undone !== undefined) void extract.checkUndone(platform);
  }, [extract, platform, undone, state.view.revision]);
  const undo = (field: PublishField) => {
    setBusy(true);
    void extract
      .undoField(platform, field, state.view.revision)
      .then(report)
      .finally(() => {
        setBusy(false);
      });
  };
  const redo = (field: PublishField) => {
    setBusy(true);
    void extract
      .redoField(platform, field, state.view.revision)
      .then(report)
      .finally(() => {
        setBusy(false);
      });
  };
  const chip = (field: PublishField) => {
    if (field === 'summary' && values?.description !== undefined) {
      if (run.ownWrites.description === undefined) return null;
      return (
        <FieldChip
          key="ai"
          chip={{ kind: 'ai', fresh: true }}
          field={field}
          busy={props.fill?.busy !== false || offline}
          onUndo={() => props.fill?.undoOwn('description')}
          onRedo={() => undefined}
        />
      );
    }
    const c = chipOf(field, platform, run, marks);
    // QC-182 G3, G5, G6: a new kind of mark is a new element, so it comes in (motion-v2.css).
    return (
      <FieldChip
        key={c?.kind ?? 'none'}
        chip={c}
        field={field}
        busy={busy || offline}
        onUndo={() => {
          undo(field);
        }}
        onRedo={() => {
          redo(field);
        }}
      />
    );
  };
  const retryField = (field: PublishField) =>
    run.platform === platform && run.fields.some((f) => f.field === field && f.status === 'failed');
  const aiOff = offline || run.block !== null || run.phase === 'running';
  const onSync = props.onSync;
  const openApply = (field: PublishField) => {
    if (onSync === undefined) setApply(field);
    else onSync(field);
  };

  if (values === null) return <div className="pd" aria-busy="true" />;

  return (
    <div
      ref={root}
      className="pd"
      data-screen="publish"
      aria-label={t('publish.panel')}
      role="region"
      onFocusCapture={(e) => {
        if (!isV2() || !(e.target instanceof Element)) return;
        const f = e.target.closest('[data-field]')?.getAttribute('data-field');
        if (f === 'title' || f === 'summary' || f === 'tags' || f === 'cover') {
          if (fields.includes(f)) {
            setCurrent(f);
            props.onFocusField?.(f);
          }
        }
      }}
    >
      {isV2() && (
        <FieldTools
          platform={platform}
          field={fields.includes(current) ? current : 'title'}
          values={values}
          state={state}
          session={session}
          extract={extract}
          tools={props.tools}
        />
      )}
      {isV2() && (
        <FormHead
          platform={platform}
          gaps={gapsOf(platform, values)}
          copy={<CopyAll platform={platform} values={values} />}
          fill={props.fill ?? null}
          marksOf={(p) => states.get(p)?.view.field_marks ?? {}}
          onGap={(field) => {
            const el = fieldControl(root.current, field);
            el?.focus({ preventScroll: true });
            el?.scrollIntoView({ block: 'nearest' });
          }}
          sourceOpen={props.sourceOpen === true}
          {...(props.onToggleSource === undefined ? {} : { onToggleSource: props.onToggleSource })}
        />
      )}
      {isV2() && props.fill != null && <FillBanners fill={props.fill} />}
      {!isV2() && (
        <Notices
          {...props}
          run={run}
          busy={busy}
          onUndoAll={() => {
            setBusy(true);
            void extract
              .undoAll(platform, state.view.revision)
              .then(report)
              .finally(() => {
                setBusy(false);
              });
          }}
        />
      )}

      {props.notices}

      <TitleCard
        {...props}
        values={values}
        chip={chip('title')}
        over={over.title === true}
        retry={retryField('title')}
        aiOff={aiOff}
        titles={sug.platform === platform ? sug.titles : []}
        loading={sug.platform === platform && sug.loading.includes('title')}
        onApply={() => {
          openApply('title');
        }}
      />

      {fields.includes('summary') && (
        <SummaryCard
          {...props}
          values={values}
          chip={chip('summary')}
          retry={retryField('summary')}
          aiOff={aiOff || bodyEmpty}
          suggestion={sug.platform === platform ? (sug.summaries[0] ?? null) : null}
          loading={sug.platform === platform && sug.loading.includes('summary')}
          onApply={() => {
            openApply('summary');
          }}
        />
      )}

      <TagsCard
        {...props}
        values={values}
        chip={chip('tags')}
        over={over.tags === true}
        retry={retryField('tags')}
        aiOff={aiOff}
        suggested={sug.platform === platform ? sug.tags : []}
        loading={sug.platform === platform && sug.loading.includes('tags')}
        onApply={() => {
          openApply('tags');
        }}
      />

      <CoverCard
        {...props}
        values={values}
        chip={chip('cover')}
        retry={retryField('cover')}
        aiOff={aiOff}
        noImage={run.platform === platform && run.noImage}
        onApply={() => {
          openApply('cover');
        }}
      />

      {isV2() && <BodyRow work={work} chars={props.bodyChars ?? 0} />}

      {/* v2: 刷到時 is 發布's own screen (V-06); 適配 holds the fields only (V-03). */}
      {!isV2() && (
        <section className="pd-card pd-feed" aria-label={t('publish.feedMini')}>
          <div className="pd-card__head">
            <h3 className="pd-card__title">{t('previewPanel.screenFeed')}</h3>
            <span className="pd-card__hint">{t('publish.feedHint')}</span>
            <span className="pd-card__grow" />
            <span className="pd-sim">{t('previewPanel.simulated')}</span>
          </div>
          <div className="pd-feed__row">
            <b className="pd-feed__title">{values.title === '' ? sourceTitle : values.title}</b>
            {values.coverUrl === null ? (
              <span className="pd-feed__thumb pd-feed__thumb--empty" aria-hidden="true" />
            ) : (
              <img className="pd-feed__thumb" src={values.coverUrl} alt="" draggable={false} />
            )}
          </div>
          <button type="button" className="link-btn pd-feed__link" onClick={onShowFeed}>
            {t('publish.feedOpen')}
          </button>
        </section>
      )}

      {apply !== null && (
        <ApplyDialog
          client={client}
          work={work}
          field={apply}
          from={platform}
          platforms={props.platforms}
          states={states}
          sessions={sessions}
          valuesOf={valuesOf}
          workCoverAssetId={props.workCoverAssetId}
          onClose={() => {
            setApply(null);
          }}
          onNotice={onNotice}
        />
      )}
    </div>
  );
}

/** The lines above the cards: offline, AI not set up, empty body, and the run's progress or result. */
/**
 * 適配's field tools (QC-215): what 原稿's format toolbar was, for the field in focus: which
 * platform and field, where its text comes from, its count against the limit; the tools of
 * the host (智能完善, 同步到其他平台) at the end.
 */
function FieldTools({
  platform,
  field,
  values,
  state,
  session,
  extract,
  tools,
}: {
  platform: Platform;
  field: PublishField;
  values: PublishValues;
  state: OverrideState;
  session: OverrideSession;
  extract: ExtractSession;
  tools: React.ReactNode;
}) {
  const own =
    field === 'title'
      ? 'title' in state.pending
        ? state.pending.title !== null
        : state.view.title_source === 'override'
      : field === 'tags'
        ? 'tags' in state.pending
          ? state.pending.tags !== null
          : state.view.tags_source === 'override'
        : null;
  const count =
    field === 'cover'
      ? null
      : { n: sizeOf(field, values), limit: limitOf(platform, field, values) };
  const over = count !== null && count.limit !== null && count.n > count.limit;
  return (
    <div className="pd-tools" role="toolbar" aria-label={t('workV2.fieldTools')}>
      <span className="pd-tools__field">
        <span>{fieldName(field, platform)}</span>
      </span>
      {own !== null && (
        <>
          <span className="pd-tools__rule" aria-hidden="true" />
          <span className="pd-tools__label">{t('workV2.sourceLabel')}</span>
          <Select
            value={own ? 'own' : 'follow'}
            onValueChange={(next) => {
              if (next !== 'own' && next !== 'follow') return;
              extract.forget(platform, field);
              if (field === 'title')
                session.edit({ title: next === 'follow' ? null : values.title });
              else session.edit({ tags: next === 'follow' ? null : [...values.tags] });
            }}
          >
            <SelectTrigger
              className="ui-btn ui-btn--secondary ui-btn--sm pd-follow2"
              aria-label={t('workV2.fieldSource', { field: fieldName(field, platform) })}
            >
              <SelectValue />
              <Icon name="chevronDown" size={13} />
            </SelectTrigger>
            <SelectContent className="pop" side="bottom" align="start" sideOffset={4}>
              {(['follow', 'own'] as const).map((v) => (
                <SelectItem
                  key={v}
                  value={v}
                  label={t(v === 'follow' ? 'publish.follow' : 'publish.own')}
                  className="pop__item"
                >
                  {t(v === 'follow' ? 'publish.follow' : 'publish.own')}
                  <SelectItemIndicator className="v2-edtb__check">
                    <Icon name="check" size={14} />
                  </SelectItemIndicator>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      )}
      {count !== null && (
        <>
          <span className="pd-tools__rule" aria-hidden="true" />
          <span className={over ? 'pd-tools__count pd-over num' : 'pd-tools__count num'}>
            {count.limit === null ? String(count.n) : `${String(count.n)} / ${String(count.limit)}`}
          </span>
        </>
      )}
      <span className="pd-card__grow" />
      {tools}
    </div>
  );
}

/** 適配's form heading: 發布資料, with 查看原稿 at its end (QC-215). */
function FormHead({
  platform,
  gaps,
  copy,
  fill,
  marksOf,
  onGap,
  sourceOpen,
  onToggleSource,
}: {
  platform: Platform;
  fill: Fill | null;
  marksOf: (platform: Platform) => OverrideState['view']['field_marks'];
  /** What is still missing (QC-268); each one leads to its field. */
  gaps: readonly Gap[];
  copy: React.ReactNode;
  onGap: (field: PublishField) => void;
  sourceOpen: boolean;
  onToggleSource?: () => void;
}) {
  const line = fill === null ? null : fillLine(fill, marksOf);
  return (
    <div className="pd-formhead">
      <div className="pd-formhead__main">
        <h2 className="pd-formhead__title">{t('publish.panel')}</h2>
        {/* One line that is always there, so the fields below do not move (QC-268). */}
        <p className="pd-gaps">
          <span role="status" className="fill-line">
            {line !== null && (
              <>
                {line.running && <span className="spin fill-spin" aria-hidden="true" />}
                {line.ok && <Icon name="check" size={13} />}
                {line.text}
              </>
            )}
          </span>
          {line?.undo === true && fill !== null && (
            <button
              type="button"
              className="link-btn pd-gap"
              disabled={fill.busy || fill.offline}
              onClick={fill.undoAll}
            >
              {t('fill.undoAll')}
            </button>
          )}
          {line?.undo === true && gaps.length > 0 && <span aria-hidden="true"> · </span>}
          {line?.running !== true &&
            (gaps.length > 0
              ? t('workV2.gapsLead', { count: gaps.length })
              : line === null && (
                  <span className="pd-gaps__ok">
                    <Icon name="check" size={13} />
                    {t('workV2.gapsNoneLong')}
                  </span>
                ))}
          {(line?.running === true ? [] : gaps).map((g, i) => (
            <span key={g.field}>
              {i > 0 && t('publish.listSep')}
              <button
                type="button"
                className={g.kind === 'over' ? 'link-btn pd-gap pd-gap--over' : 'link-btn pd-gap'}
                onClick={() => {
                  onGap(g.field);
                }}
              >
                {gapItem(platform, g)}
              </button>
            </span>
          ))}
        </p>
      </div>
      {copy}
      {onToggleSource !== undefined && (
        <button
          type="button"
          className="ui-btn ui-btn--secondary ui-btn--sm pd-formhead__src"
          aria-pressed={sourceOpen}
          onClick={onToggleSource}
        >
          <Icon name="doc" size={14} />
          {t(sourceOpen ? 'workV2.closeSource' : 'workV2.viewSource')}
        </button>
      )}
    </div>
  );
}

/** 「複製全部」 (QC-283): the title, the description and the tags as one text. */
export function CopyAll({ platform, values }: { platform: Platform; values: PublishValues }) {
  return (
    <CopyButton
      key={platform}
      all
      text={copyOf(platform, values).all}
      what={fieldsShown(platform, values)
        .filter((f) => f !== 'cover')
        .map((f) => fieldName(f, platform))
        .join(t('publish.listSep'))}
    />
  );
}

/** The last row of an article's form: its body, changed in 創作. */
function BodyRow({ work, chars }: { work: WorkDetail; chars: number }) {
  if (work.type !== 'article') return null;
  return (
    <div className="pd-bodyrow" data-field="body">
      <h3 className="pd-card__title">{t('workV2.bodyRow')}</h3>
      <span className="pd-bodyrow__note">{t('workV2.bodyFollowing', { count: chars })}</span>
    </div>
  );
}

function Notices({
  work,
  platform,
  bodyEmpty,
  offline,
  run,
  busy,
  extract,
  model,
  onOpenSettings,
  onUndoAll,
}: PublishDataProps & { run: ExtractState; busy: boolean; onUndoAll: () => void }) {
  const mine = run.platform === platform;
  const written = mine ? run.fields.filter((f) => f.status === 'written') : [];
  const failed = mine ? run.fields.filter((f) => f.status === 'failed') : [];
  const skipped = mine ? run.fields.filter((f) => f.status === 'skipped') : [];
  const names = (list: { field: PublishField }[]) =>
    list.map((f) => fieldName(f.field, platform)).join(t('publish.listSep'));
  return (
    <>
      {offline && (
        <div className="pd-note pd-note--info" role="status">
          <Icon name="offline" size={14} />
          <span>
            <b>{t('publish.offline')}</b> {t('publish.offlineBody')}
          </span>
        </div>
      )}
      {!offline && run.block !== null && (
        <div className="pd-note pd-note--info" role="status">
          <Icon name="info" size={14} />
          <span>
            <b>{t('publish.noAi')}</b> {AI_BLOCK_LABEL[run.block]} {t('publish.noAiBody')}
          </span>
          <button type="button" className="btn btn--small btn--primary" onClick={onOpenSettings}>
            {t('publish.goAiSettings')}
          </button>
        </div>
      )}
      {!offline && bodyEmpty && (
        <div className="pd-note pd-note--info" role="status">
          <Icon name="info" size={14} />
          <span>
            <b>{t('publish.emptyBody')}</b> {t('publish.emptyBodyBody')}
          </span>
        </div>
      )}
      {mine && run.phase === 'running' && (
        <div className="pd-note" role="status">
          <span className="spin" aria-hidden="true" />
          <span>
            {t('publish.running', {
              provider: run.provider?.name ?? '',
            })}
          </span>
        </div>
      )}
      {mine && (run.phase === 'done' || run.phase === 'cancelled') && failed.length === 0 && (
        <div className="pd-note pd-note--ok" role="status">
          <Icon name="check" size={14} />
          <span>
            {run.phase === 'cancelled'
              ? t('publish.runStopped', { count: written.length })
              : t('publish.runDone', { count: written.length })}
            {skipped.length > 0 && t('publish.runSkipped', { fields: names(skipped) })}
            {run.noImage &&
              t(work.type === 'article' ? 'publish.runNoImage' : 'publish.runNoCover')}
            {t('publish.runKeepsYours')}
          </span>
          {written.length > 0 && run.beforeRevision !== null && (
            <button
              type="button"
              className="link-btn pd-note__act"
              disabled={busy || offline}
              onClick={onUndoAll}
            >
              {t('publish.undoAll')}
            </button>
          )}
          <button
            type="button"
            className="btn btn--ghost btn--icon btn--small"
            aria-label={t('common.close')}
            onClick={() => {
              extract.dismiss();
            }}
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      )}
      {mine && (failed.length > 0 || run.phase === 'failed') && (
        <div className="pd-note pd-note--warn" role="alert">
          <Icon name="alert" size={14} />
          <span>
            <b>
              {failed.length > 0
                ? t('publish.someFailed', { fields: names(failed) })
                : t('publish.runFailed')}
            </b>{' '}
            {written.length > 0 && t('publish.keptWritten', { fields: names(written) })}
            {run.failure !== null && failed.length === 0 && run.failure.message}
          </span>
          <button
            type="button"
            className="btn btn--small"
            disabled={offline}
            onClick={() => {
              void extract.start(
                platform,
                model,
                failed.length > 0 ? failed.map((f) => f.field) : undefined,
              );
            }}
          >
            <Icon name="retry" size={13} />
            {failed.length > 0
              ? t('publish.retryFields', { count: failed.length })
              : t('common.retry')}
          </button>
        </div>
      )}
    </>
  );
}

/**
 * v2 (QC-268): the one line under a field: AI and the field's mark on the left; its hint, its
 * count and 更多 on the right. What AI could not fit is offered right below.
 */
export function FieldFoot({
  props,
  field,
  mark,
  hint,
  count,
  copy,
  menu,
  next,
}: {
  props: PublishDataProps;
  field: PublishField;
  mark: React.ReactNode;
  hint?: React.ReactNode;
  count?: React.ReactNode;
  copy?: React.ReactNode;
  menu?: React.ReactNode;
  next?: () => void;
}) {
  const { fill, work, onTellAi } = props;
  return (
    <>
      <div className="pd-foot2">
        {fill == null ? (
          mark
        ) : (
          <FieldAi
            fill={fill}
            field={field}
            workType={work.type}
            mark={mark}
            {...(next === undefined ? {} : { next })}
            {...(onTellAi === undefined
              ? {}
              : {
                  onTell: () => {
                    onTellAi(field);
                  },
                })}
          />
        )}
        <span className="pd-card__grow" />
        {hint}
        {count}
        {copy}
        {menu}
      </div>
      {fill != null && <FieldOffer fill={fill} field={field} />}
      {fill != null && (
        <FieldUnmet
          fill={fill}
          field={field}
          value={
            field === 'title'
              ? (props.valuesOf(props.platform)?.title ?? '')
              : field === 'summary'
                ? (props.valuesOf(props.platform)?.summary ?? '')
                : field === 'tags'
                  ? (props.valuesOf(props.platform)?.tags ?? [])
                  : ''
          }
        />
      )}
    </>
  );
}

function CardFoot({ onApply }: { onApply: () => void }) {
  return (
    <div className="pd-card__foot">
      <button type="button" className="link-btn pd-apply" onClick={onApply}>
        <Icon name="copy" size={13} />
        {t('publish.applyOthers')}
      </button>
    </div>
  );
}

function RetryButton({ field, props }: { field: PublishField; props: PublishDataProps }) {
  return (
    <button
      type="button"
      className="btn btn--ghost btn--small"
      disabled={props.offline}
      onClick={() => {
        void props.extract.start(props.platform, props.model, [field]);
      }}
    >
      <Icon name="retry" size={13} />
      {t('common.retry')}
    </button>
  );
}

/** 方向小標籤: redo the candidates more casual, with numbers, or as a question. */
const DIRECTIONS: readonly (readonly [TitleDirection, MessageKey])[] = [
  ['casual', 'publish.dirCasual'],
  ['numbers', 'publish.dirNumbers'],
  ['question', 'publish.dirQuestion'],
];

/** The title lists keep nothing chosen: a title is used the moment it is picked. */
const NOTHING_CHOSEN: string | null = null;

function TitleCard(
  props: PublishDataProps & {
    values: PublishValues;
    chip: React.ReactNode;
    over: boolean;
    retry: boolean;
    aiOff: boolean;
    titles: readonly {
      text: string;
      chars: number;
      over: boolean;
      memoryUnmet?: readonly { content: string; actual?: number; limit?: number }[];
    }[];
    loading: boolean;
    onApply: () => void;
  },
) {
  const {
    platform,
    session,
    state,
    values,
    chip,
    retry,
    aiOff,
    titles,
    loading,
    extraTitles,
    suggest,
    extract,
    model,
    onApply,
  } = props;
  const v2 = isV2();
  const limit = PLATFORM_LIMITS[platform].titleMaxChars;
  const own =
    'title' in state.pending
      ? state.pending.title !== null
      : state.view.title_source === 'override';
  const extras = [...new Set(extraTitles.map((x) => x.trim()).filter((x) => x !== ''))].filter(
    (x) => !titles.some((c) => c.text === x),
  );
  const list = [
    ...titles.map((c) => ({
      text: c.text,
      chars: c.chars,
      memoryUnmet: c.memoryUnmet,
    })),
    ...extras.map((text) => ({
      text,
      chars: charCount(text),
      memoryUnmet: undefined,
    })),
  ];
  const use = (text: string) => {
    session.edit({ title: text });
    extract.forget(platform, 'title');
    suggest.used('title', text);
  };
  return (
    <section className="pd-card" data-field="title" aria-label={fieldName('title', platform)}>
      <div className="pd-card__head">
        <FieldName field="title" platform={platform} />
        {!v2 && chip}
        <span className="pd-card__grow" />
        {!v2 && retry && <RetryButton field="title" props={props} />}
        {v2 ? null : (
          // Arrow keys, the one tab stop and ARIA are UI SDK's RadioGroup (QC-124).
          <RadioGroup
            className="seg pd-follow"
            aria-label={t('publish.titleSource')}
            value={own ? 'own' : 'follow'}
            loop
            onValueChange={(next) => {
              if (next === null) return;
              extract.forget(platform, 'title');
              session.edit({ title: next === 'follow' ? null : values.title });
            }}
          >
            <Radio value="follow">{t('publish.follow')}</Radio>
            <Radio value="own">{t('publish.own')}</Radio>
          </RadioGroup>
        )}
      </div>
      <textarea
        data-autogrow={v2 ? '' : undefined}
        className={`input pd-input pd-input--title${own ? '' : ' pd-input--follow'}${props.over ? ' pd-input--over' : ''}${props.state.view.field_marks.title === 'ai' ? ' pd-input--ai' : ''}${isWriting(props.fill ?? null, 'title') ? ' pd-input--writing' : ''}`}
        aria-label={fieldName('title', platform)}
        rows={1}
        value={values.title}
        placeholder={t(v2 ? 'workV2.titleEmpty' : 'publish.titleEmpty')}
        onChange={(e) => {
          session.edit({ title: e.target.value.replace(/\n/g, '') }, false);
          extract.forget(platform, 'title');
          extract.settle(platform, 'title');
        }}
        onCompositionStart={() => {
          session.setComposing(true);
        }}
        onCompositionEnd={() => {
          session.setComposing(false);
        }}
      />
      {v2 ? (
        <FieldFoot
          props={props}
          field="title"
          mark={chip}
          count={<Count count={charCount(values.title)} limit={limit} />}
          copy={
            <CopyButton
              key={platform}
              text={copyOf(platform, values).title}
              what={fieldName('title', platform)}
            />
          }
          menu={
            <FieldMenu
              field="title"
              platform={platform}
              onSync={onApply}
              {...(own
                ? {
                    onFollow: () => {
                      extract.forget(platform, 'title');
                      session.edit({ title: null });
                    },
                  }
                : {})}
            />
          }
        />
      ) : (
        <Meter count={charCount(values.title)} limit={limit} />
      )}
      {/* v2 (decision 2026-12-01, M4 item 5): no candidates; 優化標題 writes, and can be undone. */}
      {!v2 && (list.length > 0 || loading) && (
        <div className="pd-cands">
          <span className="pd-sub">{t('publish.candidates')}</span>
          {loading &&
            Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="pd-cand pd-cand--sk" aria-hidden="true" />
            ))}
          {!loading && (
            // ↑↓ and choosing are UI SDK's Listbox (QC-124); a title is used as soon as it is chosen.
            <Listbox
              className="pd-cands__list"
              aria-label={t('publish.candidates')}
              activation="manual"
              value={NOTHING_CHOSEN}
              onValueChange={(text) => {
                if (text !== null) use(text);
              }}
            >
              {list.map((c, i) => (
                <ListboxItem key={c.text} value={c.text} className="pd-cand">
                  <span className="pd-cand__n num">{i + 1}</span>
                  <span className="pd-cand__text">
                    {c.text}
                    {c.memoryUnmet?.map((u) => (
                      <small key={u.content} className="mx-cand-warn">
                        {unmetMessage(u, 'title')}
                      </small>
                    ))}
                  </span>
                  <span
                    className={
                      limit !== null && c.chars > limit
                        ? 'pd-cand__c pd-over num'
                        : 'pd-cand__c num'
                    }
                  >
                    {t('publish.chars', { count: c.chars })}
                  </span>
                </ListboxItem>
              ))}
            </Listbox>
          )}
        </div>
      )}
      {!v2 && (
        <div className="pd-card__acts">
          {list.length > 0 &&
            DIRECTIONS.map(([direction, label]) => (
              // Only the candidates are redone, in that direction; the title stays.
              <button
                key={direction}
                type="button"
                className="pd-dir"
                disabled={aiOff || loading}
                onClick={() => {
                  void suggest.generate(platform, ['title'], model, direction);
                }}
              >
                <Icon name="retry" size={12} />
                {t(label)}
              </button>
            ))}
          <button
            type="button"
            className={list.length > 0 ? 'pd-dir' : 'btn btn--ghost btn--small'}
            disabled={aiOff || loading}
            onClick={() => {
              void suggest.generate(platform, ['title'], model);
            }}
          >
            <Icon name={list.length > 0 ? 'retry' : 'spark'} size={list.length > 0 ? 12 : 13} />
            {list.length > 0 ? t('publish.moreTitles') : t('publish.suggestTitles')}
          </button>
          <span className="pd-card__grow" />
          <button type="button" className="link-btn pd-apply" onClick={onApply}>
            <Icon name="copy" size={13} />
            {t('publish.applyOthers')}
          </button>
        </div>
      )}
    </section>
  );
}

function SummaryCard(
  props: PublishDataProps & {
    values: PublishValues;
    chip: React.ReactNode;
    retry: boolean;
    aiOff: boolean;
    suggestion: string | null;
    loading: boolean;
    onApply: () => void;
  },
) {
  const { platform, session, state, values, chip, retry, aiOff, suggestion, extract, suggest } =
    props;
  const limit = limitOf(platform, 'summary', values);
  const text = textOf(values);
  // A 貼圖's own description on 小紅書 (QC-268): edited here, written to the work.
  const shared = values.description !== undefined;
  const userEdited = state.view.field_marks.summary === 'user';
  const name = fieldName('summary', platform);
  const v2 = isV2();
  const count = charCount(text);
  return (
    <section className="pd-card" data-field="summary" aria-label={name}>
      <div className="pd-card__head">
        <FieldName field="summary" platform={platform} />
        {!v2 && chip}
        <span className="pd-card__grow" />
        {!v2 && retry && <RetryButton field="summary" props={props} />}
        {!v2 && (
          <button
            type="button"
            className="btn btn--ghost btn--small"
            disabled={aiOff || props.loading}
            title={userEdited ? t('publish.refineSuggests') : undefined}
            onClick={() => {
              // A 摘要 the person wrote is never overwritten: a suggestion comes instead.
              if (userEdited) void suggest.generate(platform, ['summary'], props.model);
              else void extract.start(platform, props.model, ['summary']);
            }}
          >
            <Icon name="spark" size={13} />
            {t('publish.refine')}
          </button>
        )}
      </div>
      <textarea
        className={`input pd-input${state.view.field_marks.summary === 'ai' ? ' pd-input--ai' : ''}${limit !== null && charCount(text) > limit ? ' pd-input--over' : ''}${isWriting(props.fill ?? null, 'summary') ? ' pd-input--writing' : ''}`}
        aria-label={name}
        rows={3}
        value={text}
        placeholder={
          !v2
            ? t('publish.summaryEmpty')
            : shared
              ? t('fill.descriptionPlaceholder')
              : platform === 'wechat_mp'
                ? t('workV2.summaryWechatNote')
                : t('fill.summaryPlaceholder')
        }
        readOnly={shared && props.onDescription === undefined}
        onChange={(e) => {
          if (shared) {
            props.onDescription?.(e.target.value);
            extract.forgetOwn('description');
            return;
          }
          session.edit({ summary: e.target.value }, false);
          extract.forget(platform, 'summary');
          extract.settle(platform, 'summary');
        }}
        onCompositionStart={() => {
          session.setComposing(true);
        }}
        onCompositionEnd={() => {
          session.setComposing(false);
        }}
      />
      {v2 ? (
        <FieldFoot
          props={props}
          field="summary"
          mark={chip}
          hint={
            shared && (
              <span className="pd-hint">
                {t(limit !== null && count > limit ? 'fill.sharedOver' : 'fill.sharedNote')}
              </span>
            )
          }
          count={<Count count={count} limit={limit} reference={platform === 'wechat_mp'} />}
          copy={<CopyButton key={platform} text={copyOf(platform, values).summary} what={name} />}
          menu={
            // The work's description is every platform's already: nothing to copy.
            shared ? null : <FieldMenu field="summary" platform={platform} onSync={props.onApply} />
          }
        />
      ) : (
        <>
          <Meter count={count} limit={limit} reference={platform === 'wechat_mp'} />
          {platform === 'wechat_mp' && <p className="pd-hint">{t('publish.summaryWechatNote')}</p>}
        </>
      )}
      {props.loading && <div className="pd-suggest pd-suggest--sk" aria-hidden="true" />}
      {!props.loading && suggestion !== null && suggestion !== text && (
        <div className="pd-suggest" role="group" aria-label={t('publish.aiSuggestion')}>
          <span className="pd-sub">{t('publish.aiSuggestion')}</span>
          <p className="pd-suggest__text">{suggestion}</p>
          <button
            type="button"
            className="btn btn--small"
            onClick={() => {
              session.edit({ summary: suggestion });
              suggest.used('summary', suggestion);
            }}
          >
            {t('publish.useThis')}
          </button>
        </div>
      )}
      {!v2 && <CardFoot onApply={props.onApply} />}
    </section>
  );
}

/** 「項目常用」: tags of the other works in the work's first project. */
function useProjectTags(
  client: CreatorHubClient,
  work: WorkDetail,
): { name: string; tags: string[] } | null {
  const projectId = work.project_ids?.[0] ?? null;
  const [found, setFound] = useState<{
    name: string;
    works: { id: string; tags: readonly string[] }[];
  } | null>(null);
  useEffect(() => {
    setFound(null);
    if (projectId === null) return;
    let alive = true;
    void Promise.all([
      client.projects.get(projectId),
      client.works.list({ project_id: projectId, limit: 200 }),
    ])
      .then(([project, list]) => {
        if (alive)
          setFound({
            name: project.name,
            works: list.items.map((w) => ({ id: w.id, tags: w.tags })),
          });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, projectId]);
  return useMemo(
    () =>
      found === null ? null : { name: found.name, tags: frequentTags(found.works, [], work.id) },
    [found, work.id],
  );
}

function TagsCard(
  props: PublishDataProps & {
    values: PublishValues;
    chip: React.ReactNode;
    over: boolean;
    retry: boolean;
    aiOff: boolean;
    suggested: readonly string[];
    loading: boolean;
    onApply: () => void;
  },
) {
  const { client, work, platform, session, values, chip, over, retry, aiOff, suggest, extract } =
    props;
  const [draft, setDraft] = useState('');
  const limit = PLATFORM_LIMITS[platform].tagsMax;
  const tags = values.tags;
  const project = useProjectTags(client, work);
  const fromProject = (project?.tags ?? []).filter((x) => !tags.includes(x));
  const ideas = props.suggested.filter((x) => !tags.includes(x));
  const set = (next: readonly string[]) => {
    session.edit({ tags: [...next] });
    extract.forget(platform, 'tags');
    extract.settle(platform, 'tags');
  };
  const commit = () => {
    const next = addTags(tags, draft);
    setDraft('');
    if (next.length !== tags.length) set(next);
  };
  const renderTag = (tag: string) => (
    <span key={tag} className="pd-tag">
      #{tag}
      <button
        type="button"
        className="pd-tag__x"
        aria-label={t('assets.removeTag', { tag })}
        onClick={() => {
          set(tags.filter((x) => x !== tag));
        }}
      >
        <Icon name="close" size={10} />
      </button>
    </span>
  );
  const tagField = (
    <input
      className="pd-tags__input"
      aria-label={t('publish.addTag')}
      placeholder={t(isV2() ? 'workV2.tagsAdd' : 'publish.addTag')}
      value={draft}
      onChange={(e) => {
        const v = e.target.value;
        if (/[,，\n]/.test(v)) {
          const next = addTags(tags, v);
          setDraft('');
          if (next.length !== tags.length) set(next);
          return;
        }
        setDraft(v);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Backspace' && draft === '' && tags.length > 0) {
          set(tags.slice(0, -1));
        }
      }}
      onBlur={commit}
    />
  );
  const v2 = isV2();
  const tagTail = v2 && tags.length > 0;
  const own =
    'tags' in props.state.pending
      ? props.state.pending.tags !== null
      : props.state.view.tags_source === 'override';
  return (
    <section className="pd-card" data-field="tags" aria-label={fieldName('tags', platform)}>
      <div className="pd-card__head">
        <FieldName field="tags" platform={platform} />
        {!v2 && chip}
        <span className="pd-card__grow" />
        {!v2 && retry && <RetryButton field="tags" props={props} />}
        {!v2 && (
          <span className={over ? 'pd-card__count pd-over num' : 'pd-card__count num'}>
            {limit === null
              ? t('publish.tagsNoLimit', { count: tags.length })
              : `${String(tags.length)} / ${String(limit)}`}
          </span>
        )}
      </div>
      <div
        className={isWriting(props.fill ?? null, 'tags') ? 'pd-tags pd-input--writing' : 'pd-tags'}
        role="group"
        aria-label={fieldName('tags', platform)}
      >
        {(tagTail ? tags.slice(0, -1) : tags).map(renderTag)}
        {tagTail ? (
          // v2 (QC-161 M2-4): the last tag and the field wrap together, never the field alone.
          <span className="tags__tail">
            {renderTag(tags[tags.length - 1] ?? '')}
            {tagField}
          </span>
        ) : (
          tagField
        )}
      </div>
      {v2 && (
        <FieldFoot
          props={props}
          field="tags"
          mark={chip}
          count={
            limit === null ? (
              <span className="pd-count num">
                {t('publish.tagsNoLimit', { count: tags.length })}
              </span>
            ) : (
              <Count count={tags.length} limit={limit} />
            )
          }
          copy={
            <CopyButton
              key={platform}
              // A tag still being typed counts: it is on screen.
              text={copyOf(platform, { ...values, tags: addTags(tags, draft) }).tags}
              what={fieldName('tags', platform)}
              keepFocus
            />
          }
          menu={
            <FieldMenu
              field="tags"
              platform={platform}
              onSync={props.onApply}
              {...(own
                ? {
                    onFollow: () => {
                      session.edit({ tags: null });
                      extract.forget(platform, 'tags');
                    },
                  }
                : {})}
            />
          }
        />
      )}
      {!v2 && (ideas.length > 0 || props.loading) && (
        <div className="pd-ideas">
          <span className="pd-sub">{t('publish.aiTagIdeas')}</span>
          <div className="pd-ideas__row">
            {props.loading && <span className="pd-idea pd-idea--sk" aria-hidden="true" />}
            {ideas.map((tag) => (
              <button
                key={tag}
                type="button"
                className="pd-idea"
                onClick={() => {
                  set([...tags, tag]);
                  suggest.used('tags', tag);
                }}
              >
                + {tag}
              </button>
            ))}
          </div>
        </div>
      )}
      {!v2 && project !== null && fromProject.length > 0 && (
        <div className="pd-ideas">
          <span className="pd-sub">{t('publish.projectTags', { name: project.name })}</span>
          <div className="pd-ideas__row">
            {fromProject.map((tag) => (
              <button
                key={tag}
                type="button"
                className="pd-idea pd-idea--solid"
                onClick={() => {
                  set([...tags, tag]);
                }}
              >
                + {tag}
              </button>
            ))}
          </div>
        </div>
      )}
      {!v2 && (
        <div className="pd-card__acts">
          {ideas.length === 0 && !props.loading && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              disabled={aiOff}
              onClick={() => {
                void suggest.generate(platform, ['tags'], props.model);
              }}
            >
              <Icon name="spark" size={13} />
              {t('publish.suggestTags')}
            </button>
          )}
          <span className="pd-card__grow" />
          <button type="button" className="link-btn pd-apply" onClick={props.onApply}>
            <Icon name="copy" size={13} />
            {t('publish.applyOthers')}
          </button>
        </div>
      )}
    </section>
  );
}

const INTRO_KEY = 'qc.publish.extractIntroSeen';

function introSeen(): boolean {
  try {
    return localStorage.getItem(INTRO_KEY) === '1';
  } catch {
    return false;
  }
}

interface ExtractToolsProps {
  extract: ExtractSession;
  platform: Platform;
  model: AiModelChoice | null;
  bodyChars: number;
  /** Why the button is off (offline, no AI, empty body), or null. */
  disabled: boolean;
}

/** Where ⌥⌘E's button is; the keys work only while the person can see it (QC-273). */
type ExtractPlace = RefObject<HTMLElement | null>;

/**
 * v1's 「AI 從正文提取」: what its button does (v2 has AI 補齊, `useFill`). The
 * first time, a note says what is sent (the text and its pictures' thumbnails)
 * and to which model; 「之後不再說明」 keeps it from asking again. ⌥⌘E presses it while `place` is on
 * screen: every open tab has one of these (QC-273).
 */
function useExtract({
  extract,
  platform,
  model,
  bodyChars,
  disabled,
  place,
}: ExtractToolsProps & { place: ExtractPlace }): {
  running: boolean;
  off: boolean;
  press: () => void;
  stop: () => void;
  dialog: ReactNode;
} {
  const run = useStore(extract);
  const active = useTabActive();
  const [ask, setAsk] = useState(false);
  const [dontAsk, setDontAsk] = useState(false);
  const running = run.phase === 'running' && run.platform === platform;
  const off = disabled || run.block !== null || run.phase === 'running';
  const go = () => {
    void extract.start(platform, model);
  };
  const press = () => {
    if (off) return;
    if (introSeen()) go();
    else {
      setDontAsk(false);
      setAsk(true);
    }
  };
  // The keys use the press of the latest render.
  const latest = useRef(press);
  useEffect(() => {
    latest.current = press;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || !e.metaKey || !e.altKey || e.code !== 'KeyE') return;
      if (!isShown(place.current) || hasOpenLayer()) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [place]);
  const dialog = ask && active && (
    <Dialog
      title={t('publish.introTitle')}
      onClose={() => {
        setAsk(false);
      }}
      footer={
        <>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setAsk(false);
            }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            data-autofocus
            onClick={() => {
              if (dontAsk) {
                try {
                  localStorage.setItem(INTRO_KEY, '1');
                } catch {
                  // only a convenience
                }
              }
              setAsk(false);
              go();
            }}
          >
            {t('publish.introGo')}
          </button>
        </>
      }
    >
      <p>
        {t('publish.introBody', {
          chars: bodyChars,
          provider: run.provider?.name ?? t('publish.introProviderUnknown'),
        })}
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={dontAsk}
          onChange={(e) => {
            setDontAsk(e.target.checked);
          }}
        />
        {t('publish.introDontAsk')}
      </label>
    </Dialog>
  );
  return {
    running,
    off,
    press,
    stop: () => {
      void extract.stop();
    },
    dialog,
  };
}

/** v1's 「AI 從正文提取」 (or 停止 while it runs), right of the screen tabs. */
export function ExtractTools(props: ExtractToolsProps) {
  const place = useRef<HTMLButtonElement>(null);
  const x = useExtract({ ...props, place });
  if (x.running)
    return (
      <button type="button" className="btn btn--small pd-stop" onClick={x.stop}>
        <Icon name="close" size={12} />
        {t('publish.stop')}
      </button>
    );
  return (
    <>
      <button
        ref={place}
        type="button"
        className="btn btn--primary btn--small pd-extract"
        disabled={x.off}
        title={`${t('publish.extractHint')} · ⌥⌘E`}
        aria-keyshortcuts="Alt+Meta+E"
        onClick={x.press}
      >
        <Icon name="spark" size={13} />
        {t('publish.extract')}
      </button>
      {x.dialog}
    </>
  );
}
