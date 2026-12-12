import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  watch,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoopxController } from '../src/bot/loopx.js';

let temp: string;
let home: string;
let stateKey: string;
const digest = 'ab'.repeat(32);
const runtime = process.env.QC_TEST_LOOPX_DIR;

beforeEach(() => {
  temp = realpathSync(mkdtempSync(join(tmpdir(), 'qc-loopx-')));
  home = join(temp, 'private-library');
  mkdirSync(home);
  stateKey = createHash('sha256').update(home).digest('hex');
  vi.stubEnv('CREATORHUB_HOME', home);
  vi.stubEnv('CREATORHUB_LOOPX_DIR', temp);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(temp, { recursive: true, force: true });
});

// Only the process boundary is stubbed. Real lifecycle tests use the pinned distribution below.
function launcher(script: string) {
  mkdirSync(join(temp, 'state'));
  mkdirSync(join(temp, 'lib/bin'), { recursive: true });
  for (const name of ['worker.py', 'worker.sb', 'python-prefix']) {
    writeFileSync(join(temp, 'lib', name), '');
  }
  for (const name of ['python', 'node']) symlinkSync('/usr/bin/true', join(temp, 'lib/bin', name));
  writeFileSync(join(temp, 'version'), '2.4.2\n');
  writeFileSync(join(temp, 'lib/run'), '#!/bin/sh\n' + script, { mode: 0o700 });
  return join(temp, 'state', stateKey);
}

// Use the actual CLI to stop at either side of the lease acquisition boundary.
function todo(root: string, state: string, action: string, ...args: string[]) {
  const lib = join(root, 'lib');
  const prefix = readFileSync(join(lib, 'python-prefix'), 'utf8').trim();
  const output = execFileSync(
    '/usr/bin/sandbox-exec',
    [
      '-D',
      'LIB=' + lib,
      '-D',
      'STATE=' + state,
      '-D',
      'PYTHON=' + prefix,
      '-f',
      join(lib, 'worker.sb'),
      join(lib, 'bin/python'),
      '-IB',
      join(lib, 'bin/loopx'),
      '--format',
      'json',
      'todo',
      action,
      '--goal-id',
      'creator-jobs',
      ...args,
    ],
    {
      cwd: state,
      timeout: 30_000,
      encoding: 'utf8',
      env: {
        HOME: state,
        TMPDIR: state,
        PATH: join(lib, 'bin') + ':/usr/bin:/bin',
        LOOPX_EFFECT_RUNTIME_TRANSPORT: 'stdio',
        LOOPX_USAGE_PING: '0',
        DO_NOT_TRACK: '1',
      },
    },
  );
  const result = JSON.parse(output) as { ok: boolean; todo_id: string; status: string };
  expect(result.ok).toBe(true);
  return result;
}

function readTodo(root: string, state: string, job: string): unknown {
  return JSON.parse(
    execFileSync(join(root, 'lib/run'), ['inspect', job], {
      cwd: state,
      env: { PATH: '/usr/bin:/bin' },
      encoding: 'utf8',
      timeout: 30_000,
    }),
  );
}

