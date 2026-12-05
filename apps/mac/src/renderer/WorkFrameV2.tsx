import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { WorkType } from '@qiu-creator/contracts';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { Button } from '@ui-sdk/react/button';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import {
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { useSideStore } from './EditorSide.js';
import { useChangeEvents } from './events.js';
import { WORK_STATUS } from './format.js';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import { shortPlatform } from './image-post.js';
import { ProjectsContext } from './ProjectTags.js';
import { usePendingFor } from './ProposalsSideTab.js';
import { RenameField } from './RenameField.js';
import { Tip } from './Tip.js';
import { UiButton } from './ui/Button.js';
import { SIDE_TOGGLE_ARIA, SIDE_TOGGLE_LABEL, sideTabKeyLabel } from './work-keys.js';
import { SaveState, type SaveStateKind } from './ui/Status.js';
import { fieldName } from './publish/PublishData.js';
import {
  summary,
  useWorkFrame,
  useWorkFrameOf,
  workFrame,
  type EditorReport,
  type PlatformReport,
  type WorkMode,
} from './work-v2.js';

/*
 * The v2 work frame around each editor (QC-161 M2-4, PT-20261130-003 V-01 to
 * V-09): a 46 px mode bar (path and status | 適配's tools, the sidebar toggle
 * and one primary button; the stage moved to the top bar, QC-191) and a 28 px
 * status bar whose content follows the mode. Both read the window's work store (work-v2.ts) and the inspector's
 * store; neither holds state of its own.
 */

const INSPECTOR: Record<
  'ai' | 'history' | 'assets' | 'props' | 'glance' | 'proposals',
  {
    icon: IconName;
    label: Parameters<typeof t>[0];
  }
> = {
  ai: { icon: 'spark', label: 'editorSide.ai' },
  history: { icon: 'history', label: 'editorSide.history' },
  assets: { icon: 'image', label: 'editorSide.assets' },
  props: { icon: 'sliders', label: 'workV2.props' },
  glance: { icon: 'eye', label: 'workV2.glance' },
  proposals: { icon: 'agentInbox', label: 'agents.sideTab' },
};

/** The names of the projects holding the work, kept fresh like ProjectTags. */
function useProjectNames(
  client: CreatorHubClient,
  workId: string,
  initial: readonly string[] | undefined,
): string[] {
  const store = useContext(ProjectsContext);
  const s = useSyncExternalStore(
    store?.subscribe ?? (() => () => undefined),
    store?.getSnapshot ?? (() => null),
  );
  const [ids, setIds] = useState<readonly string[]>(initial ?? []);
  const [seq, setSeq] = useState(0);
  useChangeEvents((event) => {
    if (
      (event.entity === 'work' &&
        event.entity_id === workId &&
        event.action === 'work.projects_changed') ||
      event.entity === 'project'
    )
      setSeq((n) => n + 1);
  });
  useEffect(() => {
    if (seq === 0) return;
    let alive = true;
    client.works
      .get(workId)
      .then((w) => {
        if (alive) setIds(w.project_ids ?? []);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, workId, seq]);
  const projects = s?.projects ?? [];
  const names: string[] = [];
  for (const id of ids) {
    const p = projects.find((x) => x.id === id);
    if (p !== undefined && !p.archived) names.push(p.name);
  }
  return names;
}

const NEXT: Record<WorkMode, { mode: WorkMode; label: Parameters<typeof t>[0] } | null> = {
  create: { mode: 'adapt', label: 'workV2.enterAdapt' },
  adapt: { mode: 'publish', label: 'workV2.viewPublish' },
  // 發布's actions are the platform's own (傳到草稿箱, 複製到公眾號), in its 正文 bar.
  publish: null,
};

/**
 * The path's folding (board 04 ②, DESIGN.md 「自適應收合」): the status pill
 * goes first, then the project, and only when the title, project and status
 * do not fit the path's width. The path's width does not depend on what it
 * shows (flex-basis 0), so folding cannot change the room it is measured in.
 */
function usePathFold(deps: readonly string[]): {
  path: RefObject<HTMLDivElement | null>;
  ruler: RefObject<HTMLSpanElement | null>;
  level: 0 | 1 | 2;
} {
  const path = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const [level, setLevel] = useState<0 | 1 | 2>(0);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = path.current;
    if (el === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setRoom(entry.contentRect.width);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);
  const key = deps.join('\u0000');
  useLayoutEffect(() => {
    const el = path.current;
    const r = ruler.current;
    if (el === null || r === null || room === 0) return;
    const width = (name: string) =>
      r.querySelector<HTMLElement>(`[data-measure="${name}"]`)?.getBoundingClientRect().width ?? 0;
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
    const title = el.querySelector<HTMLElement>('.v2-modebar__title')?.scrollWidth ?? 0;
    const project = width('project');
    const status = width('status');
    const all = title + (project > 0 ? project + gap : 0) + (status > 0 ? status + gap : 0);
    const next = all <= room ? 0 : all - (status > 0 ? status + gap : 0) <= room ? 1 : 2;
    setLevel((old) => (old === next ? old : next));
  }, [room, key]);
  return { path, ruler, level };
}

export function ModeBar({
  client,
  workId,
  kind,
  title,
  projectIds,
  onRename,
}: {
  client: CreatorHubClient;
  workId: string;
  kind: WorkType;
  title: string;
  projectIds: readonly string[] | undefined;
  /** QC-204: double-clicking the title renames the work the way its tab does (QC-052). */
  onRename: (title: string) => void;
}) {
  // Not the word count or save state, which change as one types (QC-177).
  const frame = useWorkFrameOf((f) => [f.mode(workId), f.report(workId)?.status ?? null]);
  const side = useSideStore();
  const sideState = useSyncExternalStore(side.subscribe, side.getSnapshot);
  const mode = frame.mode(workId);
  const report = frame.report(workId);
  const pending = usePendingFor(workId);
  const names = useProjectNames(client, workId, projectIds);
  const expanded = sideState.drawer ? sideState.drawerOpen : sideState.prefs.open;
  // 貼圖 has no AI panel (QC-085); 提案 only while an Agent's proposal waits.
  const tabs = (
    [
      kind === 'image' ? null : 'ai',
      'history',
      'assets',
      'props',
      'glance',
      pending > 0 ? 'proposals' : null,
    ] as const
  ).filter((k) => k !== null);
  const lastTab = tabs.find((k) => k === sideState.prefs.tab) ?? tabs[0];
  const keyList = tabs.map((k) => `${t(INSPECTOR[k].label)} ${sideTabKeyLabel(k)}`).join(' · ');
  const toggleTip = expanded
    ? `${t('workV2.sideClose')}  ${SIDE_TOGGLE_LABEL}`
    : `${t('workV2.sideOpen', { tab: lastTab === undefined ? '' : t(INSPECTOR[lastTab].label) })}  ${SIDE_TOGGLE_LABEL}\n${keyList}`;
  const next = NEXT[mode];
  const shownTitle = title.trim() === '' ? t('tabs.untitled') : title;
  const statusLabel = report === null ? null : WORK_STATUS[report.status].label;
  const fold = usePathFold([names.join('、'), statusLabel ?? '', shownTitle]);
  const [renaming, setRenaming] = useState(false);
  const canRename = report?.readOnly !== true;
  return (
    <div className="v2-modebar" role="group" aria-label={t('workV2.modeBar')}>
      <div ref={fold.path} className="v2-modebar__path" data-fold={fold.level}>
        {/* What the path holds unfolded, measured each render (DESIGN.md 「自適應收合」). */}
        <span ref={fold.ruler} className="v2-modebar__ruler" aria-hidden="true" inert>
          {names.length > 0 && (
            <span data-measure="project" className="v2-modebar__project-group">
              <span className="v2-modebar__project">{names.join('、')}</span>
              <span className="v2-modebar__sep">/</span>
            </span>
          )}
          {statusLabel !== null && (
            <span data-measure="status" className="v2-modebar__status">
              <Icon name="circleDashed" size={12} />
              {statusLabel}
            </span>
          )}
        </span>
        {names.length > 0 && fold.level < 2 && (
          <>
            <span className="v2-modebar__project" title={names.join('、')}>
              {names.join('、')}
            </span>
            <span className="v2-modebar__sep" aria-hidden="true">
              /
            </span>
          </>
        )}
        {renaming ? (
          <RenameField
            value={title}
            label={t('workActions.renameField', { title: shownTitle })}
            className="rename--title"
            onCommit={(next) => {
              setRenaming(false);
              onRename(next);
            }}
            onCancel={() => {
              setRenaming(false);
            }}
          />
        ) : (
          <span
            className="v2-modebar__title"
            title={canRename ? t('workV2.titleRenameTip', { title: shownTitle }) : shownTitle}
            onDoubleClick={(e) => {
              if (!canRename) return;
              e.preventDefault();
              setRenaming(true);
            }}
          >
            {shownTitle}
          </span>
        )}
        {statusLabel !== null && fold.level < 1 && (
          <span className="v2-modebar__status">
            <Icon name="circleDashed" size={12} />
            {statusLabel}
          </span>
        )}
      </div>
      {/* 適配's actions (V-03): AI 智能完善 and 同步到其他平台, drawn here by the preview. */}
      <div className="v2-modebar__acts" id={`v2-adapt-acts-${workId}`} hidden={mode !== 'adapt'} />
      {mode === 'adapt' && <span className="v2-modebar__rule" aria-hidden="true" />}
      {/* QC-191: the sidebar's one entry here; its tabs are only in its own head. */}
      <Tip text={toggleTip}>
        <button
          type="button"
          className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon v2-modebar__side"
          aria-label={t('workV2.sideToggle')}
          aria-expanded={expanded}
          aria-keyshortcuts={SIDE_TOGGLE_ARIA}
          onClick={() => {
            side.toggle();
          }}
        >
          <Icon name="sideRight" size={16} />
          {pending > 0 && !expanded && (
            <span className="v2-modebar__badge num" aria-hidden="true">
              {pending}
            </span>
          )}
        </button>
      </Tip>
      {/* 發布's deliveries (V-06): 傳到草稿箱 and its 更多, drawn here by the preview. */}
      <div
        className="v2-modebar__deliver"
        id={`v2-publish-acts-${workId}`}
        hidden={mode !== 'publish'}
      />
      {next !== null && (
        <UiButton
          variant="primary"
          iconEnd="chevronRight"
          className="v2-modebar__primary"
          onClick={() => {
            frame.setMode(workId, next.mode);
          }}
        >
          {/* QC-182 A4: the new words come in where the old ones were (motion-v2.css). */}
          <span key={next.label} className="v2-modebar__next">
            {t(next.label)}
          </span>
        </UiButton>
      )}
    </div>
  );
}

function saveKind(report: EditorReport): SaveStateKind {
  if (report.readOnly) return 'readOnly';
  switch (report.save) {
    case 'dirty':
      return 'unsaved';
    case 'saving':
      return 'saving';
    case 'error':
      return 'failed';
    case 'conflict':
      return 'conflict';
    default:
      return 'saved';
  }
}

/** 視覺／源碼 and full screen, at the status bar's right (V-01): the article editor only. */
function ViewControls({ workId, view }: { workId: string; view: 'visual' | 'source' }) {
  const frame = workFrame();
  return (
    <>
      <SegmentedControl
        className="ui-seg ui-seg--sm v2-status__view"
        aria-label={t('editor.modeGroup')}
        value={view}
        onValueChange={(next) => {
          if (next === 'visual' || next === 'source') frame.commandsOf(workId).setView?.(next);
        }}
      >
        <SegmentedControlIndicator className="ui-seg__indicator" />
        {(['visual', 'source'] as const).map((m) => (
          <SegmentedControlItem
            key={m}
            value={m}
            className="ui-seg__item"
            aria-keyshortcuts="Meta+/"
          >
            {t(m === 'visual' ? 'editor.modeVisual' : 'workV2.modeSource')}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <Tip text={t('workV2.fullScreen')}>
        <Button
          className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon v2-status__full"
          aria-label={t('workV2.fullScreen')}
          onClick={() => {
            window.creatorhub?.toggleFullScreen();
          }}
        >
          <Icon name="maximize" size={14} />
        </Button>
      </Tip>
    </>
  );
}

/** 適配's own platform, as V-04 says it: 「公眾號：3/4 已填 · 缺封面 · 摘要超出建議」. */
function adaptNow(p: PlatformReport): string {
  const parts: string[] = [
    p.conflict
      ? t('workV2.conflict')
      : p.filled >= p.total
        ? t('workV2.allFilled')
        : t('workV2.adaptFilled', { filled: p.filled, total: p.total }),
  ];
  for (const f of p.missing ?? [])
    parts.push(t('workV2.adaptMissing', { field: fieldName(f, p.platform) }));
  for (const f of p.overFields ?? [])
    parts.push(t('workV2.adaptOver', { field: fieldName(f, p.platform) }));
  return t('workV2.adaptState', { platform: shortPlatform(p.platform), state: parts.join(' · ') });
}

export function StatusBar({ workId }: { workId: string }) {
  const frame = useWorkFrame();
  const mode = frame.mode(workId);
  const report = frame.report(workId);
  const commands = frame.commandsOf(workId);
  const list = frame.platformsOf(workId);
  const { done } = summary(list);
  const current = frame.currentPlatform(workId);
  const shown = list.find((p) => p.platform === current) ?? null;
  const platforms = list
    .filter((p) => p !== shown)
    .map((p) => {
      const state = p.conflict
        ? t('workV2.conflict')
        : p.over
          ? t('workV2.over')
          : p.filled === 0
            ? t('workV2.notFilled')
            : p.filled >= p.total
              ? t('workV2.allFilled')
              : `${String(p.filled)}/${String(p.total)}`;
      const ok = !p.conflict && !p.over && p.filled >= p.total;
      return (
        <span key={p.platform} className="v2-status__pf">
          <PlatformIcon platform={p.platform} size={13} status={ok ? 'ok' : 'warn'} />
          {`${shortPlatform(p.platform)} ${state}`}
        </span>
      );
    });
  // 重試 and 對照 wherever it is shown: in 適配 and 發布 it is the only save state there is.
  const actions = {
    ...(commands.retrySave === undefined ? {} : { onRetry: commands.retrySave }),
    ...(commands.openConflict === undefined ? {} : { onCompare: commands.openConflict }),
  };
  const save = report === null ? null : <SaveState state={saveKind(report)} {...actions} />;
  return (
    <footer className="v2-status" aria-label={t('workV2.statusBar')}>
      <span className="v2-status__left">
        {mode === 'create' && report !== null && (
          <>
            {report.words !== undefined && (
              <span className="num">{t('workV2.words', { count: report.words })}</span>
            )}
            <SaveState
              state={saveKind(report)}
              {...(report.savedAt === undefined ? {} : { at: report.savedAt })}
              {...actions}
            />
            {report.save === 'error' && (
              // Why, read out too (QC-161 M6): with no banner over the text, this is where it is said.
              <span className="v2-status__fail" role="alert">
                {report.saveError === undefined
                  ? t('workV2.saveFailedKept')
                  : t('workV2.saveFailedWhy', { why: report.saveError })}
              </span>
            )}
            {report.unkept === true && <span className="v2-status__warn">{t('ai.unkept')}</span>}
          </>
        )}
        {mode === 'adapt' && (
          <>
            {shown !== null && (
              <span className="v2-status__text v2-status__now">
                <PlatformIcon
                  platform={shown.platform}
                  size={13}
                  status={
                    !shown.conflict && shown.filled >= shown.total && !shown.over ? 'ok' : 'warn'
                  }
                />
                {adaptNow(shown)}
              </span>
            )}
            {shown !== null && platforms.length > 0 && (
              <span className="v2-status__dot" aria-hidden="true">
                ·
              </span>
            )}
            <span className="v2-status__text v2-status__pfs">
              {platforms.map((node, i) => (
                <Fragment key={node.key}>
                  {i > 0 && ' · '}
                  {node}
                </Fragment>
              ))}
            </span>
          </>
        )}
        {mode === 'publish' && shown?.check !== undefined && (
          // The counts open 發布檢查 (decision 2026-12-01, M5 item 2): as a dialog when the work is
          // one column and the checklist is out of sight, else they bring its column into focus.
          <button
            type="button"
            className="v2-status__text v2-status__now v2-status__link"
            title={t('workV2.checkOpen')}
            onClick={(e) => {
              const pane = e.currentTarget.closest('.tab-pane');
              const narrow = pane?.parentElement?.hasAttribute('data-narrow') === true;
              if (narrow) frame.setChecklistOpen(workId, true);
              else pane?.querySelector<HTMLElement>('.v2-glance--checklist .pcheck')?.focus();
            }}
          >
            <PlatformIcon
              platform={shown.platform}
              size={13}
              status={shown.check.blocking > 0 || shown.check.suggestion > 0 ? 'warn' : 'ok'}
            />
            {t('workV2.publishCounts', {
              platform: shortPlatform(shown.platform),
              suggestion: shown.check.suggestion,
              blocking: shown.check.blocking,
            })}
          </button>
        )}
        {mode === 'publish' && shown?.check === undefined && list.length > 0 && (
          <span className="v2-status__text">{t('workV2.ready', { done, total: list.length })}</span>
        )}
      </span>
      <span className="v2-status__right">
        {mode === 'publish' ? (
          <>
            <span className="v2-status__text">{t('workV2.checklistNote')}</span>
            {/* QC-196: the save state is the status bar's alone (no longer in the top bar), so
                發布 says it too: a save that failed or a conflict is seen in every stage. */}
            {report !== null && save}
          </>
        ) : mode === 'create' ? (
          report !== null && (
            <>
              {report.selected !== undefined && report.selected > 0 && (
                <span className="v2-status__sel num">
                  {t('workV2.selected', { count: report.selected })}
                </span>
              )}
              {report.view !== undefined && <ViewControls workId={workId} view={report.view} />}
            </>
          )
        ) : (
          report !== null && (
            <>
              {report.revision !== undefined && (
                <span className="num">{t('workV2.revision', { n: report.revision })}</span>
              )}
              {save}
            </>
          )
        )}
      </span>
    </footer>
  );
}
