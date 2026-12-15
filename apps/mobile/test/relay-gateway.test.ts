/**
 * Drives the app's own Swift gateway, built for this Mac, against a fake relay with real TLS.
 * Every refusal checks two things: the app gets no answer, and the relay saw no request.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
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
  ask: (
    command: 'measure' | 'measured' | 'failure' | 'answering' | 'confirmed' | 'stop',
  ) => Promise<string>;
  process: ChildProcess;
  output: () => string;
}

async function startGateway(
  port: number,
  identity: Issued,
  pinned: Authority,
  renewed?: Issued,
): Promise<Gateway> {
  const files = fs.mkdtempSync(path.join(dir, 'gw-'));
  const at = (file: string): string => path.join(files, file);
  const bundle = ({ key, pem }: Issued, name: string): string => {
    if (key === null) throw new Error('the gateway needs the device key');
    fs.writeFileSync(at('key.pem'), key.export({ format: 'pem', type: 'pkcs8' }));
    fs.writeFileSync(at('cert.pem'), pem);
    execFileSync('/usr/bin/openssl', [
      ...['pkcs12', '-export', '-passout', 'pass:test', '-out', at(name)],
      ...['-inkey', at('key.pem'), '-in', at('cert.pem')],
    ]);
    return at(name);
  };
  fs.writeFileSync(at('ca.der'), pinned.der);
  const child = spawn(cli, [
    ...[HOST, String(port), at('ca.der'), bundle(identity, 'id.p12')],
    ...(renewed === undefined ? [] : [bundle(renewed, 'renewed.p12')]),
  ]);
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
  renewed?: Issued,
): Promise<void> {
  const fake = await startFakeRelay({ server, clientCa: ca, handler: ok, ...relay });
  let gateway: Gateway | null = null;
  try {
    gateway = await startGateway(fake.port, identity, pinned, renewed);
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
  const sources = ['RelayTrust', 'RelayGateway', 'RelayCredentialStore', 'RelayNetwork'].map(
    (file) => path.join(ios, `${file}.swift`),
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
    let gateway: Gateway | null = null;
    try {
      gateway = await startGateway(port, device, ca);
      let reason: string | null = 'unreachable';
      while (reason === 'unreachable') {
        reason = (await fetch(`${gateway.url}/`)).headers.get('x-relay-failure');
      }
      assert.equal(reason, 'certificate_rejected');
    } finally {
      gateway?.process.kill();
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

void describe('relay gateway: after a renewal', () => {
  const renewed = issueDevice(ca);
  const id = (issued: Issued): string => createHash('sha256').update(issued.der).digest('hex');

  void it('uses the renewed certificate and confirms it once the Mac has answered', async () => {
    await withGateway(
      {},
      async (gateway, relay) => {
        assert.equal(await gateway.ask('confirmed'), '0');
        assert.equal((await fetch(`${gateway.url}/`)).status, 200);
        assert.equal((await fetch(`${gateway.url}/`)).status, 200);
        assert.deepEqual([...relay.devices], [id(renewed)]);
        assert.equal(await gateway.ask('confirmed'), '1');
      },
      device,
      ca,
      renewed,
    );
  });

  void it('falls back to the replaced one, unconfirmed, when the Mac refuses the new one', async () => {
    await withGateway(
      {},
      async (gateway, relay) => {
        assert.equal((await fetch(`${gateway.url}/`)).status, 502);
        assert.equal((await fetch(`${gateway.url}/`)).status, 200);
        assert.deepEqual([...relay.devices], [id(device)]);
        assert.equal(await gateway.ask('confirmed'), '0');
      },
      device,
      ca,
      issueDevice(makeAuthority('Stranger')),
    );
  });

  void it('tries the renewed one again after the replaced one is refused too', async () => {
    const late = makeAuthority('Late CA');
    const lateDevice = issueDevice(late);
    await withGateway(
      {},
      async (gateway, relay) => {
        const reason = async (): Promise<string | null> =>
          (await fetch(`${gateway.url}/`)).headers.get('x-relay-failure');
        assert.equal(await reason(), 'closed_before_response');
        assert.equal(await reason(), 'closed_before_response');
        await relay.close();
        // Away: neither certificate is at fault, so this must not swap them.
        assert.equal(await reason(), 'unreachable');
        const back = await startFakeRelay({
          server,
          clientCa: late,
          handler: ok,
          port: relay.port,
        });
        try {
          assert.equal((await fetch(`${gateway.url}/`)).status, 200);
          assert.deepEqual([...back.devices], [id(lateDevice)]);
          assert.equal(await gateway.ask('confirmed'), '1');
        } finally {
          await back.close();
        }
      },
      issueDevice(makeAuthority('Stranger')),
      ca,
      lateDevice,
    );
  });
});

void describe('relay gateway: the certificate the Mac issues', () => {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const point = publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
  const check = (certificate: Issued): string => {
    const files = fs.mkdtempSync(path.join(dir, 'check-'));
    const at = (file: string): string => path.join(files, file);
    fs.writeFileSync(at('device.der'), certificate.der);
    fs.writeFileSync(at('ca.der'), ca.der);
    return execFileSync(cli, [
      ...['check-device', at('device.der'), at('ca.der'), point.toString('base64')],
    ])
      .toString()
      .trim();
  };

  void it('accepts one for our key from the pinned CA', () => {
    assert.equal(check(issueDevice(ca, { publicKey })), 'ours');
  });

  for (const [title, certificate] of [
    ['another key', () => issueDevice(ca)],
    ['another CA with the same name', () => issueDevice(makeAuthority(), { publicKey })],
    ['an intermediate', () => issueDevice(makeAuthority('Middle', {}, ca), { publicKey })],
    ['the past', () => issueDevice(ca, { publicKey, notBefore: past(30), notAfter: past(1) })],
  ] as const) {
    void it(`refuses one for or from ${title}`, () => {
      assert.equal(check(certificate()), 'refused');
    });
  }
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

  void it('times new connections when asked, whatever it measured before', async () => {
    await withGateway({}, async (gateway, fake) => {
      await (await fetch(`${gateway.url}/api/v1/session`)).text();
      const before = (await gateway.ask('measured')).split(' ')[0];
      assert.equal(before?.split(',').length, 1);
      const opened = fake.connections();
      assert.equal(await gateway.ask('measure'), 'done');
      assert.equal(fake.connections() - opened, 5);
      assert.equal((await gateway.ask('measured')).split(' ')[0]?.split(',').length, 5);
      assert.equal(await gateway.ask('failure'), 'none');
      assert.equal(gateway.output(), '');
    });
  });

  void it('measures handshakes while it is quiet, and not during a media transfer', async () => {
    const handler: FakeRelayOptions['handler'] = (req, res) => {
      if (req.url !== '/big') {
        res.end('hello');
        return;
      }
      res.write(Buffer.alloc(400 * 1024));
      setTimeout(() => res.end(), 600);
    };
    await withGateway({ handler }, async (gateway) => {
      const times = async (): Promise<number[]> => {
        const [list = '', address] = (await gateway.ask('measured')).split(' ');
        assert.equal(address, '127.0.0.1');
        return list.split(',').map(Number);
      };
      const ask = (path: string): Promise<number> =>
        fetch(`${gateway.url}${path}`, { headers: { connection: 'close' } })
          .then((res) => res.arrayBuffer())
          .then((body) => body.byteLength);
      for (let i = 0; i < 7; i += 1) await ask('/small');
      const quiet = await times();
      assert.equal(quiet.length, 5, 'the last five');
      assert.ok(quiet.every((ms) => ms >= 0 && ms < 2000));
      const big = ask('/big');
      await new Promise((resolve) => setTimeout(resolve, 200));
      await ask('/small');
      const before = await times();
      await big;
      assert.deepEqual(before.slice(0, 4), quiet.slice(1), 'only the transfer itself was added');
    });
  });
});
