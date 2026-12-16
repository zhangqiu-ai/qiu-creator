import type { RelayCheck } from '@qiu-creator/contracts';
import type { CheckOutcome } from './self-check.js';

const CHECK_MS = 5 * 60 * 1000;
/**
 * After a failed check: 5, 10, 20… seconds. Each failed handshake may count
 * against this Mac's own public address, which phones at home share: 20 in ten
 * minutes lock it out (`limits.ts`). A whole outage stays at about half of that.
 */
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 2 * 60 * 1000;
/** Failed checks in a row, with no phone in between, before the way counts as broken. */
const CONFIRM = 2;

export interface RelayHealthOptions {
  /** Stops after `giveUpAfter` failed connections. null when it cannot run now. */
  check: (giveUpAfter: number) => Promise<CheckOutcome | null>;
  tunnelConnected: () => boolean;
  /** A large transfer is running; its queue would look like a slow relay. */
  busy: () => boolean;
  now: () => number;
  log: (message: string) => void;
}

/**
 * What the Mac says about the way through the relay, from its own checks and
 * from phones that used it. One per listener. One failed check is only a
 * reason to look again soon; a phone's accepted request after a failure proves
 * the way works, so failures count from zero again.
 */
export class RelayHealth {
  /** null until the first check is decided. */
  result: RelayCheck | null = null;
  private lastGood: RelayCheck | null = null;
  /** Failed checks since the last sign of life. */
  private failures = 0;
  /** Failed checks since the last good one; phones do not change how often we look. */
  private attempts = 0;
  private running: Promise<void> | null = null;
  private again = false;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(private readonly options: RelayHealthOptions) {}

  start(): void {
    this.later(CHECK_MS);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  /** The tunnel came up or the network changed: what a check now under way finds may be outdated. */
  changed(): void {
    if (this.running === null) void this.run(false);
    else this.again = true;
  }

  /** The user asks: look even during a transfer, and say what was found without a second look. */
  async checkNow(): Promise<void> {
    // One that started before this request may have seen the tunnel down.
    while (this.running !== null) await this.running;
    await this.run(true);
  }

  /** A phone's request passed its certificate and token checks. */
  phoneUsed(): void {
    this.failures = 0;
    if (this.result?.result !== 'failed' || !this.options.tunnelConnected()) return;
    this.result = this.lastGood ?? { checked_at: this.time(), latency_ms: null, result: 'ok' };
  }

  private run(asked: boolean): Promise<void> {
    clearTimeout(this.timer);
    this.again = false;
    this.running = this.look(asked)
      // A check that cannot run must not stop the service; the last result stays.
      .catch(() => undefined)
      .then(() => {
        this.running = null;
        if (this.stopped) return;
        if (this.again && this.attempts > 0) void this.run(false);
        else this.later(this.delay());
      });
    return this.running;
  }

  private async look(asked: boolean): Promise<void> {
    const { tunnelConnected, busy, check, log } = this.options;
    if (!tunnelConnected()) {
      this.show({ latency_ms: null, result: 'failed' });
      return;
    }
    if (busy() && !asked && this.attempts === 0) return;
    const outcome = await check(asked || this.attempts < CONFIRM ? 2 : 1);
    if (outcome === null || this.stopped) return;
    const { failures, ...found } = outcome;
    const reasons = [...new Set(failures)].join(', ');
    if (found.result !== 'failed') {
      if (failures.length > 0) log(`a connection of the relay check failed: ${reasons}`);
      if (this.attempts > 0) log('the relay answers again');
      this.failures = 0;
      this.attempts = 0;
      // Behind a transfer the time says nothing about the way itself.
      const unsure = found.result === 'slow' && busy() && !asked;
      this.lastGood = this.show(unsure ? { latency_ms: null, result: 'ok' } : found);
      return;
    }
    log(`the relay check failed: ${reasons}`);
    this.failures += 1;
    this.attempts += 1;
    if (asked || this.failures >= CONFIRM) this.show(found);
  }

  private show(found: Omit<RelayCheck, 'checked_at'>): RelayCheck {
    this.result = { checked_at: this.time(), ...found };
    return this.result;
  }

  private time(): string {
    return new Date(this.options.now()).toISOString();
  }

  private delay(): number {
    if (this.attempts === 0) return CHECK_MS;
    return Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (this.attempts - 1));
  }

  private later(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.running === null) void this.run(false);
    }, ms);
    this.timer.unref();
  }
}
