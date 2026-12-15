const MINUTE = 60_000;

/** Starting values from docs/mobile-relay-plan.md §6. Tests shrink them. */
export const DEFAULT_RELAY_LIMITS = {
  connectionsPerMinutePerIp: 60,
  connectionsPerIp: 40,
  connections: 128,
  /** Connections that have not shown a valid certificate yet may not fill all the places. */
  unverifiedConnections: 64,
  proxyHeaderMs: 2_000,
  handshakeMs: 5_000,
  headersMs: 10_000,
  /** Silence while the Mac waits for the phone: an upload body, or a response nobody reads. */
  idleMs: 60_000,
  tlsFailures: 20,
  tlsFailureWindowMs: 10 * MINUTE,
  tlsBanMs: 15 * MINUTE,
  tokenFailures: 10,
  tokenFailureWindowMs: 10 * MINUTE,
  tokenLockMs: 15 * MINUTE,
  requestsPerMinute: 300,
  mediaRequestsPerMinute: 600,
  eventStreamsPerDevice: 3,
  mediaStreamsPerDevice: 2,
  uploadBytes: 32 * 1024 * 1024,
};
export type RelayLimits = typeof DEFAULT_RELAY_LIMITS;

/** Sliding-window counter per key. Keys without recent hits are dropped. */
export class WindowCounter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  /** Record a hit; returns how many fall in the window, this one included. */
  hit(key: string): number {
    const now = this.now();
    // A flood from many addresses must not grow the map for ever.
    if (this.hits.size >= 10_000) this.prune(now);
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    recent.push(now);
    this.hits.set(key, recent);
    return recent.length;
  }

  clear(key: string): void {
    this.hits.delete(key);
  }

  private prune(now: number): void {
    for (const [key, times] of this.hits) {
      if ((times.at(-1) ?? 0) <= now - this.windowMs) this.hits.delete(key);
    }
    // Still full of live keys: forget the oldest ones rather than grow.
    for (const key of this.hits.keys()) {
      if (this.hits.size < 10_000) break;
      this.hits.delete(key);
    }
  }
}

/** After `max` failures in the window a key is blocked for `blockMs`. */
export class FailureGuard {
  private readonly failures: WindowCounter;
  private readonly blocked = new Map<string, number>();

  constructor(
    private readonly max: number,
    windowMs: number,
    private readonly blockMs: number,
    private readonly now: () => number,
  ) {
    this.failures = new WindowCounter(windowMs, now);
  }

  /** Returns true when this failure starts a block. */
  fail(key: string): boolean {
    if (this.failures.hit(key) < this.max) return false;
    this.failures.clear(key);
    for (const [k, until] of this.blocked) if (until <= this.now()) this.blocked.delete(k);
    this.blocked.set(key, this.now() + this.blockMs);
    return true;
  }

  /** Milliseconds left of a block; 0 when not blocked. */
  remaining(key: string): number {
    return Math.max(0, (this.blocked.get(key) ?? 0) - this.now());
  }
}

/** Counting semaphore per key with a FIFO queue. */
export class SlotPool {
  private readonly used = new Map<string, number>();
  private readonly waiting = new Map<string, (() => void)[]>();

  constructor(private readonly perKey: number) {}

  /** Take a place now; returns false when all are used. */
  tryTake(key: string): boolean {
    const used = this.used.get(key) ?? 0;
    if (used >= this.perKey) return false;
    this.used.set(key, used + 1);
    return true;
  }

  /** Wait for a place. `cancelled` settles the wait without one (returns false). */
  async take(key: string, cancelled: Promise<void>): Promise<boolean> {
    if (this.tryTake(key)) return true;
    const queue = this.waiting.get(key) ?? [];
    this.waiting.set(key, queue);
    let grant: () => void = () => undefined;
    const granted = new Promise<true>((resolve) => {
      grant = () => {
        resolve(true);
      };
    });
    queue.push(grant);
    const result = await Promise.race([granted, cancelled.then(() => false as const)]);
    if (!result) {
      const index = queue.indexOf(grant);
      // Already granted in the same tick: hand the place on.
      if (index === -1) this.release(key);
      else queue.splice(index, 1);
    }
    return result;
  }

  release(key: string): void {
    const next = this.waiting.get(key)?.shift();
    if (next !== undefined) {
      next();
      return;
    }
    this.waiting.delete(key);
    const used = (this.used.get(key) ?? 1) - 1;
    if (used <= 0) this.used.delete(key);
    else this.used.set(key, used);
  }
}
