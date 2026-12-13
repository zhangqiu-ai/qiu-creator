import { mt, MemoryInputError } from '../i18n/memory.ts';
import type {
  ReminderAction,
  ReminderRule,
  ReminderState,
  ReminderTrigger,
  ReminderChannel,
  ReminderCondition,
} from '@qiu-creator/contracts';

import { getLocale, intlLocale } from '../i18n/index.ts';

export function ruleLabels() {
  const events = {
    work_updated: mt('workUpdated'),
    task_finished: mt('taskFinished'),
    published: mt('published'),
  };
  const conditions = {
    always: mt('always'),
    not_published_today: mt('notToday'),
    work_unpublished: mt('unpublished'),
    task_incomplete: mt('incomplete'),
  };
  const days =
    getLocale() === 'en'
      ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      : ['日', '一', '二', '三', '四', '五', '六'];
  const channelNames = { mac: 'Mac', mobile: mt('mobile') };
  return { events, conditions, days, channelNames };
}
export function ruleSummary(
  rule: Pick<
    ReminderRule,
    'trigger' | 'condition' | 'channels' | 'quiet' | 'cooldown_minutes' | 'timezone'
  >,
) {
  const { events, conditions, days, channelNames } = ruleLabels();
  const separator = getLocale() === 'en' ? ', ' : '、';
  const t = rule.trigger;
  const when =
    t.kind === 'daily'
      ? mt('dailyAt', { time: t.time })
      : t.kind === 'weekly'
        ? mt('weeklyAt', { days: t.weekdays.map((d) => days[d]).join(separator), time: t.time })
        : t.kind === 'once'
          ? new Date(t.at).toLocaleString(intlLocale(getLocale()), { timeZone: rule.timezone })
          : events[t.event];
  return [
    when + ' · ' + rule.timezone,
    conditions[rule.condition] + ' · ' + rule.channels.map((c) => channelNames[c]).join(separator),
    mt('interval', { minutes: rule.cooldown_minutes }) +
      (rule.quiet ? ' · ' + mt('quietHours', rule.quiet) : ''),
  ].join('\n');
}

export interface RuleDraft {
  kind: ReminderTrigger['kind'];
  time: string;
  date: string;
  weekdays: number[];
  event: Extract<ReminderTrigger, { kind: 'event' }>['event'];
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
    throw new MemoryInputError('badZone');
  }
  const validTime = (s: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(s);
  if (kind !== 'event' && !validTime(time)) throw new MemoryInputError('badTime');
  if (!channels.length) throw new MemoryInputError('noChannel');
  if (!/^\d+$/u.test(cooldown) || Number(cooldown) > 525600)
    throw new MemoryInputError('badInterval');
  if ((start || end) && (!validTime(start) || !validTime(end) || start === end))
    throw new MemoryInputError('badQuiet');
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
      throw new MemoryInputError('badDate');
    trigger = { kind, at: local.toISOString() };
  } else if (kind === 'event') trigger = { kind, event };
  else if (kind === 'weekly') {
    if (!weekdays.length) throw new MemoryInputError('noDays');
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

export const LOCAL_REMINDER_PREFIX = 'qc-reminder-';

export const FOREGROUND_NOTIFICATION_BEHAVIOR = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
  shouldSetBadge: false,
} as const;

export const IOS_NOTIFICATION_PERMISSIONS_REQUEST = {
  ios: {
    allowAlert: true,
    allowSound: true,
    allowBadge: false,
  },
} as const;

/**
 * Convert JavaScript weekday (`0 = Sunday .. 6 = Saturday`, used by ReminderRule.trigger.weekdays)
 * to iOS NSDateComponents / Expo WeeklyTriggerInput weekday (`1 = Sunday .. 7 = Saturday`).
 */
