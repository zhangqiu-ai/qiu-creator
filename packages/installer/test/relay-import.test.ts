import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Deps, Options } from '../src/ops.js';
import { relayImport } from '../src/relay-import.js';

let tmp: string;
let from: string;
let options: Options;

const FILES: Record<string, string> = {
  'tunnel.json': JSON.stringify({
    server_ip: '203.0.113.9',
    server_port: 7000,
    relay_host: 'm.example.com',
    relay_port: 8443,
  }),
  'ca.crt': 'test ca',
  'client.crt': 'test cert',
  'client.key': 'test secret key',
  token: 'test-secret-token\n',
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-relay-import-'));
  from = path.join(tmp, 'files');
  fs.mkdirSync(from, { mode: 0o700 });
  for (const [name, text] of Object.entries(FILES)) {
    fs.writeFileSync(path.join(from, name), text, { mode: 0o600 });
  }
  const home = path.join(tmp, 'home');
  fs.mkdirSync(path.join(home, 'CreatorHub', 'data'), { recursive: true });
  fs.writeFileSync(path.join(home, 'CreatorHub', 'data', 'api-token'), 'owner-token\n');
  options = {
    home,
    applicationsDir: path.join(tmp, 'Applications'),
    port: 7999,
    launchd: false,
    uid: 501,
    dryRun: false,
    healthTimeoutMs: 100,
  };
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function fake(reply: { status: number; body: unknown } | Error) {
  const requests: Parameters<Deps['httpJson']>[] = [];
  const logs: string[] = [];
  const unused = (): never => {
    throw new Error('not used by relay-import');
  };
  const deps: Deps = {
    launchctl: unused,
    copyTree: unused,
    portBusy: unused,
    now: unused,
    sleep: unused,
    log: (m) => logs.push(m),
    httpJson: (...request) => {
      requests.push(request);
      return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
    },
  };
  return { deps, requests, logs };
}

describe('relay-import', () => {
  it('hands the files to the service on this Mac and prints no secret', async () => {
    const { deps, requests, logs } = fake({ status: 200, body: {} });
    await relayImport(options, deps, from);
    const [method, url, headers, body] = requests[0] ?? [];
    expect([method, url]).toEqual(['PUT', 'http://127.0.0.1:7999/api/v1/relay/tunnel']);
    expect(headers?.['authorization']).toBe('Bearer owner-token');
    expect(JSON.parse(body ?? '')).toEqual({
      relay: { host: 'm.example.com', port: 8443 },
      server_ip: '203.0.113.9',
      server_port: 7000,
      token: 'test-secret-token',
      ca_cert: 'test ca',
      client_cert: 'test cert',
      client_key: 'test secret key',
    });
    expect(logs.join('\n')).not.toMatch(/secret|owner-token/);
    expect(fs.readdirSync(from).sort()).toEqual(Object.keys(FILES).sort());
  });

  it('only checks the files without --yes', async () => {
    const { deps, requests } = fake({ status: 200, body: {} });
    await relayImport({ ...options, dryRun: true }, deps, from);
    expect(requests).toEqual([]);
  });

  it('refuses files others can read, links, and missing or damaged files', async () => {
    const { deps, requests } = fake({ status: 200, body: {} });
    const key = path.join(from, 'client.key');
    fs.chmodSync(key, 0o644);
    await expect(relayImport(options, deps, from)).rejects.toThrow(/client\.key/);
    fs.renameSync(key, path.join(tmp, 'elsewhere'));
    fs.chmodSync(path.join(tmp, 'elsewhere'), 0o600);
    fs.symlinkSync(path.join(tmp, 'elsewhere'), key);
    await expect(relayImport(options, deps, from)).rejects.toThrow(/client\.key/);
    fs.rmSync(key);
    await expect(relayImport(options, deps, from)).rejects.toThrow(/client\.key/);
    fs.writeFileSync(key, 'k', { mode: 0o600 });
    fs.writeFileSync(path.join(from, 'tunnel.json'), '{"server_ip":"203.0.113.9"}');
    await expect(relayImport(options, deps, from)).rejects.toThrow(/server_port/);
    fs.chmodSync(from, 0o755);
    await expect(relayImport(options, deps, from)).rejects.toThrow(/0700/);
    expect(requests).toEqual([]);
  });

  it('says what to do when the service is old, down or refuses', async () => {
    const run = (reply: { status: number; body: unknown } | Error) =>
      relayImport(options, fake(reply).deps, from);
    await expect(run({ status: 404, body: null })).rejects.toThrow(/升級服務/);
    await expect(run(new Error('ECONNREFUSED'))).rejects.toThrow(/沒有回應/);
    await expect(run({ status: 400, body: { error: { message: 'expired' } } })).rejects.toThrow(
      /HTTP 400.*expired/,
    );
  });
});
