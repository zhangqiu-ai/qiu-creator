#!/usr/bin/env node
// One command for the e2e gate (QC-126):
//
//   node e2e/run.mjs                      # every lane at once: motion off, QC_E2E_MOTION=on, and v2
//   node e2e/run.mjs --mode both          # the two motion modes only
//   node e2e/run.mjs --mode motion        # one lane (normal, motion or v2)
//   node e2e/run.mjs --workers 4 -- e2e/specs/sidebar.spec.ts   # extra args go to Playwright
//   node e2e/run.mjs --app <path>/qiu-creator.app   # the packaged build (release gate)
//
// 1. Builds @qiu-creator/mac only when its inputs changed since the last build
//    of this checkout (--rebuild forces it, --no-build skips it,
//    CREATORHUB_E2E_APP tests a packaged app instead).
// 2. Takes the machine's e2e lock (qc-e2e.lock, the shared rule in
//    role-sessions.md) and waits while the 1-minute load is 15 or more.
// 3. Runs one Playwright process per mode, both at once, sharing the workers
//    between them by how long each took last time. Both shells are in each
//    run: the v2 layout matrix starts shell v2 itself. Every test still has
//    its own service, temp CREATORHUB_HOME, ports and hidden Electron
//    (e2e/fixtures/desktop.ts), so tests in parallel never share state.
// 4. The v2 lane (QC-161) runs the specs again with QC_SHELL=v2, motion off,
//    leaving out what e2e/v2-lane.json lists (e2e/v2-lane.ts says why). Not
//    on a packaged app, which is always v1.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { lockPath, takeLock } from '../scripts/lock.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const mac = path.join(root, 'apps/mac');
const tmp = path.join(root, 'tmp');

// ---------------------------------------------------------------- arguments

const argv = process.argv.slice(2);
const dashdash = argv.indexOf('--');
const own = dashdash === -1 ? argv : argv.slice(0, dashdash);
const passthrough = dashdash === -1 ? [] : argv.slice(dashdash + 1);
const flag = (name) => own.includes(name);
const option = (name) => {
  const i = own.indexOf(name);
  return i === -1 ? undefined : own[i + 1];
};

const mode = option('--mode') ?? 'all';
if (!['all', 'both', 'normal', 'motion', 'v2'].includes(mode))
  fail('--mode must be all, both, normal, motion or v2');

// --app <qiu-creator.app or its executable>: run the specs on a packaged build
// (CREATORHUB_E2E_APP, the release gate). It is always shell v1: the v2 checks
// skip themselves (e2e/fixtures/shell.ts).
const appOption = option('--app');
if (appOption !== undefined) {
  const abs = path.resolve(appOption);
  const exe = abs.endsWith('.app')
    ? path.join(abs, 'Contents/MacOS', path.basename(abs, '.app'))
    : abs;
  if (!existsSync(exe)) fail(`--app: no executable at ${exe}`);
  process.env['CREATORHUB_E2E_APP'] = exe;
}

const packagedApp = (process.env['CREATORHUB_E2E_APP'] ?? '') !== '';
if (packagedApp && mode === 'v2') fail('--mode v2: a packaged app is always shell v1');
const modes =
  mode === 'all'
    ? ['normal', 'motion', ...(packagedApp ? [] : ['v2'])]
    : mode === 'both'
      ? ['normal', 'motion']
      : [mode];

/*
 * Each worker runs a hidden Electron (main, renderer, GPU) plus a service and
 * fakes: about one core when busy. QC-126 measured on a 10-core Mac; see
 * docs/evidence/qc126-e2e-speed.md and e2e/README.md.
 */
/** Workers for one run, both modes together: 60% of the cores, 1 to 6. */
function defaultWorkers(cpus = os.availableParallelism()) {
  return Math.max(1, Math.min(6, Math.round(cpus * 0.6)));
}
const workers = Number(option('--workers') ?? process.env['QC_E2E_WORKERS'] ?? defaultWorkers());
/*
 * Lanes side by side, each with its own workers, except that the v2 lane runs
 * after the normal lane on the same workers: it is short (most of it is left
 * out, e2e/v2-lane.json), and a third lane at the same time would take a
 * worker from motion, the longest.
 */
