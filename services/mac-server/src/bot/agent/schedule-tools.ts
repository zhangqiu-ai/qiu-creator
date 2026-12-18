import { AiProviderSchema, type AiProvider, type BotCardOf } from '@qiu-creator/contracts';
import { z } from 'zod';
import {
  computeNextRunAt,
  estimateScheduleMaxCostUsd,
  formatScheduleWhen,
} from '../brief-schedules.js';
import { tool, ToolError, type ToolOutcome } from './tool.js';

export interface SchedulePending {
  op: 'create' | 'update';
  schedule_id?: string | undefined;
  name: string;
  prompt: string;
  days: number[];
  time: string;
  timezone: string;
  provider: AiProvider;
  model: string;
  data_scope: string;
  max_cost_usd: number;
}

const author_words = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .describe('照抄作者這次訊息裡要求做這件事的那一句。');

export const scheduleManage = tool({
  name: 'schedule_manage',
  label: (t) => t('安排定期工作', '安排定期工作', 'Manage scheduled work'),
  level: 'confirm',
  covers: [],
  description:
    '建立、修改、暫停或恢復需要呼叫 AI 模型的定期工作（例如每週一整理上週發布的作品，或把既有提醒改成由 AI 自動整理）。建立與修改一律先出確認卡，寫明時間、會送出的資料範圍、模型與每次最高費用，作者確認後才生效；暫停與恢復在作者明確要求時直接生效並可撤銷。',
  schema: z.strictObject({
    op: z.enum(['create', 'update', 'pause', 'resume']),
    name: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe('定期工作的名稱，例如「每週一整理上週發布的作品」'),
    query: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe('要修改、暫停或恢復的既有定期工作關鍵字'),
    prompt: z.string().trim().min(1).max(4000).optional().describe('到點時要執行的只讀整理指示'),
    days: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .optional()
      .describe('星期幾執行（0=週日，1=週一…6=週六）'),
    time: z
      .string()
      .regex(/^\d{2}:\d{2}$/u)
      .optional()
      .describe('當地時間 HH:mm，例如 09:00 或 17:00'),
    provider: AiProviderSchema.optional(),
    model: z.string().trim().min(1).max(100).optional(),
    data_scope: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe(
        '會送到雲端 AI 的資料範圍白話說明，例如「上週作品的標題、項目和發布時間，不含正文和圖片」',
      ),
    author_words,
  }),
  kind: () => 'remind',
  run: (input, ctx): ToolOutcome => {
    const { t, lang, zone, now, briefSchedules } = ctx;

    if (input.op === 'pause' || input.op === 'resume') {
      const target =
        briefSchedules.findSchedule(input.query ?? input.name ?? '') ??
        (briefSchedules.listSchedules().length === 1
          ? briefSchedules.listSchedules()[0]
          : undefined);
      if (target === undefined) {
        throw new ToolError(
          t(
            '找不到符合的定期工作，請說清楚要調整哪一個。',
            '找不到符合的定期工作，请说清楚要调整哪一个。',
            'Could not find a matching scheduled job.',
          ),
        );
      }
      const nextPaused = input.op === 'pause';
      const before = target.paused;
      if (before !== nextPaused) {
        briefSchedules.patchSchedule(target.id, { paused: nextPaused });
      }
      return {
        data: {
          done: true,
          schedule_id: target.id,
          name: target.name,
          paused: nextPaused,
        },
        detail: target.name,
        done: [
          {
            work_id: null,
            undo: {
              kind: 'schedule_pause',
              schedule_id: target.id,
              before,
              after: nextPaused,
            },
            change: {
              what: 'reminder',
              label: nextPaused
                ? t('已暫停定期工作', '已暂停定期工作', 'Scheduled work paused')
                : t('已恢復定期工作', '已恢复定期工作', 'Scheduled work resumed'),
              note: `${target.name} · ${formatScheduleWhen(target.days, target.time, lang)}`,
              platform: null,
              state: 'done',
              from_revision: null,
              to_revision: null,
            },
          },
        ],
      };
    }

    // Create or Update: ALWAYS requires a confirmation card showing Time, Data Scope, Model, Max Cost.
    const existing =
      input.op === 'update'
        ? (briefSchedules.findSchedule(input.query ?? input.name ?? '') ??
          (briefSchedules.listSchedules().length === 1
            ? briefSchedules.listSchedules()[0]
            : undefined))
        : undefined;
    if (input.op === 'update' && existing === undefined) {
      throw new ToolError(
        t(
          '找不到要更改的定期工作。',
          '找不到要更改的定期工作。',
          'Could not find the scheduled job to update.',
        ),
      );
    }

    const days = input.days ?? existing?.days ?? [1];
    const time = input.time ?? existing?.time ?? '09:00';
    const provider: AiProvider = input.provider ?? existing?.provider ?? ctx.provider.provider;
    const model =
      input.model ??
      existing?.model ??
      ctx.provider.model ??
      ctx.ai.providerStatus(provider).text_model;
    const name =
      input.name ?? existing?.name ?? t('定期整理作品', '定期整理作品', 'Scheduled work roundup');
    const prompt = input.prompt ?? existing?.prompt ?? input.author_words;
    const dataScope =
      input.data_scope ??
      existing?.data_scope ??
      t(
        '相關作品的標題、項目和發布時間，不含正文和圖片',
        '相关作品的标题、项目和发布时间，不含正文和图片',
        'Titles, projects and publish times of matching works. No body text or images.',
      );
    const maxCost = estimateScheduleMaxCostUsd(model);
    const whenText = formatScheduleWhen(days, time, lang);
    const previousWhen =
      existing !== undefined ? formatScheduleWhen(existing.days, existing.time, lang) : null;
    const nextRunAt = computeNextRunAt(days, time, zone, now);

    const pending: SchedulePending = {
      op: input.op,
      schedule_id: existing?.id,
      name,
      prompt,
      days,
      time,
      timezone: zone,
      provider,
      model,
      data_scope: dataScope,
      max_cost_usd: maxCost,
    };

    const card: Omit<
      BotCardOf<'confirmation'>,
      'kind' | 'id' | 'expires_at' | 'state' | 'outcome' | 'change'
    > = {
      action: 'scheduled_work',
      question:
        input.op === 'update'
          ? t('要改成這樣嗎？', '要改成这样吗？', 'Change it to this?')
          : t('要定期做這件事嗎？', '要定期做这件事吗？', 'Do this on a schedule?'),
      subject: name,
      works: [],
      works_total: 0,
      when: whenText,
      next_run_at: nextRunAt,
      effects: [
        dataScope,
        t(
          '只讀，不會改作品。隨時可以暫停。',
          '只读，不会改作品。随时可以暂停。',
          'Read only. It never changes your works. Pause any time.',
        ),
      ],
      cost_max_usd: maxCost,
      schedule: {
        days,
        time,
        timezone: zone,
        provider,
        model,
        data_scope: dataScope,
        previous_when: previousWhen !== whenText ? previousWhen : null,
      },
      undoable: false,
      confirm_label:
        input.op === 'update'
          ? t('確認更改', '确认更改', 'Confirm change')
          : t('定期做', '定期做', 'Schedule'),
    };

    return {
      data: {
        waiting_for_author: true,
        when: whenText,
        next_run_at: nextRunAt,
        model,
        data_scope: dataScope,
        cost_max_usd: maxCost,
      },
      detail: name,
      propose: {
        about: `schedule:${existing?.id ?? name}`,
        pending: { kind: 'schedule', data: pending },
        card,
      },
    };
  },
});