export function jsWeekdayToIosWeekday(jsWeekday: number): number {
  if (!Number.isInteger(jsWeekday) || jsWeekday < 0 || jsWeekday > 6) {
    throw new RangeError(`Invalid JS weekday: ${String(jsWeekday)}`);
  }
  return jsWeekday + 1;
}

export type LocalReminderTrigger =
  | { type: 'daily'; hour: number; minute: number }
  | { type: 'weekly'; weekday: number; hour: number; minute: number }
  | { type: 'date'; date: Date }
  | {
      type: 'calendar';
      hour: number;
      minute: number;
      weekday?: number;
      timezone: string;
      repeats: true;
    };

export interface LocalReminderRequest {
  identifier: string;
  content: {
    title: string;
    body: string;
    sound: 'default';
    data: {
      reminder_rule_id: string;
      goal_id: string;
      source: 'local_schedule';
    };
  };
  trigger: LocalReminderTrigger;
}

function parseHourMinute(hhmm: string): { hour: number; minute: number } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/u.exec(hhmm.trim());
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function buildLocalReminderRequests(
  state: Pick<ReminderState, 'goals' | 'rules'>,
  options?: {
    now?: number;
    deviceTimezone?: string;
    bodyText?: string;
  },
): LocalReminderRequest[] {
  const now = options?.now ?? Date.now();
  const deviceZone = options?.deviceTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const goalsById = new Map(state.goals.map((g) => [g.id, g]));
  const requests: LocalReminderRequest[] = [];

  for (const rule of state.rules) {
    if (!rule.authorized) continue;
    if (!rule.channels.includes('mobile')) continue;
    if (rule.condition !== 'always' || rule.quiet !== null) continue;
    const goal = goalsById.get(rule.goal_id);
    if (!goal || goal.status !== 'active') continue;

    const title = goal.title.trim();
    const body = options?.bodyText ?? mt('localAlertBody', { title });
    const content: LocalReminderRequest['content'] = {
      title,
      body,
      sound: 'default',
      data: {
        reminder_rule_id: rule.id,
        goal_id: goal.id,
        source: 'local_schedule',
      },
    };
    const sameZone = !deviceZone || rule.timezone === deviceZone;
    const trigger = rule.trigger;

    if (trigger.kind === 'daily') {
      const hm = parseHourMinute(trigger.time);
      if (!hm) continue;
      requests.push({
        identifier: `${LOCAL_REMINDER_PREFIX}${rule.id}`,
        content,
        trigger: sameZone
          ? { type: 'daily', hour: hm.hour, minute: hm.minute }
          : {
              type: 'calendar',
              hour: hm.hour,
              minute: hm.minute,
              timezone: rule.timezone,
              repeats: true,
            },
      });
    } else if (trigger.kind === 'weekly') {
      const hm = parseHourMinute(trigger.time);
      if (!hm) continue;
      const sortedDays = [...new Set(trigger.weekdays)].sort((a, b) => a - b);
      for (const jsDay of sortedDays) {
        if (jsDay < 0 || jsDay > 6) continue;
        const weekday = jsWeekdayToIosWeekday(jsDay);
        requests.push({
          identifier: `${LOCAL_REMINDER_PREFIX}${rule.id}-w${String(weekday)}`,
          content,
          trigger: sameZone
            ? { type: 'weekly', weekday, hour: hm.hour, minute: hm.minute }
            : {
                type: 'calendar',
                weekday,
                hour: hm.hour,
                minute: hm.minute,
                timezone: rule.timezone,
                repeats: true,
              },
        });
      }
    } else if (trigger.kind === 'once') {
      const targetMs = Date.parse(rule.next_at ?? trigger.at);
      if (!Number.isFinite(targetMs) || targetMs <= now) continue;
      requests.push({
        identifier: `${LOCAL_REMINDER_PREFIX}${rule.id}`,
        content,
        trigger: { type: 'date', date: new Date(targetMs) },
      });
    }
  }

  return requests;
}

export interface NotificationPermissionSnapshot {
  granted: boolean;
  status?: string;
  ios?: {
    status?: number;
    allowsSound?: boolean | null;
  };
}

