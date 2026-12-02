import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { WorkType } from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { Toolbar, ToolbarButton } from '@ui-sdk/react/toolbar';
import { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { SideTab } from './editor-side.js';
import { useSideStore } from './EditorSide.js';
import { useChangeEvents } from './events.js';
import { WORK_STATUS } from './format.js';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import { shortPlatform } from './image-post.js';
import { ProjectsContext } from './ProjectTags.js';
import { usePendingFor } from './ProposalsSideTab.js';
import { Tip } from './Tip.js';
import { UiButton } from './ui/Button.js';
import { ModeSwitch } from './ui/ModeSwitch.js';
import { SaveState, type SaveStateKind } from './ui/Status.js';
import { fieldName } from './publish/PublishData.js';
import {
  summary,
  useWorkFrame,
  type EditorReport,
  type PlatformReport,
  type WorkMode,
} from './work-v2.js';

/*
 * The v2 work frame around each editor (QC-161 M2-4, PT-20261130-003 V-01 to
 * V-09): a 46 px mode bar (path and status | 創作・適配・發布 | the inspectors
 * and one primary button) and a 28 px status bar whose content follows the
 * mode. Both read the window's work store (work-v2.ts) and the inspector's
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

export function ModeBar({
  client,
  workId,
  kind,
  title,
  projectIds,
}: {
  client: CreatorHubClient;
  workId: string;
  kind: WorkType;
  title: string;
  projectIds: readonly string[] | undefined;
}) {
  const frame = useWorkFrame();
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
  const next = NEXT[mode];
  const shownTitle = title.trim() === '' ? t('tabs.untitled') : title;
  return (
    <div className="v2-modebar" role="group" aria-label={t('workV2.modeBar')}>
      <div className="v2-modebar__path">
        {names.length > 0 && (
          <>
            <span className="v2-modebar__project" title={names.join('、')}>
              {names.join('、')}
            </span>
            <span className="v2-modebar__sep" aria-hidden="true">
              /
            </span>
          </>
        )}
        <span className="v2-modebar__title" title={shownTitle}>
          {shownTitle}
        </span>
        {report !== null && (
          <span className="v2-modebar__status">
            <Icon name="circleDashed" size={12} />
            {WORK_STATUS[report.status].label}
          </span>
        )}
      </div>
      <ModeSwitch
        value={mode}
        onChange={(m) => {
          frame.setMode(workId, m);
        }}
      />
      {/* 適配's actions (V-03): AI 智能完善 and 同步到其他平台, drawn here by the preview. */}
      <div className="v2-modebar__acts" id={`v2-adapt-acts-${workId}`} hidden={mode !== 'adapt'} />
      {/* ←→ and the one tab stop are UI SDK's Toolbar. */}
      <Toolbar className="v2-modebar__inspectors" aria-label={t('workV2.inspectors')}>
        {tabs.map((k: SideTab & keyof typeof INSPECTOR) => {
          const label = t(INSPECTOR[k].label);
          return (
            <Tip key={k} text={label}>
              <ToolbarButton
                className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon"
                aria-label={label}
                aria-pressed={expanded && sideState.prefs.tab === k}
                data-inspector={k}
                onClick={() => {
                  side.toggleTab(k);
                }}
              >
                <Icon name={INSPECTOR[k].icon} size={16} />
                {k === 'proposals' && (
                  <span className="v2-modebar__badge num" aria-hidden="true">
                    {pending}
                  </span>
                )}
              </ToolbarButton>
            </Tip>
          );
        })}
      </Toolbar>
      {next !== null && (
        <UiButton
          variant="primary"
          iconEnd="chevronRight"
          className="v2-modebar__primary"
          onClick={() => {
            frame.setMode(workId, next.mode);
          }}
        >
          {t(next.label)}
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
  const frame = useWorkFrame();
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
      return `${shortPlatform(p.platform)} ${state}`;
    })
    .join(' · ');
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
              {...(commands.retrySave === undefined ? {} : { onRetry: commands.retrySave })}
              {...(commands.openConflict === undefined ? {} : { onCompare: commands.openConflict })}
            />
            {report.unkept === true && <span className="v2-status__warn">{t('ai.unkept')}</span>}
          </>
        )}
        {mode === 'adapt' && (
          <>
            {shown !== null && (
              <span className="v2-status__text v2-status__now">
                <Icon
                  name={
                    shown.conflict
                      ? 'xCircle'
                      : shown.filled >= shown.total && !shown.over
                        ? 'checkCircle'
                        : 'alertCircle'
                  }
                  size={13}
                />
                {adaptNow(shown)}
              </span>
            )}
            {shown !== null && platforms !== '' && (
              <span className="v2-status__dot" aria-hidden="true">
                ·
              </span>
            )}
            <span className="v2-status__text">{platforms}</span>
          </>
        )}
        {mode === 'publish' && list.length > 0 && (
          <span className="v2-status__text">{t('workV2.ready', { done, total: list.length })}</span>
        )}
      </span>
      <span className="v2-status__right">
        {mode === 'publish' ? (
          <span className="v2-status__text">{t('workV2.checklistNote')}</span>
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
              <SaveState state={saveKind(report)} />
            </>
          )
        )}
      </span>
    </footer>
  );
}
