import { AI_PRICE_TABLE, costUsd } from '../../packages/contracts/src/index.js';
import type { Question } from './types.js';

/** Plan section 3: at most this many calls for one turn. */
export const CALLS_PER_TURN = 8;
/**
 * What one call is taken to be when nothing was measured yet: instructions,
 * tools, history and a long work going in; a whole article coming out. Only
 * for the estimate; the limit itself is kept call by call (ai-budget/meter.ts).
 */
export const CALL_TOKENS = { input: 30_000, output: 8_000 };

/** Ten questions, at least one of every kind, long and short: run first, to learn what one costs. */
export const SAMPLE = ['D01', 'D26', 'F06', 'F14', 'M04', 'M30', 'W01', 'R01', 'H06', 'L02'];
/**
 * The most the sample may cost. With no measurement the worst case is far above
 * what questions really take, so the sample goes by this instead: the ledger
 * stops it there, whatever happens.
 */
export const SAMPLE_USD = 2;
/** More than the sample needs a measured price of at least this many turns. */
const MEASURED_TURNS = 10;
/** Questions differ; the rest may cost more than the sample did. */
const MARGIN = 1.3;

export interface Plan {
  questions: number;
  turns: number;
  maxCalls: number;
  usd: number;
  /** `measured`: from what earlier runs cost; `capped`: not measured, held to `SAMPLE_USD`. */
  basis: 'measured' | 'capped';
  /** Every call as many and as large as allowed. */
  worstUsd: number;
  /** Dollars per turn the estimate goes by; null when nothing was measured. */
  turnUsd: number | null;
}

/** Faulty-provider questions always use the fake: they cost nothing. */
export const needsModel = (q: Question): boolean => q.fault === undefined;

export function planRun(
  questions: readonly Question[],
  model: string,
  measured: { turns: number; usd: number } | null,
): Plan {
  const price = Object.hasOwn(AI_PRICE_TABLE, model) ? AI_PRICE_TABLE[model] : undefined;
  if (price === undefined) throw new Error(`沒有 ${model} 的價格，算不出費用，所以不能跑真實模型`);
  const real = questions.filter(needsModel);
  const turns = real.reduce((sum, q) => sum + q.turns.length, 0);
  const known = measured !== null && measured.turns >= MEASURED_TURNS;
  const worstUsd = turns * CALLS_PER_TURN * costUsd(price, CALL_TOKENS.input, CALL_TOKENS.output);
  const turnUsd = known ? measured.usd * MARGIN : null;
  return {
    questions: real.length,
    turns,
    maxCalls: turns * CALLS_PER_TURN,
    usd: turnUsd === null ? Math.min(worstUsd, SAMPLE_USD) : turns * turnUsd,
    basis: known ? 'measured' : 'capped',
    worstUsd,
    turnUsd,
  };
}

/** Why a run may not start; null when it may. */
export function refusal(
  plan: Plan,
  run: { confirm: boolean; leftUsd: number; capUsd: number | null },
): string | null {
  if (plan.basis === 'capped' && plan.questions > SAMPLE.length)
    return `還沒有這個模型的實測費用：先跑 --sample（${String(SAMPLE.length)} 題）`;
  const most = Math.min(run.leftUsd, run.capUsd ?? Infinity);
  if (plan.usd > most)
    return `預估 US$${plan.usd.toFixed(4)} 超過可用的 US$${most.toFixed(4)}，不開跑`;
  if (!run.confirm) return '還沒有 --confirm：以上只是預估，沒有呼叫任何模型';
  return null;
}

/** The money ran out, or something only the author can settle: no further question is asked. */
export class MustStop extends Error {}
