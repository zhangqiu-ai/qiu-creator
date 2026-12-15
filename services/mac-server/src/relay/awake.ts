import type { RelaySleep } from '@qiu-creator/contracts';
import type { PowerMonitor } from '../power/power-source.js';
import type { WakeLock, WakeLockProvider } from '../power/sleep-guard.js';

const CHECK_MS = 2_000;

/**
 * A sleeping Mac cannot be reached, so while remote access is on this holds
 * off idle sleep on mains power. On battery the Mac sleeps as usual.
 * Separate from `SleepGuard`, which covers running tasks on any power.
 */
export class RelayAwake {
  private lock: WakeLock | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly locks: WakeLockProvider,
    private readonly power: PowerMonitor,
    private readonly checkMs = CHECK_MS,
  ) {}

  get state(): RelaySleep {
    if (this.lock !== null) return 'active';
    return this.timer !== undefined && this.power.current() === 'battery' ? 'on_battery' : 'off';
  }

  start(): void {
    if (this.timer !== undefined) return;
    this.power.start();
    this.timer = setInterval(() => {
      this.apply();
    }, this.checkMs);
    this.timer.unref();
    this.apply();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.power.stop();
    this.lock?.release();
    this.lock = null;
  }

  private apply(): void {
    if (this.power.current() === 'ac') {
      this.lock ??= this.locks.acquire('relay');
    } else {
      this.lock?.release();
      this.lock = null;
    }
  }
}