const slots =
  modes.includes('normal') && modes.includes('v2')
    ? modes.filter((m) => m !== 'v2').map((m) => (m === 'normal' ? ['normal', 'v2'] : [m]))
    : modes.map((m) => [m]);
const slotName = (slot) => slot.join('+');
if (!Number.isInteger(workers) || workers < slots.length)
  fail(`--workers must be an integer of at least ${String(slots.length)}`);

function fail(message) {
  console.error(`e2e/run: ${message}`);
  process.exit(2);
}

// ---------------------------------------------------------------- build only when needed

const BUILD_INPUTS = ['apps/mac', 'packages', 'pnpm-lock.yaml', 'package.json'];
const stampFile = path.join(tmp, 'e2e-build.hash');

/** Hash of every tracked or new (not ignored) file the mac build reads. */
function buildHash() {
  const files = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...BUILD_INPUTS],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 },
  )
    .toString('utf8')
    .split('\0')
    .filter((f) => f !== '' && !/(^|\/)test\//.test(f))
    .sort();
  const hash = createHash('sha256');
  // The e2e build has UI SDK's checks in it (QC_E2E_UI_SDK_DEV, apps/mac/vite.config.ts):
  // a build from before that is not the same build.
  hash.update('ui-sdk-checks\0');
  for (const file of files) {
    const abs = path.join(root, file);
    hash.update(file).update('\0');
    // A deleted tracked file still shows in ls-files until it is staged.
    hash.update(existsSync(abs) ? readFileSync(abs) : 'deleted').update('\0');
  }
  return hash.digest('hex');
}

function built() {
  return (
    existsSync(path.join(mac, 'dist/index.html')) &&
    existsSync(path.join(mac, 'dist-electron/main.cjs')) &&
    existsSync(path.join(mac, 'dist-electron/preload.cjs'))
  );
}

/** Run a command; with `prefix`, each output line is printed after it (two runs at once stay readable). */
function run(cmd, args, { env = process.env, prefix } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: root,
      env,
      stdio: prefix === undefined ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    if (prefix !== undefined)
      for (const stream of [child.stdout, child.stderr])
        readline
          .createInterface({ input: stream })
          .on('line', (line) => console.log(`${prefix} ${line}`));
    children.add(child);
    child.on('error', (error) => {
      console.error(`e2e/run: could not start ${cmd}: ${error.message}`);
      resolve(1);
    });
    child.on('exit', (code, signal) => {
      children.delete(child);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

/** pnpm as this run was started with (pnpm test:e2e), else from PATH, else through corepack. */
function pnpm(args) {
  const execpath = process.env['npm_execpath'] ?? '';
  if (/pnpm/.test(path.basename(execpath))) {
    // pnpm ships as a JS entry or, since v11, a native binary.
    return /\.[cm]?js$/.test(execpath)
      ? run(process.execPath, [execpath, ...args])
      : run(execpath, args);
  }
  const onPath = spawnSync('pnpm', ['--version'], { stdio: 'ignore' }).status === 0;
  return onPath ? run('pnpm', args) : run('corepack', ['pnpm', ...args]);
}

const playwrightCli = createRequire(path.join(root, 'package.json')).resolve(
  '@playwright/test/cli',
);

async function buildIfChanged() {
  if ((process.env['CREATORHUB_E2E_APP'] ?? '') !== '') {
    console.log('e2e/run: CREATORHUB_E2E_APP is set: testing the packaged app, no build');
    return;
  }
  if (flag('--no-build')) {
    if (!built()) fail('--no-build, but apps/mac has not been built');
    console.log('e2e/run: --no-build: using the build as it is');
    return;
  }
  const started = Date.now();
  const hash = buildHash();
  const previous = existsSync(stampFile) ? readFileSync(stampFile, 'utf8').trim() : '';
  if (!flag('--rebuild') && previous === hash && built()) {
    console.log(`e2e/run: build is up to date (${String(Date.now() - started)} ms to check)`);
    return;
  }
  rmSync(stampFile, { force: true });
  // UI SDK's own checks stay in this build, so a `[ui-sdk]` warning fails the spec (QC-161).
  process.env['QC_E2E_UI_SDK_DEV'] = 'on';
  const code = await pnpm(['--filter', '@qiu-creator/mac', 'build']);
  if (code !== 0) process.exit(code);
  mkdirSync(path.dirname(stampFile), { recursive: true });
  writeFileSync(stampFile, `${hash}\n`);
  console.log(`e2e/run: built in ${String(Math.round((Date.now() - started) / 1000))} s`);
}

// ---------------------------------------------------------------- the machine's e2e lock

let releaseLock = () => undefined;
const children = new Set();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    for (const child of children) child.kill(signal);
    releaseLock();
    process.exit(130);
  });
}

