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
import { formatDateTime } from '../i18n';
import { useSession } from '../state/session';
import {
  buildRule,
  conditions,
  days,
  deviceRegistration,
  events,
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
const feedback = { done: '本次完成', dismissed: '略過', helpful: '有幫助', unhelpful: '沒幫助' };
const delivery = {
  pending: '待發送',
  sending: '傳送中',
  retry: '等候重試',
  accepted: '已受理，未確認送達',
  delivered: '已送達',
  failed: '發送失敗',
  cancelled: '已取消',
};
const reasons: Record<string, string> = {
  transient: '暫時無法傳送',
  invalid_device: '裝置登記已失效',
  rejected: '推播遭拒',
  unconfigured: '尚未設定通知服務',
  cancelled: '已取消',
  no_registered_device: '沒有已登記的裝置',
  unregistered: '裝置已取消登記',
  done: '本次完成',
  dismissed: '已略過',
  authorized: '已授權',
  revoked: '已撤銷',
  not_authorized: '未授權',
  quiet: '靜音時段',
  cooldown: '仍在間隔內',
  queued: '已排入佇列',
  goal_completed: '目標已完成',
  task_completed: '任務已完成',
  work_published: '作品已發布',
  published_today: '今天已發布',
  publication_unconfirmed: '無法確認發布狀態',
  work_unavailable: '作品無法讀取',
  task_unavailable: '任務無法讀取',
  memory_unavailable: '記憶無法讀取',
  device_revoked: '裝置已撤銷',
  missed_day: '已錯過當天時段',
  restore_requires_authorization: '還原後須重新授權',
  feedback_done: '本次完成',
  feedback_dismissed: '已略過',
  feedback_helpful: '有幫助',
  feedback_unhelpful: '沒幫助',
};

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
    <InsetSection title="新增目標" footer="儲存目標後，再逐條授權提醒。">
      <Field
        label="目標"
        value={title}
        onChange={setTitle}
        limit={240}
        placeholder="例如每天發布一篇文章"
      />
      <Choices
        title="關聯"
        options={{ none: '無', work: '作品', task: 'Bot 任務', memory: '個人記憶' }}
        value={type}
        onChange={setType}
      />
      {type === 'work' && <WorkChoice selected={work} onChange={setWork} />}
      {(type === 'task' || type === 'memory') &&
        (failed ? (
          <Note>無法載入，請重新選取關聯類型。</Note>
        ) : (
          <PickOne
            title={type === 'task' ? '最近 100 筆任務' : '有效的個人記憶'}
            items={items}
            selected={type === 'task' ? task : memory}
            onChange={type === 'task' ? setTask : setMemory}
          />
        ))}
      <InsetRow
        title="儲存目標"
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
      <InsetRow title="取消" isLast onPress={close} />
    </InsetSection>
  );
}

function toggle<T>(items: T[], value: T) {
  return items.includes(value) ? items.filter((v) => v !== value) : [...items, value];
}