/**
 * iOS UNAuthorizationStatus values from expo-notifications:
 * 0 = NOT_DETERMINED, 1 = DENIED, 2 = AUTHORIZED, 3 = PROVISIONAL, 4 = EPHEMERAL.
 */
export function classifyNotificationPermission(
  permission: NotificationPermissionSnapshot,
): 'authorized' | 'undetermined' | 'denied' {
  const iosStatus = permission.ios?.status;
  if (permission.granted || iosStatus === 2 || iosStatus === 3 || iosStatus === 4) {
    return 'authorized';
  }
  if (iosStatus === 0 || (iosStatus === undefined && permission.status === 'undetermined')) {
    return 'undetermined';
  }
  return 'denied';
}

export interface ReminderApiPort {
  list: () => Promise<ReminderState>;
  apply: (action: ReminderAction) => Promise<ReminderState>;
}

export interface LocalNotificationSchedulerPort {
  getPermissionsAsync: () => Promise<NotificationPermissionSnapshot>;
  getAllScheduledNotificationsAsync: () => Promise<ReadonlyArray<{ identifier: string }>>;
  cancelScheduledNotificationAsync: (identifier: string) => Promise<void>;
  scheduleNotificationAsync: (request: LocalReminderRequest) => Promise<string>;
}

let syncChain: Promise<void> = Promise.resolve();

function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = syncChain.then(fn, fn);
  syncChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export async function syncLocalReminderNotifications(
  api: ReminderApiPort,
  scheduler: LocalNotificationSchedulerPort,
  options?: {
    state?: ReminderState;
    now?: number;
    deviceTimezone?: string;
    permissionOverride?: NotificationPermissionSnapshot;
  },
): Promise<{ scheduled: number; syncedAt: string | null }> {
  return runSerialized(async () => {
    const now = options?.now ?? Date.now();
    const permission =
      options?.permissionOverride ?? (await readNativeValue(scheduler.getPermissionsAsync));
    if (!permission || classifyNotificationPermission(permission) !== 'authorized') {
      const existing = await readNativeValue(scheduler.getAllScheduledNotificationsAsync);
      if (existing) {
        for (const req of existing) {
          if (req.identifier.startsWith(LOCAL_REMINDER_PREFIX)) {
            await readNativeValue(() => scheduler.cancelScheduledNotificationAsync(req.identifier));
          }
        }
      }
      return { scheduled: 0, syncedAt: null };
    }

    const snapshot = options?.state ?? (await api.list());
    const existing = (await readNativeValue(scheduler.getAllScheduledNotificationsAsync)) ?? [];
    for (const req of existing) {
      if (req.identifier.startsWith(LOCAL_REMINDER_PREFIX)) {
        await readNativeValue(() => scheduler.cancelScheduledNotificationAsync(req.identifier));
      }
    }

    const desired = buildLocalReminderRequests(snapshot, {
      now,
      deviceTimezone: options?.deviceTimezone,
    });
    for (const request of desired) {
      await scheduler.scheduleNotificationAsync(request);
    }

    const syncedAt = snapshot.synced_at ?? new Date(now).toISOString();
    await readNativeValue(() => api.apply({ type: 'sync_local', local_synced_at: syncedAt }));
    return { scheduled: desired.length, syncedAt };
  });
}

export interface MobileReminderRuntimePort {
  scheduler: LocalNotificationSchedulerPort;
  requestPermissions: (
    request: typeof IOS_NOTIFICATION_PERMISSIONS_REQUEST,
  ) => Promise<NotificationPermissionSnapshot>;
  environment: () => Promise<PushEnvironment>;
  token: () => Promise<{ type: string; data: unknown }>;
  confirmEnablePrompt: (copy: {
    title: string;
    body: string;
    cancelText: string;
    confirmText: string;
  }) => Promise<boolean>;
  confirmDeniedPrompt: (copy: {
    title: string;
    body: string;
    cancelText: string;
    openSettingsText: string;
  }) => Promise<boolean>;
  openSettings: () => Promise<void>;
}

