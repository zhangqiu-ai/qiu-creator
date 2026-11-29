/**
 * Compile the on-device OCR helper (QC-142, native/ocr/main.swift) with the
 * Xcode toolchain:
 *
 *   tsx scripts/build-ocr.ts [--out <file>]
 *
 * Default output is native/ocr/.build/qc-ocr (git-ignored), which the
 * service finds when run from source. scripts/build.ts compiles it into
 * `<out>/bin/qc-ocr` for the installed service.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const OCR_SOURCE = path.join(serverDir, 'native', 'ocr', 'main.swift');
export const OCR_DEV_BINARY = path.join(serverDir, 'native', 'ocr', '.build', 'qc-ocr');

/** Oldest macOS the helper runs on (Vision's zh-Hant recognition needs 13+). */
const MIN_MACOS = '14.0';

export function buildOcr(outFile: string = OCR_DEV_BINARY): string {
  if (process.platform !== 'darwin') throw new Error('qc-ocr builds only on macOS');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  execFileSync(
    'xcrun',
    [
      'swiftc',
      '-O',
      '-target',
      `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos${MIN_MACOS}`,
      OCR_SOURCE,
      '-o',
      outFile,
    ],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
  return outFile;
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const i = process.argv.indexOf('--out');
  const out = buildOcr(i === -1 ? undefined : path.resolve(process.argv[i + 1] ?? ''));
  process.stdout.write(`built ${out}\n`);
}
