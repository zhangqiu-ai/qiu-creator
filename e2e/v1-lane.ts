import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * QC-161 M7 (decision 2026-12-02 item 6): v2 is the default, so the normal and
 * motion lanes run every spec with QC_SHELL=v2, and a fourth lane, the v1
 * fallback lane (e2e/run.mjs `--mode v1`, motion off), runs them again with
 * QC_SHELL=v1: what 設定 › 關於 「使用舊版介面」 turns on for one release.
 * e2e/v1-lane.json lists, each with why:
 *
 * - v1Only: tests of shell v1 itself (a "v1" half of a v1/v2 pair, a spec
 *   that starts in v1 and switches). The normal and motion lanes leave them
 *   out; only the v1 lane runs them.
 * - v2Only: tests of shell v2 itself (they switch to v2, or are the v2 half
 *   of a pair). The v1 lane leaves them out: the normal lane ran them.
 * - known: what the v1 fallback is known not to support. The v1 lane leaves
 *   them out too. It is 0 in principle; an entry needs the 開發總監's yes.
 *
 * Any other test that fails in a lane fails the gate. An entry names the spec
 * file and the test's title as Playwright reports it, or "*" for every test
 * in the file.
 */

export interface LaneEntry {
  file: string;
  title: string;
  why: string;
}

export interface LaneList {
  v1Only: LaneEntry[];
  v2Only: LaneEntry[];
  known: LaneEntry[];
}

/** The shell a lane runs in: v2 for normal and motion, v1 for the fallback lane. */
export type LaneShell = 'v1' | 'v2';

const here = path.dirname(fileURLToPath(import.meta.url));

export function readLaneList(): LaneList {
  return JSON.parse(readFileSync(path.join(here, 'v1-lane.json'), 'utf8')) as LaneList;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Playwright's grepInvert for a lane in `shell`: it matches "<file> <title>"
 * (the file, describe titles and the test's title, joined by spaces).
 */
export function laneGrepInvert(shell: LaneShell, list: LaneList = readLaneList()): RegExp[] {
  const out = shell === 'v2' ? list.v1Only : [...list.v2Only, ...list.known];
  return out.map(
    (e) =>
      new RegExp(
        e.title === '*'
          ? `(^|[\\s/])${escape(e.file)}\\s`
          : `(^|[\\s/])${escape(e.file)}\\s(.*\\s)?${escape(e.title)}(\\s|$)`,
      ),
  );
}
