import { AI_PRICE_TABLE, costUsd, type AiModelPrice } from '../../packages/contracts/src/index.js';
import { MEMORY_PROMPT_VERSION } from '../../services/mac-server/src/memory/prompt.js';
import type { CaseStep, MemoryCase } from './cases.js';

/** Section 10.2: every model runs each of the 36 cases twice (72 turns). */
export const DEFAULT_REAL_RUNS_PER_CASE = 2;

/**
 * Conservative worst-case token ceiling per LLM call for dry-run estimation:
 * covers up to 6,000-char `<作者記憶>` block + system instructions + work
 * markdown input, and a full draft / rewrite / JSON output.
 */
export const MEMORY_CALL_TOKENS = { input: 8_000, output: 2_500 } as const;

/** Worst-case LLM calls a single case step can make (including mac-server retries). */
export function maxCallsForStep(step: CaseStep): number {
  switch (step.kind) {
    case 'extract':
      return 3; // initial + up to 2 rule/length rewrites
    case 'draft':
    case 'rewrite':
    case 'conversation':
    case 'bot':
      return 2; // initial + up to 1 reviewer / format / tool retry
    case 'suggest':
      return 1; // no rewrite loop
    case 'forget_memory':
    case 'correct_memory':
      return 0; // local HTTP memory API only
  }
}

export interface MemoryBudgetPlan {
  model: string;
  price: AiModelPrice;
  promptVersion: number;
  cases: number;
  runsPerCase: number;
  /** Total case runs (`cases * runsPerCase`, 72 for the full 36×2 suite). */
  totalTurns: number;
  /** Total AI steps across all runs. */
  totalAiSteps: number;
  /** Worst-case LLM call ceiling across all runs. */
  maxCalls: number;
  /** Worst-case USD cost if every call hits `MEMORY_CALL_TOKENS`. */
  worstUsd: number;
  /** Worst-case USD per single case run. */
  worstUsdPerTurn: number;
}

export function estimateMemoryBudget(
  cases: readonly MemoryCase[],
  model: string,
  runsPerCase = DEFAULT_REAL_RUNS_PER_CASE,
): MemoryBudgetPlan {
  const price = Object.hasOwn(AI_PRICE_TABLE, model) ? AI_PRICE_TABLE[model] : undefined;
  if (price === undefined) {
    throw new Error(`AI_PRICE_TABLE 沒有 ${model} 的價格，算不出費用，拒絕執行真實模型`);
  }
  const aiStepsPerPass = cases.reduce(
    (sum, c) => sum + c.steps.filter((s) => maxCallsForStep(s) > 0).length,
    0,
  );
  const maxCallsPerPass = cases.reduce(
    (sum, c) => sum + c.steps.reduce((s, step) => s + maxCallsForStep(step), 0),
    0,
  );
  const totalTurns = cases.length * runsPerCase;
  const totalAiSteps = aiStepsPerPass * runsPerCase;
  const maxCalls = maxCallsPerPass * runsPerCase;
  const perCallUsd = costUsd(price, MEMORY_CALL_TOKENS.input, MEMORY_CALL_TOKENS.output);
  const worstUsd = maxCalls * perCallUsd;
  return {
    model,
    price,
    promptVersion: MEMORY_PROMPT_VERSION,
    cases: cases.length,
    runsPerCase,
    totalTurns,
    totalAiSteps,
    maxCalls,
    worstUsd,
    worstUsdPerTurn: totalTurns > 0 ? worstUsd / totalTurns : 0,
  };
}

export function formatBudgetEstimate(
  plan: MemoryBudgetPlan,
  options: {
    provider: string;
    round: 'first' | 'rerun';
    confirm: boolean;
    ledgerStatus?: { spentUsd: number; leftUsd: number } | null;
  },
): string {
  const lines = [
    '記憶驗收真實模型費用預估（Memory v3 · S5）：',
    `  供應商 / 模型  ${options.provider} / ${plan.model}`,
    `  提示詞版本     MEMORY_PROMPT_VERSION = ${String(plan.promptVersion)}`,
    `  考題與輪數     ${String(plan.cases)} 題 × ${String(plan.runsPerCase)} 次 = ${String(plan.totalTurns)} 輪（${String(plan.totalAiSteps)} 個 AI 步驟）`,
    `  最壞呼叫上限   ${String(plan.maxCalls)} 次（每呼以 ${String(MEMORY_CALL_TOKENS.input)} in / ${String(MEMORY_CALL_TOKENS.output)} out tokens 計）`,
    `  單價（/Mtok）  輸入 US$${plan.price.input_per_mtok.toFixed(2)}，輸出 US$${plan.price.output_per_mtok.toFixed(2)}`,
    `  最壞預估費用   US$${plan.worstUsd.toFixed(4)}（平均每輪最壞 US$${plan.worstUsdPerTurn.toFixed(4)}）`,
  ];
  if (options.ledgerStatus !== undefined && options.ledgerStatus !== null) {
    lines.push(
      `  費用帳狀態     已用 US$${options.ledgerStatus.spentUsd.toFixed(4)}，${options.round === 'first' ? '第一輪' : '連同重跑'}還可用 US$${options.ledgerStatus.leftUsd.toFixed(4)}`,
    );
  }
  lines.push('  送出的內容     100% 合成作品與合成記憶，無任何使用者真實資料');
  if (!options.confirm) {
    lines.push('還沒有 --confirm：以上只是 dry-run 預估，沒有發出任何網路請求。');
  }
  return lines.join('\n');
}
