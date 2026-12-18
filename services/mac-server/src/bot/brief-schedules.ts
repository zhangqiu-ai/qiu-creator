import { randomUUID } from 'node:crypto';
import {
  AI_PRICE_TABLE,
  BotBriefSettingsSchema,
  BotScheduleSchema,
  costUsd,
  type AiProvider,
  type BotBriefRuleId,
  type BotBriefRuleState,
  type BotBriefSettings,
  type BotCardOf,
  type BotSchedule,
  type BotWork,
  type PatchBotBriefRequest,
  type PatchBotScheduleRequest,
} from '@qiu-creator/contracts';
import type { AiService } from '../ai/ai-service.js';
import type { Db } from '../db/database.js';
import { notFound, ServiceError } from '../errors.js';
import type { ChangeFeed } from '../events/change-feed.js';
import { fold } from '../memory/retrieval.js';
import type { ProjectService } from '../projects/project-service.js';
import type { VariantService } from '../variants/variant-service.js';
import type { WorkService, DatedWork } from '../works/work-service.js';
import { missingOn, platformsFor } from './agent/platform-text.js';
import type { Lang } from './reminder-tools.js';

const BRIEF_KEY = 'bot.brief.config';
const SCHEDULES_KEY = 'bot.schedules.items';

/** If a scheduled run is overdue by more than this (Mac was off/asleep), skip and notify instead of auto-spending. */
export const MISSED_GRACE_MS = 15 * 60 * 1000;
const QUIET_PROJECT_DAYS = 30;
const DAY_MS = 86_400_000;

const BRIEF_RULE_ORDER: readonly BotBriefRuleId[] = [
  'ready_to_publish',
  'missing_details',
  'quiet_projects',
];

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const;
const WEEKDAY_EN_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_EN_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export function defaultBriefSettings(): BotBriefSettings {
  return {
    enabled: true,
    rules: BRIEF_RULE_ORDER.map((id) => ({
      id,
      enabled: true,
      stopped_at: null,
      stopped_from: null,
    })),
    last_sent_date: null,
  };
}

/** Estimate conservative max cost (USD) for one read-only background scheduled run from AI_PRICE_TABLE. */
export function estimateScheduleMaxCostUsd(model: string): number {
  const price = AI_PRICE_TABLE[model];
  if (price === undefined) return 0.02;
  // Conservative ceiling: up to 12,000 input + 2,000 output tokens across read-only rounds.
  const raw = costUsd(price, 12_000, 2_000);
  const rounded = Math.ceil(raw * 100) / 100;
  return Math.max(0.01, Number(rounded.toFixed(2)));
}

/** Local calendar date `YYYY-MM-DD` in `timezone`. */
export function localDateKey(epochMs: number, timezone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(epochMs)
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function localParts(
  epochMs: number,
  timezone: string,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
} {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    })
      .formatToParts(epochMs)
      .map(({ type, value }) => [type, value]),
  );
  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: wdMap[parts.weekday ?? 'Sun'] ?? 0,
  };
}

/** Convert a local wall time in `timezone` to UTC epoch ms. */
function wallToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const p = localParts(guess, timezone);
  const actualAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0);
  const diff = guess - actualAsUtc;
  return guess + diff;
}

/** Compute the next ISO UTC timestamp after `afterMs` matching `days` (0..6) and `HH:mm` in `timezone`. */
export function computeNextRunAt(
  days: readonly number[],
  time: string,
  timezone: string,
  afterMs: number,
): string | null {
  const match = /^(\d{2}):(\d{2})$/u.exec(time);
  if (!match || days.length === 0) return null;
  const targetHour = Number(match[1]);
  const targetMinute = Number(match[2]);
  if (targetHour > 23 || targetMinute > 59) return null;
  const allowed = new Set(days);
  const start = localParts(afterMs, timezone);
  for (let offset = 0; offset <= 8; offset++) {
    const probe = Date.UTC(start.year, start.month - 1, start.day + offset, 12, 0, 0, 0);
    const p = localParts(probe, timezone);
    if (!allowed.has(p.weekday)) continue;
    const candidate = wallToUtcMs(p.year, p.month, p.day, targetHour, targetMinute, timezone);
    if (candidate > afterMs) return new Date(candidate).toISOString();
  }
  return null;
}

