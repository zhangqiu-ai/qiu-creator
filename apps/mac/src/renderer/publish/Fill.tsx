import type { CreatorHubClient } from '@qiu-creator/api-client';
import {
  charCount,
  type AiModelChoice,
  type AiProviderStatus,
  type ExtractEstimateResponse,
  type FillMaterial,
  type MemoryUnmet,
  type Platform,
  type PublishField,
  type VariantFieldMarks,
  type WorkTextField,
  type WorkType,
  type WritingMemoryMode,
} from '@qiu-creator/contracts';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { Radio, RadioGroup } from '@ui-sdk/react/radio';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AnchoredPopover } from '../AnchoredPopover.js';
import { ChoiceButton, ModelList, modelShort } from '../AiChoices.js';
import { acknowledgeCost, costAcknowledged } from '../AiImageTab.js';
import { useAiLibrary } from '../ai-library.js';
import { AI_BLOCK_LABEL, FAILURE_LABEL, messageOf } from '../ai-session.js';
import { referenceText } from '../reference-text.js';
import { formatUsd } from '../ai-settings.js';
import { formatBytes, t } from '../i18n.js';
import { Icon } from '../Icon.js';
import { hasOpenLayer } from '../motion.js';
import { budgetWarningText, companyText, noticeText } from '../server-text.js';
import { isShown, useTabActive } from '../tab-active.js';
import {
  isUnmetResolved,
  memoryLimitFor,
  unmetMatchesField,
  useWorkMemories,
  type WorkMemories,
} from '../memory/useWorkMemories.js';
import { MemoryMenuCheckbox, MemoryUseRow, UnmetNotice } from '../memory/WritingMemory.js';
import { m } from '../memory/messages.js';
import { timeLabel } from '../video-work.js';
import {
  isUnfinished,
  type ExtractSession,
  type ExtractState,
  type FillAsk,
  type FillService,
  type RevertResult,
  type RunField,
} from './extract-session.js';
import {
  askForField,
  asksFor,
  fillRows,
  cutsShared,
  isPicked,
  rowKey,
  type FieldHow,
  type FillFrom,
  type FillRow,
} from './fill-model.js';
import { fieldName, platformName, useStore } from './PublishData.js';
import type { PublishValues } from './publish-model.js';
import './fill-v2.css';

/**
 * AI on 適配's fields (QC-268, PT-20261216-001): one button under each field, AI 補齊 for what
 * is missing, and where either one is. A service gets nothing before its notice was agreed to
 * beside the button that sends; a video is uploaded only with a yes of its own, every time.
 */

/** What was typed could not be saved, so AI would read and write over something else. */
export class NotSaved extends Error {}

const sayError = (err: unknown) => (err instanceof NotSaved ? t('fill.notSaved') : messageOf(err));

export interface FillHost {
  client: CreatorHubClient;
  workId: string;
  workType: WorkType;
  platforms: readonly Platform[];
  platform: Platform;
  valuesOf: (platform: Platform) => PublishValues | null;
  marksOf: (platform: Platform) => VariantFieldMarks;
  revisionOf: (platform: Platform) => number;
  /** Pictures (or a video's frames) a cover can be picked from. */
  hasPictures: boolean;
  extract: ExtractSession;
  model: AiModelChoice | null;
  offline: boolean;
  /** Saves everything typed, the work's and the platforms'; the work's revision then. Or `NotSaved`. */
  save: () => Promise<string | null>;
  refresh: () => void;
  /** Writes the work's own title or description. */
  writeOwn?: (field: WorkTextField, text: string) => void;
  /** 創作 is in front: the fields are the work's own (and a video's cover), not a platform's. */
  creating?: { rows: FillRow[]; pickCover?: () => Promise<void> };
  onOpenSettings: () => void;
  onNotice: (text: string) => void;
  /** 適配's panel: ⌥⌘E works only while it is on screen, and 補齊 opens from its toolbar. */
  place: RefObject<HTMLElement | null>;
  /** The AI inspector asked for 補齊 (`take` is true once for each `n`). */
  asked: { n: number; take: () => boolean };
  /** 適配 or 發布 is the stage in front. */
  active: boolean;
  /** 發布: 補齊 opens from the checklist in the side panel, which is shown first. */
  checklist?: { ready: boolean; show: () => void; button: () => HTMLElement | null };
}

type Pop =
  | { kind: 'plan'; anchor: HTMLElement; only: FillRow | null }
  | {
      kind: 'first';
      anchor: HTMLElement;
      label: string;
      ask: FillAsk;
      service: FillService;
      estimate: ExtractEstimateResponse | null;
    };

export interface Fill {
  run: ExtractState;
  platform: Platform;
  running: boolean;
  /** Nothing can be sent now: no AI, no connection, or something is being written. */
  off: boolean;
  rowOf: (field: PublishField) => FillRow | null;
  /** How many fields AI can do here without touching what the person wrote. */
  count: number;
  /** Something is left to do on some platform. */
  any: boolean;
  /** `any`, without the shared text: shortening that is not offered for all at once. */
  fixable: boolean;
  press: (
    row: FillRow,
    how: FieldHow,
    anchor: HTMLElement,
    label: string,
    sourceText?: string,
    options?: { memoryMode?: WritingMemoryMode; targetChars?: number },
  ) => void;
  memory: WorkMemories;
  unmetFor: (
    field: PublishField,
    value: string | readonly string[] | number,
  ) => readonly MemoryUnmet[];
  dismissUnmet: (content: string) => void;
  open: () => void;
  stop: () => void;
  resume: () => void;
  undoAll: () => void;
  undoOwn: (field: WorkTextField) => void;
  /** The fields are the work's own (創作). */
  creating: boolean;
  useOffer: (row: FillRow, candidate: string) => void;
  busy: boolean;
  openSettings: () => void;
  offline: boolean;
  popover: ReactNode;
}

const costKey = (s: FillService) => `${s.provider.provider}/${s.model}`;

/** The toolbar's 補齊, or 更多 while it is folded in there. */
function planAnchor(place: HTMLElement | null): HTMLElement | null {
  return (
    place?.querySelector<HTMLElement>('[data-item="fill"]') ??
    place?.querySelector<HTMLElement>('.v2-adapt-acts [data-item="more"]') ??
    null
  );
}

