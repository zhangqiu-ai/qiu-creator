import type { CreatorHubClient } from '@qiu-creator/api-client';
import {
  ReminderActionSchema,
  type BotTask,
  type MemoryItem,
  type ReminderAction,
  type ReminderCondition,
  type ReminderGoal,
  type ReminderRule,
  type ReminderState,
  type ReminderTrigger,
} from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Input } from '@ui-sdk/react/input';
import { useEffect, useState } from 'react';
import { WorkPicker } from '../CreatorBot.js';
import type { BotTarget } from '../creator-bot.js';
import { Icon } from '../Icon.js';
import { currentLocale, errorText, formatDateTime, t } from '../i18n.js';
import { Choice, Confirm, Details } from './Controls.js';
import { displayText, m, noticeText, term } from './messages.js';
import { useRemote, type Apply } from './useRemote.js';

type Actions = { apply: Apply<ReminderAction>; busy: boolean };
type GoalProps = Actions & { goal: ReminderGoal };
const stamp = (date: string) => formatDateTime(new Date(date));
const dayName = (day: number) =>
  new Date(2026, 0, 4 + day).toLocaleDateString(currentLocale(), { weekday: 'short' });

function GoalForm({
  client,
  apply,
  busy,
  close,
}: Actions & { client: CreatorHubClient; close: () => void }) {
  const [title, setTitle] = useState('');
  const [work, setWork] = useState<BotTarget | null>(null);
  const [picking, setPicking] = useState(false);
  const [memory, setMemory] = useState('none');
  const [task, setTask] = useState('none');
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [tasks, setTasks] = useState<BotTask[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void client.memory
      .list()
      .then((state) => {
        if (live && !state.quarantined)
          setMemories(
            state.items.filter(
              (i) =>
                i.scope === 'personal' &&
                i.status === 'active' &&
                (!i.valid_until || Date.parse(i.valid_until) > Date.now()),
            ),
          );
      })
      .catch((e: unknown) => {
        if (live) setError(errorText(e));
      });
    void client.bot
      .list({ limit: 40 })
      .then((page) => {
        if (live) {
          setTasks(page.items);
          setMore(page.has_more);
        }
      })
      .catch((e: unknown) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [client]);
  return (
    <div className="set-list mem-form">
      <Input
        className="input"
        maxLength={240}
        value={title}
        onValueChange={setTitle}
        placeholder={m('goalTitle')}
        aria-label={m('goalTitle')}
      />
      <div className="mem-line">
        <Button
          className="btn btn--small"
          onClick={() => {
            setPicking(true);
          }}
        >
          {work?.title ?? t('bot.pick')}
        </Button>
        {work && (
          <Button
            className="btn btn--small"
            onClick={() => {
              setWork(null);
            }}
          >
            {t('bot.clear')}
          </Button>
        )}
        {picking && (
          <WorkPicker
            client={client}
            onPick={(w) => {
              setWork(w);
              setPicking(false);
            }}
            onClose={() => {
              setPicking(false);
            }}
          />
        )}
        {memories.length > 0 && (
          <Choice
            label={m('linkMemory')}
            value={memory}
            onChange={setMemory}
            items={[
              ['none', m('noMemory')],
              ...memories.map((item) => [item.id, item.content] as const),
            ]}
          />
        )}
        {tasks.length > 0 && (
          <Choice
            label={m('linkTask')}
            value={task}
            onChange={setTask}
            items={[['none', m('noTask')], ...tasks.map((item) => [item.id, item.text] as const)]}
          />
        )}
        {more && (
          <Button
            className="btn btn--small"
            onClick={async () => {
              try {
                const page = await client.bot.list({ limit: 40, before: tasks[0]?.seq });
                setTasks([...page.items, ...tasks]);
                setMore(page.has_more);
              } catch (e) {
                setError(errorText(e));
              }
            }}
          >
            {m('olderTasks')}
          </Button>
        )}
      </div>
      {error && <span role="alert">{error}</span>}
      <p className="set-fn">{m('goalHint')}</p>
      <div className="mem-line">
        <Button className="btn btn--small" disabled={busy} onClick={close}>
          {t('common.cancel')}
        </Button>
        <Button
          className="btn btn--primary btn--small"
          disabled={busy || !title.trim()}
          onClick={async () => {
            if (
              await apply({
                type: 'create_goal',
                title: title.trim(),
                work_id: work?.id,
                task_id: task === 'none' ? undefined : task,
                memory_id: memory === 'none' ? undefined : memory,
              })
            )
              close();
          }}
        >
          {m('saveGoal')}
        </Button>
      </div>
    </div>
  );
}

function RuleForm({ goal, apply, busy, close }: GoalProps & { close: () => void }) {
  const [kind, setKind] = useState<ReminderTrigger['kind']>('daily');
  const [time, setTime] = useState('18:00');
  const [once, setOnce] = useState('');
  const [weekdays, setWeekdays] = useState([new Date().getDay()]);
  const [event, setEvent] =
    useState<Extract<ReminderTrigger, { kind: 'event' }>['event']>('published');
  const [condition, setCondition] = useState<ReminderCondition>('always');
  const [channel, setChannel] = useState('mac');
  const [cooldown, setCooldown] = useState('60');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [zone, setZone] = useState(local);
  const timezone = kind === 'once' ? local : zone.trim();
  const conditions: ReminderCondition[] = ['always', 'not_published_today'];
  if (goal.work_id) conditions.push('work_unpublished');
  if (goal.task_id) conditions.push('task_incomplete');
  const at = Date.parse(once);
  const trigger: ReminderTrigger =
    kind === 'once'
      ? { kind, at: at > Date.now() ? new Date(at).toISOString() : '' }
      : kind === 'weekly'
        ? { kind, time, weekdays }
        : kind === 'daily'
          ? { kind, time }
          : { kind, event };
  const rule = ReminderActionSchema.safeParse({
    type: 'create_rule',
    authorized: true,
    goal_id: goal.id,
    trigger,
    timezone,
    condition,
    channels: channel === 'both' ? ['mac', 'mobile'] : [channel],
    cooldown_minutes: cooldown === '' ? null : Number(cooldown),
    quiet: start || end ? { start, end } : null,
  });
  return (
    <div className="mem-form mem-rule">
      <div className="mem-line">
        <Choice<ReminderTrigger['kind']>
          label={m('trigger')}
          value={kind}
          onChange={setKind}
          items={(['daily', 'weekly', 'once', 'event'] as const).map((k) => [k, m(k)])}
        />
        {kind === 'event' ? (
          <Choice<typeof event>
            label={m('event')}
            value={event}
            onChange={setEvent}
            items={(['work_updated', 'task_finished', 'published'] as const).map((k) => [k, m(k)])}
          />
        ) : kind === 'once' ? (
          <Input
            className="input"
            aria-label={m('at')}
            type="datetime-local"
            value={once}
            onValueChange={setOnce}
          />
        ) : (
          <Input
            className="input"
            aria-label={m('time')}
            type="time"
            value={time}
            onValueChange={setTime}
          />
        )}
      </div>
      {kind === 'weekly' && (
        <div className="mem-line">
          {[1, 2, 3, 4, 5, 6, 0].map((day) => (
            <label key={day} className="mem-day">
              <Checkbox
                checked={weekdays.includes(day)}
                onCheckedChange={(checked) => {
                  setWeekdays(checked ? [...weekdays, day] : weekdays.filter((x) => x !== day));
                }}
              >
                <CheckboxIndicator>
                  <Icon name="check" size={12} />
                </CheckboxIndicator>
              </Checkbox>
              {dayName(day)}
            </label>
          ))}
        </div>
      )}
      <label className="mem-line">
        {m('zone')}
        <Input
          className="input"
          value={kind === 'once' ? local : zone}
          readOnly={kind === 'once'}
          onValueChange={setZone}
        />
      </label>
      <div className="mem-line">
        <Choice<ReminderCondition>
          label={m('condition')}
          value={condition}
          onChange={setCondition}
          items={conditions.map((k) => [k, m(k)])}
        />
        <Choice
          label={m('channel')}
          value={channel}
          onChange={setChannel}
          items={(['mac', 'mobile', 'both'] as const).map((k) => [k, m(k)])}
        />
      </div>
      {channel !== 'mac' && <p className="set-fn">{m('mobileHint')}</p>}
      <label className="mem-line">
        {m('cooldown')}
        <Input
          className="input"
          type="number"
          min={0}
          max={525600}
          value={cooldown}
          onValueChange={setCooldown}
        />
      </label>
      <div className="mem-line">
        {m('quiet')}
        <Input
          className="input"
          type="time"
          aria-label={m('quietStart')}
          value={start}
          onValueChange={setStart}
        />
        –
        <Input
          className="input"
          type="time"
          aria-label={m('quietEnd')}
          value={end}
          onValueChange={setEnd}
        />
      </div>
      {!rule.success && <p className="set-fn">{m('invalidRule')}</p>}
      <div className="mem-line">
        <Button className="btn btn--small" disabled={busy} onClick={close}>
          {t('common.cancel')}
        </Button>
        <Button
          className="btn btn--primary btn--small"
          disabled={busy || !rule.success}
          onClick={async () => {
            if (rule.success && (await apply(rule.data))) close();
          }}
        >
          {m('authorize')}
        </Button>
      </div>
    </div>
  );
}

function schedule({ trigger, timezone }: ReminderRule) {
  if (trigger.kind === 'once')
    return new Date(trigger.at).toLocaleString(currentLocale(), { timeZone: timezone });
  if (trigger.kind === 'event') return m(trigger.event);
  return [
    m(trigger.kind),
    trigger.kind === 'weekly' ? trigger.weekdays.map(dayName).join(' ') : '',
    trigger.time,
  ]
    .filter(Boolean)
    .join(' ');
}

function GoalRow({ goal, data, busy, apply }: GoalProps & { data: ReminderState }) {
  const [adding, setAdding] = useState(false);
  const active = goal.status === 'active';
  const rules = data.rules.filter((r) => r.goal_id === goal.id);
  const notices = data.notifications.filter((n) => n.goal_id === goal.id);
  return (
    <article className="set-row mem-row" aria-label={goal.title}>
      <div className="mem-line">
        <b className="mem-grow">{goal.title}</b>
        {active ? (
          <>
            <Button
              className="btn btn--small"
              disabled={busy || adding}
              onClick={() => {
                setAdding(true);
              }}
            >
              {m('addRule')}
            </Button>
            <Confirm
              label={m('complete')}
              text={m('completeHint')}
              disabled={busy}
              run={() => apply({ type: 'complete_goal', goal_id: goal.id })}
            />
          </>
        ) : (
          <small>{m('completed')}</small>
        )}
        <Confirm
          label={m('deleteGoal')}
          text={m('deleteGoalHint')}
          disabled={busy}
          run={() => apply({ type: 'delete_goal', goal_id: goal.id })}
        />
      </div>
      {active && adding && (
        <RuleForm
          goal={goal}
          busy={busy}
          apply={apply}
          close={() => {
            setAdding(false);
          }}
        />
      )}
      {!rules.length && active && !adding && <p className="set-fn">{m('noRules')}</p>}
      {rules.map((rule) => {
        const decisions = data.decisions.filter((d) => d.rule_id === rule.id);
        return (
          <div className="mem-source" key={rule.id}>
            <b>
              {schedule(rule)} · {rule.timezone}
            </b>
            <div>
              {m(rule.condition)} · {rule.channels.map((c) => m(c)).join(' + ')} ·{' '}
              {m('interval', { minutes: rule.cooldown_minutes })}
            </div>
            {rule.quiet && (
              <small>
                {m('quiet')} {rule.quiet.start}–{rule.quiet.end}
              </small>
            )}
            {rule.authorized && rule.next_at && (
              <small>{m('next', { at: stamp(rule.next_at) })}</small>
            )}
            <div className="mem-line">
              <b>{m(rule.authorized ? 'authorized' : 'revoked')}</b>
              {active && (
                <Button
                  className="btn btn--small"
                  disabled={busy}
                  onClick={() =>
                    apply({ type: 'authorize', rule_id: rule.id, authorized: !rule.authorized })
                  }
                >
                  {m(rule.authorized ? 'revoke' : 'resume')}
                </Button>
              )}
              <Confirm
                label={m('deleteRule')}
                text={m('deleteRuleHint')}
                disabled={busy}
                run={() => apply({ type: 'delete_rule', rule_id: rule.id })}
              />
            </div>
            {!!decisions.length && (
              <Details label={m('decisions')}>
                {decisions.map((d) => (
                  <p className="set-fn" key={d.id}>
                    {stamp(d.created_at)} · {term(d.reason)}
                  </p>
                ))}
              </Details>
            )}
          </div>
        );
      })}
      {!!notices.length && (
        <Details label={m('notifications', { count: notices.length })}>
          {notices.map((n) => (
            <div key={n.id} className="mem-source">
              <b>
                {m(n.status)} · {displayText(n.device_name ?? '') || m(n.channel)} ·{' '}
                {stamp(n.updated_at)}
              </b>
              <div>{noticeText(goal.title, n.message)}</div>
              <small>
                {m('attempts', { count: n.attempts })} {n.error && term(n.error)}
              </small>
              {n.next_attempt_at && <small>{m('retryAt', { at: stamp(n.next_attempt_at) })}</small>}
              <div className="mem-line">
                {(['done', 'dismissed', 'helpful', 'unhelpful'] as const).map((feedback) => (
                  <Button
                    key={feedback}
                    className="btn btn--small"
                    disabled={busy || n.feedback === feedback}
                    onClick={() => apply({ type: 'feedback', notification_id: n.id, feedback })}
                  >
                    {n.feedback === feedback && <Icon name="check" size={12} />}
                    {m(feedback)}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </Details>
      )}
    </article>
  );
}

export function Reminders({ client }: { client: CreatorHubClient }) {
  const { data, busy, apply, refresh, error } = useRemote(client.reminders);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="mem-line">
        <Button className="btn btn--small mem-end" disabled={busy} onClick={refresh}>
          <Icon name="refresh" size={14} />
          {m('refresh')}
        </Button>
        <Button
          className="btn btn--primary btn--small"
          disabled={busy || !data || adding}
          onClick={() => {
            setAdding(true);
          }}
        >
          {m('addGoal')}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <span role="status">{t('common.loading')}</span>}
      {adding && (
        <GoalForm
          client={client}
          busy={busy}
          apply={apply}
          close={() => {
            setAdding(false);
          }}
        />
      )}
      {data && (
        <div className="set-list">
          {!data.goals.length && <div className="set-row mem-meta">{m('noGoals')}</div>}
          {data.goals.map((goal) => (
            <GoalRow key={goal.id} goal={goal} data={data} busy={busy} apply={apply} />
          ))}
        </div>
      )}
    </>
  );
}