// ---------------------------------------------------------------- share the workers

/*
 * Each mode is its own Playwright process: many specs read QC_E2E_MOTION when
 * they load, so one process cannot hold both. The workers are shared by how
 * long each mode took last time (tmp/e2e-times.json), so both end together.
 */
const timesFile = path.join(tmp, 'e2e-times.json');
/** Worker-seconds each lane needs, roughly (QC-126, QC-161): motion about twice normal. */
const DEFAULT_COST = { normal: 1, motion: 2, v2: 0.2 };

function readCosts() {
  try {
    const saved = JSON.parse(readFileSync(timesFile, 'utf8'));
    // All measured in the same run, or the split would mix seconds with the default ratio.
    const measured = Object.keys(DEFAULT_COST).every(
      (m) => typeof saved[m] === 'number' && saved[m] > 0,
    );
    return measured ? saved : DEFAULT_COST;
  } catch {
    return DEFAULT_COST;
  }
}

/** Split `total` workers by cost, at least one each (largest remainder). */
function share(total, list, cost) {
  const sum = list.reduce((s, m) => s + cost[m], 0);
  const ideal = Object.fromEntries(list.map((m) => [m, (total * cost[m]) / sum]));
  const out = Object.fromEntries(list.map((m) => [m, Math.max(1, Math.floor(ideal[m]))]));
  const used = () => list.reduce((s, m) => s + out[m], 0);
  const gap = (m) => ideal[m] - out[m];
  while (used() < total) out[list.reduce((a, b) => (gap(a) >= gap(b) ? a : b))] += 1;
  while (used() > total) {
    const over = list.filter((m) => out[m] > 1);
    out[over.reduce((a, b) => (gap(a) <= gap(b) ? a : b))] -= 1;
  }
  return out;
}

// ---------------------------------------------------------------- run

const load = () =>
  os
    .loadavg()
    .map((n) => n.toFixed(2))
    .join(' ');

/** Counts from Playwright's JSON report: passed, failed, flaky, skipped, and what failed. */
function summary(file) {
  try {
    const report = JSON.parse(readFileSync(file, 'utf8'));
    const failed = [];
    const walk = (suite, titles) => {
      for (const spec of suite.specs ?? [])
        for (const t of spec.tests ?? [])
          if (t.status === 'unexpected' || t.status === 'flaky')
            failed.push(`${spec.file}:${String(spec.line)} ${[...titles, spec.title].join(' › ')}`);
      for (const child of suite.suites ?? []) walk(child, [...titles, child.title]);
    };
    for (const suite of report.suites ?? []) walk(suite, []);
    const s = report.stats ?? {};
    return {
      passed: s.expected ?? 0,
      failed: s.unexpected ?? 0,
      flaky: s.flaky ?? 0,
      skipped: s.skipped ?? 0,
      failedTests: failed,
    };
  } catch {
    return undefined;
  }
}