export function useFill(host: FillHost | null, extract: ExtractSession): Fill | null {
  const run = useStore(extract);
  const [pop, setPop] = useState<Pop | null>(null);
  const [busy, setBusy] = useState(false);
  const [wanted, setWanted] = useState(false);
  const [dismissedUnmet, setDismissedUnmet] = useState<ReadonlySet<string>>(new Set());
  const pressing = useRef(false);
  const front = useTabActive();
  const model = host?.model ?? null;
  const on = host !== null;
  const fallbackClient = host?.client;
  const memory = useWorkMemories(
    fallbackClient as CreatorHubClient,
    host?.workId ?? '',
    undefined,
    host === null || host.offline,
  );
  useEffect(() => {
    if (run.phase === 'running') setDismissedUnmet(new Set());
  }, [run.phase]);

  // Who it goes to: read again when the model changes and when the tab comes back to the front
  // (a key may have been added in the settings meanwhile).
  useEffect(() => {
    if (on && front) void extract.loadService(model, true);
  }, [extract, model, on, front]);
  useEffect(() => {
    if (on) void extract.pickUp();
  }, [extract, on]);

  const rowsOf = (p: Platform): FillRow[] => {
    if (host?.creating !== undefined) return host.creating.rows;
    const v = host?.valuesOf(p) ?? null;
    return host === null || v === null
      ? []
      : fillRows(p, v, host.marksOf(p), host.hasPictures || v.coverUrl !== null);
  };
  const rows = host === null ? [] : rowsOf(host.platform);
  const running = run.phase === 'running';
  const off = host === null || host.offline || run.block !== null || running;
  const none = new Map<string, boolean>();
  const count = rows.filter((r) => isPicked(r, none)).length;
  const any =
    host?.platforms.some((p) => rowsOf(p).some((r) => r.need !== null && !r.stuck)) ?? false;

  const fixable =
    host?.platforms.some((p) =>
      rowsOf(p).some((r) => r.need !== null && !r.stuck && !cutsShared(r)),
    ) ?? false;
  const can = host?.checklist === undefined ? any : fixable;

  const open = () => {
    if (off || !can) return;
    if (host.checklist !== undefined) {
      host.checklist.show();
      setWanted(true);
      return;
    }
    const anchor = planAnchor(host.place.current);
    if (anchor !== null) setPop({ kind: 'plan', anchor, only: null });
  };
  const button = useRef(host?.checklist?.button);
  useEffect(() => {
    button.current = host?.checklist?.button;
  });
  const listed = host?.checklist?.ready === true;
  useEffect(() => {
    if (!wanted || !listed) return;
    const id = requestAnimationFrame(() => {
      const anchor = button.current?.() ?? null;
      setWanted(false);
      if (anchor !== null) setPop({ kind: 'plan', anchor, only: null });
    });
    return () => {
      cancelAnimationFrame(id);
    };
  }, [wanted, listed]);
  const latest = useRef(open);
  /** Why 補齊 does not open now; no AI and no connection have a banner of their own. */
  const refused = useRef<string | null>(null);
  const tell = useRef(host?.onNotice);
  useEffect(() => {
    latest.current = open;
    refused.current = running
      ? t('fill.stillFilling')
      : off || can
        ? null
        : t(any ? 'fill.onlyShared' : 'fill.planFull');
    tell.current = host?.onNotice;
  });
  const place = host?.place;
  useEffect(() => {
    if (place === undefined) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || !e.metaKey || !e.altKey || e.code !== 'KeyE') return;
      if (!isShown(place.current) || hasOpenLayer()) return;
      e.preventDefault();
      // The button is 停止 or dimmed then; a key alone would seem broken.
      const why = refused.current;
      if (why !== null) tell.current?.(why);
      else latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [place]);
  const askN = host?.asked.n ?? 0;
  const take = host?.asked.take;
  const ready = run.service !== null && rows.length > 0 && (host?.active ?? false);
  useEffect(() => {
    // Waits until the tab, the service and the fields are there.
    if (!front || !ready || askN === 0 || take === undefined || !take()) return;
    // The toolbar measures itself first. Not cancelled on cleanup: taking the ask re-renders.
    requestAnimationFrame(() => {
      latest.current();
    });
  }, [front, ready, askN, take]);

  // A field that failed and was then filled another way (the conversation, an agent) is settled.
  const failedWith = useRef(new Map<string, string>());
  useEffect(() => {
    const known = failedWith.current;
    if (host === null || run.phase === 'running') {
      known.clear();
      return;
    }
    for (const f of [...run.fields, ...run.offers]) {
      const v = f.status === 'failed' ? host.valuesOf(f.platform) : null;
      if (v === null) continue;
      const key = rowKey(f);
      const now = JSON.stringify(v[f.field]);
      const then = known.get(key);
      if (then === undefined) known.set(key, now);
      else if (then !== now) {
        known.delete(key);
        extract.settle(f.platform, f.field);
      }
    }
  });

  if (host === null) return null;

  const close = () => {
    const back = pop?.anchor;
    setPop(null);
    if (back?.isConnected === true && document.activeElement?.closest('.fill-pop') != null)
      back.focus();
  };
  const report = (r: RevertResult) => {
    if (r === 'kept') host.onNotice(t('publish.undoKept'));
    else if (r === 'conflict') host.onNotice(t('publish.revertConflict'));
    else if (r === 'failed') host.onNotice(t('library.actionFailed'));
    host.refresh();
  };
  const during = (work: Promise<void>) => {
    setBusy(true);
    void work
      .catch((err: unknown) => {
        host.onNotice(sayError(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const pickCover = host.creating?.pickCover;
  const press: Fill['press'] = (row, how, anchor, label, sourceText, options) => {
    if (off || pressing.current) return;
    if (row.field === 'cover' && pickCover !== undefined) {
      during(pickCover());
      return;
    }
    pressing.current = true;
    during(
      (async () => {
        const service = run.service ?? (await extract.loadService(model));
        if (service === null) return;
        const base = await host.save();
        const ask: FillAsk = {
          ...askForField(row, how, base),
          ...(sourceText === undefined
            ? {}
            : {
                instruction: 'shorten' as const,
                sourceText,
                ...(row.limit === null ? {} : { targetChars: row.limit }),
              }),
          ...(options?.targetChars === undefined ? {} : { targetChars: options.targetChars }),
          ...(options?.memoryMode === undefined ? {} : { memoryMode: options.memoryMode }),
        };
        const estimate = await extract.estimate(ask, service);
        if (estimate?.no_material != null) {
          setPop({ kind: 'plan', anchor, only: row });
          return;
        }
        const priced =
          (estimate !== null && estimate.total_max_cost_usd !== null) ||
          costAcknowledged(costKey(service));
        if (service.agreed && priced) {
          // Agreed to once: a model that cannot look at pictures just writes from the text.
          const blind = estimate?.model_no_vision === true;
          void extract.fill([blind ? { ...ask, useImages: false } : ask], service);
          return;
        }
        setPop({ kind: 'first', anchor, label, ask, service, estimate });
      })().finally(() => {
        pressing.current = false;
      }),
    );
  };

  /** Agreed to in the window just now: tell the service, then send. */
  const send = (asks: readonly FillAsk[], service: FillService, also?: AiProviderStatus) => {
    during(
      (async () => {
        if (also !== undefined && !also.ready) await extract.agree(also);
        if (!service.agreed) await extract.agree(service.provider);
        // The window may have been open while something was typed.
        const base = await host.save();
        void extract.fill(
          asks.map((a) =>
            a.own === undefined || base === null ? a : { ...a, own: { ...a.own, base } },
          ),
          { ...service, agreed: true },
        );
      })(),
    );
  };

  const unmetFor: Fill['unmetFor'] = (field, value) => {
    if (field === 'cover' || run.memoryMode === 'off' || run.memoryUnmet.length === 0) return [];
    return run.memoryUnmet.filter((u) => {
      if (dismissedUnmet.has(u.content)) return false;
      if (!unmetMatchesField(u.content, field) && u.limit !== undefined) return false;
      return !isUnmetResolved(u, field, value);
    });
  };
  const dismissUnmet = (content: string) => {
    setDismissedUnmet((prev) => new Set(prev).add(content));
  };

  const popover =
    pop === null ? null : pop.kind === 'plan' ? (
      <PlanPopover
        host={host}
        anchor={pop.anchor}
        only={pop.only}
        service={run.service}
        memory={memory}
        rowsOf={rowsOf}
        onClose={close}
        onGo={(asks, service, also, cover) => {
          close();
          // The frame is picked here, free, from what the analysis already found.
          if (cover && pickCover !== undefined) during(pickCover());
          if (asks.length > 0) send(asks, service, also);
        }}
      />
    ) : (
      <FirstPopover
        {...pop}
        host={host}
        onClose={close}
        onGo={(service) => {
          close();
          send([pop.ask], service);
        }}
      />
    );

  return {
    run,
    platform: host.platform,
    running,
    off,
    rowOf: (field) => rows.find((r) => r.field === field) ?? null,
    count,
    any,
    fixable,
    press,
    memory,
    unmetFor,
    dismissUnmet,
    open,
    stop: () => {
      void extract.stop();
    },
    resume: () => {
      during(
        (async () => {
          const base = await host.save();
          const service = await extract.loadService(model, true);
          if (service === null) return;
          if (!service.agreed) {
            // Another model was chosen since: 補齊 says who gets it, and asks.
            latest.current();
            return;
          }
          void extract.resume(service, base);
        })(),
      );
    },
    undoAll: () => {
      during(
        host
          .save()
          .then(() => extract.undoRun(host.revisionOf))
          .then(report),
      );
    },
    creating: host.creating !== undefined,
    undoOwn: (field) => {
      during(
        host
          .save()
          .then(() => extract.undoOwn(field))
          .then(report),
      );
    },
    useOffer: (row, candidate) => {
      if (row.own !== null) {
        host.writeOwn?.(row.own, candidate);
        extract.settleOwn(row.own);
        return;
      }
      const change =
        row.field === 'title'
          ? { title: candidate }
          : row.field === 'tags'
            ? { tags: candidate.split('\n') }
            : { summary: candidate };
      const job = offerOf(run, row)?.job_id;
      during(
        (async () => {
          await host.save();
          await host.client.variants.patch(host.workId, row.platform, {
            base_revision: host.revisionOf(row.platform),
            ...change,
            ...(job === undefined ? {} : { ai_job_id: job }),
          });
          extract.settle(row.platform, row.field);
          host.refresh();
        })(),
      );
    },
    busy,
    openSettings: host.onOpenSettings,
    offline: host.offline,
    popover,
  };
}

// ---- Words -------------------------------------------------------------------------------

const sep = () => t('publish.listSep');

function materialText(list: readonly FillMaterial[]): string {
  return list
    .map((m) => {
      switch (m.kind) {
        case 'title':
          return t('fill.matTitle');
        case 'tags':
          return t('fill.matTags');
        case 'body':
          return t('fill.matBody', { count: m.chars });
        case 'description':
          return t('fill.matDescription');
        case 'video_analysis':
          return t('fill.matVideo');
        case 'image_notes':
          return t('fill.matNotes');
        case 'project':
          return t('fill.matProject');
        case 'images':
          return t('fill.matImages', { count: m.sent ?? m.count ?? 0 });
      }
    })
    .join(sep());
}

export function receiver(p: AiProviderStatus): string {
  const company = companyText(p);
  return p.provider === 'new-api' ? company : t('fill.company', { company, name: p.name });
}

const modelText = (s: FillService) =>
  s.model === ''
    ? t('fill.modelDefault')
    : modelShort({ provider: s.provider.provider, model: s.model });

export const codeWords = (code: string | null): string => {
  if (code === 'timeout') return t('fill.timedOut');
  if (code === 'output_truncated') return t('fill.truncated');
  if (code === 'wrong_language') return t('fill.wrongLanguage');
  return code !== null && code in FAILURE_LABEL
    ? FAILURE_LABEL[code as keyof typeof FAILURE_LABEL]
    : t('ai.generateFailed');
};

/** Out of quota, or refused for now: the rest of the run would fail the same way. */
const HALTS: ReadonlySet<string> = new Set(['quota', 'rate_limited']);

// ---- The windows ---------------------------------------------------------------------------

function ModelButton({
  service,
  task = 'suggestions',
}: {
  service: FillService;
  task?: 'suggestions' | 'rewrite';
}) {
  const { library, state } = useAiLibrary();
  const label = modelText(service);
  if (library === null) return <span className="fill-model">{label}</span>;
  const current = { provider: service.provider.provider, model: service.model };
  return (
    <ChoiceButton
      label={`${t('fill.changeModel')}: ${label}`}
      className="fill-model"
      place="above"
      popupWidth={300}
      haspopup="listbox"
      onOpen={() => {
        void library.loadModels();
      }}
      popup={(close) => (
        <ModelList
          models={state.models}
          current={current}
          last={current}
          onPick={(choice) => {
            void library.setModel(task, choice);
            close();
          }}
          onOpenServices={null}
        />
      )}
    >
      {label}
      <Icon name="chevronDown" size={11} />
    </ChoiceButton>
  );
}

/** Beside a field's button, once per service: what goes, to whom and for how much. */
function FirstPopover({
  host,
  anchor,
  label,
  ask,
  service: asked,
  estimate: first,
  onClose,
  onGo,
}: Extract<Pop, { kind: 'first' }> & {
  host: FillHost;
  onClose: () => void;
  onGo: (service: FillService) => void;
}) {
  // Another model can be chosen here: its service and cost replace the first ones.
  const now = useStore(host.extract).service ?? asked;
  const key = costKey(now);
  const [found, setFound] = useState({ key: costKey(asked), estimate: first });
  useEffect(() => {
    if (key === found.key) return;
    const alive = { now: true };
    void host.extract.estimate(ask, now).then((estimate) => {
      if (alive.now) setFound({ key, estimate });
    });
    return () => {
      alive.now = false;
    };
  }, [key, found.key, host.extract, ask, now]);
  const estimate = found.key === key ? found.estimate : null;
  return (
    <ServiceNotice
      anchor={anchor}
      label={label}
      service={now}
      sends={estimate === null ? '' : materialText(estimate.materials)}
      cost={estimate?.total_max_cost_usd ?? null}
      calls={estimate?.max_calls ?? 1}
      loading={found.key !== key}
      blind={estimate?.model_no_vision === true}
      onClose={onClose}
      onGo={onGo}
    />
  );
}

/**
 * What goes to a service, who it is and what it costs, beside the button that sends: shown until
 * its notice was agreed to, once per service, and where the cost cannot be told.
 */
export function ServiceNotice({
  anchor,
  label,
  service: now,
  task = 'suggestions',
  sends,
  cost,
  calls,
  loading,
  blind = false,
  onClose,
  onGo,
}: {
  anchor: HTMLElement;
  label: string;
  service: FillService;
  task?: 'suggestions' | 'rewrite';
  /** What it reads, in words; empty while not known. */
  sends: string;
  cost: number | null;
  calls: number;
  loading: boolean;
  /** The model cannot look at the pictures it would get. */
  blind?: boolean;
  onClose: () => void;
  onGo: (service: FillService) => void;
}) {
  const key = costKey(now);
  const name = now.provider.name;
  const title = now.agreed
    ? t('fill.unknownTitle', { model: modelText(now) })
    : t('fill.firstTitle', { service: name });
  return (
    <AnchoredPopover
      anchor={anchor}
      side="bottom"
      align="start"
      sideOffset={6}
      label={title}
      className="fill-pop"
      initialFocus=".ui-btn--primary"
      onClose={onClose}
    >
      <div className="fill-pop__head">
        <b>{title}</b>
      </div>
      <div className="fill-pop__body">
        <dl className="fill-facts">
          {sends !== '' && (
            <>
              <dt>{t('fill.firstSends')}</dt>
              <dd>{sends}</dd>
            </>
          )}
          <dt>{t('fill.firstTo')}</dt>
          <dd>{receiver(now.provider)}</dd>
          <dt>{t('fill.firstCost')}</dt>
          <dd className={cost === null && !loading ? 'num fill-warn' : 'num'}>
            <CostText loading={loading} cost={cost} calls={calls} />
          </dd>
        </dl>
        {blind && (
          <p className="fill-warn" role="alert">
            {t('fill.noVision', { model: modelText(now) })}
          </p>
        )}
        {!now.agreed && <p className="fill-legal">{noticeText(now.provider.notice)}</p>}
        <p className="fill-sub">
          {now.agreed ? t('fill.unknownNote') : t('fill.firstNote', { service: name })}
        </p>
      </div>
      <div className="fill-pop__foot">
        <ModelButton service={now} task={task} />
        <span className="fill-pop__acts">
          <button type="button" className="ui-btn ui-btn--ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--primary"
            disabled={loading || blind}
            onClick={() => {
              if (cost === null) acknowledgeCost(key);
              onGo(now);
            }}
          >
            {t(now.agreed ? 'fill.goOn' : 'fill.agreeAnd', { action: label })}
          </button>
        </span>
      </div>
    </AnchoredPopover>
  );
}

export function CostText({
  loading,
  cost,
  calls,
}: {
  loading: boolean;
  cost: number | null;
  calls: number;
}) {
  if (loading) return <>{t('fill.costing')}</>;
  if (cost === null) return <>{t('fill.costUnknown')}</>;
  if (calls === 0 && cost === 0) return <>{t('fill.costFree')}</>;
  return <>{t('fill.cost', { cost: `US${formatUsd(cost)}` })}</>;
}

interface Costing {
  key: string;
  list: (ExtractEstimateResponse | null)[];
  /** Nothing to write from, as it was before the person chose how to go on. */
  missing: ExtractEstimateResponse | null;
}

/** AI 補齊: what will be filled, from what, sent to whom, for how much. */
function PlanPopover({
  host,
  anchor,
  only,
  service,
  memory,
  rowsOf,
  onClose,
  onGo,
}: {
  host: FillHost;
  anchor: HTMLElement;
  /** One field's button opened it, because there is nothing to write from yet. */
  only: FillRow | null;
  service: FillService | null;
  memory: WorkMemories;
  rowsOf: (platform: Platform) => FillRow[];
  onClose: () => void;
  onGo: (
    asks: FillAsk[],
    service: FillService,
    also: AiProviderStatus | undefined,
    cover: boolean,
  ) => void;
}) {
  const here = rowsOf(host.platform);
  const [all, setAll] = useState(
    () => only === null && !here.some((r) => r.need !== null && !r.stuck),
  );
  const [picks, setPicks] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(only === null ? [] : [[rowKey(only), true]]),
  );
  const [useMemory, setUseMemory] = useState(true);
  const [how, setHow] = useState<'video' | 'title'>('video');
  const [understood, setUnderstood] = useState(false);
  const [costing, setCosting] = useState<Costing | null>(null);
  const [gemini, setGemini] = useState<AiProviderStatus | null>(null);
  const [base, setBase] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const { client, extract, save } = host;
  const saveOnce = useRef(save);
  const giveUp = useRef(() => {
    onClose();
    host.onNotice(t('fill.notSaved'));
  });
  useEffect(() => {
    const alive = { now: true };
    // What was typed goes in first: the estimate and the run read the saved work.
    void saveOnce.current().then(
      (revision) => {
        if (!alive.now) return;
        setBase(revision);
        setSaved(true);
      },
      () => {
        if (alive.now) giveUp.current();
      },
    );
    void client.ai
      .providers()
      .then(({ items }) => {
        if (alive.now) setGemini(items.find((p) => p.provider === 'gemini') ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive.now = false;
    };
  }, [client]);

  const shown = only !== null ? here.filter((r) => rowKey(r) === rowKey(only)) : here;
  const groups = all ? host.platforms.map((p) => ({ p, rows: rowsOf(p) })) : [];
  const listed = all ? groups.flatMap((g) => g.rows) : shown;
  const missing = costing?.missing ?? null;
  const unseen = missing?.no_material?.next === 'analyze_video' ? missing.analysis : null;
  const noKey = gemini !== null && !gemini.key_configured;
  const from: FillFrom =
    missing === null ? null : unseen === null ? 'title' : noKey ? 'title' : how;
  // Without the video looked at, its cover is the person's to choose.
  const hidden = (r: FillRow) => unseen !== null && from === 'title' && r.field === 'cover';
  const chosen = listed.filter((r) => isPicked(r, picks) && !hidden(r));
  const pickOnly = host.creating?.pickCover !== undefined;
  const cover = pickOnly && chosen.some((r) => r.field === 'cover');
  const written = pickOnly ? chosen.filter((r) => r.field !== 'cover') : chosen;
  const planMemoryMode: WritingMemoryMode = useMemory ? 'normal' : 'off';
  const asks = asksFor(written, base, from).map((a) => ({ ...a, memoryMode: planMemoryMode }));

  const key = JSON.stringify([asks, service === null ? null : costKey(service), saved]);
  const latest = useRef({ chosen: written, base, asks, service });
  useEffect(() => {
    latest.current = { chosen: written, base, asks, service };
  });
  useEffect(() => {
    const now = latest.current;
    if (!saved || now.service === null) return;
    const alive = { now: true };
    const { service: to } = now;
    const estimateAll = (list: readonly FillAsk[]) =>
      Promise.all(list.map((a) => extract.estimate(a, to)));
    // Ticking several rows in a row asks once.
    const id = setTimeout(() => {
      void (async () => {
        const plain = await estimateAll(
          asksFor(now.chosen, now.base, null).map((a) => ({
            ...a,
            ...(now.asks[0]?.memoryMode === undefined
              ? {}
              : { memoryMode: now.asks[0].memoryMode }),
          })),
        );
        const gap = plain.find((e) => e?.no_material != null) ?? null;
        const flagged = now.asks.some((a) => a.analyzeVideo === true || a.titleOnly === true);
        const list = gap !== null && flagged ? await estimateAll(now.asks) : plain;
        if (alive.now) setCosting({ key, list, missing: gap });
      })();
    }, 120);
    return () => {
      alive.now = false;
      clearTimeout(id);
    };
  }, [key, saved, extract]);

  const loading = costing === null || costing.key !== key;
  const list = costing?.list ?? [];
  const cost = list.some((e) => e === null || e.total_max_cost_usd === null)
    ? null
    : list.reduce((sum, e) => sum + (e?.total_max_cost_usd ?? 0), 0);
  const calls = list.reduce((sum, e) => sum + (e?.max_calls ?? 1), 0);
  const viaVideo = from === 'video';
  const blind = list.some((e) => e?.model_no_vision === true);
  const nothing = unseen === null && missing?.no_material?.title_only === false;
  const fresh = service !== null && !service.agreed;
  const material = new Map(
    list.flatMap((e) => e?.materials ?? []).map((m) => [m.kind, m] as const),
  );
  const pictures = material.get('images')?.sent ?? 0;
  const warning = list.map((e) => (e === null ? null : budgetWarningText(e.budget))).find(Boolean);
  const set = (r: FillRow, next: boolean) => {
    setPicks((old) => new Map(old).set(rowKey(r), next));
  };
  const rowsFor = (rows: readonly FillRow[]) =>
    rows.map((r) => (
      <PlanRow
        key={rowKey(r)}
        row={r}
        workType={host.workType}
        pictures={pictures}
        checked={isPicked(r, picks) && !hidden(r)}
        stuck={r.stuck || hidden(r)}
        onChange={(next) => {
          set(r, next);
        }}
      />
    ));
  const analysisCost = unseen?.estimate.max_cost_usd ?? null;
  return (
    <AnchoredPopover
      anchor={anchor}
      side="bottom"
      align={only === null ? 'end' : 'start'}
      sideOffset={6}
      label={t('fill.planButtonNone')}
      className="fill-pop fill-pop--plan"
      initialFocus="[data-slot='checkbox']:not([data-disabled])"
      onClose={onClose}
    >
      <div className="fill-pop__head">
        <b>{t('fill.planButtonNone')}</b>
        {only === null && host.creating === undefined && host.platforms.length > 1 && (
          <SegmentedControl
            className="ui-seg ui-seg--sm"
            aria-label={t('fill.planScope')}
            value={all ? 'all' : 'here'}
            onValueChange={(next) => {
              setAll(next === 'all');
            }}
          >
            <SegmentedControlIndicator className="ui-seg__indicator" />
            <SegmentedControlItem value="here" className="ui-seg__item">
              {platformName(host.platform)}
            </SegmentedControlItem>
            <SegmentedControlItem value="all" className="ui-seg__item">
              {t('fill.planAll')}
            </SegmentedControlItem>
          </SegmentedControl>
        )}
      </div>
      <div className="fill-pop__body">
        {all
          ? groups.map(({ p, rows }) => {
              const need = rows.filter((r) => r.need !== null);
              return (
                <section key={p} className="fill-grp" aria-label={platformName(p)}>
                  <h4>
                    <PlatformIcon platform={p} size={14} />
                    {platformName(p)}
                  </h4>
                  {need.length === 0 ? (
                    <p className="fill-sub">{t('fill.planFull')}</p>
                  ) : (
                    rowsFor(need)
                  )}
                </section>
              );
            })
          : rowsFor(shown)}
        {unseen !== null ? (
          <fieldset className="fill-how">
            <legend>{t('fill.unseen')}</legend>
            <RadioGroup
              className="fill-how__list"
              aria-label={t('fill.unseen')}
              value={noKey ? 'title' : how}
              onValueChange={(next) => {
                if (next === 'video' || next === 'title') setHow(next);
              }}
            >
              <Radio value="video" className="fill-radio" disabled={noKey}>
                <span>
                  <b>{t('fill.unseenVideo')}</b>
                  <i>
                    {noKey
                      ? t('fill.unseenVideoOff')
                      : t('fill.unseenVideoNote', {
                          facts: `${timeLabel(unseen.duration_seconds)} · ${formatBytes(unseen.size_bytes)}`,
                        })}
                  </i>
                </span>
              </Radio>
              <Radio
                value="title"
                className="fill-radio"
                disabled={missing?.no_material?.title_only === false}
              >
                <span>
                  <b>{t('fill.unseenTitle')}</b>
                  <i>{t('fill.unseenTitleNote')}</i>
                </span>
              </Radio>
            </RadioGroup>
          </fieldset>
        ) : (
          missing !== null && (
            <p className={nothing ? 'fill-say fill-warn' : 'fill-say'} role="status">
              {t(nothing ? 'fill.noTextAtAll' : 'fill.noText')}
            </p>
          )
        )}
        {service !== null && material.size > 0 && calls > 0 && (
          <p className="fill-from">
            <b>{t('fill.planFrom')}</b>
            <span>
              {t(fresh ? 'fill.planToFirst' : 'fill.planTo', {
                material: materialText([...material.values()]),
                service: receiver(service.provider),
              })}
            </span>
          </p>
        )}
        <MemoryUseRow
          variant="plan"
          items={memory.items}
          failed={memory.failed}
          offline={host.offline}
          checked={useMemory}
          onCheckedChange={setUseMemory}
          scopeLabel={memory.scopeLabel}
        />
        {service !== null && fresh && (
          <p className="fill-legal">{noticeText(service.provider.notice)}</p>
        )}
        {viaVideo &&
          gemini !== null &&
          !gemini.ready &&
          service?.provider.provider !== 'gemini' && (
            <p className="fill-legal">{noticeText(gemini.notice)}</p>
          )}
        {blind && service !== null && (
          <p className="fill-warn" role="alert">
            {t('fill.noVision', { model: modelText(service) })}
          </p>
        )}
        {warning != null && <p className="fill-warn">{warning}</p>}
      </div>
      {viaVideo && (
        <label className="fill-ack">
          <Check
            checked={understood}
            label={
              analysisCost === null
                ? t('fill.acknowledgeUnknown')
                : t('fill.acknowledge', { cost: `US${formatUsd(analysisCost)}` })
            }
            onChange={setUnderstood}
          />
          <span>
            {analysisCost === null
              ? t('fill.acknowledgeUnknown')
              : t('fill.acknowledge', { cost: `US${formatUsd(analysisCost)}` })}
          </span>
        </label>
      )}
      <div className="fill-pop__foot">
        <span className="fill-cost" role="status">
          <span className={cost === null && !loading ? 'num fill-warn' : 'num'}>
            {written.length === 0 ? '' : <CostText loading={loading} cost={cost} calls={calls} />}
          </span>
          {service !== null && <ModelButton service={service} />}
        </span>
        <button
          type="button"
          className="ui-btn ui-btn--primary"
          disabled={
            service === null ||
            chosen.length === 0 ||
            loading ||
            blind ||
            nothing ||
            (viaVideo && (!understood || gemini === null))
          }
          onClick={() => {
            if (service === null) return;
            if (cost === null) acknowledgeCost(costKey(service));
            onGo(asks, service, viaVideo && gemini !== null ? gemini : undefined, cover);
          }}
        >
          {t(viaVideo ? 'fill.goUpload' : fresh ? 'fill.goAgree' : 'fill.go', {
            count: chosen.length,
          })}
        </button>
      </div>
    </AnchoredPopover>
  );
}

function Check({
  checked,
  disabled = false,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <Checkbox
      checked={checked}
      disabled={disabled}
      aria-label={label}
      onCheckedChange={(next) => {
        onChange(next === true);
      }}
    >
      <CheckboxIndicator aria-hidden="true">
        <Icon name="check" size={11} />
      </CheckboxIndicator>
    </Checkbox>
  );
}

function planText(r: FillRow, workType: WorkType, pictures: number, stuck: boolean): string {
  const tags = r.field === 'tags';
  if (stuck) return t('fill.planCoverNone');
  if (r.need === null) {
    if (r.mine) return t('fill.planMine');
    return tags ? t('fill.planDoneTags', { count: r.count }) : t('fill.planDone');
  }
  const limit = r.limit ?? 0;
  if (r.need === 'over') {
    if (cutsShared(r)) return t('fill.planShortenShared', { count: r.count, limit });
    if (r.mine)
      return t(tags ? 'fill.planMineOverTags' : 'fill.planMineOver', { count: r.count - limit });
    return t(tags ? 'fill.planShortenTags' : 'fill.planShorten', { count: r.count, limit });
  }
  if (r.mine) return t('fill.planMineEmpty');
  if (r.field === 'cover')
    return t(
      workType === 'video'
        ? 'fill.planCoverVideo'
        : workType === 'image'
          ? 'fill.planCoverImage'
          : 'fill.planCoverBody',
    );
  if (tags) return t('fill.planTags');
  if (r.field === 'title') return t('fill.planWriteTitle');
  const look = pictures > 0 ? t('fill.planLook', { count: pictures }) : '';
  if (r.own !== null) return look + t('fill.planWriteShared');
  return look + t(r.platform === 'wechat_mp' ? 'fill.planWriteLine' : 'fill.planWrite', { limit });
}

function PlanRow({
  row,
  workType,
  pictures,
  checked,
  stuck,
  onChange,
}: {
  row: FillRow;
  workType: WorkType;
  pictures: number;
  checked: boolean;
  stuck: boolean;
  onChange: (next: boolean) => void;
}) {
  const name = fieldName(row.field, row.platform);
  const says = planText(row, workType, pictures, stuck);
  const off = row.need === null || stuck;
  return (
    <label className="fill-row" data-off={off ? '' : undefined} data-row={rowKey(row)}>
      <Check checked={checked} disabled={off} label={`${name}: ${says}`} onChange={onChange} />
      <b>{name}</b>
      <span>
        {row.mine && <Icon name="lock" size={11} />}
        {says}
      </span>
    </label>
  );
}

// ---- Under a field -------------------------------------------------------------------------

const isFor = (row: FillRow) => (f: RunField) =>
  f.platform === row.platform && f.field === row.field;

/** The platform field's result: this run's, else the text an earlier one still offers. */
function offerOf(run: ExtractState, row: FillRow): RunField | null {
  return run.fields.find(isFor(row)) ?? run.offers.find(isFor(row)) ?? null;
}

/** The run's word on one field, whichever kind it is. */
export function runOf(fill: Fill, row: FillRow) {
  const { run } = fill;
  return row.own === null
    ? offerOf(run, row)
    : (run.own[row.own] ?? run.ownOffers[row.own] ?? null);
}

/** Being written now: the field's edge says so. */
export function isWriting(fill: Fill | null, field: PublishField): boolean {
  const row = fill?.rowOf(field) ?? null;
  return (
    fill !== null &&
    row !== null &&
    fill.running &&
    !fill.run.analysing &&
    runOf(fill, row)?.status === 'running'
  );
}

/** What AI would do for a field now, in its button's words. */
export function mainLabel(row: FillRow, workType: WorkType): string {
  const { field, need } = row;
  const video = workType === 'video';
  if (need === 'over' && row.limit !== null)
    return t(field === 'tags' ? 'fill.shortenTags' : 'fill.shortenChars', { count: row.limit });
  if (field === 'cover')
    return t(
      need === 'empty'
        ? video
          ? 'fill.pickFrame'
          : 'fill.pickCover'
        : video
          ? 'fill.nextFrame'
          : 'fill.nextCover',
    );
  if (need === 'empty') return t('fill.fillField');
  return field === 'tags'
    ? t('fill.moreTags')
    : t('fill.improve', { field: fieldName(field, row.platform) });
}

/** Where AI is with a field while it runs: waiting its turn (`queued`), or what it is doing. */
export function fieldLive(fill: Fill, row: FillRow): string | null {
  const r = runOf(fill, row);
  if (!fill.running || r === null) return null;
  if (r.status === 'pending' || (r.status === 'running' && fill.run.analysing)) return 'queued';
  if (r.status !== 'running') return null;
  return t(
    row.field === 'cover'
      ? 'fill.picking'
      : row.need === 'over'
        ? 'fill.shortening'
        : 'fill.writing',
  );
}

/** Refused for what they lost: their lines, whole paragraphs, or pictures and links. */
const REFUSED = new Set(['layout_lost', 'content_lost', 'references_changed']);

/** It lost something of the text: not written, to be tried again and not taken as it is. */
export function refusedAsIs(fill: Fill, row: FillRow): boolean {
  const r = runOf(fill, row);
  return r?.status === 'failed' && REFUSED.has(r.error_code ?? '');
}

/** Why this field alone was not written; a stop of the whole run is said above the fields. */
export function fieldFailed(fill: Fill, row: FillRow): string | null {
  const r = runOf(fill, row);
  if (!fill.running && refusedAsIs(fill, row))
    return r !== null && 'references' in r && r.references !== undefined
      ? t('fill.refsChanged', { changes: referenceText(r.references) })
      : t(r?.error_code === 'content_lost' ? 'fill.contentLost' : 'fill.layoutLost');
  return !fill.running &&
    r?.status === 'failed' &&
    r.error_code !== 'over_limit' &&
    !HALTS.has(r.error_code ?? '') &&
    fill.run.failure === null
    ? t('fill.fieldFailed', { reason: codeWords(r.error_code) })
    : null;
}

/** The music's credits did not go into this description: the person adds them. */
export function creditsLeft(fill: Fill, row: FillRow): boolean {
  const r = runOf(fill, row);
  return r?.status === 'written' && 'credits' in r && r.credits === 'left_out';
}

/** A run of that field alone goes on as it was asked; else the field is asked for again. */
export function retryField(fill: Fill, row: FillRow, again: () => void): void {
  if (fill.run.fields.length === 1 && row.own === null) fill.resume();
  else again();
}

/**
 * The left of the line under a field: what AI would do for it now, the other ways behind the
 * small arrow, then the field's mark; or where AI is with it.
 */
export function FieldAi({
  fill,
  field,
  workType,
  mark,
  next,
  onTell,
}: {
  fill: Fill;
  field: PublishField;
  workType: WorkType;
  /** AI 填入 · 撤銷, 已手改… */
  mark: ReactNode;
  /** 換一格／換一張: the next picture of the work, without AI; absent when there is only one. */
  next?: () => void;
  /** 告訴 AI 怎麼改…: the conversation about this field. */
  onTell?: () => void;
}) {
  const main = useRef<HTMLButtonElement>(null);
  const [menuUseMemory, setMenuUseMemory] = useState(true);
  const row = fill.rowOf(field);
  if (row === null) return null;
  const name = fieldName(field, row.platform);
  const r = runOf(fill, row);
  const { off, busy } = fill;
  const live = fieldLive(fill, row);
  if (live === 'queued') return <span className="fill-mark">{t('fill.queued')}</span>;
  if (live !== null)
    return (
      <span className="fill-live">
        <span className="spin fill-spin" aria-hidden="true" />
        {live}
      </span>
    );
  const go = (
    how: FieldHow,
    label: string,
    options?: { memoryMode?: WritingMemoryMode; targetChars?: number },
  ) => {
    if (main.current !== null) fill.press(row, how, main.current, label, undefined, options);
  };
  const failed = fieldFailed(fill, row);
  if (failed !== null)
    return (
      <>
        <span className="fill-bad" role="alert">
          <Icon name="alert" size={13} />
          {failed}
        </span>
        {cutsShared(row) && fill.creating && (
          <span className="fill-mark fill-mark--do">{t('fill.sharedOver')}</span>
        )}
        <button
          ref={main}
          type="button"
          className="ui-btn ui-btn--ai ui-btn--sm"
          disabled={off || busy}
          onClick={() => {
            retryField(fill, row, () => {
              go('main', t('common.retry'));
            });
          }}
        >
          <Icon name="retry" size={13} />
          {t(refusedAsIs(fill, row) ? 'fill.tryAgain' : 'common.retry')}
        </button>
      </>
    );
  const over = row.need === 'over' && row.limit !== null;
  const memLimit =
    field === 'cover'
      ? null
      : memoryLimitFor(fill.memory.rules, field, fill.creating ? null : row.platform);
  const mergedLimit =
    over && row.limit !== null && memLimit !== null ? Math.min(memLimit, row.limit) : null;
  const loud = row.need !== null;
  const label =
    mergedLimit !== null && field !== 'tags'
      ? m('unmetShorten', { limit: mergedLimit })
      : mainLabel(row, workType);
  const kind = loud ? 'ui-btn--ai' : 'ui-btn--ghost fill-quiet';
  const swap = field === 'cover' && row.need === null;
  const menu = (field === 'title' || field === 'summary') && row.need !== 'empty';
  const hasMemoryMenu = field !== 'cover' && !fill.offline && fill.memory.items.length > 0;
  const showSplit = menu || hasMemoryMenu;
  const hasMemLengthNotice =
    field !== 'cover' &&
    fill.run.memoryMode !== 'off' &&
    fill.run.memoryUnmet.some((u) => u.limit !== undefined && unmetMatchesField(u.content, field));
  return (
    <>
      {!(swap && next === undefined) && !row.stuck && (
        <span className="fill-pair">
          <button
            ref={main}
            type="button"
            className={`ui-btn ui-btn--sm ${kind}`}
            disabled={swap ? false : off || busy}
            onClick={() => {
              if (swap) next?.();
              else
                go(
                  'main',
                  row.need === 'empty' && field !== 'cover' ? t('fill.fillVerb') : label,
                  mergedLimit === null ? undefined : { targetChars: mergedLimit },
                );
            }}
          >
            <Icon name={swap ? 'retry' : 'spark'} size={13} />
            <span className="ui-btn__label">{label}</span>
          </button>
          {showSplit && (
            <Menu
              onOpenChange={(open) => {
                if (open) setMenuUseMemory(true);
              }}
            >
              <MenuTrigger
                className={`ui-btn ui-btn--sm ui-btn--icon fill-split ${kind}`}
                aria-label={t('fill.otherActions', { field: name })}
                disabled={off || busy}
              >
                <Icon name="chevronDown" size={12} />
              </MenuTrigger>
              <MenuContent
                className="pop ui-menu"
                aria-label={t('fill.otherActions', { field: name })}
                side="bottom"
                align="start"
                sideOffset={4}
              >
                {menu ? (
                  (
                    [
                      ...(over ? [] : [['optimize', 'spark', label] as const]),
                      ['shorter', 'shortenText', t('fill.shorter')] as const,
                      ['another', 'retry', t('fill.another')] as const,
                    ] as const
                  ).map(([how, icon, text]) => (
                    <MenuItem
                      key={how}
                      value={how}
                      label={text}
                      className="pop__item ui-menu__item"
                      onSelect={() => {
                        go(how, text, {
                          memoryMode: menuUseMemory ? 'normal' : 'off',
                          ...(how === 'shorter' && mergedLimit !== null
                            ? { targetChars: mergedLimit }
                            : {}),
                        });
                      }}
                    >
                      <Icon name={icon} size={15} />
                      {text}
                    </MenuItem>
                  ))
                ) : (
                  <MenuItem
                    value="main"
                    label={label}
                    className="pop__item ui-menu__item"
                    onSelect={() => {
                      go('main', row.need === 'empty' ? t('fill.fillVerb') : label, {
                        memoryMode: menuUseMemory ? 'normal' : 'off',
                        ...(mergedLimit === null ? {} : { targetChars: mergedLimit }),
                      });
                    }}
                  >
                    <Icon name="spark" size={15} />
                    {label}
                  </MenuItem>
                )}
                {menu && onTell !== undefined && (
                  <MenuItem
                    value="tell"
                    label={t('fill.tellAi')}
                    className="pop__item ui-menu__item"
                    onSelect={onTell}
                  >
                    <Icon name="send" size={15} />
                    {t('fill.tellAi')}
                  </MenuItem>
                )}
                <MemoryMenuCheckbox
                  count={fill.memory.items.length}
                  offline={fill.offline}
                  checked={menuUseMemory}
                  onCheckedChange={setMenuUseMemory}
                  itemClass="pop__item ui-menu__item"
                />
              </MenuContent>
            </Menu>
          )}
        </span>
      )}
      {cutsShared(row) && fill.creating && (
        <span className="fill-mark fill-mark--do">{t('fill.sharedOver')}</span>
      )}
      {mark}
      {creditsLeft(fill, row) && (
        <span className="fill-mark fill-mark--do">{t('fill.creditsLeft')}</span>
      )}
      {r?.status === 'written' && r.over_target === true && !hasMemLengthNotice && (
        <span className="fill-mark">
          {t(
            r.actual !== undefined && r.limit !== undefined && r.actual > r.limit
              ? 'fill.overTarget'
              : 'fill.offTarget',
          )}
        </span>
      )}
    </>
  );
}

/** Unmet memory preferences for one field, rendered right under `.pd-foot2` or `.own-foot--title`. */
export function FieldUnmet({
  fill,
  field,
  value,
}: {
  fill: Fill;
  field: PublishField;
  value: string | readonly string[] | number;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const row = fill.rowOf(field);
  if (field === 'cover' || row === null || fill.running) return null;
  const over = row.need === 'over' && row.limit !== null;
  const items = fill.unmetFor(field, value).filter((u) => !(over && u.limit !== undefined));
  if (items.length === 0) return null;
  return (
    <div ref={anchor} className="mx-unmet-list">
      {items.map((u) => {
        const target =
          u.limit !== undefined && row.limit !== null ? Math.min(u.limit, row.limit) : u.limit;
        const fixLabel =
          target !== undefined
            ? m(field === 'tags' ? 'unmetTrimTags' : 'unmetShorten', { limit: target })
            : m('unmetFix');
        return (
          <UnmetNotice
            key={u.content}
            unmet={u}
            field={field}
            {...(target === undefined ? {} : { targetLimit: target })}
            disabled={fill.off || fill.busy}
            onFix={() => {
              if (anchor.current === null) return;
              if (target !== undefined) {
                fill.press(row, 'shorter', anchor.current, fixLabel, undefined, {
                  targetChars: target,
                });
              } else {
                fill.press(row, 'optimize', anchor.current, fixLabel);
              }
            }}
            onDismiss={() => {
              fill.dismissUnmet(u.content);
            }}
          />
        );
      })}
    </div>
  );
}

/** Still too long after the rewrites: nothing was written; the shortest try is the person's to take. */
export function FieldOffer({ fill, field }: { fill: Fill; field: PublishField }) {
  const row = fill.rowOf(field);
  const r = row === null ? null : runOf(fill, row);
  if (
    row === null ||
    r === null ||
    fill.running ||
    r.status !== 'failed' ||
    r.error_code !== 'over_limit' ||
    r.candidate === undefined
  )
    return null;
  const { candidate } = r;
  const tags = field === 'tags';
  const actual = r.actual ?? (tags ? candidate.split('\n').length : charCount(candidate));
  const over = Math.max(0, actual - (row.limit ?? r.limit ?? actual));
  return (
    <div className="fill-offer" role="status">
      <div>
        <b>{t(tags ? 'fill.offerTags' : 'fill.offerTitle', { count: actual })}</b>
        <span>
          {t(tags ? 'fill.offerBodyTags' : 'fill.offerBody', {
            field: fieldName(field, row.platform),
            over,
          })}
        </span>
        <p>{tags ? candidate.split('\n').join(sep()) : candidate}</p>
      </div>
      <button
        type="button"
        className="btn btn--small"
        disabled={fill.busy || fill.offline}
        onClick={() => {
          fill.useOffer(row, candidate);
        }}
      >
        {t(tags ? 'fill.useOfferTags' : 'fill.useOffer')}
      </button>
      <button
        type="button"
        className="btn btn--small"
        disabled={fill.busy || fill.off}
        onClick={(e) => {
          fill.press(row, 'main', e.currentTarget, t('fill.tryAgain'));
        }}
      >
        <Icon name="retry" size={12} />
        {t('fill.tryAgain')}
      </button>
    </div>
  );
}

// ---- Above the fields ----------------------------------------------------------------------

interface Item {
  /** One of the work's own fields; its description is 小紅書's in 適配. */
  own: WorkTextField | null;
  platform: Platform;
  field: PublishField;
  status: string;
  error_code: string | null;
  reason: string | null;
}

/** Everything the run is about: the work's own fields, then the platforms'. */
function itemsOf(run: ExtractState): Item[] {
  return [
    ...(['title', 'description'] as const).flatMap((own): Item[] => {
      const r = run.own[own];
      if (r === undefined) return [];
      const { status, error_code, reason } = r;
      const field = own === 'title' ? 'title' : 'summary';
      return [{ own, platform: 'xiaohongshu', field, status, error_code, reason }];
    }),
    ...run.fields.map((f) => ({ ...f, own: null })),
  ];
}

/** Is a platform being filled (its tab says 填寫中)? */
export function isFilling(run: ExtractState | undefined, platform: Platform): boolean {
  return (
    run?.phase === 'running' &&
    itemsOf(run).some(
      (f) =>
        f.own !== 'title' &&
        f.platform === platform &&
        (f.status === 'pending' || f.status === 'running'),
    )
  );
}

/** How far a fill of the platforms is, in a few words; null when none of theirs is under way. */
export function fillProgress(run: ExtractState): string | null {
  if (run.phase !== 'running' || run.fields.length === 0) return null;
  const items = itemsOf(run);
  const at = items.findIndex((i) => i.status === 'running' || i.status === 'pending');
  const one = items[Math.max(0, at)];
  if (one === undefined) return null;
  const over = items.filter((i) => i.status !== 'pending' && i.status !== 'running').length;
  return t('create.modeFilling', {
    platform: one.own === null ? platformName(one.platform) : t('fill.ownWork'),
    at: Math.min(over + 1, items.length),
    total: items.length,
  });
}

/** Where the run is, or what it came to; null when there is nothing to say of it. */
export function fillLine(
  fill: Fill,
  marksOf: (platform: Platform) => VariantFieldMarks,
): { text: string; running: boolean; undo: boolean; ok: boolean } | null {
  const { run, platform } = fill;
  const items = itemsOf(run);
  if (items.length === 0 || run.phase === 'idle') return null;
  // The work's own fields are 創作's; in 適配 its description is 小紅書's, and its title is named.
  type Group = Platform | 'work';
  const groupOf = (i: Item): Group =>
    i.own === 'title' || (i.own !== null && fill.creating) ? 'work' : i.platform;
  const here: Group = fill.creating ? 'work' : platform;
  const groupName = (g: Group) => (g === 'work' ? t('fill.ownWork') : platformName(g));
  const prefix = (g: Group) => (g === here ? '' : t('fill.onPlatform', { platform: groupName(g) }));
  const groups = [...new Set(items.map(groupOf))];
  const named = (list: readonly Item[]) =>
    list.map((i) => prefix(groupOf(i)) + fieldName(i.field, i.platform)).join(sep());
  if (run.phase === 'running') {
    const total = items.length;
    if (run.analysing) return { text: t('fill.lineVideo'), running: true, undo: false, ok: false };
    const writing = items.filter((i) => i.status === 'running');
    const one = writing[0];
    if (one === undefined)
      return { text: t('fill.lineWaiting', { total }), running: true, undo: false, ok: false };
    const same = writing.filter((i) => groupOf(i) === groupOf(one));
    return {
      text: t('fill.lineWriting', {
        platform: prefix(groupOf(one)),
        fields: same.map((i) => fieldName(i.field, i.platform)).join(sep()),
        done: items.filter((i) => i.status !== 'pending' && i.status !== 'running').length,
        total,
      }),
      running: true,
      undo: false,
      ok: false,
    };
  }
  // A field taken back, or changed by hand since, is no longer the AI's.
  const written = items.filter(
    (i) => i.status === 'written' && (i.own !== null || marksOf(i.platform)[i.field] === 'ai'),
  );
  const failed = items.filter(
    (i) => i.status === 'failed' && i.error_code !== 'over_limit' && !HALTS.has(i.error_code ?? ''),
  );
  const kept = items.filter((i) => i.status === 'skipped' && i.error_code !== 'source_changed');
  const same = items.filter((i) => i.status === 'unchanged' && i.reason === 'same');
  const count = written.length;
  const list = groups
    .map((p) => ({ p, n: written.filter((i) => groupOf(i) === p).length }))
    .filter((x) => x.n > 0);
  const text = [
    run.phase === 'cancelled' ? t('fill.lineStopped') : '',
    count === 0
      ? ''
      : list.length === 1 && list[0]?.p === here
        ? t('fill.lineDone', { count })
        : t('fill.lineDoneOn', {
            list: list
              .map((x) => t('fill.lineDoneItem', { platform: groupName(x.p), count: x.n }))
              .join(sep()),
          }),
    failed.length === 0 ? '' : t('fill.lineFailed', { fields: named(failed) }),
    kept.length === 0 ? '' : t('fill.lineKept', { fields: named(kept) }),
    same.length === 0 ? '' : t('fill.lineSame', { fields: named(same) }),
  ].join('');
  return text === ''
    ? null
    : { text, running: false, undo: count > 0, ok: count > 0 && run.phase === 'done' };
}

function Banner({
  icon,
  tone,
  title,
  body,
  children,
}: {
  icon: 'info' | 'offline' | 'alert';
  tone: 'info' | 'warn';
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div className={`pd-note pd-note--${tone} fill-banner`} role="status">
      <Icon name={icon} size={14} />
      <span>
        <b>{title}</b> {body}
      </span>
      {children}
    </div>
  );
}

/** Why AI is off, or why a run stopped short, with the one thing to do about it. */
export function FillBanners({ fill }: { fill: Fill }) {
  const { library } = useAiLibrary();
  const { run } = fill;
  if (fill.offline)
    return (
      <Banner icon="offline" tone="info" title={t('fill.offline')} body={t('fill.offlineBody')} />
    );
  if (run.block !== null)
    return (
      <Banner
        icon="info"
        tone="info"
        title={run.block === 'key' ? t('fill.noKey') : AI_BLOCK_LABEL[run.block]}
        body={t('fill.noKeyBody')}
      >
        <button type="button" className="btn btn--small" onClick={fill.openSettings}>
          {t('fill.goSettings')}
        </button>
      </Banner>
    );
  if (run.phase === 'running' || run.phase === 'idle' || run.phase === 'cancelled') return null;
  const items = itemsOf(run);
  const left = items.filter((i) => isUnfinished(i) && i.error_code !== 'over_limit');
  const done = items.filter((i) => i.status === 'written').length;
  const changed = items.filter((i) => i.error_code === 'source_changed');
  if (changed.length > 0)
    return (
      <Banner
        icon="info"
        tone="warn"
        title={t('fill.changed')}
        body={t('fill.changedBody', { count: changed.length })}
      >
        <button type="button" className="btn btn--small" disabled={fill.busy} onClick={fill.resume}>
          {t('fill.changedGo')}
        </button>
      </Banner>
    );
  // Going on would upload again: that is agreed to each time, in the window.
  if (run.failure?.analysis === true)
    return (
      <Banner
        icon="alert"
        tone="warn"
        title={t('fill.videoFailed')}
        body={t('fill.videoFailedBody', {
          reason:
            run.failure.code !== null && run.failure.code in FAILURE_LABEL
              ? codeWords(run.failure.code)
              : run.failure.message,
        })}
      >
        <button type="button" className="btn btn--small" disabled={fill.busy} onClick={fill.open}>
          {t('common.retry')}
        </button>
      </Banner>
    );
  const halted =
    items.find((i) => HALTS.has(i.error_code ?? ''))?.error_code ?? run.failure?.code ?? null;
  if (run.failure === null && halted === null) return null;
  const stopped = halted !== null && HALTS.has(halted);
  const service = run.provider?.name ?? '';
  return (
    <Banner
      icon="alert"
      tone="warn"
      title={
        stopped
          ? t(halted === 'quota' ? 'fill.quota' : 'fill.rateLimited', { service })
          : t('fill.runFailed')
      }
      body={[
        stopped
          ? ''
          : run.failure?.code != null && run.failure.code in FAILURE_LABEL
            ? codeWords(run.failure.code)
            : (run.failure?.message ?? ''),
        left.length === 0
          ? ''
          : done === 0
            ? t('fill.haltedLeft', { left: left.length })
            : t('fill.haltedBody', { done, left: left.length }),
      ]
        .filter((x) => x !== '')
        .join(sep() === ', ' ? '. ' : '。')}
    >
      {stopped && library !== null && run.service !== null && <ModelButton service={run.service} />}
      <button type="button" className="btn btn--small" disabled={fill.busy} onClick={fill.resume}>
        {t('fill.resume')}
      </button>
    </Banner>
  );
}
