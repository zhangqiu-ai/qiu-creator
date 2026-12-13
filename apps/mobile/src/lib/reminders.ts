import type {
  ReminderAction,
  ReminderRule,
  ReminderTrigger,
  ReminderChannel,
  ReminderCondition,
} from '@qiu-creator/contracts';

export const events = {
  work_updated: '作品更新',
  task_finished: '任務結束',
  published: '發布作品',
};
export const conditions = {
  always: '每次',
  not_published_today: '今天未發布',
  work_unpublished: '作品未發布',
  task_incomplete: '任務未完成',
};
export const days = ['日', '一', '二', '三', '四', '五', '六'];
export const channelNames = { mac: 'Mac', mobile: '所有已登記的行動裝置' };
export function ruleSummary(
  rule: Pick<
    ReminderRule,
    'trigger' | 'condition' | 'channels' | 'quiet' | 'cooldown_minutes' | 'timezone'
  >,
) {
  const t = rule.trigger;
  const when =
    t.kind === 'daily'
      ? '每天 ' + t.time
      : t.kind === 'weekly'
        ? '每週' + t.weekdays.map((d) => days[d]).join('、') + ' ' + t.time
        : t.kind === 'once'
          ? new Date(t.at).toLocaleString('zh-TW', { timeZone: rule.timezone })
          : events[t.event];
  return [
    when + ' · ' + rule.timezone,
    conditions[rule.condition] + ' · ' + rule.channels.map((c) => channelNames[c]).join('、'),
    '間隔 ' +
      String(rule.cooldown_minutes) +
      ' 分鐘' +
      (rule.quiet ? ' · 靜音 ' + rule.quiet.start + '–' + rule.quiet.end : ''),
  ].join('\n');
}

export interface RuleDraft {
  kind: ReminderTrigger['kind'];
  time: string;
  date: string;
  weekdays: number[];
  event: keyof typeof events;
  timezone: string;
  condition: ReminderCondition;
  channels: ReminderChannel[];
  cooldown: string;
  start: string;
  end: string;
}

export function newRule(): RuleDraft {
  return {
    kind: 'daily',
    time: '18:00',
    date: '',
    weekdays: [1],
    event: 'work_updated',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    condition: 'always',
    channels: ['mac'],
    cooldown: '60',
    start: '22:00',
    end: '08:00',
  };
}

export function buildRule(
  goal_id: string,
  draft: RuleDraft,
): Extract<ReminderAction, { type: 'create_rule' }> {
  const { kind, time, date, weekdays, event, condition, channels, start, end, cooldown } = draft;
  const timezone = draft.timezone.trim();
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw new Error('請輸入有效的 IANA 時區。');
  }
  const validTime = (s: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(s);
  if (kind !== 'event' && !validTime(time)) throw new Error('時間請用 24 小時制 HH:mm。');
  if (!channels.length) throw new Error('請選擇提醒裝置。');
  if (!/^\d+$/u.test(cooldown) || Number(cooldown) > 525600)
    throw new Error('間隔應為 0 至 525600 分鐘。');
  if ((start || end) && (!validTime(start) || !validTime(end) || start === end))
    throw new Error('靜音起訖須為不同時間，或同時留空。');
  let trigger: ReminderTrigger;
  if (kind === 'once') {
    const local = new Date(date + 'T' + time + ':00');
    const localDate = [
      local.getFullYear(),
      String(local.getMonth() + 1).padStart(2, '0'),
      String(local.getDate()).padStart(2, '0'),
    ].join('-');
    if (
      !Number.isFinite(local.getTime()) ||
      localDate !== date ||
      local.getHours() !== Number(time.slice(0, 2)) ||
      local <= new Date()
    )
      throw new Error('請填寫未來的有效日期與本機時間。');
    trigger = { kind, at: local.toISOString() };
  } else if (kind === 'event') trigger = { kind, event };
  else if (kind === 'weekly') {
    if (!weekdays.length) throw new Error('請選擇星期。');
    trigger = { kind, time, weekdays };
  } else trigger = { kind, time };
  return {
    type: 'create_rule',
    goal_id,
    authorized: true,
    trigger,
    timezone,
    condition,
    channels,
    cooldown_minutes: Number(cooldown),
    quiet: start ? { start, end } : null,
  };
}

type PushEnvironment = 'development' | 'production' | null;

export async function resolvePushEnvironment(ios: {
  debug: boolean;
  profile: () => Promise<PushEnvironment>;
  isStoreBuild: () => Promise<boolean>;
}): Promise<PushEnvironment> {
  const environment = await ios.profile();
  if (environment === 'development') return environment;
  if (ios.debug) return null;
  if (environment !== null) return environment;

  // TestFlight and App Store installs can lack embedded.mobileprovision.
  // Their APNs tokens use production even when StoreKit reports sandbox.
  return (await ios.isStoreBuild()) ? 'production' : null;
}

async function readNativeValue<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    // Report the failed registration step without exposing the native error payload.
    return null;
  }
}

export async function deviceRegistration(native: {
  request: () => Promise<{ granted: boolean }>;
  environment: () => Promise<PushEnvironment>;
  token: () => Promise<{ type: string; data: unknown }>;
}): Promise<Extract<ReminderAction, { type: 'register_device' }>> {
  const permission = await readNativeValue(native.request);
  if (!permission) throw new Error('無法確認通知權限，請稍後再試。');
  if (!permission.granted) throw new Error('未允許通知，請在系統設定中開啟。');

  const environment = await readNativeValue(native.environment);
  if (environment !== 'development' && environment !== 'production') {
    throw new Error('無法確認此版本的 APNs 簽署環境。');
  }

  const token = await readNativeValue(native.token);
  if (
    token?.type !== 'ios' ||
    typeof token.data !== 'string' ||
    !/^(?:[a-f\d]{2}){16,256}$/iu.test(token.data)
  ) {
    throw new Error('無法取得 APNs 裝置權杖。');
  }
  return {
    type: 'register_device',
    token: token.data,
    environment: environment === 'development' ? 'sandbox' : 'production',
  };
}

export function notificationId(data: unknown) {
  if (!data || typeof data !== 'object' || !('notification_id' in data)) return;
  const id = data.notification_id;
  if (typeof id === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu.test(id)) return id;
}
