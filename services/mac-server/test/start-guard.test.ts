import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runService } from '../src/service-main.js';
import {
  comparable,
  enforceStartGuard,
  realDataFolders,
  startRefusal,
  type GuardIo,
} from '../src/start-guard.js';
import { makeTempHome, TEST_TOKEN } from './helpers.js';

/**
 * QC-152: the service refuses to open the real ~/CreatorHub unless launchd
 * started it. Every case here runs with the home pointed at a temporary
 * folder, so the "real" folder is `<temp>/CreatorHub`; the user's data is
 * never touched.
 *
 * The path rules (spelling, symlinks, which homes count, the marker) are
 * checked in-process against `startRefusal`, main.ts's guard step
 * (`enforceStartGuard`) and the service it then starts (`runService`) too
 * (QC-172). One case starts `src/main.ts` itself, the refusal: main.ts loads
 * only the guard before checking it, so that process is short even under
 * load (QC-155, QC-172: processes that loaded the whole server timed out).
 */

const serverDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temps: string[] = [];
afterEach(() => {
  for (const t of temps.splice(0)) fs.rmSync(t, { recursive: true, force: true });
});

function tempHome(): string {
  const home = makeTempHome();
  temps.push(home);
  return home;
}

/** Runs `src/main.ts` the way `pnpm start` does; resolves when it exits or prints ready. */
function runMain(
  env: Record<string, string>,
): Promise<{ code: number | null; output: string; ready: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
      cwd: serverDir,
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let ready = false;
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`main.ts neither exited nor started:\n${output}`));
    }, 20_000);
    const onData = (d: Buffer) => {
      output += d.toString();
      if (!ready && output.includes('mac-server ready')) {
        ready = true;
        child.kill('SIGTERM');
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, output, ready });
    });
  });
}

describe('start guard rules (QC-152)', () => {
  it('refuses when CREATORHUB_HOME is missing or blank', () => {
    const context = { home: tempHome(), accountHome: tempHome() };
    for (const env of [{}, { CREATORHUB_HOME: '' }, { CREATORHUB_HOME: '  ' }]) {
      expect(startRefusal(env, context)).toContain('CREATORHUB_HOME is not set');
    }
    // The marker does not stand in for the folder.
    expect(startRefusal({ CREATORHUB_LAUNCHED_BY: 'launchd' }, context)).toContain('not set');
  });

  it('refuses the real folder however it is spelled', () => {
    const home = tempHome();
    const context = { home, accountHome: home };
    const spellings = [
      path.join(home, 'CreatorHub'),
      path.join(home, 'creatorhub'),
      path.join(home, 'CREATORHUB'),
      `${path.join(home, 'CreatorHub')}/`,
      `${home}/x/../CreatorHub`,
    ];
    for (const spelled of spellings) {
      expect(startRefusal({ CREATORHUB_HOME: spelled }, context), spelled).toContain(
        'real data folder',
      );
    }
    // Before and after the folder exists.
    fs.mkdirSync(path.join(home, 'CreatorHub'));
    for (const spelled of spellings) {
      expect(startRefusal({ CREATORHUB_HOME: spelled }, context), spelled).toContain(
        'real data folder',
      );
    }
  });

  it('refuses a symlink to the real folder, and the real folder under a symlinked home', () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, 'CreatorHub'));
    fs.symlinkSync(path.join(home, 'CreatorHub'), path.join(home, 'link'));
    const context = { home, accountHome: home };
    expect(startRefusal({ CREATORHUB_HOME: path.join(home, 'link') }, context)).toContain(
      'real data folder',
    );
    // HOME given through a symlink still means the same folder.
    const outer = tempHome();
    fs.symlinkSync(home, path.join(outer, 'home'));
    const viaLink = { home: path.join(outer, 'home'), accountHome: path.join(outer, 'home') };
    expect(startRefusal({ CREATORHUB_HOME: path.join(home, 'CreatorHub') }, viaLink)).toContain(
      'real data folder',
    );
  });

  it('checks the account home too, so overriding HOME does not get past it', () => {
    const account = tempHome();
    const other = tempHome();
    const context = { home: other, accountHome: account };
    expect(realDataFolders(context)).toEqual([
      path.join(other, 'CreatorHub'),
      path.join(account, 'CreatorHub'),
    ]);
    expect(startRefusal({ CREATORHUB_HOME: path.join(account, 'CreatorHub') }, context)).toContain(
      'real data folder',
    );
    expect(startRefusal({ CREATORHUB_HOME: path.join(other, 'CreatorHub') }, context)).toContain(
      'real data folder',
    );
    // The default context is this process's own homes.
    expect(realDataFolders()).toContain(path.join(os.homedir(), 'CreatorHub'));
  });

  it('only the launchd marker opens the real folder; other folders need none', () => {
    const home = tempHome();
    const context = { home, accountHome: home };
    const real = path.join(home, 'CreatorHub');
    expect(
      startRefusal({ CREATORHUB_HOME: real, CREATORHUB_LAUNCHED_BY: 'launchd' }, context),
    ).toBeNull();
    for (const marker of ['app', 'LAUNCHD', 'launchd ', '']) {
      expect(
        startRefusal({ CREATORHUB_HOME: real, CREATORHUB_LAUNCHED_BY: marker }, context),
        marker,
      ).toContain('real data folder');
    }
    for (const other of [home, path.join(home, 'work'), path.join(home, 'CreatorHub2')]) {
      expect(startRefusal({ CREATORHUB_HOME: other }, context), other).toBeNull();
    }
  });

  it('compares paths that do not exist yet, folding case and resolving what exists', () => {
    const home = tempHome();
    const real = fs.realpathSync(home);
    expect(comparable(path.join(home, 'A', 'B'))).toBe(path.join(real, 'A', 'B').toLowerCase());
    expect(comparable(`${home}/x/../CreatorHub/`)).toBe(
      path.join(real, 'CreatorHub').toLowerCase(),
    );
  });
});

