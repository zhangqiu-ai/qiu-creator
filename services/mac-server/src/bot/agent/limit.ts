import { costUsd, type AiModelPrice } from '@qiu-creator/contracts';
import { outputLimit, retryLimit } from '../../ai/provider.js';
import type { Ceiling } from '../../ai/spending.js';

/** Times the model is asked in one attempt. */
export const MAX_STEPS = 8;

/** A usual step, rounded up from what was measured (QC-289: 8,500 in, a few hundred out). */
const STEP = { input: 12_000, output: 1_500 };
/** The longest answer asked for, for a step that writes. */
export const ANSWER = 16_000;
/**
 * A step that looks up or tells what was found: a few hundred tokens of words
 * or calls, and room to think. Cut off, it is asked again with twice as much.
 */
export const LOOK_ANSWER = 4_000;
export const LOOK_THINKING = 4_000;
/** What is held back before a call is sent: a long question, and the answer asked for again with twice the room. */
const HELD = { input: 30_000, output: retryLimit(outputLimit('gemini', ANSWER)) };
const USUAL_USD = 0.5;
const MOST_USD = 3;
/** Counts where nobody knows the price. */
const TOKENS = 600_000;

/**
 * The most one attempt may spend, whatever it is asked; it stops a loop that
 * does not stop by itself.
 *
 * US$0.50 is some 17 times a usual turn of the default model. A call is only
 * sent when its worst case still fits (spending.ts), so for a dearer model that
 * would end a turn early, at some prices before its first step. There it is
 * what MAX_STEPS usual steps cost, plus what the last one holds back:
 *
 *   max(0.50, 8 × (12,000 in + 1,500 out) + (30,000 in + 48,384 out)), at most 3
 *
 * e.g. US$0.75/3.75 per million → 0.50, 4/20 → 1.71, 5/30 → 2.44, 8/40 → 3.
 */
export function turnLimit(price: AiModelPrice | null): Ceiling {
  const whole =
    price === null
      ? 0
      : MAX_STEPS * costUsd(price, STEP.input, STEP.output) +
        costUsd(price, HELD.input, HELD.output);
  return { usd: Math.min(MOST_USD, Math.max(USUAL_USD, whole)), tokens: TOKENS };
}
