import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Text in pictures (QC-142): the `qc-ocr` helper (native/ocr/main.swift) runs
 * macOS Vision on this Mac, so recognition never leaves it. Built into
 * `<server>/bin/qc-ocr` by scripts/build.ts; in development by
 * `pnpm --filter @qiu-creator/mac-server build:ocr`. Without it, images are
 * indexed without their text (`ocr_status: unavailable`).
 */
export interface OcrRecognizer {
  /** Lines of text in the picture, top to bottom. */
  recognize(file: string, signal?: AbortSignal): Promise<string[]>;
}

/** Where the helper is looked for: `CREATORHUB_OCR`, next to the built server, the dev build. */
export function resolveOcrBinary(explicit = process.env['CREATORHUB_OCR']): string | null {
  if (explicit !== undefined) return explicit !== '' && isExecutable(explicit) ? explicit : null;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    // Bundled: server.mjs sits beside bin/.
    path.join(here, 'bin', 'qc-ocr'),
    // Source: src/media/ocr.ts → native/ocr/.build/qc-ocr.
    path.join(here, '..', '..', 'native', 'ocr', '.build', 'qc-ocr'),
  ];
  return candidates.find(isExecutable) ?? null;
}

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

const OutputSchema = z.object({ lines: z.array(z.string()) });

/** Runs the helper once per picture, at most `timeoutMs` (large photos take a few seconds). */
export class VisionOcr implements OcrRecognizer {
  constructor(
    private readonly binary: string,
    private readonly timeoutMs = 60_000,
  ) {}

  recognize(file: string, signal?: AbortSignal): Promise<string[]> {
    return new Promise((resolve, reject) => {
      execFile(
        this.binary,
        [file],
        {
          timeout: this.timeoutMs,
          maxBuffer: 8 * 1024 * 1024,
          encoding: 'utf8',
          // No inherited secrets: the helper needs nothing from the environment.
          env: { PATH: '/usr/bin:/bin' },
          ...(signal === undefined ? {} : { signal }),
        },
        (err, stdout, stderr) => {
          if (err !== null) {
            reject(new Error(`qc-ocr failed: ${stderr.trim() || err.message}`, { cause: err }));
            return;
          }
          try {
            resolve(OutputSchema.parse(JSON.parse(stdout)).lines);
          } catch (parseErr) {
            reject(new Error('qc-ocr printed something unexpected', { cause: parseErr }));
          }
        },
      );
    });
  }
}