/** Records what a refusal would do, without exiting this process. */
function fakeIo() {
  const calls = { written: '', exit: null as number | null };
  const io: GuardIo = {
    write: (text) => {
      calls.written += text;
    },
    exit: (code) => {
      calls.exit = code;
      throw new Error(`exit ${String(code)}`);
    },
  };
  return { io, calls };
}

describe('start guard step of main.ts, in this process (QC-172)', () => {
  it('refuses without CREATORHUB_HOME: says why, exits 2', () => {
    const home = tempHome();
    const { io, calls } = fakeIo();
    expect(() => {
      enforceStartGuard({}, io, { home, accountHome: home });
    }).toThrow('exit 2');
    expect(calls.exit).toBe(2);
    expect(calls.written).toContain('CREATORHUB_HOME is not set');
    expect(fs.readdirSync(home)).toEqual([]);
  });

  it('refuses the real folder, reached through a symlink in another case, and leaves it untouched', () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, 'CreatorHub'));
    fs.symlinkSync(path.join(home, 'creatorhub'), path.join(home, 'link'));
    const { io, calls } = fakeIo();
    expect(() => {
      enforceStartGuard({ CREATORHUB_HOME: path.join(home, 'link') }, io, {
        home,
        accountHome: home,
      });
    }).toThrow('exit 2');
    expect(calls.exit).toBe(2);
    expect(calls.written).toContain('real data folder');
    expect(fs.readdirSync(path.join(home, 'CreatorHub'))).toEqual([]);
  });

  it('lets launchd open the real folder, and anyone open another folder', () => {
    const home = tempHome();
    const context = { home, accountHome: home };
    const { io, calls } = fakeIo();
    enforceStartGuard(
      { CREATORHUB_HOME: path.join(home, 'CreatorHub'), CREATORHUB_LAUNCHED_BY: 'launchd' },
      io,
      context,
    );
    enforceStartGuard({ CREATORHUB_HOME: home }, io, context);
    expect(calls).toEqual({ written: '', exit: null });
  });
});

describe('the service main.ts starts once the guard lets it through (QC-172)', () => {
  it('starts on the folder, logs ready with the bound address, and serves', async () => {
    const home = tempHome();
    const data = path.join(home, 'CreatorHub');
    const lines: string[] = [];
    const host = await runService(
      {
        CREATORHUB_HOME: data,
        CREATORHUB_LAUNCHED_BY: 'launchd',
        CREATORHUB_PORT: '0',
        CREATORHUB_TOKEN: TEST_TOKEN,
        CREATORHUB_LOG_LEVEL: 'info',
      },
      { logStream: { write: (line: string) => lines.push(line) } },
    );
    try {
      expect(host.address).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const ready = lines.find((l) => l.includes('creatorhub mac-server ready'));
      // scripts/smoke-artifact.ts reads this line.
      expect(ready).toContain(`"address":"${host.address}"`);
      expect(fs.existsSync(path.join(data, 'data'))).toBe(true);
      const res = await fetch(`${host.address}/health`);
      expect(res.ok).toBe(true);
    } finally {
      await host.close();
    }
  });

  it('main.ts loads nothing but the guard before checking it', () => {
    const main = fs.readFileSync(path.join(serverDir, 'src/main.ts'), 'utf8');
    const statics = [...main.matchAll(/^import\s[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]);
    expect(statics).toEqual(['./start-guard.js']);
    expect(main.indexOf('enforceStartGuard()')).toBeLessThan(
      main.indexOf("import('./service-main.js')"),
    );
  });
});

describe('start guard end to end (QC-152)', () => {
  it('node src/main.ts without CREATORHUB_HOME exits 2 and creates nothing', async () => {
    const home = tempHome();
    const r = await runMain({ HOME: home, CREATORHUB_PORT: '0', CREATORHUB_TOKEN: TEST_TOKEN });
    expect(r).toMatchObject({ code: 2, ready: false });
    expect(r.output).toContain('CREATORHUB_HOME is not set');
    expect(fs.readdirSync(home)).toEqual([]);
  });
});
