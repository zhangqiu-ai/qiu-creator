import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

type Outcome = 'succeeded' | 'failed' | 'cancelled';

type Reconciliation = 'settled' | 'absent' | 'conflict';

type Installation = { run: string; cwd: string };

function installation(home: string): Installation | undefined {
  const dir = process.env.CREATORHUB_LOOPX_DIR;
  if (!dir || !isAbsolute(dir)) return;
  try {
    const root = realpathSync(dir);
    const library = realpathSync(home);
    if (root === library || root.startsWith(library + '/')) return;
    if (readFileSync(join(root, 'version'), 'utf8') !== '2.4.2\n') return;
    for (const file of ['run', 'bin/python', 'bin/node']) {
      accessSync(join(root, 'lib', file), constants.X_OK);
    }
    for (const file of ['worker.py', 'worker.sb', 'python-prefix']) {
      accessSync(join(root, 'lib', file), constants.R_OK);
    }
    const state = join(root, 'state');
    if (realpathSync(state) !== state || !statSync(state).isDirectory()) return;
    const key = createHash('sha256').update(library).digest('hex');
    return { run: join(root, 'lib/run'), cwd: join(state, key) };
  } catch {
    return;
  }
}

function jobId(id: string): string {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(id)) {
    throw new Error('Invalid LoopX job id');
  }
  return id.toLowerCase();
}

function settlement(id: string, outcome: Outcome, digest: string): string[] {
  if (!['succeeded', 'failed', 'cancelled'].includes(outcome) || !/^[0-9a-f]{64}$/iu.test(digest)) {
    throw new Error('Invalid LoopX settlement');
  }
  return [jobId(id), outcome, digest.toLowerCase()];
}

/** LoopX owns only the lease and settlement record. The native scheduler owns execution. */
export class LoopxController {
  private readonly runtime: Installation | undefined;
  private closed = false;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly pending = new Map<string, Promise<string>>();
  private interrupt?: () => void;

  constructor(home: string) {
    this.runtime = installation(home);
  }

  available(): boolean {
    return !this.closed && this.runtime !== undefined;
  }

  async claim(id: string): Promise<void> {
    await this.enqueue(['claim', jobId(id)]);
  }

  async finish(id: string, outcome: Outcome, digest: string): Promise<void> {
    await this.enqueue(['finish', ...settlement(id, outcome, digest)]);
  }

  async reconcile(id: string, outcome: Outcome, digest: string): Promise<Reconciliation> {
    const result = await this.enqueue(['reconcile', ...settlement(id, outcome, digest)]);
    if (result === 'settled' || result === 'absent' || result === 'conflict') return result;
    throw new Error('Invalid LoopX reconciliation response');
  }

  async close(): Promise<void> {
    this.closed = true;
    this.interrupt?.();
    await this.tail;
  }

  private enqueue(args: string[]): Promise<string> {
    const key = args.join(' ');
    const existing = this.pending.get(key);
    if (existing) return existing;
    const operation = this.tail
      .then(() => this.execute(args))
      .finally(() => this.pending.delete(key));
    this.pending.set(key, operation);
    // A failed job must not prevent the next one from acquiring its own lease.
    this.tail = operation.catch(() => undefined);
    return operation;
  }

  private execute(args: string[]): Promise<string> {
    if (this.closed) throw new Error('LoopX closed');
    if (!this.runtime) throw new Error('LoopX unavailable');
    const { cwd, run } = this.runtime;
    mkdirSync(cwd, { recursive: true, mode: 0o700 });
    if (realpathSync(cwd) !== cwd) throw new Error('Invalid LoopX state directory');
    return new Promise((resolve, reject) => {
      const child = spawn(run, args, {
        cwd,
        detached: true,
        env: { PATH: '/usr/bin:/bin' },
        stdio: ['ignore', args[0] === 'reconcile' ? 'pipe' : 'ignore', 'ignore'],
      });
      let reason: string | undefined;
      const stop = (message: string) => {
        reason = message;
        if (child.pid === undefined) return;
        try {
          // Kill the isolated process group. LoopX's stdio runtime also exits on pipe EOF.
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          // The child may have already exited before its close event.
        }
      };
      // Only reconciliation emits a single fixed-size result. Never forward CLI output.
      let result = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        if (result.length + chunk.length > 16) {
          stop('Invalid LoopX reconciliation response');
          return;
        }
        result += chunk.toString('utf8');
      });
      child.stdout?.once('error', () => {
        stop('LoopX response failed');
      });
      this.interrupt = () => {
        stop('LoopX closed');
      };
      const timer = setTimeout(() => {
        stop('LoopX timed out');
      }, 30_000);
      child.once('error', () => {
        reason = 'LoopX launch failed';
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        this.interrupt = undefined;
        if (reason || code !== 0) reject(new Error(reason ?? 'LoopX operation failed'));
        else resolve(result.trim());
      });
    });
  }
}
