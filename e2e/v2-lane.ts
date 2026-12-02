import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * QC-161 (v2 spec parity): the gate's third lane runs every spec with
 * QC_SHELL=v2 (e2e/run.mjs, `--mode v2`). e2e/v2-lane.json lists the tests it
 * leaves out, each with why:
 *
 * - known: v1 tests not yet rewritten for v2 (docs/qc161/v2-spec-parity.md).
 *   The list only gets shorter: a rewrite takes its entries out in the same
 *   change, and it must be empty before M7 makes v2 the default.
 * - v1Only: tests of shell v1 itself or of switching (they stay v1 only).
 * - alreadyV2: tests that switch to v2 themselves, so the normal lane has
 *   run them in v2 already.
 *
 * Any other test that fails in this lane fails the gate. An entry names the
 * spec file and the test's title as Playwright reports it, or "*" for every
 * test in the file.
 */

export interface LaneEntry {
  file: string;
  title: string;
  why: string;
}

export interface LaneList {
  known: LaneEntry[];
  v1Only: LaneEntry[];
  alreadyV2: LaneEntry[];
}

const here = path.dirname(fileURLToPath(import.meta.url));

export function readLaneList(): LaneList {
  return JSON.parse(readFileSync(path.join(here, 'v2-lane.json'), 'utf8')) as LaneList;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Playwright's grepInvert for the v2 lane: it matches "<file> <title>" (the
 * file, describe titles and the test's title, joined by spaces).
 */
export function laneGrepInvert(list: LaneList = readLaneList()): RegExp[] {
  return [...list.known, ...list.v1Only, ...list.alreadyV2].map(
    (e) =>
      new RegExp(
        e.title === '*'
          ? `(^|[\\s/])${escape(e.file)}\\s`
          : `(^|[\\s/])${escape(e.file)}\\s(.*\\s)?${escape(e.title)}(\\s|$)`,
      ),
  );
}