function RuleForm({ goal, apply, close }: { goal: ReminderGoal; apply: Apply; close: () => void }) {
  const [draft, setDraft] = useState(newRule);
  const change = (patch: Partial<RuleDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
  };
  const submit = () => {
    try {
      const rule = buildRule(goal.id, draft);
      confirmAction(
        '授權此提醒',
        goal.title + '\n' + ruleSummary({ ...rule, quiet: rule.quiet ?? null }),
        () =>
          void apply(rule).then((ok) => {
            if (ok) close();
          }),
      );
    } catch (error) {
      Alert.alert('請檢查提醒設定', error instanceof Error ? error.message : '無法建立提醒');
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
        title="觸發方式"
        value={draft.kind}
        options={{ daily: '每天', weekly: '每週', once: '一次', event: '事件' }}
        onChange={(kind) => {
          change({ kind, ...(kind === 'once' && { timezone: newRule().timezone }) });
        }}
      />
      {draft.kind === 'weekly' && (
        <Choices
          title="星期"
          options={Object.fromEntries(days.map((d, i) => [String(i), d]))}
          value={draft.weekdays.map(String)}
          onChange={(d) => {
            change({ weekdays: toggle(draft.weekdays, Number(d)) });
          }}
        />
      )}
      {draft.kind === 'once' && (
        <Field
          label="本機日期"
          placeholder="YYYY-MM-DD"
          value={draft.date}
          onChange={(date) => {
            change({ date });
          }}
        />
      )}
      {draft.kind === 'event' ? (
        <Choices
          title="事件"
          options={events}
          value={draft.event}
          onChange={(event) => {
            change({ event });
          }}
        />
      ) : (
        <Field
          label="時間 · HH:mm"
          value={draft.time}
          onChange={(time) => {
            change({ time });
          }}
        />
      )}
      {draft.kind === 'once' ? (
        <Note>{draft.timezone}</Note>
      ) : (
        <Field
          label="時區 · IANA"
          value={draft.timezone}
          onChange={(timezone) => {
            change({ timezone });
          }}
        />
      )}
      <Choices
        title="提醒條件"
        options={allowed}
        value={draft.condition}
        onChange={(condition) => {
          change({ condition });
        }}
      />
      <Choices
        title="通知裝置（可複選）"
        options={{ mac: 'Mac', mobile: '所有已登記的行動裝置' }}
        value={draft.channels}
        onChange={(c) => {
          change({ channels: toggle(draft.channels, c) });
        }}
      />
      <Field
        label="最短間隔（分鐘）"
        value={draft.cooldown}
        onChange={(cooldown) => {
          change({ cooldown });
        }}
      />
      <Field
        label="靜音開始 · 留空可取消靜音"
        value={draft.start}
        placeholder="HH:mm"
        onChange={(start) => {
          change({ start });
        }}
      />
      <Field
        label="靜音結束"
        value={draft.end}
        placeholder="HH:mm"
        onChange={(end) => {
          change({ end });
        }}
      />
      <InsetRow title="檢視並授權" chevron onPress={submit} />
      <InsetRow title="取消新增" onPress={close} />
    </>
  );
}

function Rule({ rule, apply, active }: { rule: ReminderRule; apply: Apply; active: boolean }) {
  const { id, authorized, next_at } = rule;
  return (
    <>
      <Note strong>{ruleSummary(rule)}</Note>
      <Note>
        {authorized ? '已授權' : '已停用'}
        {authorized && next_at ? ' · 下次 ' + date(next_at) : ''}
      </Note>
      {active && (
        <InsetRow
          title={authorized ? '停止提醒' : '重新授權'}
          onPress={() => {
            const update = () =>
              void apply({ type: 'authorize', rule_id: id, authorized: !authorized });
            if (authorized) update();
            else confirmAction('重新授權', ruleSummary(rule), update);
          }}
        />
      )}
      <InsetRow
        title="刪除規則"
        destructive
        onPress={() => {
          confirmAction(
            '刪除規則',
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
    ? '已關聯作品'
    : goal.task_id
      ? '已關聯 Bot 任務'
      : goal.memory_id
        ? '已關聯個人記憶'
        : null;
  return (
    <InsetSection>
      <InsetRow
        title={displayDetail(goal.title)}
        subtitle={
          active ? String(rules.filter((r) => r.authorized).length) + ' 條已授權' : '已完成'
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
                title="新增提醒規則"
                icon="plus"
                onPress={() => {
                  setAdding(true);
                }}
              />
            ))}
          {active && (
            <InsetRow
              title="完成目標"
              onPress={() => {
                confirmAction(
                  '完成目標',
                  '這個目標的所有提醒都會停止。',
                  () => void apply({ type: 'complete_goal', goal_id: goal.id }),
                );
              }}
            />
          )}
          <InsetRow
            title="刪除目標"
            destructive
            isLast
            onPress={() => {
              confirmAction(
                '刪除目標',
                '將一併刪除相關規則和提醒記錄。',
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
      '登記此裝置',
      '允許通知後，會把原生 APNs 裝置權杖交給配對的 Mac。Apple 只接收通用提示及通知 ID。',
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
            throw new Error('無法向 Mac 登記，請確認裝置配對及連線。');
          }
        });
      },
    );
  };
  const notices = data?.notifications ?? [];
  const selected = notices.find((n) => n.id === notificationId);
  return (
    <Sheet title="主動提醒" onClose={onClose} {...sheet}>
      {data && (
        <>
          <InsetSection>
            <Choices
              title="提醒管理"
              options={{ goals: '目標', notices: '通知', log: '判斷記錄' }}
              value={tab}
              onChange={setTab}
            />
          </InsetSection>
          {tab === 'goals' && (
            <>
              <InsetSection title="這部裝置">
                <InsetRow
                  title={data.device_registered ? '已向 Mac 登記' : '尚未登記'}
                  subtitle={
                    permission === undefined
                      ? '系統權限未知'
                      : permission
                        ? '系統已允許通知'
                        : '系統未允許通知'
                  }
                  icon="bell"
                />
                <InsetRow
                  title={data.device_registered ? '更新登記' : '登記此裝置'}
                  onPress={register}
                  isLast={!data.device_registered}
                />
                {data.device_registered && (
                  <InsetRow
                    title="取消登記"
                    destructive
                    isLast
                    onPress={() => {
                      confirmAction(
                        '取消登記',
                        '此裝置將停止接收 Mac 的推播。',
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
                    title="新增目標"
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
              {notificationId && !selected && <Note>此通知已不在最近記錄中</Note>}
              {!notices.length && <Note>目前沒有通知</Note>}
              {(selected ? [selected, ...notices.filter((n) => n !== selected)] : notices).map(
                (n) => (
                  <InsetSection
                    key={n.id}
                    title={
                      (n.device_name || (n.channel === 'mac' ? 'Mac' : '行動裝置')) +
                      (n.is_current_device ? '（這部裝置）' : '') +
                      ' · ' +
                      date(n.created_at)
                    }
                  >
                    <Note strong>{displayDetail(n.message)}</Note>
                    <Note>
                      {delivery[n.status]} · 已嘗試 {n.attempts} 次
                      {n.next_attempt_at ? ' · 下次 ' + date(n.next_attempt_at) : ''}
                      {n.error ? ' · ' + (reasons[n.error] ?? '無法傳送通知') : ''}
                    </Note>
                    <Choices
                      title="回饋這次提醒"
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
              {!data.decisions.length && <Note>目前沒有判斷記錄</Note>}
              {data.decisions.map((d) => {
                const rule = data.rules.find((r) => r.id === d.rule_id);
                const goal = data.goals.find((g) => g.id === rule?.goal_id);
                return (
                  <InsetRow
                    key={d.id}
                    title={reasons[d.reason] ?? '已檢查提醒條件'}
                    subtitle={displayDetail(goal?.title ?? '提醒規則') + ' · ' + date(d.created_at)}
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