await buildIfChanged();
// The workspace Electron, resolved once here: its package installs the binary on
// first use, and two modes starting at once would both try (QC-126).
if ((process.env['CREATORHUB_E2E_APP'] ?? '') === '') {
  try {
    const electron = createRequire(path.join(mac, 'package.json'))('electron');
    if (typeof electron !== 'string' || !existsSync(electron)) throw new Error(String(electron));
  } catch (error) {
    fail(
      `Electron is not installed in this checkout: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
if (flag('--build-only')) process.exit(0);
releaseLock = await takeLock(
  process.env['QC_E2E_LOCK'] ?? lockPath('qc-e2e'),
  `QC-126 e2e ${root}`,
  (m) => console.log(`e2e/run: ${m}`),
);
const costs = readCosts();
const slotWorkers = share(
  workers,
  slots.map(slotName),
  Object.fromEntries(slots.map((slot) => [slotName(slot), slot.reduce((n, m) => n + costs[m], 0)])),
);
const split = Object.fromEntries(
  slots.flatMap((slot) => slot.map((m) => [m, slotWorkers[slotName(slot)]])),
);
console.log(
  `e2e/run: ${slots.map((slot) => `${slot.join(' then ')} ${String(slotWorkers[slotName(slot)])} workers`).join(', ')}; load ${load()}`,
);
const reportDir = path.join(tmp, 'e2e-run');
mkdirSync(reportDir, { recursive: true });
const started = Date.now();
/** One lane: a Playwright process for mode `m` (normal, motion or v2). */
async function lane(m) {
  const begin = Date.now();
  const json = path.join(reportDir, `${m}.json`);
  rmSync(json, { force: true });
  const env = { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: json, FORCE_COLOR: '0' };
  if (m === 'motion') env['QC_E2E_MOTION'] = 'on';
  else delete env['QC_E2E_MOTION'];
  if (m === 'v2') {
    env['QC_SHELL'] = 'v2';
    env['QC_E2E_V2_LANE'] = 'on';
  } else delete env['QC_E2E_V2_LANE'];
  const code = await run(
    process.execPath,
    [
      playwrightCli,
      'test',
      '--config=e2e/playwright.config.ts',
      `--workers=${String(split[m])}`,
      `--output=${path.join(tmp, m === 'normal' ? 'playwright' : `playwright-${m}`)}`,
      '--reporter=line,json',
      ...passthrough,
    ],
    { env, prefix: `[${m}]` },
  );
  const seconds = Math.round((Date.now() - begin) / 1000);
  return { mode: m, code, seconds, workers: split[m], counts: summary(json) };
}
const results = (
  await Promise.all(
    slots.map(async (slot) => {
      const done = [];
      for (const m of slot) done.push(await lane(m));
      return done;
    }),
  )
).flat();
releaseLock();

// Remember worker-seconds per mode for the next split: only from full runs where
// every mode passed (a failed lane's time says little, and the modes must be
// measured together, never one in seconds beside the other's default ratio).
if (
  passthrough.length === 0 &&
  results.length === Object.keys(DEFAULT_COST).length &&
  results.every((r) => r.code === 0)
) {
  const next = {};
  for (const r of results) next[r.mode] = r.seconds * r.workers;
  mkdirSync(tmp, { recursive: true });
  writeFileSync(timesFile, `${JSON.stringify(next)}\n`);
}

for (const r of results) {
  const c = r.counts;
  const counts =
    c === undefined
      ? 'no report'
      : `${String(c.passed)} passed, ${String(c.failed)} failed, ${String(c.flaky)} flaky, ${String(c.skipped)} skipped, ${String(c.passed + c.failed + c.flaky + c.skipped)} total`;
  console.log(
    `e2e/run: ${r.mode} ${r.code === 0 ? 'passed' : 'FAILED'}: ${counts}; ${String(r.seconds)} s on ${String(r.workers)} workers`,
  );
  for (const t of c?.failedTests ?? []) console.log(`e2e/run:   ✘ ${t}`);
  if (r.mode === 'v2') {
    const list = JSON.parse(readFileSync(path.join(root, 'e2e/v2-lane.json'), 'utf8'));
    console.log(
      `e2e/run:   v2 lane leaves out (e2e/v2-lane.json): ${String(list.known.length)} known, ${String(list.v1Only.length)} v1 only, ${String(list.alreadyV2.length)} already v2; known must be empty before M7`,
    );
  }
}
console.log(
  `e2e/run: ${String(Math.round((Date.now() - started) / 1000))} s in all; load at the end ${load()}`,
);
process.exit(results.some((r) => r.code !== 0) ? 1 : 0);
