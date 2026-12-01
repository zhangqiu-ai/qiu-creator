// The machine's shared locks (role-sessions.md「共用資源鎖」, QC-126):
// `mkdir <lock>` succeeding means it is held; an `owner` file says who; only
// its owner removes it; whoever does not get it waits. A lock someone else
// took is never removed here, stale or not: the owner is printed and the wait
// goes on. Both wait while the 1-minute load is at or above QC_E2E_MAX_LOAD
// (15), since results under that load do not count.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpRoot = `/private/tmp/claude-${String(process.getuid?.() ?? 501)}`;
const maxLoad = Number(process.env['QC_E2E_MAX_LOAD'] ?? 15);

/** /private/tmp/claude-<uid>/<name>.lock */
export const lockPath = (name) => path.join(tmpRoot, `${name}.lock`);

function readOwner(dir) {
  try {
    return readFileSync(path.join(dir, 'owner'), 'utf8').trim();
  } catch {
    return '(no owner file yet)';
  }
}

/**
 * Wait for the load to drop and the lock to be free, take it; returns release().
 * release() only removes the lock while its owner file is still ours.
 */
export async function takeLock(dir, what, log = console.log) {
  const who = process.env['QC_SESSION'] ?? 'gate';
  let said = '';
  for (;;) {
    const busy = os.loadavg()[0] ?? 0;
    let why;
    if (busy >= maxLoad) why = `load ${busy.toFixed(1)} ≥ ${String(maxLoad)}`;
    else {
      try {
        mkdirSync(dir);
        const line = `${who} ${what} ${new Date().toISOString()} pid ${String(process.pid)}`;
        writeFileSync(path.join(dir, 'owner'), `${line}\n`);
        let held = true;
        const release = () => {
          if (held && readOwner(dir) === line) rmSync(dir, { recursive: true, force: true });
          held = false;
        };
        process.on('exit', release);
        return release;
      } catch {
        why = `${dir} is held: ${readOwner(dir)}`;
      }
    }
    if (why !== said) log(`waiting: ${why}`);
    said = why;
    await new Promise((r) => setTimeout(r, 5000 + Math.random() * 2000));
  }
}
