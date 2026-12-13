import { isDeepStrictEqual } from 'node:util';
import {
  ReminderActionSchema,
  type ReminderGoal,
  type ReminderRule,
  type ReminderState,
} from '@qiu-creator/contracts';
import { sha256Hex } from '@qiu-creator/domain';
import { foldForSearch } from '@qiu-creator/domain/search';
import { z } from 'zod';
import type { Principal } from '../auth/token-service.js';
import { ServiceError } from '../errors.js';
import type { ReminderService } from '../reminders/service.js';

type Lang = 'zh-Hant' | 'zh-Hans' | 'en';
const inputSchema = z.object({
  action: z.enum([
    'reminder_create',
    'reminder_list',
    'reminder_update',
    'reminder_cancel',
    'reminder_resume',
  ]),
  title: z.string().trim(),
  query: z.string().trim(),
  frequency: z.string().trim(),
  time: z.string().trim(),
  weekdays: z.array(z.number()),
  channels: z.array(z.string()),
  timezone: z.string().trim(),
  condition: z.string().trim(),
});
export type ReminderInput = z.infer<typeof inputSchema>;
export interface ReminderPending {
  input: ReminderInput;
  timezone: string;
  digest: string;
}

type Config = Pick<
  ReminderRule,
  'trigger' | 'timezone' | 'condition' | 'channels' | 'cooldown_minutes' | 'quiet'
>;
interface Target {
  goal: ReminderGoal;
  rule: ReminderRule;
}
interface Change {
  title: string;
  target?: Target;
  replacement?: Config;
}

function translate(lang: Lang) {
  return (hant: string, hans: string, en: string) =>
    lang === 'en' ? en : lang === 'zh-Hans' ? hans : hant;
}

function config({
  trigger,
  timezone,
  condition,
  channels,
  cooldown_minutes,
  quiet,
}: Config): Config {
  return { trigger, timezone, condition, channels, cooldown_minutes, quiet };
}

function describe(rule: Config, lang: Lang) {
  const t = translate(lang);
  const { trigger, timezone, channels, condition, quiet, cooldown_minutes } = rule;
  const days = t(
    '週日 週一 週二 週三 週四 週五 週六',
    '周日 周一 周二 周三 周四 周五 周六',
    'Sun Mon Tue Wed Thu Fri Sat',
  ).split(' ');
  function schedule() {
    switch (trigger.kind) {
      case 'daily':
        return t('每天', '每天', 'Daily') + ' ' + trigger.time;
      case 'weekly':
        return (
          t('每', '每', 'Weekly ') +
          trigger.weekdays.map((d) => days[d]).join(', ') +
          ' ' +
          trigger.time
        );
      case 'once':
        return (
          t('單次', '单次', 'Once') +
          ' ' +
          new Intl.DateTimeFormat('en-CA', {
            timeZone: timezone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
            timeZoneName: 'longOffset',
          }).format(Date.parse(trigger.at))
        );
      case 'event':
        return {
          published: t('標記發布', '标记发布', 'Marked published'),
          work_updated: t('作品更新', '作品更新', 'Work updated'),
          task_finished: t('任務結束', '任务结束', 'Task finished'),
        }[trigger.event];
    }
  }
  return [
    schedule() + ' (' + timezone + ')',
    {
      always: t('無條件', '无条件', 'Always'),
      not_published_today: t('當天無發布紀錄', '当天无发布记录', 'No publication recorded today'),
      work_unpublished: t('作品未發布', '作品未发布', 'Work unpublished'),
      task_incomplete: t('任務未完成', '任务未完成', 'Task incomplete'),
    }[condition],
    channels
      .map((c) =>
        c === 'mac'
          ? 'Mac'
          : t('所有已登記的行動裝置', '所有已登记的移动设备', 'All registered mobile devices'),
      )
      .join(' + '),
    quiet && t('安靜時段 ', '静默时段 ', 'Quiet hours ') + quiet.start + '–' + quiet.end,
    cooldown_minutes &&
      t('間隔 ', '间隔 ', 'Cooldown ') + String(cooldown_minutes) + t(' 分鐘', ' 分钟', ' min'),
  ]
    .filter(Boolean)
    .join(' · ');
}

