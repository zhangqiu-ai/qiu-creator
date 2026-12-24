import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { gunzipSync } from 'node:zlib';
import { createClient } from '@qiu-creator/api-client';
import { AI_NOTICE_VERSION } from '@qiu-creator/contracts';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer, deviceAllowed } from '../src/index.js';
import { MemorySecretStore } from '../src/ai/secret-store.js';
import { fixedPower } from '../src/power/power-source.js';
import { noWakeLocks } from '../src/power/sleep-guard.js';
import { MemoryPublishSecretStore } from '../src/publishing/secrets.js';
import { RELAY_ROUTES } from '../src/relay/allowlist.js';
import type { RelayLimits } from '../src/relay/limits.js';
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
  GATEWAY_CODE,
  GATEWAY_PREFIX,
  open,
  pairDevice,
  proxyHeader,
  refused,
  relayPort,
  request,
  until,
  type Phone,
} from './support/relay.js';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const run of cleanups.splice(0).reverse()) await run();
});

async function startWithPhone(
  limits: Partial<RelayLimits> = {},
  options: StartOptions = {},
): Promise<{ s: TestServer; phone: Phone }> {
  const s = await startTestServer({
    ...options,
    relay: { secrets: new MemoryPublishSecretStore(), port: 0, limits, ...options.relay },
  });
  cleanups.push(s.close);
  await enableRelay(s);
  return { s, phone: await enroll(s, await pairDevice(s)) };
}

/** Like `startTestServer`, with a chance to add to the app before it listens. */
async function startWith(prepare: (app: FastifyInstance) => void): Promise<TestServer> {
  const home = makeTempHome();
  const server = await buildServer({
    ffprobe: null,
    ffmpeg: null,
    backups: { schedule: false },
    sleep: { provider: noWakeLocks },
    ai: { secrets: new MemorySecretStore(), start: false },
    publishing: { secrets: new MemoryPublishSecretStore(), start: false },
    assetSearch: { ocr: null, start: false },
    semantic: { factory: null, power: fixedPower('unknown'), start: false },
    relay: {
      secrets: new MemoryPublishSecretStore(),
      port: 0,
      tunnel: null,
      limits: { requestsPerMinute: 10_000, connectionsPerMinutePerIp: 10_000 },
    },
    config: { home, token: TEST_TOKEN },
  });
  prepare(server.app);
  const baseUrl = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const close = async () => {
    await server.app.close();
    fs.rmSync(home, { recursive: true, force: true });
  };
  cleanups.push(close);
  return {
    ...server,
    home,
    baseUrl,
    close,
    client: createClient({ baseUrl, token: TEST_TOKEN }),
  };
}