describe('LoopxController', () => {
  it('requires an explicit complete installation and refuses untrusted arguments', async () => {
    expect(new LoopxController(home).available()).toBe(false);
    const state = launcher('exit 0');
    expect(new LoopxController(temp).available()).toBe(false);
    const control = new LoopxController(home);
    await expect(control.claim('../private')).rejects.toThrow('job id');
    await expect(control.finish(randomUUID(), 'failed', 'z'.repeat(64))).rejects.toThrow(
      'settlement',
    );
    await expect(control.reconcile(randomUUID(), 'failed', '../private')).rejects.toThrow(
      'settlement',
    );
    await expect(control.reconcile('bad', 'cancelled', digest)).rejects.toThrow('job id');
    expect(existsSync(state)).toBe(false);
    writeFileSync(join(temp, 'version'), '2.4.1\n');
    expect(new LoopxController(home).available()).toBe(false);
    vi.stubEnv('CREATORHUB_LOOPX_DIR', undefined);
    expect(new LoopxController(home).available()).toBe(false);
  });

  it('coalesces concurrent requests, isolates the environment and redacts failures', async () => {
    vi.stubEnv('QC_TEST_SENTINEL', 'never-forward');
    const id = randomUUID();
    const state = launcher(`
      env > environment
      echo "$@" >> calls
      if [ "$1" = claim ]; then echo never-forward >&2; exit 7; fi
    `);
    const control = new LoopxController(home);
    await expect(Promise.all([control.claim(id), control.claim(id)])).rejects.toThrow(
      /^LoopX operation failed$/,
    );
    await control.finish(id, 'cancelled', digest);
    expect(readFileSync(join(state, 'calls'), 'utf8')).toBe(
      `claim ${id}\nfinish ${id} cancelled ${digest}\n`,
    );
    const env = readFileSync(join(state, 'environment'), 'utf8');
    expect(env).not.toContain('never-forward');
    expect(env).not.toContain(home);
    await control.close();
  });

  it('never interprets a failed or malformed lookup as a missing job', async () => {
    launcher(`
      case "$3" in
        cancelled) echo absent; exit 1 ;;
        failed) echo unexpected ;;
        succeeded) exit 0 ;;
      esac
    `);
    const control = new LoopxController(home);
    for (const outcome of ['cancelled', 'failed', 'succeeded'] as const) {
      await expect(control.reconcile(randomUUID(), outcome, digest)).rejects.toThrow('LoopX');
    }
    await control.close();
  });

  it('aborts the running process and refuses queued calls on close', async () => {
    const state = launcher('echo $$ > running; exec sleep 60');
    const control = new LoopxController(home);
    const marker = join(state, 'running');
    // Observe the marker itself. Directory events may precede the shell's write,
    // and an elapsed timer does not establish that the child is running.
    mkdirSync(state);
    writeFileSync(marker, '');
    const watcher = watch(marker);
    const started = new Promise<void>((resolve, reject) => {
      watcher.on('change', () => {
        if (/^[1-9][0-9]*\n$/u.test(readFileSync(marker, 'utf8'))) resolve();
      });
      watcher.once('error', reject);
    });
    const calls = Promise.allSettled([
      control.claim(randomUUID()),
      control.reconcile(randomUUID(), 'failed', digest),
    ]);
    try {
      await started;
      expect(existsSync(marker)).toBe(true);
      expect(readFileSync(marker, 'utf8')).toMatch(/^[1-9][0-9]*\n$/u);
    } finally {
      watcher.close();
      await control.close();
    }
    const pid = Number(readFileSync(marker, 'utf8'));
    expect(pid).toBeGreaterThan(1);
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/u);
    expect(control.available()).toBe(false);
    for (const result of await calls) {
      expect(result).toMatchObject({ status: 'rejected', reason: new Error('LoopX closed') });
    }
    await expect(control.claim(randomUUID())).rejects.toThrow('closed');
  });

  it.runIf(runtime)(
    'reconciles existing real Todos across interrupted claims without creating missing work',
    { timeout: 90_000 },
    async () => {
      if (!runtime) throw new Error('Missing real LoopX installation');
      const root = realpathSync(runtime);
      const state = join(root, 'state', stateKey);
      expect(existsSync(state)).toBe(false);
      vi.stubEnv('CREATORHUB_LOOPX_DIR', root);
      const control = new LoopxController(home);
      const missing = randomUUID();
      const running = randomUUID();
      try {
        expect(await control.reconcile(missing, 'failed', digest)).toBe('absent');
        expect(existsSync(join(state, '.loopx'))).toBe(false);
        await control.claim(running);
        expect(await control.reconcile(missing, 'cancelled', digest)).toBe('absent');
        expect(todo(root, state, 'receipt', '--operation-id', 'job-' + missing).status).toBe(
          'missing',
        );
        expect(await control.reconcile(running, 'succeeded', digest)).toBe('settled');

        for (const outcome of ['failed', 'cancelled'] as const) {
          const id = randomUUID();
          const created = todo(
            root,
            state,
            'add',
            '--operation-id',
            'job-' + id,
            '--role',
            'agent',
            '--text',
            'Record final outcome for job ' + id,
          );
          if (outcome === 'cancelled') {
            todo(
              root,
              state,
              'claim',
              '--todo-id',
              created.todo_id,
              '--agent-id',
              'creator-bot',
              '--claimed-by',
              'creator-bot',
            );
          }
          await expect(control.finish(id, outcome, digest)).rejects.toThrow();
          expect(await control.reconcile(id, outcome, digest)).toBe('settled');
          const saved = readTodo(root, state, id);
          expect(saved).toHaveProperty('receipt', expect.stringMatching(/^tcw_/u));
          expect(saved).toMatchObject({
            todo_id: created.todo_id,
            note: outcome,
            status: 'done',
            evidence: 'sha256:' + digest,
            active: false,
          });
          expect(await control.reconcile(id, outcome, digest)).toBe('settled');
          expect(await control.reconcile(id, 'succeeded', digest)).toBe('conflict');
          expect(await control.reconcile(id, outcome, '0'.repeat(64))).toBe('conflict');
          expect(readTodo(root, state, id)).toEqual(saved);
        }
      } finally {
        await control.close();
        rmSync(state, { recursive: true, force: true });
      }
    },
  );

  it.runIf(runtime)(
    'reads back real leases, restart recovery and immutable outcomes',
    { timeout: 90_000 },
    async () => {
      if (!runtime) throw new Error('Missing real LoopX installation');
      const root = realpathSync(runtime);
      const state = join(root, 'state', stateKey);
      expect(existsSync(state)).toBe(false);
      vi.stubEnv('CREATORHUB_LOOPX_DIR', root);
      const interrupted = new LoopxController(home);
      const first = new LoopxController(home);
      const next = new LoopxController(home);
      try {
        expect(first.available()).toBe(true);
        const id = randomUUID();
        const stopping = expect(interrupted.claim(id)).rejects.toThrow('closed');
        await vi.waitFor(() => {
          expect(existsSync(state)).toBe(true);
        });
        await interrupted.close();
        await stopping;
        await first.claim(id);
        const active = readTodo(root, state, id);
        expect(active).toMatchObject({
          status: 'open',
          owner: 'creator-bot',
          note: 'running',
          active: true,
        });
        await first.close();
        await next.claim(id);
        expect(readTodo(root, state, id)).toEqual(active);
        await next.finish(id, 'succeeded', digest);
        const done = readTodo(root, state, id);
        expect(done).toMatchObject({
          status: 'done',
          note: 'succeeded',
          evidence: 'sha256:' + digest,
          active: false,
        });
        await next.finish(id, 'succeeded', digest);
        await expect(next.claim(id)).rejects.toThrow();
        await expect(next.finish(randomUUID(), 'failed', digest)).rejects.toThrow();
        await expect(next.finish(id, 'failed', digest)).rejects.toThrow();
        await expect(next.finish(id, 'succeeded', '0'.repeat(64))).rejects.toThrow();
        expect(readTodo(root, state, id)).toEqual(done);
        for (const outcome of ['failed', 'cancelled'] as const) {
          const job = randomUUID();
          await next.claim(job);
          await next.finish(job, outcome, digest);
          expect(readTodo(root, state, job)).toMatchObject({
            status: 'done',
            note: outcome,
            evidence: 'sha256:' + digest,
            active: false,
          });
        }
      } finally {
        await interrupted.close();
        await first.close();
        await next.close();
        rmSync(state, { recursive: true, force: true });
      }
    },
  );
});
