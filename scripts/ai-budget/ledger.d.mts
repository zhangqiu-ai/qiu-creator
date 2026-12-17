export const LIMIT_USD: number;
export const FIRST_ROUND_USD: number;
export const DEFAULT_LEDGER: string;
export class BudgetReached extends Error {}
export type Round = 'first' | 'rerun';
export interface LedgerRun {
  id: string;
  suite: string;
  model: string;
  round: Round;
  started_at: string;
  ended_at: string | null;
  turns: number;
  note: string | null;
  calls: number;
  failed: number;
  unknown: number;
  usd: number;
}
export interface Call {
  state: 'held' | 'paid' | 'failed';
  usd: number;
  input: number | null;
  output: number | null;
  /** Of `input`, what the provider had kept; null when it did not say. */
  cached: number | null;
  /** Until the answer was complete, and until its first piece. */
  ms: number | null;
  firstMs: number | null;
  note: string | null;
}
export interface Ledger {
  file: string;
  left(round: Round): number;
  spentUsd(run?: string): number;
  start(run: { id: string; suite: string; model: string; round: Round; capUsd: number }): void;
  finish(id: string, end: { turns: number; note?: string | null }): void;
  hold(run: string, model: string, usd: number): number;
  settle(
    id: number,
    paid: {
      usd: number;
      state?: 'paid' | 'failed';
      input?: number | null;
      output?: number | null;
      note?: string | null;
      ms?: number | null;
      firstMs?: number | null;
      cached?: number | null;
    },
  ): void;
  note(id: number, note: string, ms?: number | null, firstMs?: number | null): void;
  calls(run: string): Call[];
  refused(run: string): string | null;
  count(run: string, state: 'held' | 'paid' | 'failed' | 'refused'): number;
  perTurn(suite: string, model: string): { turns: number; usd: number } | null;
  runs(): LedgerRun[];
  close(): void;
}
export function createLedger(file?: string, limitUsd?: number): void;
export function openLedger(file?: string): Ledger;
