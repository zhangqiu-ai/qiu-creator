import type { BotCardOf, BotTask } from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../Icon.js';
import { formatNumber, t } from '../i18n.js';
import { estimateScheduleUsd, weekdayLabel } from '../memory/BriefSchedulesSettings.js';
import { ActButton } from './ActButton.js';
import { Changes, useAction, type TurnActions } from './ChangeParts.js';
import { proposed } from './proposed.js';
import { nextRun } from './when.js';
import { WorkList, workTitle, type BotHost } from './WorkRows.js';

type Confirmation = BotCardOf<'confirmation'>;

const ICON: Readonly<Record<Confirmation['action'], IconName>> = {
  reminder: 'history',
  memory: 'spark',
  batch: 'tag',
  trash: 'trash',
  wechat_draft: 'upload',
  generate_image: 'image',
  scheduled_work: 'refresh',
  other: 'info',
};

/** True once `iso` has passed; the card changes by itself then. */
function usePast(iso: string): boolean {
  const deadline = Date.parse(iso);
  const [past, setPast] = useState(() => !(deadline > Date.now()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const left = deadline - Date.now();
      setPast(!(left > 0));
      if (left > 0) timer = setTimeout(tick, Math.min(left, 2_147_483_647));
    };
    tick();
    return () => {
      clearTimeout(timer);
    };
  }, [deadline]);
  return past;
}

function money(usd: number): string {
  return formatNumber(usd, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: usd < 0.01 ? 4 : 2,
  });
}

/** An older service's confirmation, which says everything in one sentence. */
export function oldConfirmation(old: NonNullable<BotTask['confirmation']>): Confirmation {
  return {
    kind: 'confirmation',
    id: old.id,
    action: old.kind,
    question: t(`bot.${old.kind}`),
    subject: old.summary,
    works: [],
    works_total: 0,
    when: null,
    next_run_at: null,
    effects: [],
    cost_max_usd: null,
    undoable: false,
    confirm_label: t('bot.approve'),
    expires_at: old.expires_at,
    state: 'pending',
    outcome: null,
    change: null,
  };
}