/** Format schedule timing in the author's language (matches prototype `jobs.js`). */
export function formatScheduleWhen(days: readonly number[], time: string, lang: Lang): string {
  const ordered = WEEKDAY_ORDER.filter((d) => days.includes(d));
  if (ordered.length === 7) {
    return `${lang === 'en' ? 'Every day' : '每天'} ${time}`;
  }
  if (lang === 'en') {
    if (ordered.length === 1) return `Every ${WEEKDAY_EN_LONG[ordered[0] ?? 1]} ${time}`;
    return `Every ${ordered.map((d) => WEEKDAY_EN_SHORT[d]).join(', ')} ${time}`;
  }
  const prefix = lang === 'zh-Hans' ? '每周' : '每週';
  return `${prefix}${ordered.map((d) => WEEKDAY_ZH[d]).join('、')} ${time}`;
}

export interface DailyBriefResult {
  rule: BotBriefRuleId;
  reply: string;
  card: BotCardOf<'brief'>;
}

export interface BriefScheduleDeps {
  db: Db;
  works: WorkService;
  projects: ProjectService;
  variants: VariantService;
  ai: AiService;
  feed: ChangeFeed;
  now?: () => number;
  timezone?: () => string;
}

export class BriefScheduleService {
  private readonly nowFn: () => number;
  private readonly tzFn: () => string;

