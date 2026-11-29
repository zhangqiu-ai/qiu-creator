import { execFile } from 'node:child_process';
import type { PowerSource } from '@qiu-creator/contracts';

/**
 * Battery or AC (QC-143). The service runs under launchd with no window, so
 * it asks `pmset -g ps` (always present on macOS, no permission needed),
 * whose first line is `Now drawing from 'AC Power'` or `'Battery Power'`. It
 * asks once a minute; a desktop Mac without a battery always says AC. On
 * battery, text recognition and semantic vectors slow down (they never stop).
 */
export interface PowerMonitor {
  /** The last known source; `unknown` before the first answer or when pmset fails. */
  current(): PowerSource;
  start(): void;
  stop(): void;
}

export const PMSET = '/usr/bin/pmset';

export function parsePmset(output: string): PowerSource {
  if (/'AC Power'/.test(output)) return 'ac';
  if (/'Battery Power'/.test(output)) return 'battery';
  return 'unknown';
}

export class PmsetPowerMonitor implements PowerMonitor {
  private source: PowerSource = 'unknown';
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly binary = PMSET,
    private readonly intervalMs = 60_000,
  ) {}

  current(): PowerSource {
    return this.source;
  }

  start(): void {
    if (this.timer !== undefined || process.platform !== 'darwin') return;
    this.poll();
    this.timer = setInterval(() => {
      this.poll();
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private poll(): void {
    execFile(this.binary, ['-g', 'ps'], { timeout: 5000, encoding: 'utf8' }, (err, stdout) => {
      this.source = err === null ? parsePmset(stdout) : 'unknown';
    });
  }
}

/** A fixed answer, for tests (and anywhere pmset should not run). */
export function fixedPower(source: PowerSource): PowerMonitor & { set(s: PowerSource): void } {
  let value = source;
  return {
    current: () => value,
    start: () => undefined,
    stop: () => undefined,
    set: (s) => {
      value = s;
    },
  };
}

/** How long to rest after each slow item (OCR, a vector) on battery. */
export const BATTERY_PAUSE_MS = 3000;