describe('route allowlist', () => {
  // The whole list again on purpose: opening a route must show up in review twice.
  it('is exactly this', () => {
    expect([...RELAY_ROUTES].sort()).toEqual(
      [
        'DELETE /api/v1/assets/:id',
        'DELETE /api/v1/bot/schedules/:id',
        'DELETE /api/v1/bot/tasks/:id/reply',
        'DELETE /api/v1/bot/tasks/:id/text',
        'DELETE /api/v1/works/:id',
        'DELETE /api/v1/works/:id/ai/images/:jobId/candidates/:index',
        'GET /api/v1/ai/jobs/:id',
        'GET /api/v1/ai/models',
        'GET /api/v1/ai/preferences',
        'GET /api/v1/ai/providers',
        'GET /api/v1/ai/usage',
        'GET /api/v1/assets',
        'GET /api/v1/assets/:id',
        'GET /api/v1/bot/brief',
        'GET /api/v1/bot/schedules',
        'GET /api/v1/bot/tasks',
        'GET /api/v1/bot/tasks/:id',
        'GET /api/v1/changes',
        'GET /api/v1/events',
        'GET /api/v1/jobs/:id',
        'GET /api/v1/memory',
        'GET /api/v1/projects',
        'GET /api/v1/publications/:id',
        // Only the initiating device's controls. Claim and report stay local.
        'POST /api/v1/publishing/browser-drafts',
        'GET /api/v1/publishing/browser-drafts/latest',
        'POST /api/v1/publishing/browser-drafts/:id/cancel',
        'GET /api/v1/publishing/accounts',
        'GET /api/v1/reminders',
        'GET /api/v1/session',
        'GET /api/v1/settings/text-script',
        'GET /api/v1/settings/wechat-layout-theme',
        'GET /api/v1/works',
        'GET /api/v1/works/:id',
        'GET /api/v1/works/:id/assets',
        'GET /api/v1/works/:id/conversation',
        'GET /api/v1/works/:id/generated-images',
        'GET /api/v1/works/:id/media',
        'GET /api/v1/works/:id/projects',
        'GET /api/v1/works/:id/publications',
        'GET /api/v1/works/:id/revisions',
        'GET /api/v1/works/:id/revisions/:rid',
        'GET /api/v1/works/:id/variants',
        'GET /api/v1/works/:id/variants/:platform',
        'GET /api/v1/works/:id/variants/:platform/checklist',
        'GET /api/v1/works/facets',
        'GET /health',
        'GET /media/v1/assets/:id/:variant',
        'GET /media/v1/image-candidates/:jobId/:index',
        'GET /media/v1/works/:id/files/*',
        'GET /media/v1/works/:id/thumbnail',
        'HEAD /api/v1/assets/uploads/tus/*',
        'PATCH /api/v1/ai/preferences',
        'PATCH /api/v1/assets/uploads/tus/*',
        'PATCH /api/v1/bot/brief',
        'PATCH /api/v1/bot/schedules/:id',
        'PATCH /api/v1/works/:id',
        'PATCH /api/v1/works/:id/variants/:platform',
        'POST /api/v1/ai/jobs/:id/cancel',
        'POST /api/v1/ai/providers/:provider/consent',
        'POST /api/v1/assets/:id/ai/video-understanding',
        'POST /api/v1/assets/uploads',
        'POST /api/v1/assets/uploads/tus',
        'POST /api/v1/bot/schedules/:id/restore',
        'POST /api/v1/bot/schedules/:id/run',
        'POST /api/v1/bot/tasks',
        'POST /api/v1/bot/tasks/:id/cancel',
        'POST /api/v1/bot/tasks/:id/messages',
        'POST /api/v1/bot/tasks/:id/resolve',
        'POST /api/v1/bot/tasks/:id/retry',
        'POST /api/v1/bot/tasks/:id/undo',
        'POST /api/v1/imports/urls',
        'POST /api/v1/media/signed-urls',
        'POST /api/v1/memory',
        'POST /api/v1/publications/:id/cancel',
        'POST /api/v1/publications/:id/resolve',
        'POST /api/v1/reminders',
        'POST /api/v1/works',
        'POST /api/v1/works/:id/ai/extract',
        'POST /api/v1/works/:id/ai/extract/estimate',
        'POST /api/v1/works/:id/ai/rewrite',
        'POST /api/v1/works/:id/ai/rewrite/estimate',
        'POST /api/v1/works/:id/ai/jobs/:jobId/accept',
        'GET /api/v1/works/:id/ai/cover-frames',
        'POST /api/v1/assets/:id/ai/video-understanding/estimate',
        'POST /api/v1/ai/jobs/:id/retry',
        'POST /api/v1/works/:id/ai/images',
        'POST /api/v1/works/:id/ai/images/:jobId/keep',
        'POST /api/v1/works/:id/assets',
        'POST /api/v1/works/:id/conversation/messages',
        'POST /api/v1/works/:id/media/attach',
        'POST /api/v1/works/:id/publications',
        'POST /api/v1/works/:id/revisions/:rid/restore',
        'POST /api/v1/works/:id/variants/undo',
        'POST /api/v1/works/batch/projects',
      ].sort(),
    );
  });

  it('every registered route outside it answers like an unknown one and never runs', async () => {
    const reached = new Set<string>();
    const s = await startWith((app) => {
      app.get('/api/v1/added-later', () => ({ secret: true }));
      app.addHook('preHandler', async (req) => {
        reached.add(`${req.method} ${req.routeOptions.url ?? ''}`);
        return Promise.resolve();
      });
    });
    await enableRelay(s);
    const phone = await enroll(s, await pairDevice(s));
    expect(s.routes).toContainEqual({ method: 'GET', url: '/api/v1/added-later' });

    const unknown = await request(s, phone, '/api/v1/no-such-route');
    expect(unknown.status).toBe(404);
    const registered = new Set(s.routes.map((r) => `${r.method} ${r.url}`));
    const closed = [...registered].filter((key) => {
      const asGet = key.replace(/^HEAD /, 'GET ');
      return !RELAY_ROUTES.has(key) && !RELAY_ROUTES.has(asGet);
    });
    expect(closed).toContain('GET /api/v1/added-later');
    expect(closed).toContain('POST /api/v1/devices/pair');
    expect(closed).toContain('DELETE /api/v1/ai/providers/:provider/consent');
    expect(closed).toContain('PUT /api/v1/ai/providers/:provider/key');
    expect(closed).toContain('DELETE /api/v1/ai/providers/:provider/key');
    expect(closed).toContain('PATCH /api/v1/ai/providers/:provider');
    expect(closed).toContain('POST /api/v1/devices/self/certificates/renew');
    expect(closed.length).toBeGreaterThan(130);
    reached.clear();
    // `methods` Node's HTTP client cannot send as ordinary requests.
    for (const key of closed.filter((k) => !k.startsWith('CONNECT '))) {
      const [method = '', pattern = ''] = key.split(' ');
      const url = pattern.replace(/:\w+/g, '1').replace(/\*/g, 'x');
      const res = await request(s, phone, url, { method });
      expect([key, res.status]).toEqual([key, 404]);
      if (method !== 'HEAD') {
        expect([key, res.body.toString()]).toEqual([key, unknown.body.toString()]);
      }
    }
    expect([...reached]).toEqual([]);
    expect((await request(s, phone, '/api/v1/session')).status).toBe(200);
    expect([...reached]).toEqual(['GET /api/v1/session']);

    // And every entry is a real route that a paired device may call.
    for (const key of RELAY_ROUTES) {
      const [method = '', url = ''] = key.split(' ');
      expect([key, registered.has(key)]).toEqual([key, true]);
      expect([key, !url.startsWith('/api/') || deviceAllowed(method, url)]).toEqual([key, true]);
    }
  });

  it('a method override cannot reach another method', async () => {
    const { s, phone } = await startWithPhone();
    const created = await request(s, phone, '/api/v1/assets/uploads/tus', {
      method: 'POST',
      headers: { 'tus-resumable': '1.0.0', 'upload-length': '4' },
    });
    expect(created.status).toBe(201);
    const url = created.headers.location ?? '';
    const res = await request(s, phone, url, {
      method: 'PATCH',
      body: '',
      headers: { 'tus-resumable': '1.0.0', 'x-http-method-override': 'DELETE' },
    });
    expect(res.status).toBe(404);
    const head = await request(s, phone, url, {
      method: 'HEAD',
      headers: { 'tus-resumable': '1.0.0' },
    });
    expect([head.status, head.headers['upload-offset']]).toEqual([200, '0']);
  });
});

