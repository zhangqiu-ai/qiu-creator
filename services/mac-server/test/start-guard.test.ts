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
 * started it. Every case here runs with HOME pointed at a temporary folder,
 * so the "real" folder is `<temp>/CreatorHub`; the user's data is never touched.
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

describe('start guard (QC-152)', () => {
  it('refuses without CREATORHUB_HOME and creates nothing', async () => {
    const home = tempHome();
    const r = await runMain({ HOME: home, CREATORHUB_PORT: '0', CREATORHUB_TOKEN: TEST_TOKEN });
    expect(r).toMatchObject({ code: 2, ready: false });
    expect(r.output).toContain('CREATORHUB_HOME is not set');
    expect(fs.existsSync(path.join(home, 'CreatorHub'))).toBe(false);
  });

  it('refuses the real folder without the launchd marker, even spelled differently', async () => {
    const home = tempHome();
    for (const spelled of ['CreatorHub', 'creatorhub', 'CreatorHub/']) {
      const r = await runMain({
        HOME: home,
        CREATORHUB_HOME: path.join(home, spelled),
        CREATORHUB_PORT: '0',
        CREATORHUB_TOKEN: TEST_TOKEN,
      });
      expect(r).toMatchObject({ code: 2, ready: false });
      expect(r.output).toContain('real data folder');
    }
    // A symlink to it is the same folder.
    fs.mkdirSync(path.join(home, 'CreatorHub'));
    fs.symlinkSync(path.join(home, 'CreatorHub'), path.join(home, 'link'));
    const linked = await runMain({
      HOME: home,
      CREATORHUB_HOME: path.join(home, 'link'),
      CREATORHUB_PORT: '0',
      CREATORHUB_TOKEN: TEST_TOKEN,
    });
    expect(linked).toMatchObject({ code: 2, ready: false });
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
    expect(startRefusal({ CREATORHUB_HOME: path.join(other, 'work') }, context)).toBeNull();
    expect(startRefusal({ CREATORHUB_HOME: '  ' }, context)).toContain('not set');
    expect(
      startRefusal(
        { CREATORHUB_HOME: path.join(account, 'CreatorHub'), CREATORHUB_LAUNCHED_BY: 'app' },
        context,
      ),
    ).toContain('real data folder');
    // The default context is this process's own homes.
    expect(realDataFolders()).toContain(path.join(os.homedir(), 'CreatorHub'));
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
