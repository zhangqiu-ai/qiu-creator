import fs from 'node:fs';
import path from 'node:path';
import { computePaths } from './lib.js';
import { InstallError, type Deps, type Options } from './ops.js';

const FILES = ['tunnel.json', 'ca.crt', 'client.crt', 'client.key', 'token'] as const;

/**
 * Hand the tunnel files of the public relay to the running service, which puts
 * the secrets into the Keychain itself: an item another program had created
 * would make macOS ask the user before the service may read it. Nothing from
 * the files is printed, remote access stays off, and the files stay in place.
 */
export async function relayImport(o: Options, d: Deps, from: string): Promise<void> {
  const body = readTunnelFiles(from);
  d.log(`隧道檔案齊全：${from}`);
  if (o.dryRun) {
    d.log('dry run finished; nothing was changed');
    return;
  }
  const { tokenFile } = computePaths(o.home, o.applicationsDir);
  let token: string;
  try {
    token = fs.readFileSync(tokenFile, 'utf8').trim();
  } catch {
    throw new InstallError(`讀不到 API 權杖（${tokenFile}）。沒有改動任何東西。`);
  }
  let r: { status: number; body: unknown };
  try {
    r = await d.httpJson(
      'PUT',
      `http://127.0.0.1:${String(o.port)}/api/v1/relay/tunnel`,
      { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body,
    );
  } catch {
    throw new InstallError('服務沒有回應，隧道設定沒有匯入。先確認服務在執行，再重跑一次。');
  }
  if (r.status === 404) {
    throw new InstallError('執行中的服務沒有外出連線功能，先升級服務再匯入。');
  }
  if (r.status !== 200) {
    const error = (r.body as { error?: { message?: unknown } } | null)?.error;
    const why = typeof error?.message === 'string' ? `：${error.message}` : '';
    throw new InstallError(`服務沒有接受隧道設定（HTTP ${String(r.status)}）${why}`);
  }
  d.log('隧道設定已匯入，機密已存進 Keychain。外出連線的開關沒有改變，請在 App 的設定裡開啟。');
}

/** The request body. The folder and files must be the user's own and closed to everyone else. */
function readTunnelFiles(dir: string): string {
  checkPrivate(dir, 'directory');
  const text = Object.fromEntries(
    FILES.map((name) => {
      const file = path.join(dir, name);
      checkPrivate(file, 'file');
      return [name, fs.readFileSync(file, 'utf8')];
    }),
  ) as Record<(typeof FILES)[number], string>;
  let config: unknown;
  try {
    config = JSON.parse(text['tunnel.json']);
  } catch {
    throw new InstallError('tunnel.json 不是有效的 JSON。');
  }
  const { server_ip, server_port, relay_host, relay_port } = (config ?? {}) as Record<
    string,
    unknown
  >;
  if (
    typeof server_ip !== 'string' ||
    typeof relay_host !== 'string' ||
    typeof server_port !== 'number' ||
    typeof relay_port !== 'number'
  ) {
    throw new InstallError('tunnel.json 要有 server_ip、server_port、relay_host、relay_port。');
  }
  return JSON.stringify({
    relay: { host: relay_host, port: relay_port },
    server_ip,
    server_port,
    token: text.token.trim(),
    ca_cert: text['ca.crt'],
    client_cert: text['client.crt'],
    client_key: text['client.key'],
  });
}

function checkPrivate(target: string, kind: 'file' | 'directory'): void {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(target);
  } catch {
    throw new InstallError(`找不到 ${target}。`);
  }
  if (kind === 'file' ? !stat.isFile() : !stat.isDirectory()) {
    throw new InstallError(`${target} 的類型不對，也不能是符號連結。`);
  }
  if (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) {
    throw new InstallError(`${target} 的權限太寬，要只有你自己能讀（資料夾 0700、檔案 0600）。`);
  }
}
