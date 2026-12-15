const KB = 1024;

/**
 * `interactive`: JSON, Bot and 頁間 replies, SSE, thumbnails. `media`: full
 * images, videos, uploads.
 */
export type TrafficClass = 'interactive' | 'media';

/** docs/mobile-relay-plan.md §6.1, for a 3 Mbps relay shared with a website. */
export const DEFAULT_SHAPING = {
  /**
   * Everything through the relay, uploads and downloads together (bytes per
   * second). Must stay below frp's own 320 KB/s: at that cap every connection
   * slows down, whatever its priority (docs/evidence/mobile-relay-frp.md §6).
   */
  totalRate: 290 * KB,
  /** Media while something interactive is going on. */
  sharedMediaRate: 200 * KB,
  minMediaRate: 50 * KB,
  /** Media keeps the lower rate this long after the last interactive traffic. */
  quietMs: 2_000,
  slowMs: 500,
  /** Slow writes in a row before media is halved. */
  slowSamples: 3,
  recoverMs: 5_000,
  recoverStep: 25 * KB,
};
export type ShapingOptions = typeof DEFAULT_SHAPING;

/** Largest piece sent at once, so interactive traffic waits for one piece at most. */
export const CHUNK_BYTES = 16 * KB;

/** What an idle bucket saves up: enough to bridge a late timer, too little to fill a queue. */
const BURST_BYTES = 4 * KB;

/** A bucket may go into debt by one piece; it then waits until it is above zero again. */
class Bucket {
  private tokens: number;
  private at: number;

  constructor(now: number) {
    this.tokens = BURST_BYTES;
    this.at = now;
  }

  refill(rate: number, now: number): void {
    this.tokens = Math.min(BURST_BYTES, this.tokens + ((now - this.at) / 1000) * rate);
    this.at = now;
  }

  spend(bytes: number): void {
    this.tokens -= bytes;
  }

  /** Milliseconds until something may be sent. */
  wait(rate: number): number {
    return this.tokens > 0 ? 0 : (-this.tokens / rate) * 1000 + 1;
  }
}

interface Waiter {
  bytes: number;
  grant: () => void;
}

/**
 * Keeps the relay below its slowest link, where a queue could not be
 * reordered, and lets interactive traffic go first on this side of it.
 */
export class BandwidthShaper {
  private readonly options: ShapingOptions;
  private readonly queues: Record<TrafficClass, Waiter[]> = { interactive: [], media: [] };
  private readonly total: Bucket;
  private readonly media: Bucket;
  private timer: NodeJS.Timeout | undefined;
  private interactiveRequests = 0;
  private lastInteractive = -Infinity;
  private lastMedia = -Infinity;
  /** Lowered when the relay turns out slower than expected (a busy website). */
  private ceiling: number;
  private slowInRow = 0;
  private ceilingChangedAt = -Infinity;

  constructor(
    options: Partial<ShapingOptions> = {},
    private readonly now: () => number = () => performance.now(),
  ) {
    this.options = { ...DEFAULT_SHAPING, ...options };
    this.ceiling = this.options.totalRate;
    this.total = new Bucket(this.now());
    this.media = new Bucket(this.now());
  }

  /** Something large went through within `quietMs`, so the link may be full. */
  get mediaActive(): boolean {
    return this.now() - this.lastMedia < this.options.quietMs;
  }

  /** Bytes per second media may use right now. */
  get mediaRate(): number {
    const { recoverMs, recoverStep, totalRate, quietMs, sharedMediaRate } = this.options;
    const now = this.now();
    if (this.ceiling < totalRate && now - this.ceilingChangedAt >= recoverMs) {
      this.ceiling = Math.min(totalRate, this.ceiling + recoverStep);
      this.ceilingChangedAt = now;
    }
    const shared = this.interactiveRequests > 0 || now - this.lastInteractive < quietMs;
    return Math.min(this.ceiling, shared ? sharedMediaRate : totalRate);
  }

  /** Resolves when `bytes` (at most `CHUNK_BYTES`) may be sent. */
  acquire(traffic: TrafficClass, bytes: number): Promise<void> {
    if (traffic === 'interactive') this.lastInteractive = this.now();
    else this.lastMedia = this.now();
    return new Promise((grant) => {
      this.queues[traffic].push({ bytes, grant });
      this.pump();
    });
  }

  /** An interactive request is being answered (not an event stream, which never ends). */
  requestStarted(): () => void {
    this.interactiveRequests += 1;
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      this.interactiveRequests -= 1;
      this.lastInteractive = this.now();
    };
  }

  /** How long one piece took to leave this Mac. */
  report(ms: number): void {
    const { slowMs, slowSamples, quietMs, minMediaRate } = this.options;
    if (ms <= slowMs) {
      this.slowInRow = 0;
      return;
    }
    this.slowInRow += 1;
    const now = this.now();
    if (this.slowInRow < slowSamples || now - this.ceilingChangedAt < quietMs) return;
    this.slowInRow = 0;
    this.ceiling = Math.max(minMediaRate, this.ceiling / 2);
    this.ceilingChangedAt = now;
  }

  /** Let everything waiting go (its connections are being closed). */
  stop(): void {
    clearTimeout(this.timer);
    for (const queue of Object.values(this.queues)) {
      for (const waiter of queue.splice(0)) waiter.grant();
    }
  }

  private pump(): void {
    clearTimeout(this.timer);
    for (;;) {
      const now = this.now();
      const mediaRate = this.mediaRate;
      this.total.refill(this.options.totalRate, now);
      this.media.refill(mediaRate, now);
      const traffic: TrafficClass = this.queues.interactive.length > 0 ? 'interactive' : 'media';
      const next = this.queues[traffic][0];
      if (next === undefined) return;
      const wait = Math.max(
        this.total.wait(this.options.totalRate),
        traffic === 'media' ? this.media.wait(mediaRate) : 0,
      );
      if (wait > 0) {
        this.timer = setTimeout(() => {
          this.pump();
        }, wait);
        return;
      }
      this.queues[traffic].shift();
      this.total.spend(next.bytes);
      if (traffic === 'media') this.media.spend(next.bytes);
      next.grant();
    }
  }
}