async function registerApnsSilently(
  api: ReminderApiPort,
  runtime: Pick<MobileReminderRuntimePort, 'environment' | 'token'>,
  syncedAt: string | null,
): Promise<void> {
  try {
    const registration = await deviceRegistration({
      request: () => Promise.resolve({ granted: true }),
      environment: runtime.environment,
      token: runtime.token,
    });
    await api.apply({
      ...registration,
      ...(syncedAt ? { local_synced_at: syncedAt } : {}),
    });
  } catch {
    // Simulator or unsigned debug builds without APNs still run local notifications cleanly.
  }
}

export async function ensureMobileReminderReady(
  api: ReminderApiPort,
  runtime: MobileReminderRuntimePort,
  options: {
    interactive: boolean;
    state?: ReminderState;
    now?: number;
    deviceTimezone?: string;
  },
): Promise<'ready' | 'undetermined' | 'declined' | 'denied'> {
  const permission = await readNativeValue(runtime.scheduler.getPermissionsAsync);
  const currentStatus = permission ? classifyNotificationPermission(permission) : 'undetermined';

  if (currentStatus === 'authorized') {
    if (permission?.ios?.allowsSound === false) {
      await readNativeValue(() => runtime.requestPermissions(IOS_NOTIFICATION_PERMISSIONS_REQUEST));
    }
    const synced = await syncLocalReminderNotifications(api, runtime.scheduler, {
      state: options.state,
      now: options.now,
      deviceTimezone: options.deviceTimezone,
      permissionOverride: permission ?? { granted: true },
    });
    await registerApnsSilently(api, runtime, synced.syncedAt);
    return 'ready';
  }

  if (!options.interactive) {
    return currentStatus;
  }

  if (currentStatus === 'undetermined') {
    const confirmed = await runtime.confirmEnablePrompt({
      title: mt('jitPromptTitle'),
      body: mt('jitPromptBody'),
      cancelText: mt('jitNotNow'),
      confirmText: mt('jitAllow'),
    });
    if (!confirmed) {
      return 'declined';
    }
    const nextPerm = await readNativeValue(() =>
      runtime.requestPermissions(IOS_NOTIFICATION_PERMISSIONS_REQUEST),
    );
    if (nextPerm && classifyNotificationPermission(nextPerm) === 'authorized') {
      const synced = await syncLocalReminderNotifications(api, runtime.scheduler, {
        state: options.state,
        now: options.now,
        deviceTimezone: options.deviceTimezone,
        permissionOverride: nextPerm,
      });
      await registerApnsSilently(api, runtime, synced.syncedAt);
      return 'ready';
    }
    return 'denied';
  }

  const wantsSettings = await runtime.confirmDeniedPrompt({
    title: mt('deniedPromptTitle'),
    body: mt('deniedPromptBody'),
    cancelText: mt('deniedLater'),
    openSettingsText: mt('openSystemSettings'),
  });
  if (wantsSettings) {
    await readNativeValue(runtime.openSettings);
  }
  return 'denied';
}

export function inspectReminderNotification(input: {
  identifier?: string;
  triggerType?: string;
  payload?: unknown;
  data?: unknown;
}): { isReminder: boolean; ackId?: string } {
  const ackId =
    input.triggerType === 'push'
      ? (notificationId(input.payload) ?? notificationId(input.data))
      : undefined;
  if (ackId) {
    return { isReminder: true, ackId };
  }
  const isLocal =
    Boolean(input.identifier?.startsWith(LOCAL_REMINDER_PREFIX)) ||
    (!!input.data &&
      typeof input.data === 'object' &&
      'source' in input.data &&
      input.data.source === 'local_schedule');
  return { isReminder: isLocal };
}
