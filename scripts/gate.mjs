#!/usr/bin/env node
// The whole delivery gate in one command (QC-126): `pnpm gate`.
//
// 1. Static checks and the e2e build, side by side, without any lock:
//    `pnpm typecheck`, `pnpm lint`, `pnpm format:check` (prettier) and
//    `node e2e/run.mjs --build-only`.
// 2. Takes qc-fullsuite.lock (and waits for the load to be under 15), then
//    the unit tests, one package at a time (QC-018), every package even after
//    one fails, with passed／failed／total added up.
// 3. The e2e gate, every lane at once: v2 with motion off, v2 with
//    QC_E2E_MOTION=on, and the v1 fallback lane (QC-161 M7; `node e2e/run.mjs
//    --no-build`, which takes qc-e2e.lock itself and waits for a lower load).
//
// It goes on after a failed step, so one run reports everything; the exit
// code is 1 when any step failed. `--skip-e2e` stops after step 2; arguments
// after `--` go to e2e/run.mjs (e.g. `-- --workers 4`).
//
// The release gate: `pnpm gate --app <path>/qiu-creator.app` runs the same
// steps with e2e on that packaged build instead of a development build (no
// e2e build; all three lanes, the packaged app starts in the shell QC_SHELL names).
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { lockPath, takeLock } from './lock.mjs';
import { requirePnpm } from './pnpm.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const dashdash = argv.indexOf('--');
const own = dashdash === -1 ? argv : argv.slice(0, dashdash);
const appAt = own.indexOf('--app');
const app = appAt === -1 ? [] : ['--app', own[appAt + 1] ?? ''];
const e2eArgs = [...app, ...(dashdash === -1 ? [] : argv.slice(dashdash + 1))];

const load = () => (os.loadavg()[0] ?? 0).toFixed(2);
const say = (m) => console.log(`gate: ${m}`);

// pnpm as this gate was started with, else from PATH, else through corepack (scripts/pnpm.mjs).
const pnpm = requirePnpm();

const children = new Set();
let releaseFullsuite = () => undefined;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    for (const child of children) child.kill(signal);
    releaseFullsuite();
    process.exit(130);
  });
}

/** Run a step; its output lines carry its name; collects the lines for the summary. */
function step(name, cmd, args) {
  const started = Date.now();
  const from = load();
  const lines = [];
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    children.add(child);
    for (const stream of [child.stdout, child.stderr])
      readline.createInterface({ input: stream }).on('line', (line) => {
        lines.push(line);
        console.log(`[${name}] ${line}`);
      });
    const done = (code) => {
      children.delete(child);
      resolve({
        name,
        code,
        lines,
        seconds: Math.round((Date.now() - started) / 1000),
        load: `${from} → ${load()}`,
      });
    };
    child.on('error', () => done(1));
    child.on('exit', (code, signal) => done(code ?? (signal ? 1 : 0)));
  });
}

/** Colour codes (ESC [ … m). */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** Vitest prints "Tests  N passed | M failed (T)": its counts. */
function unitTally(lines) {
  const tally = { passed: 0, failed: 0, total: 0 };
  for (const raw of lines) {
    // Vitest may colour its summary even with NO_COLOR.
    const line = raw.replace(ANSI, '');
    const m = /^\s*Tests\s+(.*)\((\d+)\)\s*$/.exec(line);
    if (m === null) continue;
    tally.passed += Number(/(\d+) passed/.exec(m[1])?.[1] ?? 0);
    tally.failed += Number(/(\d+) failed/.exec(m[1])?.[1] ?? 0);
    tally.total += Number(m[2]);
  }
  return tally;
}

/** Test files with skipped tests, e.g. "test/a.test.ts 13/13": "↓ test/a.test.ts (13 tests | 13 skipped)". */
function skippedFiles(lines) {
  return lines.flatMap((raw) => {
    const m = /^\s*\S (\S+) \((\d+) tests?\b.*\| (\d+) skipped\)/.exec(raw.replace(ANSI, ''));
    return m === null ? [] : [`${m[1]} ${m[3]}/${m[2]}`];
  });
}

