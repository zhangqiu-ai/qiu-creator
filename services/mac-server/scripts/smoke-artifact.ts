/**
 * Starts a built service (scripts/build.ts output) once on a throwaway home
 * and port 0, checks /health, and stops it (QC-152).
 *
 *   tsx scripts/smoke-artifact.ts <artifact dir>
 *
 * Never run `server.mjs` directly or `import()` it to "check" a build: its
 * main starts the service, and without CREATORHUB_HOME that used to open the
 * real ~/CreatorHub (2026-11-29). The service now refuses that, and this
 * script is the supported way to see a build start: HOME and CREATORHUB_HOME
 * both point at a new temporary folder, removed afterwards.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = process.argv[2];
if (dir === undefined) {
  process.stderr.write('usage: tsx scripts/smoke-artifact.ts <artifact dir>\n');
  process.exit(2);
}
const artifact = path.resolve(dir);
if (!fs.existsSync(path.join(artifact, 'server.mjs'))) {
  process.stderr.write(`no server.mjs in ${artifact}\n`);
  process.exit(2);
}
// The artifact's own Node when it has one (a --no-node build uses this one).
const bundled = path.join(artifact, 'bin', 'node');
const node = fs.existsSync(bundled) ? bundled : process.execPath;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorhub-smoke-'));
const token = randomBytes(24).toString('hex');

const child = spawn(node, ['server.mjs'], {
  cwd: artifact,
  // Like launchd: no repo PATH, no tsx; only the temporary home.
  env: {
    PATH: '/usr/bin:/bin',
    HOME: home,
    CREATORHUB_HOME: home,
    CREATORHUB_PORT: '0',
    CREATORHUB_TOKEN: token,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d: Buffer) => (log += d.toString()));
child.stderr.on('data', (d: Buffer) => (log += d.toString()));
const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));

let ok = false;
try {
  let address: string | undefined;
  for (let i = 0; i < 400 && address === undefined && child.exitCode === null; i++) {
    address = /"address":"(http:\/\/127\.0\.0\.1:\d+)"/.exec(log)?.[1];
    if (address === undefined) await new Promise((r) => setTimeout(r, 25));
  }
  if (address === undefined) throw new Error(`the service did not start:\n${log}`);
  const res = await fetch(`${address}/health`);
  const health: unknown = await res.json();
  process.stdout.write(`${JSON.stringify(health)}\n`);
  ok = res.ok;
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
} finally {
  if (child.exitCode === null) child.kill('SIGTERM');
  await exited;
  fs.rmSync(home, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