describe('agreeing to an AI provider away from home', () => {
  it('takes the current notice only, says which phone, and opens nothing else of the provider', async () => {
    const { s, phone } = await startWithPhone();
    const call = async (method: string, path: string, body?: object) => {
      const res = await request(s, phone, `/api/v1/ai/providers/openai${path}`, {
        method,
        ...(body === undefined
          ? {}
          : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
      return res.status;
    };
    const status = async () =>
      (await s.client.ai.providers()).items.find((p) => p.provider === 'openai');
    expect(await call('POST', '/consent', { notice_version: AI_NOTICE_VERSION + 1 })).toBe(409);
    expect((await status())?.consent).toBeNull();
    expect(await call('POST', '/consent', { notice_version: AI_NOTICE_VERSION })).toBe(200);
    expect((await status())?.consent?.device?.name).not.toBeUndefined();

    expect(await call('DELETE', '/consent')).toBe(404);
    expect(await call('PUT', '/key', { api_key: 'fake-openai-0123456789abcdef' })).toBe(404);
    expect(await call('DELETE', '/key')).toBe(404);
    expect(await call('PATCH', '', { text_model: 'gpt-5.5' })).toBe(404);
    expect(await status()).toMatchObject({
      key_configured: false,
      consent: { version: AI_NOTICE_VERSION },
    });
  });
});

describe('what the phone uses', () => {
  it('JSON, writes with conflicts, resumable uploads, ranges and live events', async () => {
    const { s, phone } = await startWithPhone();
    const json = { 'content-type': 'application/json' };
    const created = await request(s, phone, '/api/v1/works', {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ title: '外出', markdown: '# 外出\n' }),
    });
    expect(created.status).toBe(201);
    const work = JSON.parse(created.body.toString()) as { id: string };

    const events = await open(s, phone, '/api/v1/events');
    let text = '';
    events.on('data', (chunk: Buffer) => (text += chunk.toString()));
    events.on('error', () => undefined);
    await until(() => text.includes('connected'));
    const stale = await request(s, phone, `/api/v1/works/${work.id}`, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({ title: 'x', base_revision: randomUUID() }),
    });
    expect(stale.status).toBe(409);
    await s.client.works.create({ title: 'two', markdown: '' });
    await until(() => text.includes('work.created'));
    events.destroy();

    const data = Buffer.alloc(300_000, '# a\n');
    const tus = { 'tus-resumable': '1.0.0' };
    const upload = await request(s, phone, '/api/v1/assets/uploads/tus', {
      method: 'POST',
      headers: {
        ...tus,
        'upload-length': String(data.length),
        'upload-metadata': `filename ${Buffer.from('a.md').toString('base64')}`,
      },
    });
    const url = upload.headers.location ?? '';
    const half = data.length / 2;
    for (const [offset, status] of [
      [0, 204],
      [half, 200],
    ] as const) {
      const res = await request(s, phone, url, {
        method: 'PATCH',
        headers: {
          ...tus,
          'upload-offset': String(offset),
          'content-type': 'application/offset+octet-stream',
        },
        body: data.subarray(offset, offset + half),
      });
      expect(res.status).toBe(status);
    }
    const asset = (await s.client.assets.list({})).items[0];
    expect(asset?.bytes).toBe(data.length);
    const signed = await request(s, phone, '/api/v1/media/signed-urls', {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ asset_ids: [asset?.id], variant: 'stream' }),
    });
    const { items } = JSON.parse(signed.body.toString()) as { items: { url: string }[] };
    const part = await request(s, phone, items[0]?.url ?? '', {
      token: null,
      headers: { range: 'bytes=4-11' },
    });
    expect([part.status, part.body.toString()]).toEqual([206, '# a\n# a\n']);
  });

  it('several requests share one connection', async () => {
    const { s, phone } = await startWithPhone();
    const socket = await connect(s, phone);
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    agent.createConnection = () => socket;
    const get = (url: string): Promise<number> =>
      new Promise((resolve, reject) => {
        http
          .get(
            {
              agent,
              path: `${GATEWAY_PREFIX}${url}`,
              headers: { authorization: `Bearer ${phone.token}` },
            },
            (res) => {
              res.resume();
              res.once('end', () => {
                resolve(res.statusCode ?? 0);
              });
            },
          )
          .once('error', reject);
      });
    expect(await get('/api/v1/session')).toBe(200);
    expect(await get('/api/v1/tokens')).toBe(404);
    expect(await get('/api/v1/works')).toBe(200);
    expect(s.relay.status().connections).toBe(1);
    agent.destroy();
  });

  it('compresses larger JSON for clients that ask, on the relay only', async () => {
    const { s, phone } = await startWithPhone();
    const work = await s.client.works.create({ title: 't', markdown: '中文內容。\n'.repeat(500) });
    const url = `/api/v1/works/${work.id}`;
    const gzip = { 'accept-encoding': 'gzip, deflate' };
    const plain = await request(s, phone, url);
    const packed = await request(s, phone, url, { headers: gzip });
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(packed.headers['content-encoding']).toBe('gzip');
    expect(packed.headers['content-length']).toBe(String(packed.body.length));
    expect(packed.body.length).toBeLessThan(plain.body.length / 5);
    expect(gunzipSync(packed.body).equals(plain.body)).toBe(true);
    expect(packed.headers.etag).toBe(plain.headers.etag);

    for (const headers of [{ 'accept-encoding': 'gzip;q=0' }, { 'accept-encoding': 'br' }]) {
      const res = await request(s, phone, url, { headers });
      expect(res.headers['content-encoding']).toBeUndefined();
    }
    const small = await request(s, phone, '/health', { headers: gzip });
    expect(small.headers['content-encoding']).toBeUndefined();
    const lan = await new Promise<http.IncomingMessage>((resolve) => {
      http.get(
        `${s.baseUrl}${url}`,
        { headers: { ...gzip, authorization: `Bearer ${TEST_TOKEN}` } },
        resolve,
      );
    });
    lan.resume();
    expect(lan.headers['content-encoding']).toBeUndefined();

    const started = Date.now();
    const events = await open(s, phone, '/api/v1/events', { headers: gzip });
    events.on('error', () => undefined);
    const first = await new Promise<Buffer>((resolve) => events.once('data', resolve));
    expect(events.headers['content-encoding']).toBeUndefined();
    expect(first.toString()).toContain('connected');
    expect(Date.now() - started).toBeLessThan(1_000);
    events.destroy();
  });
});

