/**
 * Drives the app's own Swift gateway, built for this Mac, against a fake relay with real TLS.
 * Every refusal checks two things: the app gets no answer, and the relay saw no request.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { after, before, describe, it } from 'node:test';
import {
  issueDevice,
  issueServer,
  makeAuthority,
  type Authority,
  type Issued,
} from './relay/certificates.ts';
import { startFakeRelay, type FakeRelay, type FakeRelayOptions } from './relay/fake-relay.ts';

const MODULE = path.resolve(import.meta.dirname, '../modules/relay-gateway');
const HOST = 'localhost';
const DAY = 86_400_000;
const past = (days: number): Date => new Date(Date.now() - days * DAY);

let dir = '';
let cli = '';
const ca = makeAuthority();
const server = issueServer(ca, HOST);
const device = issueDevice(ca);

interface Gateway {
  url: string;
  ask: (command: 'failure' | 'answering' | 'stop') => Promise<string>;
  process: ChildProcess;
  output: () => string;
}

async function startGateway(port: number, identity: Issued, pinned: Authority): Promise<Gateway> {
  if (identity.key === null) throw new Error('the gateway needs the device key');
  const files = fs.mkdtempSync(path.join(dir, 'gw-'));
  const at = (file: string): string => path.join(files, file);
  fs.writeFileSync(at('key.pem'), identity.key.export({ format: 'pem', type: 'pkcs8' }));
  fs.writeFileSync(at('cert.pem'), identity.pem);
  fs.writeFileSync(at('ca.der'), pinned.der);
  execFileSync('/usr/bin/openssl', [
    ...['pkcs12', '-export', '-passout', 'pass:test', '-out', at('id.p12')],
    ...['-inkey', at('key.pem'), '-in', at('cert.pem')],
  ]);
  const child = spawn(cli, [HOST, String(port), at('id.p12'), at('ca.der')]);
  let output = '';
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async (): Promise<string> => {
    const line = await lines.next();
    if (line.done === true) throw new Error(`the gateway exited: ${output}`);
    return line.value;
  };
  return {
    url: await next(),
    ask: (command) => {
      child.stdin.write(`${command}\n`);
      return next();
    },
    process: child,
    output: () => output,
  };
}

const ok: FakeRelayOptions['handler'] = (_req, res) => {
  res.end('hello');
};

async function withGateway(
  relay: Partial<FakeRelayOptions>,
  run: (gateway: Gateway, relay: FakeRelay) => Promise<void>,
  identity: Issued = device,
  pinned: Authority = ca,
): Promise<void> {
  const fake = await startFakeRelay({ server, clientCa: ca, handler: ok, ...relay });
  let gateway: Gateway | null = null;
  try {
    gateway = await startGateway(fake.port, identity, pinned);
    await run(gateway, fake);
  } finally {
    gateway?.process.kill();
    await fake.close();
  }
}

/** Sends exactly these bytes and returns everything that comes back. */
function raw(port: number, bytes: string, host = '127.0.0.1'): Promise<string> {
  return new Promise((resolve, reject) => {
    let answer = '';
    const socket = net.connect(port, host, () => socket.write(bytes));
    socket.on('data', (chunk) => (answer += chunk.toString('latin1')));
    socket.on('close', () => {
      resolve(answer);
    });
    socket.on('error', reject);
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => {
        resolve(port);
      });
    });
  });
}

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-relay-gateway-'));
  cli = path.join(dir, 'gateway-cli');
  const ios = path.join(MODULE, 'ios');
  const sources = ['RelayTrust', 'RelayGateway', 'RelayCredentialStore'].map((file) =>
    path.join(ios, `${file}.swift`),
  );
  execFileSync('xcrun', [
    ...['swiftc', '-O', '-wmo', '-swift-version', '5', '-o', cli],
    ...[...sources, path.join(MODULE, 'test/main.swift')],
  ]);
});

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

