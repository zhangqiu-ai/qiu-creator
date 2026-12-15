import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { RelayTunnel } from '@qiu-creator/contracts';
import { tunnelFiles, type TunnelConfig } from './tunnel-config.js';

/** docs/evidence/mobile-relay-frp.md §5. */
export const DEFAULT_TUNNEL_TIMING = {
  /** Not connected this long after a (re)start: start again. */
  retryMs: 3_000,
  /**
   * Keep doing that this long, enough for frps to drop a dead connection that
   * still holds the name (15 s). After that frpc's own retries take over.
   */
  persistMs: 30_000,
  tickMs: 2_000,
  /** A clock jump of this much means the Mac slept and frps has dropped the old connection. */
  sleepMs: 15_000,
  killMs: 500,
};
export type TunnelTiming = typeof DEFAULT_TUNNEL_TIMING;

export interface TunnelEvents {
  connected?: () => void;
  /** The Mac moved to another network; frpc reconnects by itself. */
  networkChanged?: () => void;
  /** One plain line for the log. Never holds a secret or an address. */
  log?: (message: string) => void;
}

/**
 * Kills frpc and removes its secrets when this service is gone: its stdin then
 * ends, however the service died.
 */
const WATCHER = 'cat >/dev/null; kill -KILL "$1" 2>/dev/null; rm -rf "$2"';

interface Running {
  child: ChildProcess;
  watcher: ChildProcess;
  dir: string;
  exited: Promise<void>;
}

/**
 * Runs frpc, the tunnel client, beside the relay listener: starts it again
 * when it does not connect, dies or the Mac wakes, and makes sure it never
 * outlives the listener or the service.
 */
