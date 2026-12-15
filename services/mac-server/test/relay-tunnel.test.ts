import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError } from '@qiu-creator/api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedPower } from '../src/power/power-source.js';
import { MemoryPublishSecretStore } from '../src/publishing/secrets.js';
import { RelayAwake } from '../src/relay/awake.js';
import { RelayTunnelClient, tunnelRunDir, type TunnelTiming } from '../src/relay/tunnel.js';
import type { TunnelConfig } from '../src/relay/tunnel-config.js';
import { makeTempHome, startTestServer, TEST_TOKEN, type TestServer } from './helpers.js';
import {
  freePort,
  Frps,
  hasFrp,
  tunnelCertificates,
  tunnelImport,
  TUNNEL_TOKEN,
} from './support/frp.js';
import {
  connect,
  enableRelay,
  enroll,
  open,
  pairDevice,
  request,
  until,
  type Phone,
} from './support/relay.js';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of cleanups.splice(0).reverse()) await f();
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-tunnel-'));
  cleanups.push(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const lookup: net.LookupFunction = (_host, options, callback) => {
  if (options.all === true) callback(null, [{ address: '127.0.0.1', family: 4 }]);
  else callback(null, '127.0.0.1', 4);
};

/** Counts what is held, like `caffeinate` would hold it. */
function fakeLocks() {
  const locks = {
    held: 0,
    acquire: () => {
      locks.held += 1;
      return {
        release: () => {
          locks.held -= 1;
        },
      };
    },
  };
  return locks;
}

type Mode = 'ok' | 'silent' | 'conflict' | 'exit';

/** Prints frpc's own log lines; what it does on the next start is read from `mode`. */
function fakeFrpc() {
  const dir = tempDir();
  const binary = path.join(dir, 'frpc');
  const starts = path.join(dir, 'starts');
  const mode = (value: Mode): void => {
    fs.writeFileSync(path.join(dir, 'mode'), value);
  };
  mode('ok');
  fs.writeFileSync(starts, '');
  fs.writeFileSync(
    binary,
    `#!/bin/sh
[ "$1" = warm-up ] && exit 0
echo "$$" >> '${starts}'
echo '[I] [client/service.go:369] try to connect to server...'
case "$(cat '${dir}/mode')" in
  ok) echo '[I] [client/control.go:174] [id] [creator] start proxy success' ;;
  conflict) echo '[W] [client/control.go:172] [id] [creator] start error: proxy [creator] already exists' ;;
  exit) exit 1 ;;
esac
while :; do
  [ -f '${dir}/lose' ] && rm '${dir}/lose' && echo '[I] [client/service.go:369] [id] try to connect to server...'
  sleep 0.05
done
`,
    { mode: 0o755 },
  );
  // macOS holds up the first run of a new executable for 0.4 to 1.1 s. frpc is not new when it runs.
  execFileSync(binary, ['warm-up']);
  return {
    dir,
    binary,
    mode,
    lose: () => {
      fs.writeFileSync(path.join(dir, 'lose'), '');
    },
    pids: () => fs.readFileSync(starts, 'utf8').split('\n').filter(Boolean).map(Number),
  };
}

const CONFIG: TunnelConfig = {
  server: { server_ip: '203.0.113.9', server_port: 7000 },
  secrets: { token: 'tok', ca_cert: 'ca', client_cert: 'cert', client_key: 'key' },
  localPort: 7421,
  remotePort: 8443,
};

/** For the tests about starting again; the others keep the product's own 3 s. */
const QUICK_RETRY = { retryMs: 200, persistMs: 1_000 };

function client(binary: string | null, timing: Partial<TunnelTiming> = {}) {
  const runDir = path.join(tempDir(), 'run');
  const log: string[] = [];
  const tunnel = new RelayTunnelClient(
    binary,
    runDir,
    { log: (line) => log.push(line) },
    { tickMs: 50, ...timing },
  );
  cleanups.push(() => tunnel.stop());
  return { tunnel, runDir, log };
}

describe('the tunnel client', () => {
  it('runs with private files and leaves neither a process nor a file behind', async () => {
    const frpc = fakeFrpc();
    const { tunnel, runDir } = client(frpc.binary);
    expect(tunnel.state).toBeNull();
    tunnel.start(CONFIG);
    expect(tunnel.state).toBe('starting');
    await until(() => tunnel.state === 'connected');
    const [run = ''] = fs.readdirSync(runDir);
    const dir = path.join(runDir, run);
    expect(fs.statSync(runDir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    for (const name of fs.readdirSync(dir)) {
      expect(fs.statSync(path.join(dir, name)).mode & 0o777).toBe(0o600);
    }
    const toml = fs.readFileSync(path.join(dir, 'frpc.toml'), 'utf8');
    for (const line of [
      'serverAddr = "203.0.113.9"',
      'transport.tcpMux = false',
      'transport.heartbeatInterval = 5',
      'transport.heartbeatTimeout = 15',
      `transport.tls.trustedCaFile = ${JSON.stringify(path.join(dir, 'ca.crt'))}`,
      'transport.proxyProtocolVersion = "v2"',
      'transport.bandwidthLimit = "320KB"',
      'remotePort = 8443',
    ]) {
      expect(toml).toContain(line);
    }
    expect(toml).not.toContain('clientID');
    expect(toml).not.toContain('"tok"');

    const [pid = 0] = frpc.pids();
    expect(alive(pid)).toBe(true);
    await tunnel.stop();
    expect(tunnel.state).toBeNull();
    expect(alive(pid)).toBe(false);
    expect(fs.readdirSync(runDir)).toEqual([]);
  });

  it('starts again every few seconds while the relay holds the old name', async () => {
    const frpc = fakeFrpc();
    frpc.mode('conflict');
    const { tunnel, log } = client(frpc.binary, { ...QUICK_RETRY, persistMs: 60_000 });
    tunnel.start(CONFIG);
    await until(() => frpc.pids().length >= 3);
    expect(tunnel.state).toBe('disconnected');
    expect(log).toContain('the relay still holds the previous tunnel');
    frpc.mode('ok');
    await until(() => tunnel.state === 'connected');
    // Only ever one at a time.
    expect(frpc.pids().filter(alive)).toHaveLength(1);
  });

  it('stops starting it again after a while and leaves the retries to frpc', async () => {
    const frpc = fakeFrpc();
    frpc.mode('silent');
    const { tunnel } = client(frpc.binary, { ...QUICK_RETRY, persistMs: 1_200 });
    tunnel.start(CONFIG);
    await until(() => frpc.pids().length >= 2);
    await new Promise((r) => setTimeout(r, 1_500));
    const settled = frpc.pids();
    await new Promise((r) => setTimeout(r, 600));
    expect(frpc.pids()).toEqual(settled);
    expect(settled.filter(alive)).toEqual(settled.slice(-1));
    expect(tunnel.state).toBe('disconnected');
  });

  it('lets frpc reconnect a lost connection, and starts it again when it dies', async () => {
    const frpc = fakeFrpc();
    const { tunnel } = client(frpc.binary, QUICK_RETRY);
    tunnel.start(CONFIG);
    await until(() => tunnel.state === 'connected');
    frpc.lose();
    await until(() => tunnel.state === 'disconnected');
    await new Promise((r) => setTimeout(r, 400));
    expect(frpc.pids()).toHaveLength(1);

    process.kill(frpc.pids()[0] ?? 0, 'SIGKILL');
    await until(() => tunnel.state === 'connected');
    expect(frpc.pids()).toHaveLength(2);
  });

  it('starts again at once after a long sleep, not after a short one', async () => {
    const frpc = fakeFrpc();
    const { tunnel, log } = client(frpc.binary);
    tunnel.start(CONFIG);
    await until(() => tunnel.state === 'connected');
    const real = Date.now.bind(Date);
    let skipped = 10_000;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + skipped);
    await new Promise((r) => setTimeout(r, 200));
    expect(frpc.pids()).toHaveLength(1);
    skipped += 20_000;
    await until(() => frpc.pids().length === 2 && tunnel.state === 'connected');
    expect(log).toContain('the Mac woke up; starting the tunnel again');
  });

  it('reports a missing client instead of failing', async () => {
    const { tunnel, log } = client(null);
    tunnel.start(CONFIG);
    await until(() => tunnel.state === 'disconnected');
    expect(log).toContain('the tunnel client is not installed');
  });

  it('dies with a service that was killed, and takes its secrets along', async () => {
    const frpc = fakeFrpc();
    const runDir = path.join(tempDir(), 'run');
    const host = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        fileURLToPath(new URL('./support/tunnel-host.ts', import.meta.url)),
        frpc.binary,
        runDir,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    cleanups.push(() => void host.kill('SIGKILL'));
    await new Promise((resolve) => host.stdout.once('data', resolve));
    const [pid = 0] = frpc.pids();
    expect(alive(pid)).toBe(true);
    host.kill('SIGKILL');
    await until(() => !alive(pid) && fs.readdirSync(runDir).length === 0);
  });

  it('ends a client an earlier service left running, and nothing else', async () => {
    const frpc = fakeFrpc();
    const { tunnel, runDir } = client(frpc.binary);
    const leave = (name: string, pid: (dir: string) => number): void => {
      const dir = path.join(runDir, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'client.key'), 'secret');
      fs.writeFileSync(path.join(dir, 'pid'), String(pid(dir)));
    };
    const run = (args: string[]): number => {
      const child = spawn(frpc.binary, args, { stdio: 'ignore' });
      cleanups.push(() => void child.kill('SIGKILL'));
      return child.pid ?? 0;
    };
    let ours = 0;
    leave('ours', (dir) => (ours = run(['-c', path.join(dir, 'frpc.toml')])));
    let other = 0;
    leave('reused-pid', () => (other = run(['-c', '/somewhere/else/frpc.toml'])));
    await until(() => frpc.pids().length === 2);
    await tunnel.removeLeftovers();
    await until(() => !alive(ours));
    expect(alive(other)).toBe(true);
    expect(fs.existsSync(runDir)).toBe(false);
  });

  it('leaves the running client of another service alone', async () => {
    const theirs = fakeFrpc();
    const other = client(theirs.binary);
    other.tunnel.start(CONFIG);
    await until(() => other.tunnel.state === 'connected');
    const [pid = 0] = theirs.pids();

    // The worst case: a leftover of ours names the process id that theirs has now.
    const { tunnel, runDir } = client(fakeFrpc().binary);
    const dir = path.join(runDir, 'left');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pid'), String(pid));
    await tunnel.removeLeftovers();
    expect(fs.existsSync(runDir)).toBe(false);
    tunnel.start(CONFIG);
    await until(() => tunnel.state === 'connected');
    await tunnel.stop();

    expect(alive(pid)).toBe(true);
    expect(theirs.pids()).toEqual([pid]);
    expect(other.tunnel.state).toBe('connected');
    expect(fs.readdirSync(other.runDir)).toHaveLength(1);
  });

  it('keeps its files outside the data folder, one folder per home', () => {
    expect(tunnelRunDir('/a/CreatorHub')).not.toBe(tunnelRunDir('/b/CreatorHub'));
    expect(path.dirname(tunnelRunDir('/a/CreatorHub'))).toBe(os.tmpdir());
  });
});

describe('keeping the Mac awake', () => {
  it('holds off sleep on mains power only, and only while running', async () => {
    const locks = fakeLocks();
    const power = fixedPower('ac');
    const awake = new RelayAwake(locks, power, 10);
    cleanups.push(() => {
      awake.stop();
    });
    expect(awake.state).toBe('off');
    awake.start();
    expect([awake.state, locks.held]).toEqual(['active', 1]);
    power.set('battery');
    await until(() => awake.state === 'on_battery');
    expect(locks.held).toBe(0);
    power.set('ac');
    await until(() => awake.state === 'active');
    awake.stop();
    expect([awake.state, locks.held]).toEqual(['off', 0]);
  });
});

/** A service whose tunnel client is `binary`. */
async function service(
  binary: string,
  options: { home?: string; secrets?: MemoryPublishSecretStore; disabled?: boolean } = {},
) {
  const locks = fakeLocks();
  const secrets = options.secrets ?? new MemoryPublishSecretStore();
  const runDir = path.join(tempDir(), 'run');
  const s = await startTestServer({
    ...(options.home === undefined ? {} : { home: options.home }),
    relay: {
      secrets,
      port: 0,
      ...(options.disabled === undefined ? {} : { disabled: options.disabled }),
      tunnel: { binary, runDir, lookup, power: fixedPower('ac'), wakeLocks: locks },
    },
  });
  let open_ = true;
  const close = async (): Promise<void> => {
    if (open_) await s.close();
    open_ = false;
  };
  cleanups.push(close);
  return { s, secrets, locks, runDir, close };
}

const putTunnel = (s: TestServer, payload: object, remoteAddress = '127.0.0.1') =>
  s.app.inject({
    method: 'PUT',
    url: '/api/v1/relay/tunnel',
    headers: { authorization: `Bearer ${TEST_TOKEN}` },
    remoteAddress,
    payload,
  });

describe('the tunnel settings', () => {
  it('reports not_configured until they are imported, and importing alone opens nothing', async () => {
    const frpc = fakeFrpc();
    const { s, secrets, locks } = await service(frpc.binary);
    await enableRelay(s);
    expect(await s.client.relay.status()).toMatchObject({
      enabled: true,
      state: 'error',
      error: 'not_configured',
      tunnel: null,
      relay_ip: null,
      sleep: 'off',
    });
    await s.client.relay.update({ enabled: false });

    const input = await tunnelImport({ control: 7000, public: 8443 });
    const imported = await putTunnel(s, input);
    expect(imported.statusCode).toBe(200);
    expect(imported.json()).toMatchObject({
      enabled: false,
      state: 'off',
      relay: input.relay,
      relay_ip: '127.0.0.1',
      tunnel: null,
    });
    expect(imported.body).not.toContain(TUNNEL_TOKEN);
    expect(frpc.pids()).toEqual([]);

    // Secrets are in the Keychain only.
    expect(secrets.values.get('tunnel')).toContain(TUNNEL_TOKEN);
    const stored = JSON.stringify(s.db.prepare('SELECT * FROM app_settings').all());
    expect(stored).not.toContain(TUNNEL_TOKEN);
    expect(stored).not.toContain('PRIVATE KEY');

    await s.client.relay.update({ enabled: true });
    await until(() => s.relay.status().tunnel === 'connected');
    expect(s.relay.status()).toMatchObject({ state: 'listening', sleep: 'active' });
    expect(locks.held).toBe(1);
    const [pid = 0] = frpc.pids();
    await s.client.relay.update({ enabled: false });
    expect(s.relay.status()).toMatchObject({ state: 'off', tunnel: null, sleep: 'off' });
    expect(alive(pid)).toBe(false);
    expect(locks.held).toBe(0);
  });

  it('stays off when CREATORHUB_RELAY=off, and says so when the Keychain lost the secrets', async () => {
    const frpc = fakeFrpc();
    const home = makeTempHome();
    cleanups.push(() => {
      fs.rmSync(home, { recursive: true, force: true });
    });
    const secrets = new MemoryPublishSecretStore();
    const first = await service(frpc.binary, { home, secrets });
    await putTunnel(first.s, await tunnelImport({ control: 7000, public: 8443 }));
    await first.s.client.relay.update({ enabled: true });
    await until(() => first.s.relay.status().tunnel === 'connected');
    const [pid = 0] = frpc.pids();
    await first.close();
    expect(alive(pid)).toBe(false);
    expect(first.locks.held).toBe(0);

    const off = await service(frpc.binary, { home, secrets, disabled: true });
    expect(off.s.relay.status()).toMatchObject({ enabled: true, state: 'disabled', tunnel: null });
    await expect(off.s.client.relay.check()).rejects.toBeInstanceOf(ApiError);
    await off.close();
    expect(frpc.pids()).toHaveLength(1);

    secrets.values.delete('tunnel');
    const lost = await service(frpc.binary, { home, secrets });
    await until(() => lost.s.relay.status().state === 'error');
    expect(lost.s.relay.status().error).toBe('keys_unavailable');
  });

  it('takes them from this Mac only, and refuses certificates that cannot work', async () => {
    const { s, secrets } = await service(fakeFrpc().binary);
    const input = await tunnelImport({ control: 7000, public: 8443 });
    const other = await tunnelCertificates();
    expect((await putTunnel(s, input, '192.168.1.20')).statusCode).toBe(403);
    for (const bad of [
      { client_key: other.client.key },
      { ca_cert: other.ca },
      { client_cert: 'not a certificate' },
      { server_ip: 'relay.example.com' },
      { server_ip: '198.18.0.12' },
      { token: 'short' },
      { extra: 1 },
    ]) {
      const res = await putTunnel(s, { ...input, ...bad });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain(TUNNEL_TOKEN);
      expect(res.body).not.toContain('PRIVATE KEY');
    }
    const expired = await tunnelCertificates(-1);
    const late = await putTunnel(s, await tunnelImport({ control: 1, public: 2 }, expired));
    expect(late.statusCode).toBe(400);
    expect(secrets.values.has('tunnel')).toBe(false);
  });
});

describe.runIf(hasFrp)('with the real frp 0.72.1 on loopback', () => {
  async function tunnelled(): Promise<{
    s: TestServer;
    phone: Phone;
    frps: Frps;
    port: number;
    runDir: string;
  }> {
    const ports = { control: await freePort(), public: await freePort() };
    const certificates = await tunnelCertificates();
    const frps = new Frps(tempDir(), ports, certificates);
    cleanups.push(() => frps.stop());
    await frps.start();
    const binary = fileURLToPath(new URL('../native/frpc/.build/frpc', import.meta.url));
    const { s, runDir } = await service(binary);
    expect((await putTunnel(s, await tunnelImport(ports, certificates))).statusCode).toBe(200);
    await s.client.relay.update({ enabled: true });
    await until(() => s.relay.status().tunnel === 'connected', 10_000);
    return { s, phone: await enroll(s, await pairDevice(s)), frps, port: ports.public, runDir };
  }

  it('carries a phone to the Mac, checks itself, and closes everything within a second', async () => {
    const { s, phone, port, runDir } = await tunnelled();
    const through = { port, header: null };
    const res = await request(s, phone, '/api/v1/works', through);
    expect(res.status).toBe(200);

    await until(() => s.relay.status().check !== null);
    const status = await s.client.relay.check();
    expect(status.check?.result).toBe('ok');
    expect(status.check?.latency_ms).toBeLessThan(300);
    expect(status).toMatchObject({ tunnel: 'connected', relay_ip: '127.0.0.1', alerts: [] });
    // The check is not a device and leaves no connection behind.
    expect(status.connections).toBe(0);

    const events = await open(s, phone, '/api/v1/events', through);
    const ended = new Promise((resolve) => {
      events.on('error', () => undefined);
      events.once('close', resolve);
    });
    events.resume();
    const started = performance.now();
    await s.client.relay.update({ enabled: false });
    await ended;
    expect(performance.now() - started).toBeLessThan(1_000);
    await expect(connect(s, phone, through)).rejects.toThrow();
    expect(fs.readdirSync(runDir)).toEqual([]);
  });

  it('reports a lost relay and comes back when asked to check', async () => {
    const { s, phone, frps, port } = await tunnelled();
    await frps.stop();
    await until(() => s.relay.status().tunnel === 'disconnected');
    await frps.start();
    const status = await s.client.relay.check();
    expect(status).toMatchObject({ tunnel: 'connected', check: { result: 'ok' } });
    expect((await request(s, phone, '/api/v1/works', { port, header: null })).status).toBe(200);
  });
});