void describe('relay gateway: carrying requests', () => {
  void it('presents the device certificate and passes the answer through', async () => {
    await withGateway({}, async (gateway, relay) => {
      const res = await fetch(`${gateway.url}/api/v1/session`);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), 'hello');
      assert.deepEqual(relay.requests, ['GET /api/v1/session']);
      assert.deepEqual([...relay.devices], [createHash('sha256').update(device.der).digest('hex')]);
      assert.equal(await gateway.ask('failure'), 'none');
    });
  });

  void it('delivers each streamed event as it is written', async () => {
    const pending: http.ServerResponse[] = [];
    const handler: FakeRelayOptions['handler'] = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: 0\n\n');
      pending.push(res);
    };
    await withGateway({ handler }, async (gateway) => {
      const res = await fetch(`${gateway.url}/api/v1/events`);
      assert.ok(res.body !== null);
      const reader = res.body.getReader();
      // The next event is written only after the previous one arrived, so buffering would hang.
      for (let n = 0; n < 5; n += 1) {
        const { value } = await reader.read();
        assert.equal(Buffer.from(value ?? []).toString(), `data: ${n}\n\n`);
        pending[0]?.write(`data: ${n + 1}\n\n`);
      }
      const closed = new Promise((resolve) => pending[0]?.on('close', resolve));
      await reader.cancel();
      await closed;
    });
  });

  void it('moves 32 MB up and down unchanged', async () => {
    const body = randomBytes(32 * 1024 * 1024);
    const handler: FakeRelayOptions['handler'] = (req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => res.end(Buffer.concat(chunks)));
    };
    await withGateway({ handler }, async (gateway) => {
      const res = await fetch(`${gateway.url}/upload`, { method: 'POST', body });
      assert.ok(Buffer.from(await res.arrayBuffer()).equals(body));
    });
  });
});

