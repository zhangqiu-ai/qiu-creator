import fs from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import net from 'node:net';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { ApiError, createClient } from '@qiu-creator/api-client';
import { relayEnrollResponseMessage, parseRelayLink } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../src/db/database.js';
import { DEVICE_CERTIFICATES_ROLLBACK_SQL, migrations } from '../src/db/migrations.js';
import { MemoryPublishSecretStore } from '../src/publishing/secrets.js';
import { createAuthority, issueDeviceCertificate } from '../src/relay/authority.js';
import { parseProxyHeader } from '../src/relay/proxy-protocol.js';
import { relayOptionsFromEnv } from '../src/relay/relay-service.js';
import {
  makeTempHome,
  startTestServer,
  TEST_TOKEN,
  type StartOptions,
  type TestServer,
} from './helpers.js';
import {
  connect,
  enableRelay,
  enroll,
  enrollRequest,
  open,
  pairDevice,
  phoneKey,
  proxyHeader,
  refused,
  relayPort,
  renew,
  renewRequest,
  request,
  RELAY_HOST,
  until,
  type Phone,
} from './support/relay.js';

const servers: TestServer[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function start(options: StartOptions = {}): Promise<TestServer> {
  const s = await startTestServer(options);
  servers.push(s);
  return s;
}

/** After a restart the relay starts once the LAN port is open. */
async function restarted(options: StartOptions): Promise<TestServer> {
  const s = await start(options);
  await until(() => s.relay.status().state !== 'off');
  return s;
}

async function startWithPhone(
  options: StartOptions = {},
): Promise<{ s: TestServer; phone: Phone }> {
  const s = await start(options);
  await enableRelay(s);
  return { s, phone: await enroll(s, await pairDevice(s)) };
}

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err: unknown = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

const DAY = 24 * 60 * 60 * 1000;

describe('relay setting', () => {
  it('is off by default, listens on 127.0.0.1 only when turned on, and stops at once', async () => {
    const s = await start();
    expect(await s.client.relay.status()).toMatchObject({
      enabled: false,
      state: 'off',
      local_port: null,
      relay: null,
    });
    expect((await apiError(s.client.relay.update({ enabled: true }))).code).toBe(
      'relay_unavailable',
    );
    expect((await apiError(s.client.relay.createCode())).code).toBe('relay_unavailable');
    await enableRelay(s);
    const status = await s.client.relay.status();
    expect(status).toMatchObject({ enabled: true, state: 'listening', error: null });
    const port = relayPort(s);

    const phone = await enroll(s, await pairDevice(s));
    const events = await open(s, phone, '/api/v1/events');
    const ended = new Promise<number>((resolve) => {
      events.on('error', () => undefined);
      events.once('close', () => {
        resolve(Date.now());
      });
    });
    events.resume();
    const off = Date.now();
    expect(await s.client.relay.update({ enabled: false })).toMatchObject({
      state: 'off',
      local_port: null,
      connections: 0,
    });
    expect((await ended) - off).toBeLessThan(1_000);
    await expect(connect(s, phone, { port })).rejects.toThrow();
    // The LAN is not affected.
    expect((await s.client.health()).status).toBe('ok');
  });

  it('opens no port while off, and only a loopback one while on', async () => {
    const answers = (host: string, port: number): Promise<boolean> =>
      new Promise((resolve) => {
        const socket = net.connect({ host, port, timeout: 1_000 });
        const done = (open: boolean) => () => {
          socket.destroy();
          resolve(open);
        };
        socket.once('connect', done(true));
        socket.once('error', done(false));
        socket.once('timeout', done(false));
      });
    const others = Object.values(networkInterfaces())
      .flatMap((addresses) => addresses ?? [])
      .filter((a) => a.family === 'IPv4' && !a.internal)
      .map((a) => a.address);
    const probe = net.createServer();
    const port = await new Promise<number>((resolve) => {
      probe.listen(0, '127.0.0.1', () => {
        resolve((probe.address() as net.AddressInfo).port);
      });
    });
    await new Promise((resolve) => probe.close(resolve));

    const s = await start({ relay: { secrets: new MemoryPublishSecretStore(), port } });
    expect(await answers('127.0.0.1', port)).toBe(false);
    await enableRelay(s);
    expect(await answers('127.0.0.1', port)).toBe(true);
    for (const host of ['::1', ...others]) {
      expect([host, await answers(host, port)]).toEqual([host, false]);
    }
    await s.client.relay.update({ enabled: false });
    expect(await answers('127.0.0.1', port)).toBe(false);

    const off = await start({
      relay: { secrets: new MemoryPublishSecretStore(), port, disabled: true },
    });
    await enableRelay(off);
    expect(await answers('127.0.0.1', port)).toBe(false);
  });

  it('CREATORHUB_RELAY=off wins over the setting', async () => {
    const home = makeTempHome();
    dirs.push(home);
    const secrets = new MemoryPublishSecretStore();
    const first = await startTestServer({ home, relay: { secrets, port: 0 } });
    await enableRelay(first);
    await first.close();
    const off = await start({ home, relay: { secrets, port: 0, disabled: true } });
    expect(await off.client.relay.status()).toMatchObject({
      enabled: true,
      state: 'disabled',
      local_port: null,
    });
    expect((await apiError(off.client.relay.createCode())).code).toBe('relay_unavailable');
    expect(relayOptionsFromEnv({ CREATORHUB_RELAY: 'off' })).toEqual({
      disabled: true,
      port: 7421,
    });
    expect(relayOptionsFromEnv({ CREATORHUB_RELAY_PORT: '9000' })).toEqual({
      disabled: false,
      port: 9000,
    });
    expect(() => relayOptionsFromEnv({ CREATORHUB_RELAY_PORT: 'x' })).toThrow();
  });

  it('comes back after a restart with the same CA, and reports keys it cannot read', async () => {
    const home = makeTempHome();
    dirs.push(home);
    const secrets = new MemoryPublishSecretStore();
    const first = await startTestServer({ home, relay: { secrets, port: 0 } });
    await enableRelay(first);
    const phone = await enroll(first, await pairDevice(first));
    const before = first.relay.status().ca_fingerprint;
    await first.close();

    const second = await restarted({ home, relay: { secrets, port: 0 } });
    expect(second.relay.status()).toMatchObject({ state: 'listening', ca_fingerprint: before });
    expect((await request(second, phone, '/api/v1/session')).status).toBe(200);
    await second.close();

    // A locked Keychain looks empty: a new CA would lock out every phone without a word.
    const empty = new MemoryPublishSecretStore();
    const third = await restarted({ home, relay: { secrets: empty, port: 0 } });
    expect(third.relay.status()).toMatchObject({
      state: 'error',
      error: 'keys_unavailable',
      ca_fingerprint: before,
    });
    expect(empty.values.size).toBe(0);
    expect((await third.client.health()).status).toBe('ok');
  });

  it('a busy port is reported and does not stop the service', async () => {
    const a = await start();
    await enableRelay(a);
    const b = await start({
      relay: { secrets: new MemoryPublishSecretStore(), port: relayPort(a) },
    });
    await enableRelay(b);
    expect(b.relay.status()).toMatchObject({ state: 'error', error: 'listen_failed' });
    expect((await b.client.health()).status).toBe('ok');
  });

  it('private keys stay out of SQLite and API answers', async () => {
    const secrets = new MemoryPublishSecretStore();
    const { s } = await startWithPhone({ relay: { secrets, port: 0 } });
    expect([...secrets.values.keys()].sort()).toEqual(['authority', 'server']);
    s.db.pragma('wal_checkpoint(TRUNCATE)');
    const stored = fs.readFileSync(s.layout.databaseFile, 'latin1');
    expect(stored).toContain('device_certificates');
    expect(stored).not.toContain('PRIVATE KEY');
    expect(JSON.stringify(await s.client.relay.status())).not.toContain('PRIVATE');
  });
});

describe('enrollment', () => {
  it('signs a key from the phone with a one-time code', async () => {
    const s = await start();
    await enableRelay(s);
    const device = await pairDevice(s);
    const client = createClient({ baseUrl: s.baseUrl, token: device.token });
    const created = await s.client.relay.createCode();
    expect(parseRelayLink(created.link)).toEqual({
      code: created.code,
      ca_fingerprint: created.ca_fingerprint,
      relay: { host: RELAY_HOST, port: 8443 },
    });
    expect(await client.relay.ownCertificates()).toEqual({ device_id: device.deviceId, items: [] });

    const { request: req } = enrollRequest(created.code, device.deviceId);
    const res = await client.relay.enroll(req);
    // What the phone checks before it stores anything.
    expect(
      createHmac('sha256', created.code)
        .update(
          relayEnrollResponseMessage({ device_id: device.deviceId, nonce: req.nonce, ...res }),
        )
        .digest('base64'),
    ).toBe(res.mac);
    expect(createHash('sha256').update(Buffer.from(res.ca_der, 'base64')).digest('hex')).toBe(
      created.ca_fingerprint,
    );
    expect(res.certificate).toMatchObject({ device_id: device.deviceId, status: 'pending' });

    // The code is used up.
    const again = await apiError(
      client.relay.enroll(enrollRequest(created.code, device.deviceId).request),
    );
    expect([again.status, again.code]).toEqual([403, 'invalid_relay_code']);
  });

  it('refuses a wrong code, an expired code, a foreign key and another device', async () => {
    let now = Date.now();
    const s = await start({
      relay: { secrets: new MemoryPublishSecretStore(), port: 0, now: () => now },
    });
    await enableRelay(s);
    const device = await pairDevice(s);
    const other = await pairDevice(s, 'Other');
    const client = createClient({ baseUrl: s.baseUrl, token: device.token });
    const { code } = await s.client.relay.createCode();

    const wrong = code.startsWith('0') ? `1${code.slice(1)}` : `0${code.slice(1)}`;
    const guessed = enrollRequest(wrong, device.deviceId).request;
    expect((await apiError(client.relay.enroll(guessed))).code).toBe('invalid_relay_code');
    // Knowing the code's id (it travels in the clear) is not knowing the code.
    const good = enrollRequest(code, device.deviceId).request;
    expect((await apiError(client.relay.enroll({ ...good, mac: guessed.mac }))).code).toBe(
      'invalid_relay_code',
    );
    // A public key without its private key.
    expect(
      (await apiError(client.relay.enroll({ ...good, public_key: phoneKey().publicKey }))).status,
    ).toBe(400);
    // Signed for another device.
    expect(
      (await apiError(client.relay.enroll(enrollRequest(code, other.deviceId).request))).status,
    ).toBe(400);
    // Not a point on the curve.
    const off = Buffer.alloc(65, 1);
    off[0] = 4;
    expect(
      (await apiError(client.relay.enroll({ ...good, public_key: off.toString('base64') }))).status,
    ).toBe(400);

    now += 5 * 60 * 1000 + 1;
    expect((await apiError(client.relay.enroll(good))).code).toBe('invalid_relay_code');
    expect((await s.client.relay.listCertificates()).items).toEqual([]);
  });

  it('a new code or cancelling ends the one shown before', async () => {
    const s = await start();
    await enableRelay(s);
    const device = await pairDevice(s);
    const client = createClient({ baseUrl: s.baseUrl, token: device.token });
    const tryCode = (code: string) =>
      client.relay.enroll(enrollRequest(code, device.deviceId).request);
    const first = await s.client.relay.createCode();
    const second = await s.client.relay.createCode();
    expect((await apiError(tryCode(first.code))).code).toBe('invalid_relay_code');
    expect((await apiError(client.relay.cancelCode())).status).toBe(403);
    await s.client.relay.cancelCode();
    await s.client.relay.cancelCode();
    expect((await apiError(tryCode(second.code))).code).toBe('invalid_relay_code');
    const third = await s.client.relay.createCode();
    expect((await tryCode(third.code)).certificate.status).toBe('pending');
  });

  it('two requests cannot share a code', async () => {
    const s = await start();
    await enableRelay(s);
    const device = await pairDevice(s);
    const client = createClient({ baseUrl: s.baseUrl, token: device.token });
    const { code } = await s.client.relay.createCode();
    const results = await Promise.allSettled([
      client.relay.enroll(enrollRequest(code, device.deviceId).request),
      client.relay.enroll(enrollRequest(code, device.deviceId).request),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('only the owner manages certificates and only a device has its own', async () => {
    const { s, phone } = await startWithPhone();
    const device = createClient({ baseUrl: s.baseUrl, token: phone.token });
    const { secret } = await s.client.tokens.create({ name: 'agent', scopes: ['read', 'write'] });
    const agent = createClient({ baseUrl: s.baseUrl, token: secret });
    for (const c of [device, agent]) {
      for (const call of [
        () => c.relay.status(),
        () => c.relay.update({ enabled: false }),
        () => c.relay.createCode(),
        () => c.relay.listCertificates(),
        () => c.relay.revokeCertificate(phone.certificateId),
        () => c.relay.resetAuthority(),
      ]) {
        expect((await apiError(call())).status).toBe(403);
      }
    }
    expect((await apiError(s.client.relay.ownCertificates())).status).toBe(403);
    expect((await apiError(agent.relay.ownCertificates())).status).toBe(403);
    expect((await device.relay.ownCertificates()).items).toHaveLength(1);
  });
});

describe('renewal', () => {
  it('the old certificate works until the new one is used', async () => {
    const { s, phone } = await startWithPhone();
    expect((await request(s, phone, '/api/v1/session')).status).toBe(200);
    const next = await renew(s, phone);
    expect((await request(s, phone, '/api/v1/session')).status).toBe(200);
    const statuses = async () =>
      (await s.client.relay.listCertificates()).items.map((c) => c.status);
    expect(await statuses()).toEqual(['pending', 'active']);

    // Connecting is not enough: only a request with the device's token counts.
    expect((await request(s, next, '/health', { token: null })).status).toBe(200);
    expect(await statuses()).toEqual(['pending', 'active']);
    expect((await request(s, next, '/api/v1/session')).status).toBe(200);
    expect(await statuses()).toEqual(['active', 'superseded']);
    expect(await refused(s, phone)).toBe(true);
  });

  it('needs both keys and a certificate that is still good', async () => {
    let now = Date.now();
    const { s, phone } = await startWithPhone({
      relay: { secrets: new MemoryPublishSecretStore(), port: 0, now: () => now },
    });
    const client = createClient({ baseUrl: s.baseUrl, token: phone.token });
    const { request: req } = renewRequest(phone);
    // A stolen token without the phone's key.
    const stolen = renewRequest({ ...phone, privateKey: phoneKey().privateKey }).request;
    expect((await apiError(client.relay.renew(stolen))).code).toBe('relay_certificate_invalid');
    expect(
      (await apiError(client.relay.renew({ ...req, signature: req.current_signature }))).status,
    ).toBe(400);
    const other = await pairDevice(s, 'Other');
    const otherClient = createClient({ baseUrl: s.baseUrl, token: other.token });
    const foreign = renewRequest({ ...phone, deviceId: other.deviceId }).request;
    expect((await apiError(otherClient.relay.renew(foreign))).code).toBe(
      'relay_certificate_invalid',
    );

    const [own] = (await client.relay.ownCertificates()).items;
    expect(Date.parse(own?.renew_after ?? '') - Date.parse(own?.created_at ?? '')).toBe(60 * DAY);
    now += 398 * DAY;
    expect((await client.relay.ownCertificates()).items[0]?.status).toBe('expired');
    expect((await apiError(client.relay.renew(req))).code).toBe('relay_certificate_invalid');
  });

  it('a revoked certificate cannot renew itself', async () => {
    const { s, phone } = await startWithPhone();
    await s.client.relay.revokeCertificate(phone.certificateId);
    expect((await apiError(renew(s, phone))).code).toBe('relay_certificate_invalid');
  });
});

it('shows which device is connected, and does not claim a tunnel that is not there', async () => {
  const { s, phone } = await startWithPhone();
  const other = await enroll(s, await pairDevice(s, 'Other'));
  const connected = async () =>
    (await s.client.relay.listCertificates()).items.filter((c) => c.connected).map((c) => c.id);
  expect(await connected()).toEqual([]);
  const socket = await connect(s, phone);
  await until(() => s.relay.status().connections === 1);
  expect(await connected()).toEqual([phone.certificateId]);
  expect(await connected()).not.toContain(other.certificateId);
  socket.destroy();
  await until(() => s.relay.status().connections === 0);
  expect(await connected()).toEqual([]);

  expect(await s.client.relay.status()).toMatchObject({
    state: 'listening',
    tunnel: 'disconnected',
    check: null,
    relay_ip: null,
    sleep: 'off',
  });
  expect((await apiError(s.client.relay.check())).code).toBe('relay_unavailable');
  expect((await s.client.relay.update({ enabled: false })).tunnel).toBeNull();
});

describe('who gets through', () => {
  it('refuses everything but a listed certificate before the HTTP server', async () => {
    const { s, phone } = await startWithPhone();
    let requests = 0;
    s.relay.runtime.requests.hit = () => ++requests;
    expect(await refused(s, phone)).toBe(false);

    const foreignCa = await createAuthority(Date.now());
    const key = phoneKey();
    const issue = async (ca: typeof foreignCa) => ({
      key: key.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      cert: `-----BEGIN CERTIFICATE-----\n${(
        await issueDeviceCertificate(
          ca,
          Buffer.from(key.publicKey, 'base64'),
          phone.deviceId,
          Date.now(),
        )
      ).der
        .toString('base64')
        .replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`,
      ca: phone.ca,
    });
    requests = 0;
    expect(await refused(s, { ca: phone.ca })).toBe(true);
    expect(await refused(s, await issue(foreignCa))).toBe(true);
    // Signed by our CA, but not in SQLite.
    const ours = (await s.relay.issuer()).ca;
    expect(await refused(s, await issue(ours))).toBe(true);
    expect(await refused(s, phone, { tls: { maxVersion: 'TLSv1.2' } })).toBe(true);
    expect(await refused(s, phone, { header: null })).toBe(true);
    const local = proxyHeader();
    local[12] = 0x20;
    expect(await refused(s, phone, { header: local })).toBe(true);
    expect(
      await refused(s, phone, { header: Buffer.from('PROXY TCP4 1.2.3.4 5.6.7.8 1 2\r\n') }),
    ).toBe(true);
    expect(requests).toBe(0);
    expect(await refused(s, phone)).toBe(false);
  });

  it('the server certificate is for the relay host, from the pinned CA', async () => {
    const { s, phone } = await startWithPhone();
    await expect(connect(s, phone, { tls: { servername: 'other.example.com' } })).rejects.toThrow(
      /altnames|Hostname/,
    );
    const foreign = await createAuthority(Date.now());
    await expect(connect(s, { ...phone, ca: foreign.cert })).rejects.toThrow();
    const socket = await connect(s, phone);
    const cert = socket.getPeerCertificate();
    expect(socket.getProtocol()).toBe('TLSv1.3');
    expect(cert.subjectaltname).toBe(`DNS:${RELAY_HOST}`);
    expect(Math.round((Date.parse(cert.valid_to) - Date.now()) / DAY)).toBe(397);
    socket.destroy();

    // A server certificate cannot be used as a device.
    const server = JSON.parse(
      (await (async () => {
        const store = new MemoryPublishSecretStore();
        const t = await start({ relay: { secrets: store, port: 0 } });
        await enableRelay(t);
        return store.get('server');
      })()) ?? '{}',
    ) as { key: string; cert: string };
    expect(await refused(s, { ...server, ca: phone.ca })).toBe(true);
  });

  it('the server certificate is renewed before it expires, the CA is kept', async () => {
    const home = makeTempHome();
    dirs.push(home);
    const secrets = new MemoryPublishSecretStore();
    const now = Date.now();
    const a = await startTestServer({ home, relay: { secrets, port: 0 } });
    await enableRelay(a);
    await a.close();
    const [ca, server] = [secrets.values.get('authority'), secrets.values.get('server')];
    const b = await restarted({ home, relay: { secrets, port: 0, now: () => now + 300 * DAY } });
    expect(secrets.values.get('server')).toBe(server);
    await b.close();
    await restarted({ home, relay: { secrets, port: 0, now: () => now + 340 * DAY } });
    expect(secrets.values.get('server')).not.toBe(server);
    expect(secrets.values.get('authority')).toBe(ca);
  });

  it('the token must belong to the same device', async () => {
    const { s, phone } = await startWithPhone();
    const other = await enroll(s, await pairDevice(s, 'Other'));
    const { secret } = await s.client.tokens.create({ name: 'agent', scopes: ['read'] });
    for (const token of [null, 'nonsense', TEST_TOKEN, secret, other.token]) {
      const res = await request(s, phone, '/api/v1/works', { token });
      expect(res.status).toBe(401);
    }
    const res = await request(s, phone, '/api/v1/session');
    expect(JSON.parse(res.body.toString())).toMatchObject({ kind: 'device', name: 'Phone' });
  });

  it('a signed link works only for the device it was made for', async () => {
    const { s, phone } = await startWithPhone();
    const other = await enroll(s, await pairDevice(s, 'Other'));
    const asset = await s.client.assets.upload({
      data: new TextEncoder().encode('# hi\n'),
      filename: 'a.md',
    });
    const signedBy = async (token: string) =>
      (
        await createClient({ baseUrl: s.baseUrl, token }).media.signedAssetUrls({
          asset_ids: [asset.asset.id],
          variant: 'stream',
        })
      ).items[0]?.url ?? '';
    const own = await signedBy(phone.token);
    expect((await request(s, phone, own, { token: null })).body.toString()).toBe('# hi\n');
    for (const url of [
      await signedBy(other.token),
      await signedBy(TEST_TOKEN),
      `${own}&p=${other.deviceId}`,
      own.split('?')[0] ?? '',
    ]) {
      expect((await request(s, phone, url, { token: null })).status).toBe(403);
    }
  });
});

describe('revocation', () => {
  it.each(['certificate', 'device'] as const)(
    'revoking the %s cuts an event stream within a second',
    async (what) => {
      const { s, phone } = await startWithPhone();
      const other = await enroll(s, await pairDevice(s, 'Other'));
      const closedAt = async (p: Phone) => {
        const res = await open(s, p, '/api/v1/events');
        res.on('error', () => undefined);
        const state = { at: 0 };
        res.once('close', () => {
          state.at = Date.now();
        });
        res.resume();
        return state;
      };
      const mine = await closedAt(phone);
      const theirs = await closedAt(other);
      const start_ = Date.now();
      if (what === 'certificate') await s.client.relay.revokeCertificate(phone.certificateId);
      else await s.client.devices.revoke(phone.deviceId);
      await until(() => mine.at > 0, 1_000);
      expect(mine.at - start_).toBeLessThan(1_000);
      expect(theirs.at).toBe(0);
      expect(await refused(s, phone)).toBe(true);
      expect((await request(s, other, '/api/v1/session')).status).toBe(200);
      // Only the pairing decides about the LAN.
      const lan = createClient({ baseUrl: s.baseUrl, token: phone.token }).session();
      if (what === 'certificate') expect((await lan).kind).toBe('device');
      else expect((await apiError(lan)).status).toBe(401);
    },
  );

  it('a new CA ends every certificate', async () => {
    const { s, phone } = await startWithPhone();
    const before = s.relay.status().ca_fingerprint;
    const status = await s.client.relay.resetAuthority();
    expect(status.state).toBe('listening');
    expect(status.ca_fingerprint).not.toBe(before);
    expect(await refused(s, phone)).toBe(true);
    expect((await s.client.relay.listCertificates()).items[0]?.status).toBe('revoked');
    const again = await enroll(s, phone);
    expect((await request(s, again, '/api/v1/session')).status).toBe(200);
  });

  it('restoring a backup brings back neither revoked nor replaced certificates', async () => {
    const home = makeTempHome();
    dirs.push(home);
    const secrets = new MemoryPublishSecretStore();
    const options = { home, relay: { secrets, port: 0 } };
    const s = await startTestServer(options);
    await enableRelay(s);
    const revoked = await enroll(s, await pairDevice(s, 'Revoked'));
    const rotated = await enroll(s, await pairDevice(s, 'Rotated'));
    const kept = await enroll(s, await pairDevice(s, 'Kept'));
    for (const p of [revoked, rotated, kept]) {
      expect((await request(s, p, '/api/v1/session')).status).toBe(200);
    }
    const backup = await s.client.backups.create();
    await s.client.relay.revokeCertificate(revoked.certificateId);
    const fresh = await renew(s, rotated);
    expect((await request(s, fresh, '/api/v1/session')).status).toBe(200);
    const late = await enroll(s, await pairDevice(s, 'Late'));
    await s.client.backups.restore(backup.id);
    await s.close();

    const after = await restarted(options);
    expect(after.relay.status().state).toBe('listening');
    expect((await request(after, kept, '/api/v1/session')).status).toBe(200);
    for (const p of [revoked, rotated, fresh, late]) expect(await refused(after, p)).toBe(true);
  });

  it('restoring a backup does not turn remote access on again', async () => {
    const home = makeTempHome();
    dirs.push(home);
    const options = { home, relay: { secrets: new MemoryPublishSecretStore(), port: 0 } };
    const s = await startTestServer(options);
    await enableRelay(s);
    const backup = await s.client.backups.create();
    await s.client.relay.update({ enabled: false });
    await s.client.backups.restore(backup.id);
    await s.close();
    const after = await start(options);
    expect(after.relay.status()).toMatchObject({ enabled: false, state: 'off' });
  });
});

describe('PROXY header', () => {
  it('reads IPv4 and IPv6 and waits for the rest', () => {
    const v4 = proxyHeader('198.51.100.9');
    expect(parseProxyHeader(v4)).toEqual({ kind: 'ok', address: '198.51.100.9', length: 28 });
    for (let n = 0; n < v4.length; n += 1) {
      expect(parseProxyHeader(v4.subarray(0, n)).kind).toBe('incomplete');
    }
    const v6 = Buffer.concat([v4.subarray(0, 13), Buffer.from([0x21, 0, 36]), Buffer.alloc(36)]);
    v6.writeUInt16BE(0x2001, 16);
    v6.writeUInt16BE(0xdb8, 18);
    v6[31] = 1;
    expect(parseProxyHeader(v6)).toEqual({
      kind: 'ok',
      address: '2001:db8:0:0:0:0:0:1',
      length: 52,
    });
  });

  it.each([
    ['a length too short for the address', (b: Buffer) => b.writeUInt16BE(4, 14)],
    ['an endless header', (b: Buffer) => b.writeUInt16BE(60_000, 14)],
    ['UDP', (b: Buffer) => b.writeUInt8(0x12, 13)],
    ['an unknown version', (b: Buffer) => b.writeUInt8(0x31, 12)],
    ['a broken signature', (b: Buffer) => b.writeUInt8(0, 3)],
  ])('refuses %s', (_name, change) => {
    const header = proxyHeader();
    change(header);
    expect(parseProxyHeader(header).kind).toBe('invalid');
  });
});

describe('migration 0037 rollback', () => {
  it('drops the certificates, switches the relay off, keeps devices and re-applies', () => {
    const dir = makeTempHome();
    dirs.push(dir);
    const upTo = migrations.filter((m) => m.id <= '0037');
    const db = openDatabase(path.join(dir, 'db.sqlite'), upTo);
    try {
      db.exec(`
        INSERT INTO paired_devices (id, name, platform, prefix, token_hash, created_at)
          VALUES ('d', 'Phone', 'ios', 'chd_', 'h', 't');
        INSERT INTO device_certificates
          (id, device_id, serial, fingerprint, public_key, created_at, expires_at)
          VALUES ('c', 'd', 's', 'f', 'k', 't', 't');
        INSERT INTO app_settings (key, value, updated_at)
          VALUES ('relay', '{"enabled":true}', 't'), ('other', '1', 't');
      `);
      db.exec(DEVICE_CERTIFICATES_ROLLBACK_SQL);
      expect(db.prepare('SELECT id FROM paired_devices').all()).toEqual([{ id: 'd' }]);
      expect(db.prepare('SELECT key FROM app_settings').all()).toEqual([{ key: 'other' }]);
      expect(
        db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'device_certificates%'").all(),
      ).toEqual([]);
      expect(runMigrations(db, upTo)).toEqual(['0037']);
    } finally {
      db.close();
    }
  });
});
