import type {
  BotBriefRuleId,
  BotBriefRuleState,
  BotBriefSettings,
  BotCardOf,
  BotSchedule,
  BotTask,
} from '@qiu-creator/contracts';
import { getLocale, t, type Locale } from '../i18n/index.ts';
import { br } from '../i18n/botReply.ts';
import { whenClock } from './whenClock.ts';

export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export const SCHEDULE_MODEL_OPTIONS = [
  'gemini-3.8-flash',
  'gemini-3.8-pro',
  'gpt-5.5',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
] as const;

const WALL_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/u;

export function isBriefRuleId(rule: string): rule is BotBriefRuleId {
  return rule === 'ready_to_publish' || rule === 'missing_details' || rule === 'quiet_projects';
}

export function briefRuleTitle(rule: string): string {
  switch (rule) {
    case 'ready_to_publish':
      return t('botReply.briefRuleReady');
    case 'missing_details':
      return t('botReply.briefRuleMissing');
    case 'quiet_projects':
      return t('botReply.briefRuleQuiet');
    default:
      return rule;
  }
}

export function briefRuleHint(rule: BotBriefRuleId): string {
  switch (rule) {
    case 'ready_to_publish':
      return t('botReply.briefRuleReadyHint');
    case 'missing_details':
      return t('botReply.briefRuleMissingHint');
    case 'quiet_projects':
      return t('botReply.briefRuleQuietHint');
  }
}

export function briefRuleSubtitle(rule: BotBriefRuleState): string {
  if (!rule.enabled) {
    return t('botReply.briefStopped', {
      where:
        rule.stopped_from === 'chat'
          ? t('botReply.briefStoppedChat')
          : t('botReply.briefStoppedSettings'),
    });
  }
  return briefRuleHint(rule.id);
}

