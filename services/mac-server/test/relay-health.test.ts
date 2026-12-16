import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedPower } from '../src/power/power-source.js';
import { RelayHealth } from '../src/relay/relay-health.js';
import type { CheckOutcome } from '../src/relay/self-check.js';
import { startTestServer, TEST_TOKEN, type TestServer } from './helpers.js';
import { tunnelImport } from './support/frp.js';
import { connect, enroll, pairDevice, proxyHeader, relayPort, request } from './support/relay.js';

/**
 * The service checks the way to itself through a public address that the test
 * can break, with a stand-in for frpc that only says it is connected. The
 * product's timers stand still until the test moves them.
 */
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const f of cleanups.splice(0).reverse()) await f();
  vi.useRealTimers();
});

const MINUTE = 60_000;
/** One more than the time between two checks while all is well. */
const NEXT_CHECK = 5 * MINUTE + 1;

type Fault = 'close' | 'garbage' | 'silent';

/** The relay's public port: passes connections on to the Mac, or fails them. */
class PublicAddress {
  accepted = 0;
  /** What happens to the next connections; `down` applies once these are used up. */
  next: (Fault | 'ok')[] = [];
  down: Fault | null = null;
  port = 0;
  private readonly sockets = new Set<net.Socket>();
  private readonly server = net.createServer({ allowHalfOpen: true }, (socket) => {
    this.accepted += 1;
    this.sockets.add(socket);
    socket.on('error', () => socket.destroy());
    const planned = this.next.shift() ?? this.down ?? 'ok';
    if (planned === 'close') socket.destroy();
    else if (planned === 'garbage') socket.end('this is not TLS\r\n');
    else if (planned === 'ok') {
      const mac = net.connect({ host: '127.0.0.1', port: this.target(), allowHalfOpen: true });
      this.sockets.add(mac);
      mac.on('error', () => socket.destroy());
      mac.write(proxyHeader());
      socket.pipe(mac).pipe(socket);
    }
  });

  constructor(private readonly target: () => number) {}

  async listen(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as net.AddressInfo).port;
  }

  close(): void {
    this.server.close();
    for (const socket of this.sockets) socket.destroy();
  }
}

function fakeFrpc(dir: string): { binary: string; say: (line: string) => void } {
  const binary = path.join(dir, 'frpc');
  const out = path.join(dir, 'out');
  fs.writeFileSync(out, '[I] try to connect to server...\n[I] start proxy success\n');
  fs.writeFileSync(
    binary,
    `#!/bin/sh\n[ "$1" = warm-up ] && exit 0\nexec /usr/bin/tail -n +1 -f '${out}'\n`,
    { mode: 0o755 },
  );
  execFileSync(binary, ['warm-up']);
  return {
    binary,
    say: (line) => {
      fs.appendFileSync(out, `${line}\n`);
    },
  };
}