function registration(state: ReminderState, actor: Principal, lang: Lang) {
  const t = translate(lang);
  if (actor.kind !== 'device')
    return t(
      'Mac 無法確認手機登記情況，請在要接收通知的裝置上確認登記。',
      'Mac 无法确认手机登记情况，请在要接收通知的设备上确认登记。',
      'Check registration on each mobile device that should receive notifications.',
    );
  return state.device_registered
    ? t('此裝置已登記。', '此设备已登记。', 'This device is registered.')
    : t(
        '此裝置尚未登記。可先設定，再到提醒設定登記此裝置。',
        '此设备尚未登记。可先设置，再到提醒设置登记此设备。',
        'This device is not registered. You can save the reminder now and register in reminder settings.',
      );
}

function expired(rule: Config) {
  return rule.trigger.kind === 'once' && Date.parse(rule.trigger.at) <= Date.now();
}

function proposal(
  input: ReminderInput,
  actor: Principal,
  lang: Lang,
  zone: string,
  old?: ReminderRule,
): Config | string {
  const t = translate(lang);
  const timezone = input.timezone || old?.timezone || zone;
  // Intl also accepts ambiguous abbreviations such as CST.
  if (!/^(?:UTC|GMT|[A-Za-z_]+\/[\w+./-]+)$/u.test(timezone) || timezone.length > 100)
    return t(
      '請指定時區，例如 Asia/Taipei。',
      '请指定时区，例如 Asia/Taipei。',
      'Specify a time zone such as Asia/Taipei.',
    );
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    return t('請確認時區名稱。', '请确认时区名称。', 'Check the time zone name.');
  }
  const prev = old?.trigger;
  const kind = input.frequency || prev?.kind;
  if (kind !== 'daily' && kind !== 'weekly' && kind !== 'once')
    return t(
      '要提醒一次、每天還是每週？',
      '要提醒一次、每天还是每周？',
      'Should this run once, daily or weekly?',
    );
  const weekdays = input.weekdays.length
    ? [...input.weekdays].sort((a, b) => a - b)
    : prev?.kind === 'weekly'
      ? prev.weekdays
      : [];
  if ((kind === 'weekly' && !weekdays.length) || (kind !== 'weekly' && input.weekdays.length))
    return t(
      '請確認每週要在哪幾天提醒。',
      '请确认每周要在哪几天提醒。',
      'Which weekdays should the weekly reminder use?',
    );
  const time = input.time || (prev && 'time' in prev ? prev.time : '');
  const at = input.time || (prev?.kind === 'once' && timezone === old?.timezone ? prev.at : '');
  const trigger =
    kind === 'once' ? { kind, at } : kind === 'weekly' ? { kind, time, weekdays } : { kind, time };
  const channels = input.channels.length
    ? input.channels
    : (old?.channels ?? [actor.kind === 'device' ? 'mobile' : 'mac']);
  const condition = input.condition || old?.condition || 'always';
  if (condition !== 'always' && condition !== 'not_published_today')
    return t(
      '請選擇無條件或當天無發布紀錄。',
      '请选择无条件或当天无发布记录。',
      'Choose always or only when no publication is recorded today.',
    );
  const parsed = ReminderActionSchema.safeParse({
    // A new goal only gets its real ID after confirmation.
    type: 'create_rule',
    goal_id: old?.goal_id ?? '00000000-0000-4000-8000-000000000000',
    authorized: true,
    trigger,
    timezone,
    condition,
    channels,
    cooldown_minutes: old?.cooldown_minutes ?? 0,
    quiet: old?.quiet ?? null,
  });
  if (!parsed.success || parsed.data.type !== 'create_rule') {
    if (!parsed.success && parsed.error.issues.some((i) => i.path[0] === 'channels'))
      return t(
        '請選擇 Mac、行動裝置或兩者。',
        '请选择 Mac、移动设备或两者。',
        'Choose Mac, mobile or both.',
      );
    if (kind === 'daily' || (kind === 'weekly' && !time))
      return t(
        '要幾點提醒？請使用 HH:mm。',
        '要几点提醒？请使用 HH:mm。',
        'What time should the reminder run (HH:mm)?',
      );
    return kind === 'once'
      ? t(
          '請提供單次提醒的日期、時間與 UTC 偏移量。',
          '请提供单次提醒的日期、时间与 UTC 偏移量。',
          'Give a date and time with a UTC offset for the one-time reminder.',
        )
      : t(
          '請確認提醒時間（HH:mm）及每週日期。',
          '请确认提醒时间（HH:mm）及每周日期。',
          'Check the time (HH:mm) and any weekdays.',
        );
  }
  const result = config({ ...parsed.data, quiet: parsed.data.quiet ?? null });
  if (expired(result))
    return t('請提供未來的提醒時間。', '请提供未来的提醒时间。', 'Choose a future reminder time.');
  if (kind === 'once' && input.time && !at.endsWith('Z')) {
    const offset = new Intl.DateTimeFormat('en', { timeZone: timezone, timeZoneName: 'longOffset' })
      .formatToParts(Date.parse(at))
      .find((p) => p.type === 'timeZoneName')?.value;
    if ((offset === 'GMT' ? '+00:00' : offset?.slice(3)) !== at.slice(-6))
      return t(
        '時間偏移量與指定時區不符，請確認。',
        '时间偏移量与指定时区不符，请确认。',
        'The UTC offset does not match the time zone. Please clarify.',
      );
  }
  return result;
}