/** 確認: what it is about, what it does and what it costs, before anything happens. */
export function ConfirmationCard({
  card,
  host,
  actions,
}: {
  card: Confirmation;
  host: BotHost;
  actions: TurnActions;
}) {
  const { busy, error, run } = useAction();
  const [listing, setListing] = useState(false);
  const [seeing, setSeeing] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [schedDraft, setSchedDraft] = useState(() =>
    card.schedule === undefined
      ? null
      : {
          days: [...card.schedule.days],
          time: card.schedule.time,
          model: card.schedule.model,
        },
  );
  const late = usePast(card.expires_at);
  const state = card.state === 'pending' && late ? 'expired' : card.state;
  const { change, works } = card;
  if (state === 'cancelled')
    return (
      <p className="bx-said" role="status">
        {card.outcome ?? t('botReply.skipped')}
      </p>
    );
  // One change to a work, or a list of them; else a name or a sentence.
  const changes =
    card.subject !== null &&
    (card.subject.includes('\n') || (card.action === 'other' && works.length > 0))
      ? proposed(card.subject)
      : null;
  const undone = change?.state === 'undone';
  const head = {
    pending: card.question,
    confirmed: undone ? t('botReply.undone') : (card.outcome ?? card.question),
    expired: t('botReply.expired'),
    replaced: t('botReply.replaced'),
    failed: card.outcome ?? t('botReply.notDone'),
  }[state];
  const names = works.slice(0, 2).map(workTitle).join(t('botReply.listSeparator'));
  // Once settled, a list of changes is history.
  const open = state === 'pending' || (state === 'confirmed' && !undone && changes === null);
  const row = (label: string, value: ReactNode) => (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <section
      className="bx-card bx-ask"
      aria-label={card.question}
      aria-busy={busy}
      data-state={state}
    >
      <header>
        <Icon
          name={
            state === 'confirmed' && !undone
              ? 'checkCircle'
              : state === 'expired' || state === 'failed'
                ? 'alertCircle'
                : card.action === 'other' && works.length > 0
                  ? 'edit'
                  : ICON[card.action]
          }
          size={16}
        />
        <span role={state === 'pending' ? undefined : 'status'}>{head}</span>
      </header>
      {changes === null
        ? card.subject !== null && <b>{card.subject}</b>
        : state !== 'pending' && (
            <Button
              className="bx-link"
              aria-expanded={seeing}
              onClick={() => {
                setSeeing(!seeing);
              }}
            >
              {names !== '' && <span>{names}</span>}
              {t(seeing ? 'botReply.hideChanges' : 'botReply.seeChanges')}
              <Icon name="chevronDown" size={13} />
            </Button>
          )}
      {changes !== null && (state === 'pending' || seeing) && <Changes changes={changes} />}
      {open && (
        <dl>
          {works.length > 0 &&
            row(
              t('botReply.object'),
              works.length === 1 && card.works_total === 1 ? (
                names
              ) : (
                <Button
                  className="bx-link"
                  aria-expanded={listing}
                  onClick={() => {
                    setListing(!listing);
                  }}
                >
                  <span>
                    {names}
                    {card.works_total > 2 &&
                      ` ${t('botReply.moreWorks', { count: card.works_total })}`}
                  </span>
                  <Icon name="chevronDown" size={13} />
                </Button>
              ),
            )}
          {card.when !== null &&
            !editingSchedule &&
            row(
              t('botReply.when'),
              <>
                {card.schedule?.previous_when ? (
                  <>
                    <del>{card.schedule.previous_when}</del>{' '}
                  </>
                ) : null}
                {[card.when, nextRun(card.once, card.next_run_at)].filter(Boolean).join(' · ')}
              </>,
            )}
          {card.schedule !== undefined &&
            !editingSchedule &&
            row(t('botReply.scheduleSent'), card.schedule.data_scope)}
          {card.schedule !== undefined &&
            !editingSchedule &&
            row(t('botReply.scheduleModel'), card.schedule.model)}
          {card.schedule === undefined &&
            card.effects.length > 0 &&
            row(
              t('botReply.effect'),
              card.effects.map((effect, i) => <div key={i}>{effect}</div>),
            )}
          {state === 'pending' &&
            !editingSchedule &&
            card.cost_max_usd !== null &&
            row(
              t('botReply.cost'),
              card.action === 'scheduled_work'
                ? t('botReply.schedulePerRun', { amount: money(card.cost_max_usd) })
                : t('botReply.costMax', { amount: money(card.cost_max_usd) }),
            )}
        </dl>
      )}
      {state === 'pending' &&
        editingSchedule &&
        schedDraft !== null &&
        card.schedule !== undefined && (
          <div className="bx-form">
            <div className="bx-days" role="group" aria-label={t('botReply.when')}>
              {([1, 2, 3, 4, 5, 6, 0] as const).map((day) => {
                const active = schedDraft.days.includes(day);
                return (
                  <Button
                    key={day}
                    className={active ? 'bx-btn bx-btn--main' : 'bx-btn'}
                    aria-pressed={active}
                    onClick={() => {
                      const nextDays = active
                        ? schedDraft.days.filter((d) => d !== day)
                        : [...schedDraft.days, day];
                      if (nextDays.length > 0) setSchedDraft({ ...schedDraft, days: nextDays });
                    }}
                  >
                    {weekdayLabel(day)}
                  </Button>
                );
              })}
            </div>
            <label>
              <span>{t('botReply.when')}</span>
              <input
                type="time"
                value={schedDraft.time}
                onChange={(e) => {
                  if (e.target.value) setSchedDraft({ ...schedDraft, time: e.target.value });
                }}
              />
            </label>
            <label>
              <span>{t('botReply.scheduleModel')}</span>
              <select
                value={schedDraft.model}
                onChange={(e) => {
                  setSchedDraft({ ...schedDraft, model: e.target.value });
                }}
              >
                {[
                  ...new Set([
                    card.schedule.model,
                    'gemini-3.8-flash',
                    'gemini-3.8-pro',
                    'gpt-5.5',
                    'claude-sonnet-5-5',
                    'claude-opus-5-5',
                  ]),
                ].map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <dl>
              {row(t('botReply.scheduleSent'), card.schedule.data_scope)}
              {row(
                t('botReply.cost'),
                t('botReply.schedulePerRun', {
                  amount: money(estimateScheduleUsd(schedDraft.model)),
                }),
              )}
            </dl>
          </div>
        )}
      {open && listing && (
        <div className="bx-inline">
          <WorkList works={works} total={card.works_total} show="status" host={host} />
        </div>
      )}
      {error !== null && (
        <small className="bx-error" role="alert">
          {error}
        </small>
      )}
      {state === 'pending' && (
        <div className="bx-foot">
          <ActButton
            className="bx-btn bx-btn--main"
            disabled={busy}
            onClick={() => {
              run(
                () =>
                  actions.resolve(
                    card.id,
                    true,
                    editingSchedule && schedDraft !== null
                      ? {
                          days: schedDraft.days,
                          time: schedDraft.time,
                          model: schedDraft.model,
                        }
                      : undefined,
                  ),
                t('bot.stale'),
              );
            }}
          >
            {editingSchedule ? t('botReply.scheduleApply') : card.confirm_label}
          </ActButton>
          {card.action === 'scheduled_work' && card.schedule !== undefined ? (
            <ActButton
              className="bx-btn"
              disabled={busy}
              onClick={() => {
                setEditingSchedule((v) => !v);
              }}
            >
              {editingSchedule ? t('common.cancel') : t('bot.edit')}
            </ActButton>
          ) : (
            <ActButton className="bx-btn" disabled={busy} onClick={actions.edit}>
              {t('bot.edit')}
            </ActButton>
          )}
          <ActButton
            className="bx-btn"
            disabled={busy}
            onClick={() => {
              run(() => actions.resolve(card.id, false), t('bot.stale'));
            }}
          >
            {t('botReply.notNow')}
          </ActButton>
        </div>
      )}
      {state === 'expired' && (
        <div className="bx-foot">
          <ActButton
            className="bx-btn"
            disabled={busy}
            onClick={() => {
              run(actions.again);
            }}
          >
            {t('botReply.askAgain')}
          </ActButton>
        </div>
      )}
      {state === 'confirmed' && change?.can_undo === true && (
        <div className="bx-foot">
          <ActButton
            className="bx-btn"
            disabled={busy}
            onClick={() => {
              run(() => actions.undo(change.id, undone), t('botReply.changedSince'));
            }}
          >
            {t(undone ? 'botReply.redo' : 'botReply.undo')}
          </ActButton>
        </div>
      )}
    </section>
  );
}
