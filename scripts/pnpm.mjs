#!/usr/bin/env node
// pnpm without needing it on PATH (QC-161): many shells here have node and
// corepack but no `pnpm`, and a script that calls `pnpm` then ends with 127.
//
//   node scripts/pnpm.mjs -r typecheck      # what a root script runs instead of `pnpm -r typecheck`
//   import { pnpmCommand } from './pnpm.mjs' # [command, ...leading args] for spawn
//
// In order: the pnpm running this script (npm_execpath, set by pnpm for its
// scripts), `pnpm` on PATH, corepack beside this node or on PATH. With none
// of them it says what to do instead of failing with 127.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const runs = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;

/** The command (and the arguments before pnpm's own) that runs pnpm here, or null. */
export function pnpmCommand() {
  const execpath = process.env['npm_execpath'] ?? '';
  if (/pnpm/.test(path.basename(execpath)) && existsSync(execpath))
    // pnpm ships as a JS entry or, since v11, a native binary.
    return /\.[cm]?js$/.test(execpath) ? [process.execPath, execpath] : [execpath];
  if (runs('pnpm', ['--version'])) return ['pnpm'];
  const beside = path.join(path.dirname(process.execPath), 'corepack');
  if (existsSync(beside)) return [beside, 'pnpm'];
  if (runs('corepack', ['--version'])) return ['corepack', 'pnpm'];
  return null;
}

export const PNPM_MISSING =
  'pnpm not found: neither pnpm nor corepack is on PATH or beside node. ' +
  'Run `corepack enable` (corepack comes with node), or install pnpm, then try again.';

/** pnpmCommand(), or exit with PNPM_MISSING. */
export function requirePnpm() {
  const cmd = pnpmCommand();
  if (cmd === null) {
    console.error(PNPM_MISSING);
    process.exit(127);
  }
  return cmd;
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [cmd, ...lead] = requirePnpm();
  const r = spawnSync(cmd, [...lead, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
