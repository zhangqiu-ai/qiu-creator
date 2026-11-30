import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { comparable, realDataFolders, startRefusal } from '../src/start-guard.js';
import { makeTempHome, TEST_TOKEN } from './helpers.js';

/**
 * QC-152: the service refuses to open the real ~/CreatorHub unless launchd
 * started it. Every case here runs with the home pointed at a temporary
 * folder, so the "real" folder is `<temp>/CreatorHub`; the user's data is
 * never touched.
 *
 * The path rules (spelling, symlinks, which homes count, the marker) are
 * checked in-process against `startRefusal`; only a few cases start
 * `src/main.ts` to show the guard is wired in before anything is opened
 * (QC-155: four processes in one test ran past 5 s under load).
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

describe('start guard in main.ts (QC-152)', () => {
  it('refuses without CREATORHUB_HOME and creates nothing', async () => {
    const home = tempHome();
    const r = await runMain({ HOME: home, CREATORHUB_PORT: '0', CREATORHUB_TOKEN: TEST_TOKEN });
    expect(r).toMatchObject({ code: 2, ready: false });
    expect(r.output).toContain('CREATORHUB_HOME is not set');
    expect(fs.existsSync(path.join(home, 'CreatorHub'))).toBe(false);
  });

  it('refuses the real folder without the marker and leaves it untouched', async () => {
    const home = tempHome();
    // Reached through a symlink and spelled in another case, in the real process.
    fs.mkdirSync(path.join(home, 'CreatorHub'));
    fs.symlinkSync(path.join(home, 'creatorhub'), path.join(home, 'link'));
    const r = await runMain({
      HOME: home,
      CREATORHUB_HOME: path.join(home, 'link'),
      CREATORHUB_PORT: '0',
      CREATORHUB_TOKEN: TEST_TOKEN,
    });
    expect(r).toMatchObject({ code: 2, ready: false });
    expect(r.output).toContain('real data folder');
    expect(fs.readdirSync(path.join(home, 'CreatorHub'))).toEqual([]);
  });

  it('starts on the real folder when launchd started it', async () => {
    const home = tempHome();
    const r = await runMain({
      HOME: home,
      CREATORHUB_HOME: path.join(home, 'CreatorHub'),
      CREATORHUB_LAUNCHED_BY: 'launchd',
      CREATORHUB_PORT: '0',
      CREATORHUB_TOKEN: TEST_TOKEN,
    });
    expect(r.ready).toBe(true);
    expect(fs.existsSync(path.join(home, 'CreatorHub', 'data'))).toBe(true);
  });

  it('starts on any other folder (tests, smoke checks) without the marker', async () => {
    const home = tempHome();
    // qc-release's smoke check: HOME and CREATORHUB_HOME both the temporary folder.
    const r = await runMain({
      HOME: home,
      CREATORHUB_HOME: home,
      CREATORHUB_PORT: '0',
      CREATORHUB_TOKEN: TEST_TOKEN,
    });
    expect(r.ready).toBe(true);
    expect(r.output).toMatch(/"address":"http:\/\/127\.0\.0\.1:\d+"/);
  });
});