/** Lets sockets and child processes work; the faked timers stay where they are. */
async function until(condition: () => boolean, what = 'the condition'): Promise<void> {
  const end = performance.now() + 4_000;
  while (!condition()) {
    if (performance.now() > end) throw new Error(`still waiting for ${what}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function remote() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-health-'));
  cleanups.push(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const frpc = fakeFrpc(dir);
  const log: string[] = [];
  const dns = { broken: false };
  const s: TestServer = await startTestServer({
    relay: {
      port: 0,
      tunnel: {
        binary: frpc.binary,
        runDir: path.join(dir, 'run'),
        lookup: (_host, options, callback) => {
          if (dns.broken) {
            const error = Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
            callback(error, '', 4);
          } else if (options.all === true) callback(null, [{ address: '127.0.0.1', family: 4 }]);
          else callback(null, '127.0.0.1', 4);
        },
        power: fixedPower('ac'),
        wakeLocks: { acquire: () => ({ release: () => undefined }) },
        log: (line) => log.push(line),
      },
    },
  });
  cleanups.push(() => s.close());
  const address = new PublicAddress(() => relayPort(s));
  await address.listen();
  cleanups.push(() => {
    address.close();
  });
  const imported = await s.app.inject({
    method: 'PUT',
    url: '/api/v1/relay/tunnel',
    headers: { authorization: `Bearer ${TEST_TOKEN}` },
    payload: await tunnelImport({ control: 7000, public: address.port }),
  });
  expect(imported.statusCode).toBe(200);
  const shown = () => s.relay.status().check?.result ?? null;
  const start = async () => {
    await s.client.relay.update({ enabled: true });
    await until(() => s.relay.status().tunnel === 'connected', 'the tunnel');
  };
  /** Moves the timers, then waits for the check that became due to use `connections`. */
  const advance = async (ms: number, connections: number) => {
    const before = address.accepted;
    vi.advanceTimersByTime(ms);
    await until(
      () => address.accepted >= before + connections,
      `${String(connections)} connections, got ${String(address.accepted - before)}`,
    );
    await settle();
  };
  return { s, address, log, dns, frpc, shown, start, advance };
}

/** Long enough for a finished connection to be read and judged; nothing waits on a timer here. */
async function settle(): Promise<void> {
  const end = performance.now() + 60;
  while (performance.now() < end) await new Promise((resolve) => setImmediate(resolve));
}

async function healthy() {
  const r = await remote();
  await r.start();
  await until(() => r.shown() !== null, 'the first check');
  expect(r.shown()).toBe('ok');
  await settle();
  return r;
}

describe('the state of the way through the relay', () => {
  it('one lost connection of three does not count as unreachable, and is logged', async () => {
    const r = await healthy();
    r.address.next = ['ok', 'close', 'ok'];
    await r.advance(NEXT_CHECK, 2);
    expect(r.shown()).toBe('ok');
    expect(r.log.filter((line) => line.includes('closed'))).toHaveLength(1);
  });

  it('checks again soon after a failed check, and shows nothing wrong when that works', async () => {
    const r = await healthy();
    r.address.next = ['close', 'close'];
    await r.advance(NEXT_CHECK, 1);
    expect(r.shown()).toBe('ok');
    await r.advance(5_000, 3);
    expect(r.shown()).toBe('ok');
    expect(r.log.at(-1)).toBe('the relay answers again');
  });

  it('shows a real outage within seconds of the second failure, and its end without help', async () => {
    const r = await healthy();
    r.address.down = 'close';
    await r.advance(NEXT_CHECK, 2);
    await r.advance(5_000, 2);
    expect(r.shown()).toBe('failed');
    expect(r.s.relay.status().tunnel).toBe('connected');

    r.address.down = null;
    await r.advance(10_000, 3);
    expect(r.shown()).toBe('ok');
  });

  it('a phone that got through after the failure is not shown as unreachable', async () => {
    const r = await healthy();
    const phone = await enroll(r.s, await pairDevice(r.s));
    const use = () => request(r.s, phone, '/api/v1/works', { port: r.address.port, header: null });
    r.address.down = 'close';
    await r.advance(NEXT_CHECK, 1);
    await r.advance(5_000, 1);
    expect(r.shown()).toBe('failed');

    r.address.next = ['ok'];
    expect((await use()).status).toBe(200);
    expect(r.shown()).toBe('ok');
    // In use between two checks: one more failure alone changes nothing.
    await r.advance(10_000, 1);
    expect(r.shown()).toBe('ok');
  });

  it('a phone seen before the failures does not hide them', async () => {
    const r = await healthy();
    const phone = await enroll(r.s, await pairDevice(r.s));
    const use = () => request(r.s, phone, '/api/v1/works', { port: r.address.port, header: null });
    expect((await use()).status).toBe(200);
    r.address.down = 'close';
    await r.advance(NEXT_CHECK, 1);
    r.address.next = ['ok'];
    expect((await use()).status).toBe(200);
    // Then the phone is put away.
    await r.advance(5_000, 1);
    expect(r.shown()).toBe('ok');
    await r.advance(10_000, 1);
    expect(r.shown()).toBe('failed');
  });

  it('refused phones and the check itself prove nothing', async () => {
    const r = await healthy();
    const phone = await enroll(r.s, await pairDevice(r.s));
    r.address.down = 'close';
    await r.advance(NEXT_CHECK, 1);
    await r.advance(5_000, 1);
    expect(r.shown()).toBe('failed');

    const through = { port: r.address.port, header: null };
    r.address.next = ['ok', 'ok'];
    const wrong = await request(r.s, { ...phone, token: 'wrong' }, '/api/v1/works', through);
    expect(wrong.status).toBe(401);
    r.s.db.prepare("UPDATE device_certificates SET revoked_at = '2026-01-01T00:00:00Z'").run();
    await expect(
      connect(r.s, phone, through).then(
        (socket) =>
          new Promise((_resolve, reject) => {
            socket.on('error', reject);
            socket.once('close', () => {
              reject(new Error('closed'));
            });
            socket.resume();
          }),
      ),
    ).rejects.toThrow();
    expect(r.shown()).toBe('failed');
  });

  it('a lost tunnel shows at once, and a check asked for meanwhile says failed', async () => {
    const r = await healthy();
    r.frpc.say('[I] try to connect to server...');
    await until(() => r.s.relay.status().tunnel === 'disconnected', 'the loss');
    await r.advance(NEXT_CHECK, 0);
    expect(r.shown()).toBe('failed');
    r.frpc.say('[I] start proxy success');
    await until(() => r.shown() === 'ok', 'the check after it came back');
  });

  it('a check asked for by the user answers now', async () => {
    const r = await healthy();
    r.address.down = 'close';
    expect((await r.s.client.relay.check()).check?.result).toBe('failed');
    r.address.down = null;
    expect((await r.s.client.relay.check()).check?.result).toBe('ok');
  });

  it('a failure right after the start is checked again before it is shown', async () => {
    const r = await remote();
    r.address.down = 'close';
    await r.start();
    await until(() => r.address.accepted >= 2, 'the first check');
    await settle();
    expect(r.shown()).toBeNull();
    await r.advance(5_000, 2);
    expect(r.shown()).toBe('failed');
  });

  it('a long outage does not use up its own address’s allowance of failed handshakes', async () => {
    const r = await healthy();
    r.address.down = 'close';
    const before = r.address.accepted;
    vi.advanceTimersByTime(NEXT_CHECK);
    await settle();
    for (let second = 0; second < 600; second += 5) {
      vi.advanceTimersByTime(5_000);
      await new Promise((resolve) => setImmediate(resolve));
      if (r.address.accepted !== before) await waitIdle(r.address);
    }
    const used = r.address.accepted - before;
    expect(used).toBeGreaterThan(6);
    // 20 in ten minutes lock the address out, and phones at home share it.
    expect(used).toBeLessThan(14);
    expect(r.shown()).toBe('failed');
    expect(r.s.relay.status().alerts).toEqual([]);
  });

  it.each([
    ['closed', 'close'],
    ['tls', 'garbage'],
    ['timeout', 'silent'],
    ['dns', null],
  ] as const)('says in the log that it failed by %s, without the address', async (kind, fault) => {
    const r = await healthy();
    r.address.down = fault;
    r.dns.broken = fault === null;
    vi.advanceTimersByTime(NEXT_CHECK);
    await until(() => {
      if (fault === 'silent') vi.advanceTimersByTime(50);
      return r.log.some((line) => line.includes('check failed'));
    }, 'the line');
    const line = r.log.find((l) => l.includes('check failed')) ?? '';
    expect(line).toContain(kind);
    expect(line).not.toMatch(/\d+\.\d+|example|CERTIFICATE/);
    expect(line).not.toContain(String(r.address.port));
  });
});

it('a transfer holds up the regular check, not the one that ends an outage', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const good: CheckOutcome = { latency_ms: 40, result: 'ok', failures: [] };
  const bad: CheckOutcome = { latency_ms: null, result: 'failed', failures: ['closed', 'closed'] };
  const slow: CheckOutcome = { latency_ms: 900, result: 'slow', failures: [] };
  let answer = good;
  let busy = false;
  const check = vi.fn(() => Promise.resolve(answer));
  const health = new RelayHealth({
    check,
    tunnelConnected: () => true,
    busy: () => busy,
    now: () => 0,
    log: () => undefined,
  });
  cleanups.push(() => {
    health.stop();
  });
  health.start();
  busy = true;
  await vi.advanceTimersByTimeAsync(NEXT_CHECK);
  expect(check).not.toHaveBeenCalled();

  busy = false;
  answer = bad;
  await vi.advanceTimersByTimeAsync(NEXT_CHECK);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(health.result?.result).toBe('failed');
  busy = true;
  answer = slow;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(health.result).toMatchObject({ result: 'ok', latency_ms: null });
});

/** Until no connection arrived for a few turns. */
async function waitIdle(address: PublicAddress): Promise<void> {
  let seen = -1;
  while (seen !== address.accepted) {
    seen = address.accepted;
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  }
}
