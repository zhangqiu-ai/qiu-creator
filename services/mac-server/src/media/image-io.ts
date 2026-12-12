import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Only write into a new private directory. Without --out sips edits its input. */
export async function writeHevcPreview(source: string, dir: string, edge: number): Promise<string> {
  const output = path.join(dir, 'preview.png');
  await run(
    '/usr/bin/sips',
    ['-s', 'format', 'png', '-Z', String(edge), path.resolve(source), '--out', output],
    {
      timeout: 8000,
      killSignal: 'SIGKILL',
      maxBuffer: 64 * 1024,
      env: { PATH: '/usr/bin:/bin', TMPDIR: dir },
    },
  );
  return output;
}