void describe('relay gateway: refusing servers that are not our Mac', () => {
  const other = makeAuthority();
  const intermediate = makeAuthority('Intermediate', {}, ca);
  const cases: [string, Partial<FakeRelayOptions>, Authority?][] = [
    ['a certificate from another CA with the same name', { server: issueServer(other, HOST) }],
    ['another host name', { server: issueServer(ca, 'other.example.com') }],
    [
      'a name only in the subject, not in the alternative names',
      { server: issueServer(ca, HOST, { dns: ['other.example.com'] }) },
    ],
    [
      'an expired certificate',
      { server: issueServer(ca, HOST, { notBefore: past(30), notAfter: past(1) }) },
    ],
    [
      'a certificate that is not valid yet',
      { server: issueServer(ca, HOST, { notBefore: new Date(Date.now() + DAY) }) },
    ],
    ['a device certificate', { server: issueServer(ca, HOST, { purpose: 'client' }) }],
    ['a certificate without a purpose', { server: issueServer(ca, HOST, { purpose: null }) }],
    [
      'a certificate issued through an intermediate',
      { server: issueServer(intermediate, HOST), intermediates: [intermediate] },
    ],
    ['TLS 1.2', { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' }],
  ];
  for (const [title, relay] of cases) {
    void it(`refuses ${title}`, async () => {
      await withGateway(relay, async (gateway, fake) => {
        const res = await fetch(`${gateway.url}/api/v1/session`, {
          headers: { authorization: 'Bearer test' },
        });
        assert.equal(res.status, 502);
        assert.equal(res.headers.get('x-relay-failure'), 'untrusted_server');
        assert.equal(await gateway.ask('failure'), 'untrusted_server');
        assert.ok(fake.connections() > 0, 'the gateway must have tried');
        assert.deepEqual(fake.requests, []);
      });
    });
  }

  void it('refuses a server whose CA has expired', async () => {
    const expired = makeAuthority('Old CA', { notBefore: past(30), notAfter: past(1) });
    await withGateway(
      { server: issueServer(expired, HOST), clientCa: expired },
      async (gateway, fake) => {
        const res = await fetch(`${gateway.url}/`);
        assert.equal(res.headers.get('x-relay-failure'), 'untrusted_server');
        assert.deepEqual(fake.requests, []);
      },
      issueDevice(expired),
      expired,
    );
  });
});

void describe('relay gateway: when the Mac refuses us or is away', () => {
  void it('never reaches HTTP with a certificate from another CA', async () => {
    const stranger = issueDevice(makeAuthority('Stranger'));
    await withGateway(
      {},
      async (gateway, fake) => {
        const res = await fetch(`${gateway.url}/`);
        assert.equal(res.status, 502);
        // Node hangs up without saying why, so this can't be told apart from other hang-ups.
        assert.equal(res.headers.get('x-relay-failure'), 'closed_before_response');
        assert.deepEqual(fake.requests, []);
      },
      stranger,
    );
  });

  void it('says so when the server names the certificate as the problem', async () => {
    const files = fs.mkdtempSync(path.join(dir, 'alert-'));
    const at = (file: string): string => path.join(files, file);
    fs.writeFileSync(at('key.pem'), server.key?.export({ format: 'pem', type: 'pkcs8' }) ?? '');
    fs.writeFileSync(at('cert.pem'), server.pem);
    fs.writeFileSync(at('ca.pem'), makeAuthority('Stranger').pem);
    const port = await freePort();
    const listener = spawn('/usr/bin/openssl', [
      ...['s_server', '-accept', String(port), '-tls1_3', '-quiet'],
      ...['-key', at('key.pem'), '-cert', at('cert.pem')],
      ...['-CAfile', at('ca.pem'), '-Verify', '1', '-verify_return_error'],
    ]);
    const gateway = await startGateway(port, device, ca);
    try {
      let reason: string | null = 'unreachable';
      while (reason === 'unreachable') {
        reason = (await fetch(`${gateway.url}/`)).headers.get('x-relay-failure');
      }
      assert.equal(reason, 'certificate_rejected');
    } finally {
      gateway.process.kill();
      listener.kill();
    }
  });

  void it('answers at once when nothing listens, even with an upload in flight', async () => {
    await withGateway({}, async (gateway, fake) => {
      await fake.close();
      const started = Date.now();
      const res = await fetch(`${gateway.url}/`, {
        method: 'POST',
        body: randomBytes(4 * 1024 * 1024),
      });
      assert.equal(res.status, 502);
      assert.equal(res.headers.get('x-relay-failure'), 'unreachable');
      assert.ok(Date.now() - started < 3000);
    });
  });
});

void describe('relay gateway: who may use the local port', () => {
  void it('answers 403 without the secret and never contacts the Mac', async () => {
    await withGateway({}, async (gateway, fake) => {
      const url = new URL(gateway.url);
      const port = Number(url.port);
      const secret = url.pathname.split('/')[2] ?? '';
      assert.match(secret, /^[0-9a-f]{64}$/);
      const wrong = `${secret.slice(0, -1)}${secret.endsWith('0') ? '1' : '0'}`;
      for (const target of [
        '/api/v1/session',
        '/_g/',
        '/_g//api/v1/session',
        `/_g/${wrong}/api/v1/session`,
        `/_g/${secret}`,
        `/_g/${secret}x/api/v1/session`,
        `//_g/${secret}/api/v1/session`,
        `http://127.0.0.1/_g/${secret}/api/v1/session`,
      ]) {
        const answer = await raw(port, `GET ${target} HTTP/1.1\r\nHost: x\r\n\r\n`);
        assert.match(answer, /^HTTP\/1\.1 403 /, target.replace(secret, '<secret>'));
      }
      assert.match(await raw(port, 'nonsense\r\n\r\n'), /^HTTP\/1\.1 403 /);
      assert.equal(fake.connections(), 0);
    });
  });

  void it('listens on the loopback address only', async () => {
    await withGateway({}, async (gateway) => {
      const port = Number(new URL(gateway.url).port);
      const addresses = Object.values(os.networkInterfaces())
        .flatMap((list) => list ?? [])
        .filter((a) => !a.internal && a.family === 'IPv4');
      for (const { address } of addresses) {
        await assert.rejects(raw(port, 'GET / HTTP/1.1\r\n\r\n', address));
      }
    });
  });

  void it('uses a new port and secret each time, and can tell whether it still answers', async () => {
    await withGateway({}, async (gateway, fake) => {
      assert.equal(await gateway.ask('answering'), 'yes');
      const second = await startGateway(fake.port, device, ca);
      assert.notEqual(new URL(second.url).pathname, new URL(gateway.url).pathname);
      second.process.kill();
      assert.equal(await gateway.ask('stop'), 'stopped');
      assert.equal(await gateway.ask('answering'), 'no');
      await assert.rejects(fetch(gateway.url));
    });
  });

  void it('writes nothing to its log', async () => {
    await withGateway({}, async (gateway) => {
      await fetch(`${gateway.url}/api/v1/session`);
      await raw(Number(new URL(gateway.url).port), 'GET / HTTP/1.1\r\n\r\n');
      assert.equal(gateway.output(), '');
    });
  });
});