function sameConfig(left: Config, right: Config) {
  function normalize(rule: Config) {
    const { trigger, channels } = rule;
    return {
      ...config(rule),
      channels: [...channels].sort(),
      trigger:
        trigger.kind === 'weekly'
          ? { ...trigger, weekdays: [...trigger.weekdays].sort() }
          : trigger.kind === 'once'
            ? { ...trigger, at: Date.parse(trigger.at) }
            : trigger,
    };
  }
  return isDeepStrictEqual(normalize(left), normalize(right));
}

function review(
  state: ReminderState,
  actor: Principal,
  input: ReminderInput,
  lang: Lang,
  timezone: string,
): { reply: string; change?: Change } {
  const t = translate(lang);
  const { action } = input;
  const query = foldForSearch(input.query);
  const matches = state.goals.filter((g) => foldForSearch(g.title).includes(query));
  const rulesFor = (goal: ReminderGoal) => state.rules.filter((r) => r.goal_id === goal.id);
  const none = t(
    '找不到相符的提醒，請確認完整名稱。',
    '找不到相符的提醒，请确认完整名称。',
    'No matching reminder. Check the full name.',
  );
  const detail = (goal: ReminderGoal) => {
    const rules = rulesFor(goal);
    const lines = rules.map((rule) => {
      const status =
        goal.status === 'completed'
          ? t('已完成', '已完成', 'Completed')
          : !rule.authorized
            ? t('已停止', '已停止', 'Stopped')
            : rule.trigger.kind === 'once' && !rule.next_at
              ? t('已到期', '已到期', 'Elapsed')
              : t('已授權', '已授权', 'Authorized');
      return status + ' · ' + describe(rule, lang);
    });
    return (
      JSON.stringify(goal.title) +
      ' · ' +
      (lines.join('\n') || t('沒有規則', '没有规则', 'No rules'))
    );
  };
  if (action === 'reminder_list') {
    if (!matches.length)
      return { reply: query ? none : t('目前沒有提醒。', '目前没有提醒。', 'No reminders yet.') };
    const lines = matches.map(detail);
    if (matches.some((g) => rulesFor(g).some((r) => r.channels.includes('mobile'))))
      lines.push(registration(state, actor, lang));
    return { reply: lines.join('\n') };
  }

  let target: Target | undefined;
  if (action !== 'reminder_create') {
    if (!query)
      return {
        reply: t(
          '請提供原提醒的名稱。',
          '请提供原提醒的名称。',
          'What is the existing reminder called?',
        ),
      };
    const exact = matches.filter((g) => foldForSearch(g.title) === query);
    const goals = exact.length ? exact : matches;
    const [goal] = goals;
    if (!goal) return { reply: none };
    const rules = rulesFor(goal);
    const active = rules.filter((r) => r.authorized);
    const candidates = active.length ? active : rules;
    const [rule] = candidates;
    if (goals.length > 1 || candidates.length > 1)
      return {
        reply: [
          t(
            '找到多個目標或規則，請提供完整名稱或到提醒設定選擇。',
            '找到多个目标或规则，请提供完整名称或到提醒设置选择。',
            'Multiple goals or rules match. Give the full name or choose in reminder settings.',
          ),
          ...goals.map(detail),
        ].join('\n'),
      };
    if (!rule || goal.status !== 'active')
      return {
        reply: t(
          '這個目標已完成或沒有提醒規則。',
          '这个目标已完成或没有提醒规则。',
          'This goal is completed or has no reminder rule.',
        ),
      };
    if (action === 'reminder_resume') {
      if (rule.authorized)
        return {
          reply: t(
            '已有授權中的提醒。',
            '已有授权中的提醒。',
            'This reminder is already authorized.',
          ),
        };
      if (expired(rule))
        return {
          reply: t(
            '這次提醒已過期，請另設未來時間。',
            '这次提醒已过期，请另设未来时间。',
            'This reminder has expired. Set a new future time.',
          ),
        };
    } else if (!rule.authorized)
      return {
        reply: t(
          '提醒已停止，請先確認是否重新授權。',
          '提醒已停止，请先确认是否重新授权。',
          'The reminder is stopped. Confirm whether to resume first.',
        ),
      };
    target = { goal, rule };
  }
  const title = input.title || target?.goal.title || '';
  if (
    !ReminderActionSchema.safeParse({ type: 'create_goal', title }).success ||
    /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(title)
  )
    return {
      reply: t(
        '請提供單行提醒名稱（最多 240 字）。',
        '请提供单行提醒名称（最多 240 字）。',
        'Give a one-line reminder name (up to 240 characters).',
      ),
    };
  const lines: string[] = [];
  if (target) lines.push(JSON.stringify(target.goal.title) + ' · ' + describe(target.rule, lang));
  let replacement: Config | undefined;
  if (action === 'reminder_create' || action === 'reminder_update') {
    if (
      target &&
      (target.goal.memory_id ||
        target.goal.work_id ||
        target.goal.task_id ||
        target.rule.trigger.kind === 'event')
    )
      return {
        reply: t(
          '請在提醒設定中調整有關聯或事件觸發的提醒。',
          '请在提醒设置中调整有关联或事件触发的提醒。',
          'Edit linked or event reminders in reminder settings.',
        ),
      };
    if (
      state.goals.some(
        (g) =>
          (g.id !== target?.goal.id || g.title !== title) &&
          foldForSearch(g.title) === foldForSearch(title),
      )
    )
      return {
        reply: t(
          '已有同名目標，請改用其他名稱或指定原提醒。',
          '已有同名目标，请改用其他名称或指定原提醒。',
          'A goal with this name exists. Use a different name or specify the existing reminder.',
        ),
      };
    const proposed = proposal(input, actor, lang, timezone, target?.rule);
    if (typeof proposed === 'string') return { reply: proposed };
    if (target && title === target.goal.title && sameConfig(proposed, target.rule))
      return {
        reply: t(
          '設定相同，請說明要修改的內容。',
          '设置相同，请说明要修改的内容。',
          'Settings are unchanged. What should change?',
        ),
      };
    replacement = proposed;
    lines.push(JSON.stringify(title) + ' · ' + describe(proposed, lang));
  } else if (target) {
    // A request limited to one channel or time must not change a different rule.
    const hasSettings =
      input.time ||
      input.frequency ||
      input.weekdays.length ||
      input.channels.length ||
      input.condition ||
      input.timezone;
    const requested = hasSettings
      ? proposal(input, actor, lang, timezone, target.rule)
      : target.rule;
    if (
      title !== target.goal.title ||
      typeof requested === 'string' ||
      !sameConfig(requested, target.rule)
    )
      return {
        reply: t(
          '指定內容與原提醒不符，請核對名稱和規則。',
          '指定内容与原提醒不符，请核对名称和规则。',
          'The details do not match the existing reminder. Check its name and rule.',
        ),
      };
  }
  lines.unshift(
    {
      reminder_create: t(
        '確認建立並授權提醒？',
        '确认创建并授权提醒？',
        'Create and authorize this reminder?',
      ),
      reminder_update: t(
        '確認停止原規則並授權下方新提醒？',
        '确认停止原规则并授权下方新提醒？',
        'Stop the original rule and authorize the new reminder below?',
      ),
      reminder_cancel: t(
        '確認停止提醒並保留紀錄？',
        '确认停止提醒并保留记录？',
        'Stop this reminder and keep its history?',
      ),
      reminder_resume: t(
        '確認重新授權提醒？',
        '确认重新授权提醒？',
        'Authorize this reminder again?',
      ),
    }[action],
  );
  if (action !== 'reminder_cancel' && (replacement ?? target?.rule)?.channels.includes('mobile'))
    lines.push(registration(state, actor, lang));
  return { reply: lines.join('\n'), change: { title, target, replacement } };
}

