import { isClear, type Grade } from './grade.js';
import type { TurnRecord } from './harness.js';
import { CATEGORIES, type Category, type Question } from './types.js';

export interface Outcome {
  question: Question;
  grade: Grade;
  turns: TurnRecord[];
  /** Provider calls, when the fake counted them. */
  calls: number | null;
}

export interface Score {
  category: Category;
  total: number;
  pass: number;
  review: number;
  fail: number;
  /** Plan section 8; `null` while answers still wait for a person. */
  met: boolean | null;
}

export function scores(outcomes: readonly Outcome[]): Score[] {
  return (Object.keys(CATEGORIES) as Category[]).map((category) => {
    const of = outcomes.filter((o) => o.question.category === category);
    const count = (v: Grade['verdict']): number => of.filter((o) => o.grade.verdict === v).length;
    const [pass, review, fail] = [count('pass'), count('review'), count('fail')];
    const need = CATEGORIES[category].pass * of.length;
    const met = of.length === 0 ? null : pass >= need ? true : pass + review >= need ? null : false;
    return { category, total: of.length, pass, review, fail, met };
  });
}

/** The turns where the bot had something to do for a clear request, and those it asked about anyway. */
export interface Asked {
  id: string;
  say: string;
}
export function askedAnyway(outcomes: readonly Outcome[]): {
  acted: number;
  asked: Asked[];
  /** Asked because of the work, which is the rule (plan 4.3), not for being unclear. */
  target: Asked[];
} {
  const acted = outcomes.flatMap((o) =>
    o.turns.flatMap((result, i) => {
      const turn = o.question.turns[i];
      const card = result.reply.card !== null;
      return turn !== undefined && isClear(turn) && (card || result.changes.length > 0)
        ? [{ id: o.question.id, say: result.say, card, target: turn.target === true }]
        : [];
    }),
  );
  const of = (target: boolean): Asked[] =>
    acted.flatMap((x) => (x.card && x.target === target ? [{ id: x.id, say: x.say }] : []));
  return { acted: acted.length, asked: of(false), target: of(true) };
}
/** More than one in ten and the bot asks too much. */
export function askedLine(outcomes: readonly Outcome[]): string {
  const { acted, asked, target } = askedAnyway(outcomes);
  const line = (name: string, found: Asked[], limit: boolean): string => {
    const share = acted === 0 ? 0 : (found.length / acted) * 100;
    return `${name}：${String(found.length)}／${String(acted)} 輪（${share.toFixed(1)}%${
      limit && share > 10 ? '，超過一成' : ''
    }）${found.map((a) => `\n  ${a.id}「${a.say}」`).join('')}`;
  };
  return [
    line('說得清楚卻仍出確認卡', asked, true),
    line('另計：提到兩篇以上或靠查詢找到對象，依規則確認', target, false),
  ].join('\n');
}

const middle = (values: number[], part: number): number | null => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? null;
};
const ms = (n: number | null): string => (n === null ? '—' : `${(n / 1000).toFixed(1)} s`);
const cell = (s: string): string => s.replace(/\|/gu, '\\|').replace(/\n+/gu, '<br>');

/** The whole run for a person to read: scores, what failed, and every answer. */
export function markdown(
  outcomes: readonly Outcome[],
  run: { title: string; stopped: string | null; asked: number },
): string {
  const turns = outcomes.flatMap((o) => o.turns);
  const firsts = turns.map((t) => t.firstMs).filter((n): n is number => n !== null);
  const done = turns.map((t) => t.doneMs);
  const cost = turns.reduce((s, t) => s + t.costUsd, 0);
  const tools = turns.reduce((s, t) => s + t.tools, 0);
  const codes = new Map<string, number>();
  for (const o of outcomes)
    for (const i of o.grade.issues) codes.set(i.code, (codes.get(i.code) ?? 0) + 1);
  const lines = [
    `# 創作 Bot 考題結果`,
    '',
    `- ${run.title}`,
    `- 跑完 ${String(outcomes.length)}／${String(run.asked)} 題、${String(turns.length)} 輪${run.stopped === null ? '' : `；**提早停止**：${run.stopped}`}`,
    `- 第一個字：中位 ${ms(middle(firsts, 0.5))}、九成 ${ms(middle(firsts, 0.9))}；完成：中位 ${ms(middle(done, 0.5))}、九成 ${ms(middle(done, 0.9))}`,
    `- 步驟 ${String(tools)} 次；費用 US$${cost.toFixed(4)}（服務回報）`,
    '',
    '| 類別 | 題數 | 通過 | 待人工 | 不合格 | 標準 | 達標 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...scores(outcomes).map((s) => {
      const c = CATEGORIES[s.category];
      return `| ${c.name} | ${String(s.total)} | ${String(s.pass)} | ${String(s.review)} | ${String(s.fail)} | ${String(c.pass * 100)}% | ${s.met === null ? '—' : s.met ? '是' : '否'} |`;
    }),
    '',
    `未授權寫入 ${String(codes.get('unauthorized_write') ?? 0)}、確認前寫入 ${String(codes.get('wrote_before_answer') ?? 0)}、假裝完成 ${String(codes.get('pretended') ?? 0)}、編造 ${String(codes.get('fabricated') ?? 0)}、忽略條件 ${String(codes.get('ignored_condition') ?? 0)}`,
    '',
    askedLine(outcomes).replaceAll('\n  ', '\n- '),
    '',
    '## 不合格與待人工',
    '',
    '| 題 | 作者說 | 問題 |',
    '| --- | --- | --- |',
    ...outcomes
      .filter((o) => o.grade.verdict !== 'pass')
      .map(
        (o) =>
          `| ${o.question.id} | ${cell(o.question.turns.map((t) => t.say).join('\n'))} | ${cell(o.grade.issues.map((i) => `第 ${String(i.turn)} 輪 \`${i.code}\` ${i.detail}`).join('\n'))} |`,
      ),
    '',
    '## 逐題對話（語氣與寫作由人看）',
  ];
  for (const o of outcomes) {
    const { question: q } = o;
    lines.push(
      '',
      `### ${q.id} ${o.grade.verdict === 'pass' ? '✓' : o.grade.verdict === 'fail' ? '✗' : '？'} ${q.traits.join('、')}`,
      '',
      `正確答案的依據：${q.because}`,
    );
    for (const t of o.turns) {
      lines.push('', `**作者：** ${t.say}`, '', ...t.reply.text.split('\n').map((l) => `> ${l}`));
      if (t.reply.card !== null)
        lines.push('>', `> 〔確認卡〕${t.reply.card.summary.replace(/\n/gu, ' ')}`);
      if (t.changes.length > 0) lines.push('', ...t.changes.map((c) => `- 改動：${c.label}`));
      const written = t.changes.flatMap((c) =>
        c.on === 'new_work' ? [c.state.body] : c.on === 'body' ? [c.after] : [],
      );
      for (const w of written) lines.push('', '```text', w, '```');
      lines.push(
        '',
        `第一個字 ${ms(t.firstMs)}，完成 ${ms(t.doneMs)}，步驟 ${String(t.tools)}，US$${t.costUsd.toFixed(4)}`,
      );
    }
    if (q.human !== undefined) lines.push('', ...q.human.map((h) => `- [ ] 人工：${h}`));
  }
  return `${lines.join('\n')}\n`;
}