/** Workspace packages with a test script (the root's own `test` runs them all, so not it). */
function testPackages() {
  const listed = spawnSync(pnpm[0], [...pnpm.slice(1), '-r', 'ls', '--json', '--depth', '-1'], {
    cwd: root,
    encoding: 'utf8',
  });
  const packages = [];
  for (const p of JSON.parse(listed.stdout)) {
    if (path.resolve(p.path) === root) continue;
    const manifest = JSON.parse(readFileSync(path.join(p.path, 'package.json'), 'utf8'));
    const script = manifest.scripts?.test;
    if (typeof script === 'string')
      packages.push({ name: p.name, vitest: /^vitest\b/.test(script) });
  }
  return packages;
}

const results = [];
const started = Date.now();

say(`static checks and the e2e build; load ${load()}`);
results.push(
  ...(await Promise.all([
    step('typecheck', pnpm[0], [...pnpm.slice(1), 'typecheck']),
    step('lint', pnpm[0], [...pnpm.slice(1), 'lint']),
    step('format', pnpm[0], [...pnpm.slice(1), 'format:check']),
    ...(own.includes('--skip-e2e')
      ? []
      : [step('e2e build', process.execPath, ['e2e/run.mjs', '--build-only', ...app])]),
  ])),
);

releaseFullsuite = await takeLock(lockPath('qc-fullsuite'), `QC-126 gate ${root}`, say);
// Every package's tests, one package at a time (QC-018), going on after a failing one so
// the counts cover them all (`pnpm test` stops at the first failing package).
const unitStarted = Date.now();
const unitFrom = load();
const units = [];
for (const { name, vitest } of testPackages()) {
  const r = await step(`unit ${name.replace('@qiu-creator/', '')}`, pnpm[0], [
    ...pnpm.slice(1),
    '--filter',
    name,
    'test',
    // Run by an agent, vitest would otherwise not name the files that passed or were skipped.
    ...(vitest ? ['--reporter=default'] : []),
  ]);
  units.push({ ...r, tally: unitTally(r.lines), skipped: skippedFiles(r.lines) });
}
const failedUnits = units.filter((u) => u.code !== 0).map((u) => u.name.replace(/^unit /, ''));
const skipped = units.flatMap((u) => u.skipped.map((s) => `${u.name.replace(/^unit /, '')} ${s}`));
const sum = (k) => units.reduce((n, u) => n + u.tally[k], 0);
results.push({
  name: 'unit',
  code: failedUnits.length > 0 ? 1 : 0,
  seconds: Math.round((Date.now() - unitStarted) / 1000),
  load: `${unitFrom} → ${load()}`,
  counts: `${String(sum('passed'))} passed / ${String(sum('failed'))} failed / ${String(sum('total'))} total, ${String(units.length)} packages${failedUnits.length > 0 ? `; failed in ${failedUnits.join(', ')}` : ''}${skipped.length > 0 ? `; skipped: ${skipped.join(', ')}` : ''}`,
});

const built = results.find((r) => r.name === 'e2e build');
if (built !== undefined) {
  if (built.code === 0) {
    const e2e = await step('e2e', process.execPath, [
      'e2e/run.mjs',
      ...(app.length > 0 ? [] : ['--no-build']),
      ...e2eArgs,
    ]);
    e2e.counts = e2e.lines
      .filter((l) => /^e2e\/run: (normal|motion|v1) (passed|FAILED):/.test(l))
      .map((l) => l.replace(/^e2e\/run: /, ''))
      .join('; ');
    // The load when the lanes started (e2e/run.mjs waits for the lock and a lower load first).
    const began = e2e.lines
      .map((l) => /^e2e\/run: .* workers; load (\S+)/.exec(l)?.[1])
      .find((v) => v !== undefined);
    if (began !== undefined)
      e2e.load = `${began} (when the lanes started) → ${e2e.load.split(' → ')[1] ?? ''}`;
    results.push(e2e);
  } else say('e2e skipped: the build failed');
}
releaseFullsuite();

say('summary');
for (const r of results)
  say(
    `  ${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.name.padEnd(10)} ${String(r.seconds).padStart(5)} s  load ${r.load}${r.counts ? `  ${r.counts}` : ''}`,
  );
say(`  ${String(Math.round((Date.now() - started) / 1000))} s in all`);
process.exit(results.some((r) => r.code !== 0) ? 1 : 0);