describe('limits', () => {
  it('connections per address and minute; other addresses are not affected', async () => {
    const { s, phone } = await startWithPhone({ connectionsPerMinutePerIp: 3 });
    for (let i = 0; i < 3; i += 1) expect(await refused(s, phone)).toBe(false);
    expect(await refused(s, phone)).toBe(true);
    expect(await refused(s, phone, { address: '203.0.113.8' })).toBe(false);
  });

  it('simultaneous connections per address, in total, and without a certificate', async () => {
    const { s, phone } = await startWithPhone({
      connectionsPerIp: 2,
      connections: 4,
      unverifiedConnections: 2,
      proxyHeaderMs: 60_000,
    });
    const held = [await connect(s, phone), await connect(s, phone)];
    await until(() => s.relay.status().connections === 2);
    expect(await refused(s, phone)).toBe(true);
    const other = { address: '198.51.100.1' };
    expect(await refused(s, phone, other)).toBe(false);
    // Two strangers who say nothing take the places for unverified connections.
    const silent = [0, 1].map(() => net.connect(relayPort(s), '127.0.0.1'));
    for (const socket of silent) {
      await new Promise((resolve) => socket.once('connect', resolve));
    }
    expect(await refused(s, phone, other)).toBe(true);
    for (const socket of silent) socket.destroy();
    for (const socket of held) socket.destroy();
    await until(() => s.relay.status().connections === 0);
    expect(await refused(s, phone)).toBe(false);
  });

  it('slow PROXY headers, handshakes and HTTP headers are cut', async () => {
    const { s, phone } = await startWithPhone({
      proxyHeaderMs: 100,
      handshakeMs: 150,
      headersMs: 200,
    });
    const closes = (socket: net.Socket): Promise<number> => {
      const from = Date.now();
      socket.on('error', () => undefined);
      socket.resume();
      return new Promise((resolve) => {
        socket.once('close', () => {
          resolve(Date.now() - from);
        });
      });
    };
    expect(await closes(net.connect(relayPort(s), '127.0.0.1'))).toBeLessThan(2_000);
    const noTls = net.connect(relayPort(s), '127.0.0.1');
    noTls.write(proxyHeader());
    expect(await closes(noTls)).toBeLessThan(2_000);
    const slow = await connect(s, phone);
    const drip = setInterval(() => slow.writable && slow.write('x'), 20);
    slow.write('GET /health HTTP/1.1\r\nx-a: ');
    expect(await closes(slow)).toBeLessThan(2_000);
    clearInterval(drip);
    const big = await connect(s, phone);
    big.write(`GET /health HTTP/1.1\r\nx-a: ${'a'.repeat(20_000)}\r\n\r\n`);
    await closes(big);
  });

  it('a silent upload is cut, a long answer is not', async () => {
    const { s, phone } = await startWithPhone({ idleMs: 200 });
    const socket = await connect(s, phone);
    socket.on('error', () => undefined);
    const ended = new Promise((resolve) => socket.once('close', resolve));
    socket.write(
      `POST ${GATEWAY_PREFIX}/api/v1/works HTTP/1.1\r\nhost: x\r\nauthorization: Bearer ${phone.token}\r\n` +
        'content-type: application/json\r\ncontent-length: 100\r\n\r\n{',
    );
    socket.resume();
    await ended;

    const events = await open(s, phone, '/api/v1/events');
    let closed = false;
    events.on('error', () => undefined);
    events.once('close', () => (closed = true));
    events.resume();
    await new Promise((r) => setTimeout(r, 700));
    expect(closed).toBe(false);
    events.destroy();
  });

  it('repeated TLS failures ban the address, not connections already open', async () => {
    const { s, phone } = await startWithPhone({ tlsFailures: 3 });
    const events = await open(s, phone, '/api/v1/events');
    let closed = false;
    events.on('error', () => undefined);
    events.once('close', () => (closed = true));
    events.resume();
    for (let i = 0; i < 3; i += 1) expect(await refused(s, { ca: phone.ca })).toBe(true);
    await until(() => s.relay.status().alerts.length > 0);
    expect(await refused(s, phone)).toBe(true);
    expect(await refused(s, phone, { address: '198.51.100.1' })).toBe(false);
    expect(closed).toBe(false);
    expect(s.relay.status().alerts).toMatchObject([{ kind: 'tls_failures', device_id: null }]);
    events.destroy();
  });

  it('repeated wrong tokens lock the certificate and tell the owner', async () => {
    let now = Date.now();
    const { s, phone } = await startWithPhone(
      {},
      {
        relay: {
          secrets: new MemoryPublishSecretStore(),
          port: 0,
          now: () => now,
          limits: { tokenFailures: 3 },
        },
      },
    );
    const other = await enroll(s, await pairDevice(s, 'Other'));
    for (let i = 0; i < 3; i += 1) {
      expect((await request(s, phone, '/api/v1/works', { token: 'wrong' })).status).toBe(401);
    }
    const locked = await request(s, phone, '/api/v1/works');
    expect([locked.status, locked.headers['retry-after']]).toEqual([429, '900']);
    expect((await request(s, other, '/api/v1/works')).status).toBe(200);
    expect((await s.client.relay.status()).alerts).toMatchObject([
      { kind: 'device_locked', device_id: phone.deviceId },
    ]);
    now += 15 * 60_000 + 1;
    expect((await request(s, phone, '/api/v1/works')).status).toBe(200);
  });

  it('requests per device, event streams and upload size', async () => {
    const { s, phone } = await startWithPhone({
      requestsPerMinute: 4,
      eventStreamsPerDevice: 1,
      uploadBytes: 1_000,
    });
    const events = await open(s, phone, '/api/v1/events');
    events.on('error', () => undefined);
    events.resume();
    expect((await request(s, phone, '/api/v1/events')).status).toBe(429);
    events.destroy();
    const upload = {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
    };
    const url = '/api/v1/assets/uploads?filename=a.md';
    expect((await request(s, phone, url, { ...upload, body: 'a'.repeat(1_001) })).status).toBe(413);
    expect((await request(s, phone, url, { ...upload, body: 'a'.repeat(1_000) })).status).toBe(201);
    expect((await request(s, phone, '/api/v1/session')).status).toBe(200);
    expect((await request(s, phone, '/api/v1/session')).status).toBe(200);
    const over = await request(s, phone, '/api/v1/session');
    expect(over.status).toBe(429);
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
  });
});

