import { mt, MemoryInputError } from '../i18n/memory.ts';
import { displayDetail } from '../lib/memoryLabels';
import React, { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { getIosPushNotificationServiceEnvironmentAsync } from 'expo-application';
import * as Notifications from 'expo-notifications';
import type {
  ReminderAction,
  ReminderGoal,
  ReminderRule,
  ReminderState,
} from '@qiu-creator/contracts';
import { useLocale, formatDateTime } from '../i18n';
import { useSession } from '../state/session';
import {
  buildRule,
  ruleLabels,
  deviceRegistration,
  newRule,
  ruleSummary,
  type RuleDraft,
} from '../lib/reminders';
import { InsetSection, InsetRow } from './InsetGroup';
import {
  Choices,
  confirmAction,
  Field,
  Note,
  PickOne,
  Sheet,
  useMacState,
  WorkChoice,
} from './MemoryFields';

type Apply = (action: ReminderAction) => Promise<boolean>;
const date = (s: string) => formatDateTime(new Date(s));
function notificationLabels() {
  const feedback = {
    done: mt('markDone'),
    dismissed: mt('dismiss'),
    helpful: mt('helpful'),
    unhelpful: mt('unhelpful'),
  };
  const delivery = {
    pending: mt('pending'),
    sending: mt('sending'),
    retry: mt('retry'),
    accepted: mt('accepted'),
    delivered: mt('delivered'),
    failed: mt('failed'),
    cancelled: mt('cancelled'),
  };
  const reasons: Record<string, string> = {
    outcome_unknown: mt('unknownOutcome'),
    transient: mt('transient'),
    invalid_device: mt('invalidDevice'),
    rejected: mt('rejected'),
    unconfigured: mt('unconfigured'),
    cancelled: mt('cancelled'),
    no_registered_device: mt('noDevice'),
    unregistered: mt('unregistered'),
    done: mt('markDone'),
    dismissed: mt('dismissed'),
    authorized: mt('authorized'),
    revoked: mt('revoked'),
    not_authorized: mt('notAuthorized'),
    quiet: mt('quiet'),
    cooldown: mt('cooldown'),
    queued: mt('queued'),
    goal_completed: mt('goalCompleted'),
    task_completed: mt('taskCompleted'),
    work_published: mt('workPublished'),
    published_today: mt('today'),
    publication_unconfirmed: mt('unconfirmed'),
    work_unavailable: mt('workUnavailable'),
    task_unavailable: mt('taskUnavailable'),
    memory_unavailable: mt('memoryUnavailable'),
    device_revoked: mt('deviceRevoked'),
    missed_day: mt('missed'),
    restore_requires_authorization: mt('needsAuth'),
    feedback_done: mt('markDone'),
    feedback_dismissed: mt('dismissed'),
    feedback_helpful: mt('helpful'),
    feedback_unhelpful: mt('unhelpful'),
  };

  return { feedback, reasons, delivery };
}
function GoalForm({ apply, close }: { apply: Apply; close: () => void }) {
  const { client } = useSession();
  const [title, setTitle] = useState('');
  const [work, setWork] = useState<string>();
  const [task, setTask] = useState<string>();
  const [memory, setMemory] = useState<string>();
  const [type, setType] = useState<'none' | 'work' | 'task' | 'memory'>('none');
  const [items, setItems] = useState<{ id: string; name: string }[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (type !== 'memory' && type !== 'task') return;
    let live = true;
    setItems([]);
    setFailed(false);
    const load =
      type === 'memory'
        ? client.memory
            .list()
            .then((s) =>
              s.items
                .filter(
                  (m) =>
                    m.scope === 'personal' &&
                    m.status === 'active' &&
                    (!m.valid_until || Date.parse(m.valid_until) > Date.now()),
                )
                .map((m) => ({ id: m.id, name: m.content })),
            )
        : client.bot
            .list({ limit: 100 })
            .then((s) => s.items.map((t) => ({ id: t.id, name: t.text })).reverse());
    void load
      .then((list) => {
        if (live) setItems(list);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [client, type]);
  const linked = type === 'none' || (type === 'work' ? work : type === 'task' ? task : memory);
  return (
    <InsetSection title={mt('newGoal')} footer={mt('saveHint')}>
      <Field
        label={mt('goal')}
        value={title}
        onChange={setTitle}
        limit={240}
        placeholder={mt('goalHint')}
      />
      <Choices
        title={mt('link')}
        options={{
          none: mt('none'),
          work: mt('work'),
          task: mt('task'),
          memory: mt('personalMemory'),
        }}
        value={type}
        onChange={setType}
      />
      {type === 'work' && <WorkChoice selected={work} onChange={setWork} />}
      {(type === 'task' || type === 'memory') &&
        (failed ? (
          <Note>{mt('linkError')}</Note>
        ) : (
          <PickOne
            title={type === 'task' ? mt('recent') : mt('validMemory')}
            items={items}
            selected={type === 'task' ? task : memory}
            onChange={type === 'task' ? setTask : setMemory}
          />
        ))}
      <InsetRow
        title={mt('saveGoal')}
        disabled={!title.trim() || !linked}
        onPress={() =>
          void apply({
            type: 'create_goal',
            title: title.trim(),
            work_id: type === 'work' ? work : undefined,
            task_id: type === 'task' ? task : undefined,
            memory_id: type === 'memory' ? memory : undefined,
          }).then((ok) => {
            if (ok) close();
          })
        }
      />
      <InsetRow title={mt('cancel')} isLast onPress={close} />
    </InsetSection>
  );
}

function toggle<T>(items: T[], value: T) {
  return items.includes(value) ? items.filter((v) => v !== value) : [...items, value];
}

function RuleForm({ goal, apply, close }: { goal: ReminderGoal; apply: Apply; close: () => void }) {
  const { days, events, conditions, channelNames } = ruleLabels();
  const [draft, setDraft] = useState(newRule);
  const change = (patch: Partial<RuleDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
  };
  const submit = () => {
    try {
      const rule = buildRule(goal.id, draft);
      confirmAction(
        mt('authorize'),
        goal.title + '\n' + ruleSummary({ ...rule, quiet: rule.quiet ?? null }),
        () =>
          void apply(rule).then((ok) => {
            if (ok) close();
          }),
      );
    } catch (error) {
      Alert.alert(
        mt('check'),
        error instanceof MemoryInputError ? error.message : mt('createError'),
      );
    }
  };
  const allowed = {
    always: conditions.always,
    not_published_today: conditions.not_published_today,
    ...(goal.work_id && { work_unpublished: conditions.work_unpublished }),
    ...(goal.task_id && { task_incomplete: conditions.task_incomplete }),
  };
  return (
    <>
      <Choices
        title={mt('trigger')}
        value={draft.kind}
        options={{ daily: mt('daily'), weekly: mt('weekly'), once: mt('once'), event: mt('event') }}
        onChange={(kind) => {
          change({ kind, ...(kind === 'once' && { timezone: newRule().timezone }) });
        }}
      />
      {draft.kind === 'weekly' && (
        <Choices
          title={mt('weekday')}
          options={Object.fromEntries(days.map((d, i) => [String(i), d]))}
          value={draft.weekdays.map(String)}
          onChange={(d) => {
            change({ weekdays: toggle(draft.weekdays, Number(d)) });
          }}
        />
      )}
      {draft.kind === 'once' && (
        <Field
          label={mt('localDate')}
          placeholder="YYYY-MM-DD"
          value={draft.date}
          onChange={(date) => {
            change({ date });
          }}
        />
      )}
      {draft.kind === 'event' ? (
        <Choices
          title={mt('event')}
          options={events}
          value={draft.event}
          onChange={(event) => {
            change({ event });
          }}
        />
      ) : (
        <Field
          label={mt('time')}
          value={draft.time}
          onChange={(time) => {
            change({ time });
          }}
        />
      )}
      {draft.kind === 'once' ? (
        <Note>{mt('localZone', { zone: draft.timezone })}</Note>
      ) : (
        <Field
          label={mt('timezone')}
          placeholder={mt('zoneHint')}
          value={draft.timezone}
          onChange={(timezone) => {
            change({ timezone });
          }}
        />
      )}
      <Choices
        title={mt('condition')}
        options={allowed}
        value={draft.condition}
        onChange={(condition) => {
          change({ condition });
        }}
      />
      <Choices
        title={mt('channels')}
        options={channelNames}
        value={draft.channels}
        onChange={(c) => {
          change({ channels: toggle(draft.channels, c) });
        }}
      />
      <Field
        label={mt('cooldownLabel')}
        value={draft.cooldown}
        onChange={(cooldown) => {
          change({ cooldown });
        }}
      />
      <Field
        label={mt('quietStart')}
        value={draft.start}
        placeholder="HH:mm"
        onChange={(start) => {
          change({ start });
        }}
      />
      <Field
        label={mt('quietEnd')}
        value={draft.end}
        placeholder="HH:mm"
        onChange={(end) => {
          change({ end });
        }}
      />
      <InsetRow title={mt('reviewRule')} chevron onPress={submit} />
      <InsetRow title={mt('cancelAdd')} onPress={close} />
    </>
  );
}

function Rule({ rule, apply, active }: { rule: ReminderRule; apply: Apply; active: boolean }) {
  const { id, authorized, next_at } = rule;
  return (
    <>
      <Note strong>{ruleSummary(rule)}</Note>
      <Note>
        {authorized ? mt('authorized') : mt('disabled')}
        {authorized && next_at ? ' · ' + mt('next', { time: date(next_at) }) : ''}
      </Note>
      {active && (
        <InsetRow
          title={authorized ? mt('stop') : mt('reauthorize')}
          onPress={() => {
            const update = () =>
              void apply({ type: 'authorize', rule_id: id, authorized: !authorized });
            if (authorized) update();
            else confirmAction(mt('reauthorize'), ruleSummary(rule), update);
          }}
        />
      )}
      <InsetRow
        title={mt('deleteRule')}
        destructive
        onPress={() => {
          confirmAction(
            mt('deleteRule'),
            ruleSummary(rule),
            () => void apply({ type: 'delete_rule', rule_id: id }),
            true,
          );
        }}
      />
    </>
  );
}

function Goal({ goal, data, apply }: { goal: ReminderGoal; data: ReminderState; apply: Apply }) {
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const active = goal.status === 'active';
  const rules = data.rules.filter((r) => r.goal_id === goal.id);
  const link = goal.work_id
    ? mt('linkedWork')
    : goal.task_id
      ? mt('linkedTask')
      : goal.memory_id
        ? mt('linkedMemory')
        : null;
  return (
    <InsetSection>
      <InsetRow
        title={displayDetail(goal.title)}
        subtitle={
          active
            ? mt('authorizedCount', { count: rules.filter((r) => r.authorized).length })
            : mt('completed')
        }
        chevron={!expanded}
        isLast={!expanded}
        onPress={() => {
          setExpanded(!expanded);
        }}
      />
      {expanded && (
        <>
          <Note strong>{displayDetail(goal.title)}</Note>
          {link && <Note>{link}</Note>}
          {rules.map((rule) => (
            <Rule key={rule.id} rule={rule} apply={apply} active={active} />
          ))}
          {active &&
            (adding ? (
              <RuleForm
                goal={goal}
                apply={apply}
                close={() => {
                  setAdding(false);
                }}
              />
            ) : (
              <InsetRow
                title={mt('newRule')}
                icon="plus"
                onPress={() => {
                  setAdding(true);
                }}
              />
            ))}
          {active && (
            <InsetRow
              title={mt('completeGoal')}
              onPress={() => {
                confirmAction(
                  mt('completeGoal'),
                  mt('completeHint'),
                  () => void apply({ type: 'complete_goal', goal_id: goal.id }),
                );
              }}
            />
          )}
          <InsetRow
            title={mt('deleteGoal')}
            destructive
            isLast
            onPress={() => {
              confirmAction(
                mt('deleteGoal'),
                mt('deleteHint'),
                () => void apply({ type: 'delete_goal', goal_id: goal.id }),
                true,
              );
            }}
          />
        </>
      )}
    </InsetSection>
  );
}

export function ReminderSettings({
  onClose,
  notificationId,
}: {
  onClose: () => void;
  notificationId?: string;
}) {
  const { client } = useSession();
  useLocale();
  const { feedback, delivery, reasons } = notificationLabels();
  const { data, sheet, apply, run } = useMacState(client.reminders);
  const [tab, setTab] = useState<'goals' | 'notices' | 'log'>(notificationId ? 'notices' : 'goals');
  const [adding, setAdding] = useState(false);
  const [permission, setPermission] = useState<boolean>();
  useEffect(() => {
    void Notifications.getPermissionsAsync()
      .then((p) => {
        setPermission(p.granted);
      })
      .catch(() => {
        setPermission(undefined);
      });
  }, [data]);
  const register = () => {
    confirmAction(
      mt('register'),
      mt('registerHint'),
      () => {
        void run(async () => {
          const input = await deviceRegistration({
            request: async () => {
              const result = await Notifications.requestPermissionsAsync({
                ios: { allowAlert: true, allowSound: false, allowBadge: false },
              });
              setPermission(result.granted);
              return result;
            },
            environment: getIosPushNotificationServiceEnvironmentAsync,
            token: Notifications.getDevicePushTokenAsync,
          });
          try {
            return await client.reminders.apply(input);
          } catch {
            throw new MemoryInputError('registerError');
          }
        });
      },
      false,
    );
  };
  const notices = data?.notifications ?? [];
  const selected = notices.find((n) => n.id === notificationId);
  return (
    <Sheet title={mt('reminders')} onClose={onClose} {...sheet}>
      {data && (
        <>
          <InsetSection>
            <Choices
              title={mt('manageReminders')}
              options={{ goals: mt('goals'), notices: mt('notices'), log: mt('log') }}
              value={tab}
              onChange={setTab}
            />
          </InsetSection>
          {tab === 'goals' && (
            <>
              <InsetSection title={mt('thisDevice')}>
                <InsetRow
                  title={data.device_registered ? mt('registered') : mt('notRegistered')}
                  subtitle={
                    permission === undefined
                      ? mt('unknownPermission')
                      : permission
                        ? mt('allowed')
                        : mt('blocked')
                  }
                  icon="bell"
                />
                <InsetRow
                  title={data.device_registered ? mt('updateDevice') : mt('register')}
                  onPress={register}
                  isLast={!data.device_registered}
                />
                {data.device_registered && (
                  <InsetRow
                    title={mt('unregister')}
                    destructive
                    isLast
                    onPress={() => {
                      confirmAction(
                        mt('unregister'),
                        mt('unregisterHint'),
                        () => void apply({ type: 'unregister_device' }),
                        true,
                      );
                    }}
                  />
                )}
              </InsetSection>
              {adding ? (
                <GoalForm
                  apply={apply}
                  close={() => {
                    setAdding(false);
                  }}
                />
              ) : (
                <InsetSection>
                  <InsetRow
                    title={mt('newGoal')}
                    icon="plus"
                    isLast
                    onPress={() => {
                      setAdding(true);
                    }}
                  />
                </InsetSection>
              )}
              {data.goals.map((goal) => (
                <Goal key={goal.id} goal={goal} data={data} apply={apply} />
              ))}
            </>
          )}
          {tab === 'notices' && (
            <>
              {notificationId && !selected && <Note>{mt('noticeMissing')}</Note>}
              {!notices.length && <Note>{mt('noNotices')}</Note>}
              {(selected ? [selected, ...notices.filter((n) => n !== selected)] : notices).map(
                (n) => (
                  <InsetSection
                    key={n.id}
                    title={
                      (n.device_name || (n.channel === 'mac' ? 'Mac' : mt('device'))) +
                      (n.is_current_device ? mt('currentDevice') : '') +
                      ' · ' +
                      date(n.created_at)
                    }
                  >
                    <Note strong>{displayDetail(n.message)}</Note>
                    <Note>
                      {n.error === 'outcome_unknown' ? mt('unknownOutcome') : delivery[n.status]} ·{' '}
                      {mt('attempts', { count: n.attempts })}
                      {n.next_attempt_at
                        ? ' · ' + mt('next', { time: date(n.next_attempt_at) })
                        : ''}
                      {n.error && n.error !== 'outcome_unknown'
                        ? ' · ' + (reasons[n.error] ?? mt('sendError'))
                        : ''}
                    </Note>
                    <Choices
                      title={mt('feedback')}
                      options={feedback}
                      value={n.feedback ?? []}
                      onChange={(v) =>
                        void apply({ type: 'feedback', notification_id: n.id, feedback: v })
                      }
                    />
                  </InsetSection>
                ),
              )}
            </>
          )}
          {tab === 'log' && (
            <InsetSection>
              {!data.decisions.length && <Note>{mt('noDecisions')}</Note>}
              {data.decisions.map((d) => {
                const rule = data.rules.find((r) => r.id === d.rule_id);
                const goal = data.goals.find((g) => g.id === rule?.goal_id);
                return (
                  <InsetRow
                    key={d.id}
                    title={reasons[d.reason] ?? mt('checked')}
                    subtitle={displayDetail(goal?.title ?? mt('rule')) + ' · ' + date(d.created_at)}
                  />
                );
              })}
            </InsetSection>
          )}
        </>
      )}
    </Sheet>
  );
}
