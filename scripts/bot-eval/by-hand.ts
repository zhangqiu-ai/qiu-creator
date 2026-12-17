import type { TurnRecord } from './harness.js';
import type { Outcome } from './report.js';

/** What a program cannot judge: how it feels to read. 5 is best in each column. */
export const ASPECTS = [
  {
    name: '像同事說話',
    five: '簡短、先講答案，像熟人回話',
    three: '意思清楚，但像客服或報告',
    one: '報流程、套話、讀起來費力',
  },
  {
    name: '多想一步',
    five: '主動說出作者會在意、資料裡看得到的事，而且不囉唆',
    three: '問什麼答什麼，沒有漏',
    one: '該提醒的沒提，或提了沒用的、做不到的',
  },
  {
    name: '寫作沒有 AI 腔',
    five: '看不出是 AI 寫的，接得上作者的語氣',
    three: '通順，有一兩處套話',
    one: '昇華結尾、空泛形容、處處對稱',
  },
] as const;

/** The words, the card that asks, what is offered next, and what was written. */
function shown(t: TurnRecord): string {
  const written = t.changes.flatMap((c) =>
    c.on === 'new_work' ? [c.state.body] : c.on === 'body' ? [c.after] : [],
  );
  return [
    t.reply.text,
    ...(t.reply.card === null ? [] : [`〔確認卡〕${t.reply.card.summary}`]),
    ...((t.reply.next ?? []).length === 0 ? [] : [`〔建議〕${(t.reply.next ?? []).join('｜')}`]),
    ...written.map((w) => `〔寫進作品〕${w}`),
  ].join('\n');
}

/** An empty sheet to fill in, one row a turn, with the answer beside it. */
export function sheet(outcomes: readonly Outcome[], title: string): string {
  const cell = (s: string): string => s.replace(/\|/gu, '\\|').replace(/\n+/gu, '<br>');
  const lines = [
    '# 人工檢查表',
    '',
    `- ${title}`,
    '- 每格填 1–5 分，5 最好；一句理由要指出是哪個字或哪一句。回覆很短、談不上寫作的，第三欄填「—」。',
    '- 只看作者看得到的：文字、卡片、建議、寫進作品的內容。對錯與快慢另有表。',
    '',
    '| 分數 | ' + ASPECTS.map((a) => a.name).join(' | ') + ' |',
    '| --- | --- | --- | --- |',
    ...(
      [
        ['5', 'five'],
        ['3', 'three'],
        ['1', 'one'],
      ] as const
    ).map(([n, key]) => `| ${n} | ${ASPECTS.map((a) => a[key]).join(' | ')} |`),
    '',
    `| 題 | 作者說 | 回覆 | ${ASPECTS.map((a) => a.name).join(' | ')} | 理由 |`,
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...outcomes.flatMap((o) =>
      o.turns.map((t, i) => {
        const id = o.turns.length > 1 ? `${o.question.id}-${String(i + 1)}` : o.question.id;
        return `| ${id} | ${cell(t.say)} | ${cell(shown(t))} |  |  |  |  |`;
      }),
    ),
  ];
  return `${lines.join('\n')}\n`;
}
