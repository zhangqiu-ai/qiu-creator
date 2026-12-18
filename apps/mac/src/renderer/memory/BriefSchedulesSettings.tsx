import type { CreatorHubClient } from '@qiu-creator/api-client';
import {
  AI_PRICE_TABLE,
  costUsd,
  type BotBriefRuleId,
  type BotBriefSettings,
  type BotSchedule,
} from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useState } from 'react';
import { formatNumber, t } from '../i18n.js';

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const MODEL_OPTIONS = [
  'gemini-3.8-flash',
  'gemini-3.8-pro',
  'gpt-5.5',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
] as const;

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

export function estimateScheduleUsd(model: string): number {
  const price = AI_PRICE_TABLE[model];
  if (price === undefined) return 0.02;
  const raw = costUsd(price, 12_000, 2_000);
  return Math.max(0.01, Number((Math.ceil(raw * 100) / 100).toFixed(2)));
}

function money(usd: number): string {
  return formatNumber(usd, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: 2,
  });
}

function formatWhen(days: readonly number[], time: string): string {
  const ordered = WEEKDAY_ORDER.filter((d) => days.includes(d));
  if (ordered.length === 7) return t('botReply.scheduleEveryDay', { time });
  const joined = ordered.map((d) => weekdayLabel(d)).join(t('botReply.listSeparator'));
  return t('botReply.scheduleEveryWeek', { days: joined, time });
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

function briefRuleHint(rule: BotBriefRuleId): string {
  switch (rule) {
    case 'ready_to_publish':
      return t('botReply.briefRuleReadyHint');
    case 'missing_details':
      return t('botReply.briefRuleMissingHint');
    case 'quiet_projects':
      return t('botReply.briefRuleQuietHint');
  }
}

interface ScheduleDraft {
  id: string;
  days: number[];
  time: string;
  model: string;
}

export function BriefSchedulesSettings({ client }: { client: CreatorHubClient }) {
  const [brief, setBrief] = useState<BotBriefSettings | null>(null);
  const [schedules, setSchedules] = useState<BotSchedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [removed, setRemoved] = useState<BotSchedule | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, s] = await Promise.all([client.bot.getBrief(), client.bot.listSchedules()]);
      setBrief(b);
      setSchedules(s.items);
      setError(null);
    } catch {
      setError(t('botReply.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleMaster = async (nextEnabled: boolean) => {
    if (brief === null || busy) return;
    const prev = brief;
    setBrief({ ...brief, enabled: nextEnabled });
    setBusy(true);
    setError(null);
    try {
      const saved = await client.bot.patchBrief({ enabled: nextEnabled });
      setBrief(saved);
    } catch {
      setBrief(prev);
      setError(t('botReply.briefSaveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const toggleRule = async (rule: BotBriefRuleId, nextEnabled: boolean) => {
    if (brief === null || busy) return;
    const prev = brief;
    setBrief({
      ...brief,
      rules: brief.rules.map((r) =>
        r.id === rule
          ? {
              ...r,
              enabled: nextEnabled,
              stopped_at: nextEnabled ? null : new Date().toISOString(),
              stopped_from: nextEnabled ? null : 'settings',
            }
          : r,
      ),
    });
    setBusy(true);
    setError(null);
    try {
      const saved = await client.bot.patchBrief({
        rule,
        rule_enabled: nextEnabled,
        from: 'settings',
      });
      setBrief(saved);
    } catch {
      setBrief(prev);
      setError(t('botReply.briefSaveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const togglePause = async (item: BotSchedule) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await client.bot.patchSchedule(item.id, { paused: !item.paused });
      setSchedules((list) => list.map((x) => (x.id === updated.id ? updated : x)));
    } catch {
      setError(t('botReply.briefSaveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = async () => {
    if (draft === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await client.bot.patchSchedule(draft.id, {
        days: draft.days,
        time: draft.time,
        model: draft.model,
      });
      setSchedules((list) => list.map((x) => (x.id === updated.id ? updated : x)));
      setDraft(null);
    } catch {
      setError(t('botReply.briefSaveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const deleteItem = async (item: BotSchedule) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.bot.deleteSchedule(item.id);
      setSchedules((list) => list.filter((x) => x.id !== item.id));
      setRemoved(item);
      if (draft?.id === item.id) setDraft(null);
    } catch {
      setError(t('botReply.briefSaveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const undoDelete = async () => {
    if (removed === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      const restored = await client.bot.restoreSchedule(removed.id);
      setSchedules((list) => [...list, restored]);
      setRemoved(null);
    } catch {
      setError(t('botReply.briefSaveFailed'));
    } finally {
      setBusy(false);
    }
  };

  if (loading && brief === null) {
    return <p className="mx-quiet">{t('common.loading')}</p>;
  }

  return (
    <div className="mem-stack">
      {error !== null && (
        <div className="mx-alert" role="alert">
          {error}
        </div>
      )}

      {brief !== null && (
        <>
          <section className="set-group" aria-label={t('botReply.briefTitle')}>
            <div className="set-row">
              <label className="set-row__k" htmlFor="bot-brief-master">
                <b>{t('botReply.briefTitle')}</b>
                <span>{t('botReply.briefHint')}</span>
              </label>
              <Switch
                id="bot-brief-master"
                className="legacy-switch"
                checked={brief.enabled}
                disabled={busy}
                onCheckedChange={(checked) => {
                  void toggleMaster(checked);
                }}
              >
                <SwitchThumb className="legacy-switch__thumb" />
              </Switch>
            </div>
          </section>

          <section className="set-group" aria-label={t('botReply.briefKinds')}>
            <h2 className="set-group__h">{t('botReply.briefKinds')}</h2>
            {!brief.enabled && <p className="mx-quiet">{t('botReply.briefKindsOff')}</p>}
            {brief.rules.map((rule) => {
              const switchId = `bot-brief-rule-${rule.id}`;
              const hint = !rule.enabled
                ? t('botReply.briefStopped', {
                    where:
                      rule.stopped_from === 'chat'
                        ? t('botReply.briefStoppedChat')
                        : t('botReply.briefStoppedSettings'),
                  })
                : briefRuleHint(rule.id);
              return (
                <div key={rule.id} className={brief.enabled ? 'set-row' : 'set-row is-off'}>
                  <label className="set-row__k" htmlFor={switchId}>
                    <b>{briefRuleTitle(rule.id)}</b>
                    <span>{hint}</span>
                  </label>
                  <Switch
                    id={switchId}
                    className="legacy-switch"
                    checked={rule.enabled}
                    disabled={busy || !brief.enabled}
                    onCheckedChange={(checked) => {
                      void toggleRule(rule.id, checked);
                    }}
                  >
                    <SwitchThumb className="legacy-switch__thumb" />
                  </Switch>
                </div>
              );
            })}
          </section>
        </>
      )}

      <section className="set-group" aria-label={t('botReply.schedulesTitle')}>
        <h2 className="set-group__h">{t('botReply.schedulesTitle')}</h2>
        {removed !== null && (
          <div className="set-row" role="status">
            <span>{t('botReply.scheduleRemoved', { name: removed.name })}</span>
            <Button
              className="btn btn--small"
              disabled={busy}
              onClick={() => {
                void undoDelete();
              }}
            >
              {t('botReply.undo')}
            </Button>
          </div>
        )}
        {schedules.length === 0 && removed === null ? (
          <div className="set-row">
            <div className="set-row__k">
              <b>{t('botReply.schedulesEmpty')}</b>
              <span>{t('botReply.schedulesEmptyHint')}</span>
            </div>
          </div>
        ) : (
          schedules.map((item) => {
            const editing = draft?.id === item.id;
            if (editing) {
              const estUsd = estimateScheduleUsd(draft.model);
              const models = MODEL_OPTIONS.includes(draft.model as (typeof MODEL_OPTIONS)[number])
                ? MODEL_OPTIONS
                : [draft.model, ...MODEL_OPTIONS];
              return (
                <article key={item.id} className="set-row mx-row" aria-label={item.name}>
                  <div className="mx-rowedit">
                    <b>{item.name}</b>
                    <div className="bx-days" role="group" aria-label={t('botReply.when')}>
                      {WEEKDAY_ORDER.map((day) => {
                        const active = draft.days.includes(day);
                        return (
                          <Button
                            key={day}
                            className={active ? 'btn btn--primary btn--small' : 'btn btn--small'}
                            aria-pressed={active}
                            onClick={() => {
                              const nextDays = active
                                ? draft.days.filter((d) => d !== day)
                                : [...draft.days, day];
                              if (nextDays.length > 0) setDraft({ ...draft, days: nextDays });
                            }}
                          >
                            {weekdayLabel(day)}
                          </Button>
                        );
                      })}
                    </div>
                    <div className="mem-line">
                      <label>
                        <span>{t('botReply.when')}</span>
                        <input
                          type="time"
                          className="input"
                          value={draft.time}
                          onChange={(e) => {
                            if (e.target.value) setDraft({ ...draft, time: e.target.value });
                          }}
                        />
                      </label>
                      <label>
                        <span>{t('botReply.scheduleModel')}</span>
                        <select
                          className="input"
                          value={draft.model}
                          onChange={(e) => {
                            setDraft({ ...draft, model: e.target.value });
                          }}
                        >
                          {models.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <p className="mx-quiet">
                      {t('botReply.scheduleSent')}：{item.data_scope} ·{' '}
                      {t('botReply.schedulePerRun', { amount: money(estUsd) })}
                    </p>
                    <div className="mem-line">
                      <Button
                        className="btn btn--primary btn--small"
                        disabled={busy}
                        onClick={() => {
                          void saveDraft();
                        }}
                      >
                        {t('botReply.scheduleApply')}
                      </Button>
                      <Button
                        className="btn btn--small"
                        disabled={busy}
                        onClick={() => {
                          setDraft(null);
                        }}
                      >
                        {t('common.cancel')}
                      </Button>
                    </div>
                  </div>
                </article>
              );
            }
            return (
              <article
                key={item.id}
                className={item.paused ? 'set-row mx-row is-off' : 'set-row mx-row'}
                aria-label={item.name}
              >
                <div className="mx-row__t">{item.name}</div>
                <div className="mx-row__m">
                  {item.paused ? (
                    <span>
                      {t('botReply.schedulePaused')} · {formatWhen(item.days, item.time)}
                    </span>
                  ) : (
                    <span>
                      {formatWhen(item.days, item.time)} · {item.model} ·{' '}
                      {t('botReply.schedulePerRun', { amount: money(item.max_cost_usd) })}
                    </span>
                  )}
                </div>
                <div className="mx-row__a">
                  <Button
                    className="btn btn--small"
                    disabled={busy}
                    onClick={() => {
                      setDraft({
                        id: item.id,
                        days: [...item.days],
                        time: item.time,
                        model: item.model,
                      });
                    }}
                  >
                    {t('bot.edit')}
                  </Button>
                  <Button
                    className="btn btn--small"
                    disabled={busy}
                    onClick={() => {
                      void togglePause(item);
                    }}
                  >
                    {t(item.paused ? 'botReply.scheduleResume' : 'botReply.schedulePause')}
                  </Button>
                  <Button
                    className="btn btn--small"
                    disabled={busy}
                    onClick={() => {
                      void deleteItem(item);
                    }}
                  >
                    {t('botReply.scheduleRemove')}
                  </Button>
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
