import { randomUUID } from 'node:crypto';
import type { Db } from '../db/database.js';
import type { ChangeFeed } from '../events/change-feed.js';

export type ProactiveLang = 'zh-Hans' | 'zh-Hant' | 'en';

function hasBotTasksTable(db: Db): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bot_tasks'").get();
}

/**
 * Determine the best natural language for a proactive reminder check-in.
 * Prefers ASCII-only English titles -> 'en', otherwise the most recent Bot turn's
 * interface_language / language, falling back to 'zh-Hant'.
 */
export function detectReminderLanguage(db: Db, goalTitle: string): ProactiveLang {
  const trimmed = goalTitle.trim();
  if (trimmed && !/[\p{Script=Han}]/u.test(trimmed) && /[a-zA-Z]/u.test(trimmed)) {
    return 'en';
  }
  if (hasBotTasksTable(db)) {
    const row = db
      .prepare<[], { interface_language: string | null; language: string | null }>(
        `SELECT
          json_extract(request, '$.interface_language') AS interface_language,
          json_extract(request, '$.language') AS language
        FROM bot_tasks
        WHERE coalesce(json_extract(request, '$.channel'), 'bot') = 'bot'
          AND coalesce(json_extract(state, '$.task.origin'), 'user') != 'proactive_reminder'
        ORDER BY seq DESC
        LIMIT 1`,
      )
      .get();
    const candidate =
      row?.language && row.language !== 'follow' ? row.language : row?.interface_language;
    if (candidate === 'zh-Hans' || candidate === 'zh-Hant' || candidate === 'en') {
      return candidate;
    }
  }
  return 'zh-Hant';
}

/**
 * Craft warm, natural, human-like proactive check-in copy shared across
 * the Bot chat history and notification alerts.
 */
export function formatProactiveReminderMessage(
  goalTitle: string,
  lang: ProactiveLang,
  extraContext?: string,
): string {
  const title = goalTitle.trim();
  const base =
    lang === 'en'
      ? `Hey, it's time for "${title}" — ready to jump in?`
      : lang === 'zh-Hans'
        ? `到点啦～之前约好这个时候提醒你「${title}」，现在方便开始吗？`
        : `到點啦～之前約好這個時候提醒你「${title}」，現在方便開始嗎？`;
  const extra = extraContext?.trim();
  return extra ? `${base}\n${extra}` : base;
}

/**
 * Idempotently insert a proactive Bot assistant message into `bot_tasks`
 * when a reminder fires, and emit `bot.changed` so Mobile and Mac chats refresh live.
 * Returns the inserted task ID if newly created, or null if already recorded.
 */
export function insertProactiveBotMessage(
  db: Db,
  feed: ChangeFeed | undefined,
  params: {
    ruleId: string;
    occurrence: string;
    at: string;
    message: string;
  },
): string | null {
  if (!hasBotTasksTable(db)) return null;
  const id = randomUUID();
  const requestKey = `proactive:${params.ruleId}:${params.occurrence}`;
  const request = JSON.stringify({
    text: `[proactive_reminder:${params.ruleId}]`,
    idempotency_key: requestKey,
  });
  const state = JSON.stringify({
    task: {
      id,
      seq: 0,
      origin: 'proactive_reminder',
      text: '',
      reply: params.message,
      status: 'succeeded',
      work_id: null,
      work_title: null,
      steps: [],
      created_at: params.at,
      updated_at: params.at,
      next_run_at: null,
      engine: 'local',
    },
    phase: 'done',
    claimed: false,
    revision: null,
    remaining: [],
    targets: [],
    watch: false,
    deadline: null,
  });
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO bot_tasks(id,actor,request_key,request,state,due_at,job_id)
       VALUES (?,'owner',?,?,?,NULL,NULL)`,
    )
    .run(id, requestKey, request, state);
  if (result.changes > 0) {
    feed?.record('system', 'bot', 'bot.changed', {
      task_id: id,
      origin: 'proactive_reminder',
      rule_id: params.ruleId,
    });
    return id;
  }
  return null;
}
