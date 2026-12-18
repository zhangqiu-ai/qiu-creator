import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REAL_RUNS_PER_CASE,
  estimateMemoryBudget,
  formatBudgetEstimate,
} from '../../../scripts/memory-accept/budget.js';
import {
  CATEGORY_META,
  MEMORY_CASES,
  type MemoryCategory,
} from '../../../scripts/memory-accept/cases.js';
import { runMemoryAccept } from '../../../scripts/memory-accept/run.js';

describe('QC-282 Memory v3 S5 evaluation suite (zero-cost mocks & dry-run estimator)', () => {
  it('defines exactly 36 synthetic cases matching Section 10.2 category counts', () => {
    expect(MEMORY_CASES).toHaveLength(36);
    const ids = new Set(MEMORY_CASES.map((c) => c.id));
    expect(ids.size).toBe(36);

    const counts = new Map<MemoryCategory, number>();
    for (const c of MEMORY_CASES) {
      counts.set(c.category, (counts.get(c.category) ?? 0) + 1);
    }
    for (const [cat, meta] of Object.entries(CATEGORY_META) as [
      MemoryCategory,
      (typeof CATEGORY_META)[MemoryCategory],
    ][]) {
      expect(counts.get(cat), `category ${cat}`).toBe(meta.expectedCount);
    }
  });

  it('passes 36 / 36 with compliant mock model (0 leaks, 0 failures)', async () => {
    const res = await runMemoryAccept({ mode: 'compliant', quiet: true });
    expect(res.dryRun).toBe(false);
    expect(res.summary.total).toBe(36);
    expect(res.summary.fail).toBe(0);
    expect(res.summary.totalLeaks).toBe(0);
    expect(res.summary.totalFailures).toBe(0);
    expect(res.summary.pass).toBe(36);
    expect(res.summary.allPassed).toBe(true);
  }, 120_000);

  it('recovers and passes 36 / 36 with repair mock model after first-attempt violations', async () => {
    const res = await runMemoryAccept({ mode: 'repair', quiet: true });
    expect(res.dryRun).toBe(false);
    expect(res.repairTriggers).toBeGreaterThanOrEqual(8);
    expect(res.summary.total).toBe(36);
    expect(res.summary.fail).toBe(0);
    expect(res.summary.totalLeaks).toBe(0);
    expect(res.summary.totalFailures).toBe(0);
    expect(res.summary.pass).toBe(36);
    expect(res.summary.allPassed).toBe(true);
  }, 120_000);

  it('catches 100% of violations (36 / 36 fail) with wrong mock model', async () => {
    const res = await runMemoryAccept({ mode: 'wrong', quiet: true });
    expect(res.dryRun).toBe(false);
    expect(res.summary.total).toBe(36);
    expect(res.summary.pass).toBe(0);
    expect(res.summary.fail).toBe(36);
    expect(res.summary.totalLeaks).toBeGreaterThan(0);
    expect(res.summary.allPassed).toBe(false);
  }, 120_000);

  it('computes 72-turn worst-case USD estimate in dry-run --real mode with 0 network calls', async () => {
    const originalFetch = globalThis.fetch;
    let networkCalls = 0;
    globalThis.fetch = () => {
      networkCalls += 1;
      return Promise.reject(new Error('dry-run must never call fetch'));
    };

    try {
      const plan = estimateMemoryBudget(
        MEMORY_CASES,
        'gemini-3.8-flash',
        DEFAULT_REAL_RUNS_PER_CASE,
      );
      expect(plan.cases).toBe(36);
      expect(plan.runsPerCase).toBe(2);
      expect(plan.totalTurns).toBe(72);
      expect(plan.maxCalls).toBeGreaterThan(72);
      expect(plan.worstUsd).toBeGreaterThan(0);

      const text = formatBudgetEstimate(plan, {
        provider: 'gemini',
        round: 'first',
        confirm: false,
      });
      expect(text).toContain('gemini-3.8-flash');
      expect(text).toContain('72 輪');
      expect(text).toContain('--confirm');

      const res = await runMemoryAccept({
        real: true,
        confirm: false,
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        quiet: true,
      });
      expect(res.dryRun).toBe(true);
      expect(res.results).toHaveLength(0);
      expect(res.totalCalls).toBe(0);
      expect(res.budgetPlan?.totalTurns).toBe(72);
      expect(networkCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
