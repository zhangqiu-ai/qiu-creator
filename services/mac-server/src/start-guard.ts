import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * QC-152: the service only opens the user's real data when launchd started
 * it. On 2026-11-29 an import of a built `server.mjs` without
 * `CREATORHUB_HOME` opened `~/CreatorHub` and migrated it past the installed
 * build. Now `main.ts` (and so `server.mjs`) refuses to start when:
 *
 * - `CREATORHUB_HOME` is not set (no default to the real folder any more), or
 * - it is the real `~/CreatorHub` (compared after resolving symlinks and
 *   ignoring case, as macOS does, against both `$HOME` and the account's home
 *   from the user database, so overriding `HOME` does not get past it) and
 *   `CREATORHUB_LAUNCHED_BY=launchd` is not set. The launchd template sets it.
 *
 * Tests and smoke checks point `CREATORHUB_HOME` at a temporary folder, which
 * is always allowed.
 */

export const LAUNCHED_BY = 'launchd';

export interface GuardContext {
  /** `$HOME` when set, else the process's home (`os.homedir()`). */
  home?: string;
  /** The account's home from the user database (`os.userInfo().homedir`). */
  accountHome?: string;
}

/** Null when the service may start; otherwise why it must not (shown on stderr). */
export function startRefusal(
  env: NodeJS.ProcessEnv = process.env,
  context: GuardContext = {},
): string | null {
  const home = env['CREATORHUB_HOME']?.trim() ?? '';
  if (home === '') {
    return [
      'CREATORHUB_HOME is not set, so the service will not start (it would open ~/CreatorHub).',
      'Development and tests: CREATORHUB_HOME="$(mktemp -d)" (see scripts/smoke-artifact.ts for the built server).',
      'The installed service gets it from its launchd plist.',
    ].join('\n');
  }
  if (env['CREATORHUB_LAUNCHED_BY'] === LAUNCHED_BY) return null;
  const real = realDataFolders(context);
  const target = comparable(home);
  if (real.some((folder) => comparable(folder) === target)) {
    return [
      `CREATORHUB_HOME is the real data folder (${home}), and only the launchd service may open it.`,
      'Point CREATORHUB_HOME at a temporary folder; to use the real data, use the installed app and service.',
    ].join('\n');
  }
  return null;
}

/** Where a refusal goes: stderr and the exit code (tests pass fakes). */
export interface GuardIo {
  write(text: string): void;
  exit(code: number): never;
}

const PROCESS_IO: GuardIo = {
  write: (text) => {
    process.stderr.write(text);
  },
  exit: (code) => process.exit(code),
};

/**
 * main.ts's first step (QC-172): return when the service may start; otherwise
 * write why and exit 2, before anything is loaded or opened.
 */
export function enforceStartGuard(
  env: NodeJS.ProcessEnv = process.env,
  io: GuardIo = PROCESS_IO,
  context: GuardContext = {},
): void {
  const refusal = startRefusal(env, context);
  if (refusal === null) return;
  io.write(`${refusal}\n`);
  io.exit(2);
}

/** `~/CreatorHub` under every home this process could mean. */
export function realDataFolders(context: GuardContext = {}): string[] {
  const homes = new Set<string>();
  homes.add(context.home ?? os.homedir());
  homes.add(context.accountHome ?? accountHome());
  return [...homes].filter((h) => h !== '').map((h) => path.join(h, 'CreatorHub'));
}

function accountHome(): string {
  try {
    return os.userInfo().homedir;
  } catch {
    return '';
  }
}

/**
 * The same folder gives the same string: symlinks resolved (as far as the
 * path exists, so a folder not created yet still compares), trailing
 * separators dropped, and case folded (macOS volumes are case-insensitive by
 * default; a false refusal on a case-sensitive volume is the safe mistake).
 */
export function comparable(p: string): string {
  let rest = path.resolve(p);
  const tail: string[] = [];
  for (;;) {
    try {
      const resolved = fs.realpathSync.native(rest);
      return path.join(resolved, ...tail.reverse()).toLowerCase();
    } catch {
      const parent = path.dirname(rest);
      if (parent === rest) return path.join(rest, ...tail.reverse()).toLowerCase();
      tail.push(path.basename(rest));
      rest = parent;
    }
  }
}