export function briefSettingsSummary(
  brief: BotBriefSettings | null,
  scheduleCount: number | null,
): string | undefined {
  if (brief === null && scheduleCount === null) return undefined;
  const parts: string[] = [];
  if (brief !== null) {
    parts.push(brief.enabled ? br('briefSummaryOn') : br('briefSummaryOff'));
  }
  if (scheduleCount !== null && scheduleCount > 0) {
    parts.push(br('schedulesCount', { n: scheduleCount }));
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

export function weekdayLabel(day: number): string {
  switch (day) {
    case 0:
      return t('botReply.weekday0');
    case 1:
      return t('botReply.weekday1');
    case 2:
      return t('botReply.weekday2');
    case 3:
      return t('botReply.weekday3');
    case 4:
      return t('botReply.weekday4');
    case 5:
      return t('botReply.weekday5');
    default:
      return t('botReply.weekday6');
  }
}

export function formatScheduleWhen(days: readonly number[], time: string): string {
  const ordered = WEEKDAY_ORDER.filter((d) => days.includes(d));
  if (ordered.length === 7) return t('botReply.scheduleEveryDay', { time });
  const joined = ordered.map((d) => weekdayLabel(d)).join(br('listSeparator'));
  return t('botReply.scheduleEveryWeek', { days: joined, time });
}

/** Mirrors `AI_PRICE_TABLE` in `@qiu-creator/contracts` so Node unit tests stay type-only. */
const MODEL_PRICE_PER_MTOK: Readonly<Record<string, { input: number; output: number }>> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-fable-5-2': { input: 8, output: 40 },
  'gpt-5.5': { input: 5, output: 30 },
  'gpt-5.4': { input: 2.5, output: 15 },
  'gpt-5.4-mini': { input: 0.75, output: 4.5 },
  'gpt-5-mini': { input: 0.25, output: 2 },
  'gemini-3.8-flash': { input: 0.75, output: 3.75 },
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
  'gemini-4-hydrogen': { input: 1.5, output: 7.5 },
};

export function estimateScheduleUsd(model: string): number {
  const price = MODEL_PRICE_PER_MTOK[model];
  if (price === undefined) return 0.02;
  const raw = (12_000 * price.input + 2_000 * price.output) / 1_000_000;
  return Math.max(0.01, Number((Math.ceil(raw * 100) / 100).toFixed(2)));
}

/** Hermes-safe USD formatting without unguarded `new Intl.NumberFormat`. */
export function formatScheduleUsd(usd: number): string {
  const digits = usd > 0 && usd < 0.01 ? 4 : 2;
  return '$' + usd.toFixed(digits);
}

export function isValidWallTime(value: string): boolean {
  return WALL_TIME_RE.test(value.trim());
}

/** Toggles one weekday while keeping at least one day selected, ordered Mon..Sun. */
export function toggleWeekday(days: readonly number[], day: number): number[] {
  const active = days.includes(day);
  const next = active ? days.filter((d) => d !== day) : [...days, day];
  if (next.length === 0) return WEEKDAY_ORDER.filter((d) => days.includes(d));
  return WEEKDAY_ORDER.filter((d) => next.includes(d));
}

export function scheduleModelOptions(currentModel: string): readonly string[] {
  return SCHEDULE_MODEL_OPTIONS.includes(currentModel as (typeof SCHEDULE_MODEL_OPTIONS)[number])
    ? SCHEDULE_MODEL_OPTIONS
    : [currentModel, ...SCHEDULE_MODEL_OPTIONS];
}

export function scheduleSubtitle(
  item: Pick<BotSchedule, 'days' | 'time' | 'paused' | 'next_run_at'>,
  locale: Locale = getLocale(),
  now?: Date,
): string {
  const when = formatScheduleWhen(item.days, item.time);
  if (item.paused) {
    return `${t('botReply.schedulePaused')} · ${when}`;
  }
  if (item.next_run_at !== null) {
    const nextText = whenClock(item.next_run_at, locale, now);
    if (nextText !== '') {
      return `${when} · ${br('scheduleNext', { x: nextText })}`;
    }
  }
  return when;
}

export function scheduleCostLine(item: Pick<BotSchedule, 'model' | 'max_cost_usd'>): string {
  return `${item.model} · ${t('botReply.schedulePerRun', { amount: formatScheduleUsd(item.max_cost_usd) })}`;
}

export function applyBriefMasterOptimistic(
  brief: BotBriefSettings,
  enabled: boolean,
): BotBriefSettings {
  return { ...brief, enabled };
}

export function applyBriefRuleOptimistic(
  brief: BotBriefSettings,
  ruleId: BotBriefRuleId,
  enabled: boolean,
  nowIso: string = new Date().toISOString(),
): BotBriefSettings {
  return {
    ...brief,
    rules: brief.rules.map((r) =>
      r.id === ruleId
        ? {
            ...r,
            enabled,
            stopped_at: enabled ? null : nowIso,
            stopped_from: enabled ? null : 'settings',
          }
        : r,
    ),
  };
}

export interface ScheduleConfirmRow {
  label: string;
  value: string;
  strikePrefix?: string;
}

/** Builds the 4 required rows for a `scheduled_work` confirmation card (QC-288 §7). */
export function buildScheduleConfirmRows(
  card: BotCardOf<'confirmation'>,
  locale: Locale = getLocale(),
  now?: Date,
): ScheduleConfirmRow[] {
  const schedule = card.schedule;
  if (schedule === undefined) return [];
  const nextText = card.next_run_at !== null ? whenClock(card.next_run_at, locale, now) : '';
  const whenValue = [
    card.when ?? formatScheduleWhen(schedule.days, schedule.time),
    nextText !== '' ? br('scheduleNext', { x: nextText }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const previousWhen =
    typeof schedule.previous_when === 'string' && schedule.previous_when !== ''
      ? schedule.previous_when
      : undefined;
  return [
    {
      label: br('confirmWhen'),
      value: whenValue,
      ...(previousWhen === undefined ? {} : { strikePrefix: previousWhen }),
    },
    {
      label: t('botReply.scheduleSent'),
      value: schedule.data_scope,
    },
    {
      label: t('botReply.scheduleModel'),
      value: schedule.model,
    },
    {
      label: br('confirmCost'),
      value:
        card.cost_max_usd === null
          ? br('free')
          : t('botReply.schedulePerRun', { amount: formatScheduleUsd(card.cost_max_usd) }),
    },
  ];
}

/** Returns the schedule id for a missed scheduled-work notice so `[現在做]` can trigger it. */
export function missedScheduleIdOf(
  task: Pick<BotTask, 'origin' | 'schedule_id' | 'status'>,
): string | undefined {
  return task.status === 'failed' &&
    task.origin === 'proactive_reminder' &&
    task.schedule_id !== undefined
    ? task.schedule_id
    : undefined;
}