  constructor(private readonly deps: BriefScheduleDeps) {
    this.nowFn = deps.now ?? (() => Date.now());
    this.tzFn = deps.timezone ?? (() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  }

  private readJson(key: string): unknown {
    const row = this.deps.db
      .prepare<[string], { value: string }>('SELECT value FROM app_settings WHERE key = ?')
      .get(key);
    if (row === undefined) return null;
    try {
      return JSON.parse(row.value) as unknown;
    } catch {
      return null;
    }
  }

  private writeJson(key: string, value: unknown): void {
    const nowIso = new Date(this.nowFn()).toISOString();
    this.deps.db
      .prepare(
        'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      )
      .run(key, JSON.stringify(value), nowIso);
  }

  // ---- Zero-cost Daily Brief ---------------------------------------------------------

  getBrief(): BotBriefSettings {
    const raw = this.readJson(BRIEF_KEY);
    if (raw === null) return defaultBriefSettings();
    const parsed = BotBriefSettingsSchema.safeParse(raw);
    if (!parsed.success) return defaultBriefSettings();
    // Ensure all 3 canonical rules exist in order.
    const byId = new Map<BotBriefRuleId, BotBriefRuleState>(
      parsed.data.rules.map((r) => [r.id, r]),
    );
    return {
      enabled: parsed.data.enabled,
      last_sent_date: parsed.data.last_sent_date,
      rules: BRIEF_RULE_ORDER.map(
        (id) => byId.get(id) ?? { id, enabled: true, stopped_at: null, stopped_from: null },
      ),
    };
  }

  patchBrief(input: PatchBotBriefRequest): BotBriefSettings {
    const current = this.getBrief();
    const nowIso = new Date(this.nowFn()).toISOString();
    const next: BotBriefSettings = {
      enabled: input.enabled ?? current.enabled,
      last_sent_date: current.last_sent_date,
      rules: current.rules.map((r) => {
        if (input.rule === undefined || r.id !== input.rule) return r;
        const enabled = input.rule_enabled ?? r.enabled;
        return enabled
          ? { id: r.id, enabled: true, stopped_at: null, stopped_from: null }
          : {
              id: r.id,
              enabled: false,
              stopped_at: nowIso,
              stopped_from: input.from ?? 'settings',
            };
      }),
    };
    this.writeJson(BRIEF_KEY, next);
    this.deps.feed.record('system', 'bot', 'bot.changed', { change: 'brief_settings' });
    return next;
  }

  /**
   * Pure SQLite / local rule-based Daily Brief (0 LLM calls, US$0).
   * Returns null when disabled, already sent today, or 0 items match.
   */
  async evaluateDailyBrief(
    lang: Lang = 'zh-Hant',
    markSent = true,
  ): Promise<DailyBriefResult | null> {
    const settings = this.getBrief();
    if (!settings.enabled) return null;
    const nowMs = this.nowFn();
    const today = localDateKey(nowMs, this.tzFn());
    if (settings.last_sent_date === today) return null;

    const ruleEnabled = new Map(settings.rules.map((r) => [r.id, r.enabled]));
    const projects = this.deps.projects.list();
    const projectsById = new Map(projects.map((p) => [p.id, p]));
    const allWorks = this.deps.works.dated({});
    const workProjectIds = (workId: string): string[] =>
      this.deps.db
        .prepare<[string], { project_id: string }>(
          'SELECT project_id FROM work_projects WHERE work_id = ?',
        )
        .all(workId)
        .map((r) => r.project_id);

    const toBotWork = (w: DatedWork, projectOverride?: { id: string; name: string }): BotWork => {
      const pid = workProjectIds(w.id)[0];
      const proj =
        projectOverride ??
        (pid === undefined
          ? null
          : (() => {
              const found = projectsById.get(pid);
              return found === undefined ? null : { id: found.id, name: found.name };
            })());
      return {
        id: w.id,
        title: w.title,
        type: w.type,
        status: w.status,
        cover: null,
        project: proj,
        published_at: w.published_at,
        updated_at: w.updated_at,
      };
    };

    const t = (hant: string, hans: string, en: string): string =>
      lang === 'en' ? en : lang === 'zh-Hans' ? hans : hant;

    const quote = (title: string): string =>
      lang === 'en' ? `“${title}”` : lang === 'zh-Hans' ? `“${title}”` : `「${title}」`;
    const joinNames = (items: readonly BotWork[]): string => {
      const shown = items
        .slice(0, 2)
        .map((w) => quote(w.title || t('未命名', '未命名', 'Untitled')));
      const sep = lang === 'en' ? ' and ' : '和';
      if (items.length <= 2) return shown.join(sep);
      const rest = String(items.length);
      return t(
        `${shown.join('、')} 等 ${rest} 件作品`,
        `${shown.join('、')} 等 ${rest} 件作品`,
        `${shown.join(', ')} and ${String(items.length - 2)} more`,
      );
    };

    let result: DailyBriefResult | null = null;

    // Rule 1: ready_to_publish — status === 'ready' with 0 checklist blockers
    if (ruleEnabled.get('ready_to_publish') === true) {
      const ready: BotWork[] = [];
      for (const w of allWorks) {
        if (w.status !== 'ready') continue;
        const full = this.deps.works.get(w.id);
        const { platforms } = platformsFor(full.type, undefined);
        const variants = await this.deps.variants.list(w.id);
        const hasBlocker = platforms.some((p) => {
          const v = variants.find((x) => x.platform === p);
          return v === undefined || missingOn(v, full.type).length > 0;
        });
        if (!hasBlocker) ready.push(toBotWork(w));
      }
      if (ready.length > 0) {
        result = {
          rule: 'ready_to_publish',
          reply: t(
            `${joinNames(ready)}資料都齊了，可以發布。`,
            `${joinNames(ready)}资料都齐了，可以发布。`,
            `${joinNames(ready)} have everything they need to be published.`,
          ),
          card: {
            kind: 'brief',
            rule: 'ready_to_publish',
            works: ready.slice(0, 10),
            action: 'mark_published',
            can_mute: true,
          },
        };
      }
    }

    // Rule 2: missing_details — status === 'ready' missing title/summary/description/cover
    if (result === null && ruleEnabled.get('missing_details') === true) {
      const missing: BotWork[] = [];
      for (const w of allWorks) {
        if (w.status !== 'ready') continue;
        const full = this.deps.works.get(w.id);
        const { platforms } = platformsFor(full.type, undefined);
        const variants = await this.deps.variants.list(w.id);
        const lacksDetail = platforms.some((p) => {
          const v = variants.find((x) => x.platform === p);
          if (v === undefined) return true;
          const gaps = missingOn(v, full.type);
          return gaps.includes('title') || gaps.includes('summary') || gaps.includes('cover');
        });
        if (lacksDetail) missing.push(toBotWork(w));
      }
      if (missing.length > 0) {
        result = {
          rule: 'missing_details',
          reply: t(
            `${joinNames(missing)}已待發布，但還缺標題、描述或封面。`,
            `${joinNames(missing)}已待发布，但还缺标题、描述或封面。`,
            `${joinNames(missing)} are marked ready, but still missing a title, description or cover.`,
          ),
          card: {
            kind: 'brief',
            rule: 'missing_details',
            works: missing.slice(0, 10),
            action: 'open',
            can_mute: true,
          },
        };
      }
    }

    // Rule 3: quiet_projects — unarchived project with no work updates in >= 30 days
    if (result === null && ruleEnabled.get('quiet_projects') === true) {
      const cutoff = nowMs - QUIET_PROJECT_DAYS * DAY_MS;
      const quietNames: string[] = [];
      const quietWorks: BotWork[] = [];
      for (const p of projects) {
        if (p.archived) continue;
        const ids = new Set(
          this.deps.db
            .prepare<[string], { work_id: string }>(
              'SELECT work_id FROM work_projects WHERE project_id = ?',
            )
            .all(p.id)
            .map((r) => r.work_id),
        );
        const pWorks = allWorks.filter((w) => ids.has(w.id));
        if (pWorks.length === 0) continue;
        const latest = Math.max(...pWorks.map((w) => Date.parse(w.updated_at)));
        if (latest <= cutoff) {
          quietNames.push(p.name);
          const latestWork = pWorks.reduce((a, b) =>
            Date.parse(b.updated_at) > Date.parse(a.updated_at) ? b : a,
          );
          quietWorks.push(toBotWork(latestWork, { id: p.id, name: p.name }));
        }
      }
      if (quietNames.length > 0) {
        const names = quietNames
          .slice(0, 2)
          .map(quote)
          .join(lang === 'en' ? ' and ' : '和');
        result = {
          rule: 'quiet_projects',
          reply: t(
            `${names}已經超過 30 天沒有更新了。`,
            `${names}已经超过 30 天没有更新了。`,
            `${names} have had no updates for over 30 days.`,
          ),
          card: {
            kind: 'brief',
            rule: 'quiet_projects',
            works: quietWorks.slice(0, 10),
            action: 'open',
            can_mute: true,
          },
        };
      }
    }

    if (result !== null && markSent) {
      this.writeJson(BRIEF_KEY, { ...settings, last_sent_date: today });
    }
    return result;
  }

  // ---- Paid Scheduled Work -----------------------------------------------------------

  private readAllSchedules(): BotSchedule[] {
    const raw = this.readJson(SCHEDULES_KEY);
    if (!Array.isArray(raw)) return [];
    const out: BotSchedule[] = [];
    for (const item of raw) {
      const parsed = BotScheduleSchema.safeParse(item);
      if (parsed.success) out.push(parsed.data);
    }
    return out;
  }

  private writeAllSchedules(items: readonly BotSchedule[]): void {
    this.writeJson(SCHEDULES_KEY, items);
    this.deps.feed.record('system', 'bot', 'bot.changed', { change: 'schedules' });
  }

  listSchedules(): BotSchedule[] {
    return this.readAllSchedules().filter((s) => s.deleted_at === null);
  }

  getSchedule(id: string, includeDeleted = false): BotSchedule {
    const found = this.readAllSchedules().find(
      (s) => s.id === id && (includeDeleted || s.deleted_at === null),
    );
    if (found === undefined) throw notFound('Schedule not found');
    return found;
  }

  findSchedule(query: string): BotSchedule | null {
    const needle = fold(query);
    if (needle === '') return null;
    const active = this.listSchedules();
    return (
      active.find((s) => fold(s.name).includes(needle) || fold(s.prompt).includes(needle)) ?? null
    );
  }

  createSchedule(input: {
    name: string;
    prompt: string;
    days: number[];
    time: string;
    timezone: string;
    provider?: AiProvider | undefined;
    model?: string | undefined;
    data_scope: string;
    max_cost_usd?: number | undefined;
  }): BotSchedule {
    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const provider: AiProvider = input.provider ?? this.deps.ai.defaults().rewrite ?? 'gemini';
    const model = input.model ?? this.deps.ai.providerStatus(provider).text_model;
    const days = [...new Set(input.days)].sort((a, b) => a - b);
    if (days.length === 0) throw new ServiceError(400, 'validation_error', 'At least one weekday');
    const maxCost = input.max_cost_usd ?? estimateScheduleMaxCostUsd(model);
    const schedule: BotSchedule = {
      id: randomUUID(),
      name: input.name.trim(),
      prompt: input.prompt.trim(),
      days,
      time: input.time,
      timezone: input.timezone,
      provider,
      model,
      data_scope: input.data_scope.trim(),
      max_cost_usd: maxCost,
      paused: false,
      next_run_at: computeNextRunAt(days, input.time, input.timezone, nowMs),
      last_run_at: null,
      last_status: null,
      deleted_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const all = this.readAllSchedules();
    this.writeAllSchedules([...all, schedule]);
    return schedule;
  }

  patchSchedule(id: string, input: PatchBotScheduleRequest): BotSchedule {
    const all = this.readAllSchedules();
    const idx = all.findIndex((s) => s.id === id && s.deleted_at === null);
    if (idx < 0) throw notFound('Schedule not found');
    const prev = all[idx];
    if (prev === undefined) throw notFound('Schedule not found');
    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const days =
      input.days !== undefined ? [...new Set(input.days)].sort((a, b) => a - b) : prev.days;
    const time = input.time ?? prev.time;
    const timezone = input.timezone ?? prev.timezone;
    const provider = input.provider ?? prev.provider;
    const model = input.model ?? prev.model;
    const paused = input.paused ?? prev.paused;
    const recomputeCost = input.model !== undefined && input.model !== prev.model;
    const recomputeNext =
      input.days !== undefined ||
      input.time !== undefined ||
      input.timezone !== undefined ||
      (prev.paused && !paused);
    const updated: BotSchedule = {
      ...prev,
      name: input.name ?? prev.name,
      days,
      time,
      timezone,
      provider,
      model,
      max_cost_usd: recomputeCost ? estimateScheduleMaxCostUsd(model) : prev.max_cost_usd,
      paused,
      next_run_at: paused
        ? prev.next_run_at
        : recomputeNext
          ? computeNextRunAt(days, time, timezone, nowMs)
          : prev.next_run_at,
      updated_at: nowIso,
    };
    const next = [...all];
    next[idx] = updated;
    this.writeAllSchedules(next);
    return updated;
  }

  deleteSchedule(id: string): BotSchedule {
    const all = this.readAllSchedules();
    const idx = all.findIndex((s) => s.id === id && s.deleted_at === null);
    if (idx < 0) throw notFound('Schedule not found');
    const prev = all[idx];
    if (prev === undefined) throw notFound('Schedule not found');
    const nowIso = new Date(this.nowFn()).toISOString();
    const updated: BotSchedule = { ...prev, deleted_at: nowIso, updated_at: nowIso };
    const next = [...all];
    next[idx] = updated;
    this.writeAllSchedules(next);
    return updated;
  }

  restoreSchedule(id: string): BotSchedule {
    const all = this.readAllSchedules();
    const idx = all.findIndex((s) => s.id === id);
    if (idx < 0) throw notFound('Schedule not found');
    const prev = all[idx];
    if (prev === undefined) throw notFound('Schedule not found');
    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const updated: BotSchedule = {
      ...prev,
      deleted_at: null,
      next_run_at: prev.paused
        ? prev.next_run_at
        : computeNextRunAt(prev.days, prev.time, prev.timezone, nowMs),
      updated_at: nowIso,
    };
    const next = [...all];
    next[idx] = updated;
    this.writeAllSchedules(next);
    return updated;
  }

  markScheduleOutcome(id: string, status: 'succeeded' | 'failed' | 'missed' | 'budget'): void {
    const all = this.readAllSchedules();
    const idx = all.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const prev = all[idx];
    if (prev === undefined) return;
    const nowIso = new Date(this.nowFn()).toISOString();
    const next = [...all];
    next[idx] = { ...prev, last_status: status, updated_at: nowIso };
    this.writeAllSchedules(next);
  }

  /**
   * Check due schedules at `nowMs`.
   * - Missed while Mac was off/asleep (`overdue > MISSED_GRACE_MS`): NEVER auto-catch-up & spend!
   *   Advance `next_run_at`, mark `missed`, and notify via `onMissed`.
   * - Due within grace window: advance `next_run_at`, mark `last_run_at`, and trigger `onRun`.
   */
  tickSchedules(
    onRun: (schedule: BotSchedule) => void,
    onMissed: (schedule: BotSchedule, missedAtIso: string) => void,
    nowMs = this.nowFn(),
  ): void {
    const all = this.readAllSchedules();
    const dueRuns: BotSchedule[] = [];
    const dueMissed: { schedule: BotSchedule; missedAt: string }[] = [];
    const next = all.map((s) => {
      if (s.deleted_at !== null || s.paused || s.next_run_at === null) return s;
      const dueMs = Date.parse(s.next_run_at);
      if (Number.isNaN(dueMs) || dueMs > nowMs) return s;
      const overdue = nowMs - dueMs;
      const nextAt = computeNextRunAt(s.days, s.time, s.timezone, nowMs);
      const nowIso = new Date(nowMs).toISOString();
      if (overdue > MISSED_GRACE_MS) {
        const updated: BotSchedule = {
          ...s,
          next_run_at: nextAt,
          last_status: 'missed',
          updated_at: nowIso,
        };
        dueMissed.push({ schedule: updated, missedAt: s.next_run_at });
        return updated;
      }
      const updated: BotSchedule = {
        ...s,
        next_run_at: nextAt,
        last_run_at: nowIso,
        updated_at: nowIso,
      };
      dueRuns.push(updated);
      return updated;
    });
    // Write if any schedule transitioned.
    if (dueMissed.length > 0 || dueRuns.length > 0) this.writeAllSchedules(next);
    for (const item of dueMissed) onMissed(item.schedule, item.missedAt);
    for (const schedule of dueRuns) onRun(schedule);
  }
}
