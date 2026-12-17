import { AI_PRICE_TABLE, costUsd } from '../../packages/contracts/src/index.js';
import type { Question } from './types.js';

/** Plan section 3: at most this many calls for one turn. */
export const CALLS_PER_TURN = 8;
/**
 * The most one call is allowed to be, for the estimate: instructions, tools,
 * history and a long work going in; a whole article coming out.
 */
export const CALL_TOKENS = { input: 30_000, output: 8_000 };

export interface Plan {
  model: string;
  questions: number;
  turns: number;
  maxCalls: number;
  /** The most one turn can cost, and all of them. */
  turnUsd: number;
  maxUsd: number;
}

/** Faulty-provider questions always use the fake: they cost nothing. */
export const needsModel = (q: Question): boolean => q.fault === undefined;

export function planRun(questions: readonly Question[], model: string, repeat: number): Plan {
  const price = Object.hasOwn(AI_PRICE_TABLE, model) ? AI_PRICE_TABLE[model] : undefined;
  if (price === undefined)
    throw new Error(`沒有 ${model} 的價格，無法估算費用，所以不能跑真實模型`);
  const real = questions.filter(needsModel);
  const turns = real.reduce((sum, q) => sum + q.turns.length, 0) * repeat;
  const turnUsd = CALLS_PER_TURN * costUsd(price, CALL_TOKENS.input, CALL_TOKENS.output);
  return {
    model,
    questions: real.length,
    turns,
    maxCalls: turns * CALLS_PER_TURN,
    turnUsd,
    maxUsd: turns * turnUsd,
  };
}

export class LimitReached extends Error {}

/** Stops before a turn that could go over the limit, not after one that did. */
export class Wallet {
  private used = 0;
  constructor(
    readonly limitUsd: number,
    readonly turnUsd: number,
  ) {}
  get spentUsd(): number {
    return this.used;
  }
  add(usd: number): void {
    this.used += usd;
  }
  /** `running` is what the current question has spent so far. */
  check(running: number): void {
    if (this.used + running + this.turnUsd > this.limitUsd)
      throw new LimitReached(
        `已用 US$${(this.used + running).toFixed(4)}，下一輪最多 US$${this.turnUsd.toFixed(4)}，會超過上限 US$${this.limitUsd.toFixed(2)}`,
      );
  }
}

export interface RealOptions {
  real: boolean;
  confirm: boolean;
  maxUsd: number | null;
}

/** Whether real calls may start; the reason when they may not. */
export function mayCall(o: RealOptions, plan: Plan): { ok: true } | { ok: false; why: string } {
  if (!o.real) return { ok: false, why: '沒有 --real' };
  if (!o.confirm) return { ok: false, why: '還沒有 --confirm：以上只是預估，沒有呼叫任何模型' };
  if (o.maxUsd === null || !(o.maxUsd > 0))
    return { ok: false, why: '--confirm 要同時給 --max-usd <金額>' };
  if (o.maxUsd < plan.turnUsd)
    return { ok: false, why: `--max-usd 至少要夠一輪（US$${plan.turnUsd.toFixed(4)}）` };
  return { ok: true };
}