// Bind approval to the resolved rule and its latest decision, including revoke/reauthorize
// cycles. Never persist notifications, device details or the raw model response.
function digest(state: ReminderState, actor: Principal, input: ReminderInput, change: Change) {
  const decision = state.decisions.find((d) => d.rule_id === change.target?.rule.id);
  return sha256Hex(
    JSON.stringify([actor.kind, actor.id, input, change, decision?.id, state.device_registered]),
  );
}

export function planReminder(
  service: ReminderService,
  actor: Principal,
  input: ReminderInput,
  lang: Lang,
  timezone: string,
): { reply: string; pending?: ReminderPending } {
  const state = service.list(actor);
  const clean = inputSchema.parse(input);
  const { reply, change } = review(state, actor, clean, lang, timezone);
  if (!change) return { reply };
  return {
    reply,
    pending: { input: clean, timezone, digest: digest(state, actor, clean, change) },
  };
}

// The caller owns the transaction. Throw on failed readback so all writes roll back.
export function confirmReminder(
  service: ReminderService,
  actor: Principal,
  pending: ReminderPending,
  lang: Lang,
): string {
  const t = translate(lang);
  const before = service.list(actor);
  const input = inputSchema.parse(pending.input);
  const { change } = review(before, actor, input, lang, pending.timezone);
  if (
    input.action === 'reminder_list' ||
    !change ||
    pending.digest !== digest(before, actor, input, change)
  )
    throw new ServiceError(
      409,
      'revision_conflict',
      t(
        '提醒已變更或過期，請重新確認。',
        '提醒已变更或过期，请重新确认。',
        'The reminder changed or expired. Please confirm again.',
      ),
    );
  const { title, target, replacement } = change;
  const resume = input.action === 'reminder_resume';
  function mismatch(): never {
    throw new ServiceError(
      409,
      'revision_conflict',
      t('無法核對提醒結果。', '无法核对提醒结果。', 'Could not verify the reminder.'),
    );
  }
  if (target)
    service.apply({ type: 'authorize', rule_id: target.rule.id, authorized: resume }, actor);
  let goalId = target?.goal.id;
  if (replacement) {
    if (!target || title !== target.goal.title) {
      const created = service.apply({ type: 'create_goal', title }, actor);
      goalId = created.goals.find(
        (g) => g.title === title && !before.goals.some((old) => old.id === g.id),
      )?.id;
    }
    if (!goalId) return mismatch();
    service.apply(
      { type: 'create_rule', goal_id: goalId, authorized: true, ...replacement },
      actor,
    );
  }
  const after = service.list(actor);
  const goal = after.goals.find((g) => g.id === goalId);
  if (!goal || goal.title !== title || goal.status !== 'active') return mismatch();
  const original = after.rules.find((r) => r.id === target?.rule.id);
  if (
    target &&
    (!original || original.goal_id !== target.goal.id || original.authorized !== resume)
  )
    return mismatch();

  // At most the confirmed rule may remain live, even after a change of goal.
  const live = after.rules.filter(
    (r) => r.authorized && (r.goal_id === goal.id || r.goal_id === target?.goal.id),
  );
  const expected = replacement ?? target?.rule;
  const rule = replacement ? live[0] : original;
  if (
    !expected ||
    !rule ||
    rule.goal_id !== goal.id ||
    live.length !== (input.action === 'reminder_cancel' ? 0 : 1) ||
    (replacement && before.rules.some((r) => r.id === rule.id)) ||
    (rule.authorized && rule.trigger.kind !== 'event' && !rule.next_at) ||
    !sameConfig(rule, expected)
  )
    return mismatch();
  const status = {
    reminder_create: t('已建立並授權提醒', '已创建并授权提醒', 'Reminder created and authorized'),
    reminder_update: t(
      '已停止原規則並更新提醒',
      '已停止原规则并更新提醒',
      'Original rule stopped and reminder updated',
    ),
    reminder_cancel: t(
      '已停止提醒，保留紀錄',
      '已停止提醒，保留记录',
      'Reminder stopped and history retained',
    ),
    reminder_resume: t('已重新授權提醒', '已重新授权提醒', 'Reminder authorized again'),
  }[input.action];
  const result = [status, JSON.stringify(goal.title), describe(rule, lang)].join(' · ');
  return rule.authorized && rule.channels.includes('mobile')
    ? result + '\n' + registration(after, actor, lang)
    : result;
}