export class RelayTunnelClient {
  private readonly timing: TunnelTiming;
  private config: TunnelConfig | null = null;
  private running: Running | null = null;
  private state_: RelayTunnel | null = null;
  private persistUntil = 0;
  private crashes = 0;
  private retry: NodeJS.Timeout | undefined;
  private tick: NodeJS.Timeout | undefined;
  private lastTick = 0;
  private network = '';
  /** Starts and stops run one at a time. */
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly binary: string | null,
    /** Holds one folder per run; nobody else may read it. */
    private readonly runDir: string,
    private readonly events: TunnelEvents = {},
    timing: Partial<TunnelTiming> = {},
  ) {
    this.timing = { ...DEFAULT_TUNNEL_TIMING, ...timing };
  }

  /** null while it should not run. */
  get state(): RelayTunnel | null {
    return this.state_;
  }

  start(config: TunnelConfig): void {
    this.config = config;
    this.state_ = 'starting';
    this.lastTick = Date.now();
    this.network = networkOf();
    clearInterval(this.tick);
    this.tick = setInterval(() => {
      this.watch();
    }, this.timing.tickMs);
    this.tick.unref();
    this.persist();
  }

  /** frpc is gone and its files are deleted when this resolves. */
  stop(): Promise<void> {
    this.config = null;
    this.state_ = null;
    clearInterval(this.tick);
    clearTimeout(this.retry);
    return this.serial(() => this.end());
  }

  /** Drop the connection and connect again. */
  reconnect(): void {
    if (this.config === null) return;
    this.state_ = 'disconnected';
    this.persist();
  }

  /** What a service that died without cleaning up left behind. */
  removeLeftovers(): Promise<void> {
    return this.serial(async () => {
      if (this.running !== null) return;
      for (const name of readDir(this.runDir)) await killLeftover(path.join(this.runDir, name));
      fs.rmSync(this.runDir, { recursive: true, force: true });
    });
  }

  private persist(): void {
    this.persistUntil = Date.now() + this.timing.persistMs;
    this.respawn();
  }

  private respawn(): void {
    clearTimeout(this.retry);
    void this.serial(async () => {
      await this.end();
      if (this.config !== null) this.spawn(this.config);
    });
  }

  private later(ms: number): void {
    clearTimeout(this.retry);
    this.retry = setTimeout(() => {
      if (this.config === null || this.state_ === 'connected') return;
      this.state_ = 'disconnected';
      if (this.running === null || Date.now() < this.persistUntil) this.respawn();
    }, ms);
  }

  private spawn(config: TunnelConfig): void {
    if (this.binary === null) {
      this.state_ = 'disconnected';
      this.events.log?.('the tunnel client is not installed');
      return;
    }
    // Random, so a leftover process is recognised by its path and nothing is reused.
    const dir = path.join(this.runDir, randomBytes(8).toString('hex'));
    let child: ChildProcess;
    try {
      privateDir(this.runDir);
      fs.mkdirSync(dir, { mode: 0o700 });
      for (const [name, text] of Object.entries(tunnelFiles(dir, config))) {
        fs.writeFileSync(path.join(dir, name), text, { mode: 0o600, flag: 'wx' });
      }
      child = spawn(this.binary, ['-c', path.join(dir, 'frpc.toml')], {
        cwd: dir,
        // Nothing inherited: frpc would take a proxy from the environment.
        env: { PATH: '/usr/bin:/bin' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      fs.rmSync(dir, { recursive: true, force: true });
      this.events.log?.('the tunnel client could not be started');
      this.crashed();
      return;
    }
    const exited = new Promise<void>((resolve) => {
      child.once('exit', () => {
        resolve();
      });
      child.once('error', () => {
        resolve();
      });
    });
    const { pid } = child;
    if (pid !== undefined) fs.writeFileSync(path.join(dir, 'pid'), String(pid), { mode: 0o600 });
    const watcher = spawn('/bin/sh', ['-c', WATCHER, 'sh', String(pid ?? ''), dir], {
      env: { PATH: '/usr/bin:/bin' },
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    watcher.on('error', () => undefined);
    watcher.stdin.on('error', () => undefined);
    const running: Running = { child, watcher, dir, exited };
    this.running = running;
    for (const stream of [child.stdout, child.stderr]) {
      if (stream === null) continue;
      createInterface({ input: stream }).on('line', (line) => {
        if (this.running === running) this.read(line);
      });
    }
    void exited.then(() => {
      release(running);
      if (this.running !== running) return;
      this.running = null;
      if (this.config === null) return;
      this.events.log?.('the tunnel client stopped by itself');
      this.crashed();
    });
    this.later(this.timing.retryMs);
  }

  private crashed(): void {
    this.state_ = 'disconnected';
    this.crashes += 1;
    this.later(Math.min(30_000, 1_000 * 2 ** (this.crashes - 1)));
  }

  private read(line: string): void {
    if (line.includes('start proxy success')) {
      clearTimeout(this.retry);
      this.crashes = 0;
      this.state_ = 'connected';
      this.events.log?.('the tunnel is connected');
      this.events.connected?.();
    } else if (line.includes('try to connect to server')) {
      // Also its first line; only a connection that was up can be lost.
      if (this.state_ !== 'connected') return;
      this.state_ = 'disconnected';
      this.events.log?.('the tunnel was lost; the client is reconnecting');
    } else if (line.includes('start error:')) {
      this.events.log?.(
        line.includes('already exists')
          ? 'the relay still holds the previous tunnel'
          : 'the relay refused the tunnel',
      );
    }
  }

  private watch(): void {
    const now = Date.now();
    const slept = now - this.lastTick - this.timing.tickMs >= this.timing.sleepMs;
    this.lastTick = now;
    const network = networkOf();
    const moved = network !== this.network;
    this.network = network;
    if (slept) {
      this.events.log?.('the Mac woke up; starting the tunnel again');
      this.reconnect();
    } else if (moved) {
      this.events.networkChanged?.();
    }
  }

  private async end(): Promise<void> {
    const running = this.running;
    if (running === null) return;
    this.running = null;
    running.child.kill('SIGTERM');
    const force = setTimeout(() => running.child.kill('SIGKILL'), this.timing.killMs);
    await running.exited;
    clearTimeout(force);
    release(running);
  }

  private serial(task: () => void | Promise<void>): Promise<void> {
    const run = this.chain.then(task);
    this.chain = run.catch(() => undefined);
    return run;
  }
}

/** frpc has exited: call off its watcher before the pid can belong to someone else. */
function release({ watcher, dir }: Running): void {
  watcher.kill('SIGKILL');
  watcher.stdin?.destroy();
  fs.rmSync(dir, { recursive: true, force: true });
}

async function killLeftover(dir: string): Promise<void> {
  let pid: number;
  try {
    pid = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8'));
  } catch {
    return;
  }
  if (!Number.isInteger(pid) || pid <= 1) return;
  for (let i = 0; i < 20; i += 1) {
    // The pid may have been reused; only a process started with this folder is ours.
    const command = await promisify(execFile)('/bin/ps', [
      '-ww',
      '-o',
      'command=',
      '-p',
      String(pid),
    ])
      .then(({ stdout }) => stdout)
      .catch(() => '');
    if (!command.includes(path.join(dir, 'frpc.toml'))) return;
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function readDir(dir: string): string[] {
  try {
    return fs.lstatSync(dir).isDirectory() ? fs.readdirSync(dir) : [];
  } catch {
    return [];
  }
}

/** A real folder of ours that nobody else can open. */
function privateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.()) throw new Error('unsafe run folder');
  fs.chmodSync(dir, 0o700);
}

/** Outside the data folder, so no backup or sync ever picks the files up. One per home. */
export function tunnelRunDir(home: string): string {
  const id = createHash('sha256').update(path.resolve(home)).digest('hex').slice(0, 12);
  return path.join(os.tmpdir(), `qiu-creator-relay-${id}`);
}

function networkOf(): string {
  return Object.entries(os.networkInterfaces())
    .flatMap(([name, list = []]) =>
      list.filter((a) => !a.internal && a.family === 'IPv4').map((a) => `${name}=${a.address}`),
    )
    .sort()
    .join(',');
}

/** `bin/frpc` beside the bundled server, or the copy `build:frpc` fetched. */
export function resolveFrpcBinary(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, 'bin', 'frpc'),
    path.join(here, '..', '..', 'native', 'frpc', '.build', 'frpc'),
  ];
  return candidates.find((file) => fs.existsSync(file)) ?? null;
}
