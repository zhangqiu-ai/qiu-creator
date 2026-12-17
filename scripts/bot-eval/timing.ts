import type { TurnRecord } from './harness.js';
import type { Outcome } from './report.js';
import type { Category, Question } from './types.js';

/**
 * How long the author waits. A table of its own: a slow right answer is still
 * right, and a fast wrong one no better for it.
 */
export const FIRST_WORD_MS = 5_000;

const QUERIES: readonly Category[] = ['dates', 'find', 'limits'];
/** Looking something up and saying it: what should feel immediate. */
export const isSimple = (q: Question, i: number): boolean =>
  QUERIES.includes(q.category) && (q.turns[i]?.writes ?? []).length === 0 && q.fault === undefined;

export const middle = (values: readonly number[], part: number): number | null => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? null;
};
export const seconds = (n: number | null): string =>
  n === null ? '—' : `${(n / 1000).toFixed(1)} s`;

interface Row {
  id: string;
  turn: TurnRecord;
  simple: boolean;
}
const rowsOf = (outcomes: readonly Outcome[]): Row[] =>
  outcomes.flatMap((o) =>
    o.turns.map((turn, i) => ({
      id: o.turns.length > 1 ? `${o.question.id}-${String(i + 1)}` : o.question.id,
      turn,
      simple: isSimple(o.question, i),
    })),
  );

const sum = (values: readonly (number | null)[]): number | null =>
  values.length === 0 || values.every((v) => v === null)
    ? null
    : values.reduce<number>((a, v) => a + (v ?? 0), 0);
const count = (n: number | null): string => (n === null ? '—' : n.toLocaleString('en-US'));
const mark = ({ simple, turn }: Row): string =>
  !simple ? '' : turn.firstMs !== null && turn.firstMs <= FIRST_WORD_MS ? '達標' : '太慢';

export function timingLine(outcomes: readonly Outcome[]): string {
  const rows = rowsOf(outcomes);
  const firsts = rows.map((r) => r.turn.firstMs).filter((n): n is number => n !== null);
  const simple = rows.filter((r) => r.simple);
  const met = simple.filter((r) => mark(r) === '達標').length;
  return `第一個字：中位 ${seconds(middle(firsts, 0.5))}、九成 ${seconds(middle(firsts, 0.9))}；簡單查詢 ${String(FIRST_WORD_MS / 1000)} 秒內：${String(met)}／${String(simple.length)} 輪`;
}

export function timingTable(outcomes: readonly Outcome[]): string[] {
  return [
    '## 回應時間（不影響對錯）',
    '',
    `${timingLine(outcomes)}。快取欄是供應商說有命中的輸入 token；「—」是沒有量到或供應商沒有說。`,
    '',
    '| 題 | 第一個字 | 完成 | 往返 | 每次往返 | 輸入 token | 快取命中 | 輸出 token | 簡單查詢 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rowsOf(outcomes).map((r) => {
      const { calls, firstMs, doneMs } = r.turn;
      return `| ${[
        r.id,
        seconds(firstMs),
        seconds(doneMs),
        calls.length === 0 ? '—' : String(calls.length),
        calls.length === 0 ? '—' : calls.map((c) => seconds(c.ms).replace(' s', '')).join('、'),
        count(sum(calls.map((c) => c.input))),
        count(sum(calls.map((c) => c.cached))),
        count(sum(calls.map((c) => c.output))),
        mark(r),
      ].join(' | ')} |`;
    }),
  ];
}