it('logs one line per request without tokens, queries, codes or file names', async () => {
  const lines: string[] = [];
  const home = makeTempHome();
  cleanups.push(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });
  const { s, phone } = await startWithPhone(
    {},
    { home, logger: true, logStream: { write: (line: string) => lines.push(line) } },
  );
  const { code, link } = await s.client.relay.createCode();
  const work = await s.client.works.create({ title: 't', markdown: 'm' });
  const asset = await s.client.assets.upload({
    data: new TextEncoder().encode('# hi\n'),
    filename: 'a.md',
  });
  const device = createClient({ baseUrl: s.baseUrl, token: phone.token });
  const signed = await device.media.signedAssetUrls({
    asset_ids: [asset.asset.id],
    variant: 'stream',
  });
  const url = signed.items[0]?.url ?? '';
  lines.length = 0;
  await request(s, phone, `/api/v1/works/${work.id}?secret-query=1`);
  await request(s, phone, url, { token: null });
  await request(s, phone, '/api/v1/works', { token: 'chd_wrong-token' });
  await request(s, phone, `/media/v1/works/${work.id}/files/private-name.png?p=x&sig=leaked`, {
    token: null,
  });
  await request(s, phone, '/unknown/private-path');
  await until(() => lines.length >= 5);

  const text = lines.join('');
  for (const secret of [
    phone.token,
    'chd_wrong-token',
    'secret-query',
    'private-name',
    'private-path',
    'leaked',
    new URL(url, s.baseUrl).searchParams.get('sig') ?? 'missing',
    code,
    link,
    GATEWAY_CODE,
    work.id,
    'PRIVATE KEY',
  ]) {
    expect(text).not.toContain(secret);
  }
  expect(lines).toHaveLength(5);
  expect(JSON.parse(lines[0] ?? '')).toMatchObject({
    msg: 'relay request',
    device: phone.deviceId,
    certificate: phone.enrollment.certificate.serial.slice(-8),
    ip: '203.0.113.7',
    method: 'GET',
    route: '/api/v1/works/:id',
    status: 200,
  });
});
