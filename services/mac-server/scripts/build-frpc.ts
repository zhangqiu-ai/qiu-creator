/**
 * Fetch the tunnel client for the public relay (docs/mobile-relay-plan.md):
 *
 *   tsx scripts/build-frpc.ts [--out <bin dir>]
 *
 * frp is a prebuilt Go binary, so nothing is compiled: the official archive of
 * one pinned version is downloaded from GitHub, checked against the SHA-256
 * below and kept in native/frpc/.build/ (git-ignored), where the service finds
 * it when run from source. scripts/build.ts copies it to `<out>/bin/frpc` with
 * its licence. A later build needs no network; any mismatch stops the build.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CACHE_DIR = path.join(serverDir, 'native', 'frpc', '.build');
export const FRPC_DEV_BINARY = path.join(CACHE_DIR, 'frpc');

export const FRP = {
  version: '0.72.1',
  archive: 'frp_0.72.1_darwin_arm64.tar.gz',
  size: 13_219_871,
  sha256: '05b04f1b23ada78c1bd683f510914e4631e8726a3c069a2ab0327600b0aea6cc',
  frpcSha256: 'fb1e949d1a9450acc24a5b4f29843b1541c2ba56fa3c2b0507b05ef8c7fcdc55',
} as const;

export const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

/** The pinned archive, from the cache when its checksum still matches. */
export async function fetchFrpArchive(): Promise<string> {
  const file = path.join(CACHE_DIR, FRP.archive);
  if (fs.existsSync(file) && sha256(fs.readFileSync(file)) === FRP.sha256) return file;
  const url = `https://github.com/fatedier/frp/releases/download/v${FRP.version}/${FRP.archive}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`could not download ${url}: HTTP ${String(res.status)}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length !== FRP.size || sha256(data) !== FRP.sha256) {
    throw new Error(`${FRP.archive} does not match the pinned checksum; nothing was installed`);
  }
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(`${file}.tmp`, data);
  fs.renameSync(`${file}.tmp`, file);
  return file;
}

/** Put `frpc` and `frpc.LICENSE` into `outDir`. */
export async function buildFrpc(outDir: string = CACHE_DIR): Promise<string> {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    throw new Error('the pinned frpc is for macOS on Apple silicon');
  }
  const archive = await fetchFrpArchive();
  const read = (name: string): Buffer =>
    execFileSync(
      '/usr/bin/tar',
      ['-xzOf', archive, `${FRP.archive.replace('.tar.gz', '')}/${name}`],
      { maxBuffer: 64 * 1024 * 1024 },
    );
  const frpc = read('frpc');
  if (sha256(frpc) !== FRP.frpcSha256) throw new Error('frpc does not match the pinned checksum');
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, 'frpc');
  // A new file, not new bytes in the old one: macOS kills a binary whose signed pages change.
  fs.writeFileSync(`${out}.tmp`, frpc, { mode: 0o755 });
  fs.renameSync(`${out}.tmp`, out);
  fs.writeFileSync(path.join(outDir, 'frpc.LICENSE'), read('LICENSE'));
  return out;
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const i = process.argv.indexOf('--out');
  const out = await buildFrpc(i === -1 ? undefined : path.resolve(process.argv[i + 1] ?? ''));
  process.stdout.write(`installed frpc ${FRP.version} at ${out}\n`);
}
