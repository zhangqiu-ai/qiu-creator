import { costUsd, estimateTokens, type AiModelPrice } from '@qiu-creator/contracts';
import { ProviderError, providerError, type AiImage, type AiTextResult } from './provider.js';

/** `detail` of a call that was not sent because it could have cost more than its job may. */
export const SPEND_LIMIT = 'spending limit reached';

/** The most a job may spend; the tokens count where the price is unknown. */
export interface Ceiling {
  usd: number;
  tokens: number;
}

export interface Spent {
  input_tokens: number;
  output_tokens: number;
  /** Null when a call was made at an unknown price. */
  cost_usd: number | null;
}

interface Size {
  input_tokens: number;
  output_tokens: number;
}

/** What a picture can cost at most, in tokens. */
const IMAGE_TOKENS = 1600;
/** A gateway that gave up waiting says nothing about what the model did. */
const UNSURE_STATUS: ReadonlySet<number> = new Set([408, 502, 504]);

/** The most one call can use: all that is sent, and an answer as long as allowed. */
export const mostOf = (
  sent: unknown,
  maxOutputTokens: number,
  images: readonly AiImage[] = [],
): Size => ({
  input_tokens: estimateTokens(JSON.stringify(sent)) + images.length * IMAGE_TOKENS + 16,
  output_tokens: maxOutputTokens,
});

const NOTHING: Size = { input_tokens: 0, output_tokens: 0 };
const isNothing = (size: Size): boolean => size.input_tokens + size.output_tokens === 0;

/**
 * Counts every call to a provider that one job makes (QC-285), also those that
 * failed, were stopped or gave no answer that can be used. Before a call is
 * sent the most it can cost is written down, and once it is known what it did
 * cost, that: so a crash in between leaves too much, never too little.
 */
export class Meter {
  /** Whether a call went through here; a job that counts for itself has none. */
  used = false;
  private readonly open = new Map<symbol, Spent>();

  constructor(
    private spent: Spent,
    private readonly ceiling: Ceiling | null,
    private readonly price: (model: string) => AiModelPrice | null,
    private readonly store: (spent: Spent, model: string) => void,
  ) {}

  async call<T extends AiTextResult>(
    model: string,
    most: Size,
    signal: AbortSignal,
    send: () => Promise<T>,
  ): Promise<T> {
    signal.throwIfAborted();
    const worst = this.priced(most, model);
    const { ceiling } = this;
    if (ceiling !== null && !within(add(this.total(), worst), ceiling))
      throw providerError('bad_request', SPEND_LIMIT);
    this.used = true;
    const id = Symbol('call');
    this.open.set(id, worst);
    this.store(this.total(), model);
    const settle = (cost: Spent, served: string): void => {
      this.open.delete(id);
      this.spent = add(this.spent, cost);
      this.store(this.total(), served);
    };
    try {
      const result = await send();
      // A relay may leave out what was used.
      settle(
        isNothing(result.usage) ? worst : this.priced(result.usage, result.model, model),
        result.model,
      );
      return result;
    } catch (err) {
      const known = err instanceof ProviderError ? usedBy(err) : null;
      settle(known === null ? worst : this.priced(known, model), model);
      throw err;
    }
  }

  private total(): Spent {
    return [...this.open.values()].reduce(add, this.spent);
  }

  private priced(size: Size, model: string, asked = model): Spent {
    const price = this.price(model) ?? this.price(asked);
    return {
      input_tokens: size.input_tokens,
      output_tokens: size.output_tokens,
      cost_usd: isNothing(size)
        ? 0
        : price === null
          ? null
          : costUsd(price, size.input_tokens, size.output_tokens),
    };
  }
}

/** What a failed call used, or null when nobody knows. */
function usedBy(err: ProviderError): Size | null {
  if (err.usage !== undefined) return isNothing(err.usage) ? null : err.usage;
  // Turned away before a model read it.
  const refused = err.status !== undefined && !UNSURE_STATUS.has(err.status);
  return refused || err.unsent ? NOTHING : null;
}

export const add = (a: Spent, b: Spent): Spent => ({
  input_tokens: a.input_tokens + b.input_tokens,
  output_tokens: a.output_tokens + b.output_tokens,
  cost_usd: a.cost_usd === null || b.cost_usd === null ? null : a.cost_usd + b.cost_usd,
});

/** Whether it fits: by price where that is known, else by tokens. */
export const within = (spent: Spent, ceiling: Ceiling): boolean =>
  spent.cost_usd === null
    ? spent.input_tokens + spent.output_tokens <= ceiling.tokens
    : spent.cost_usd <= ceiling.usd;
