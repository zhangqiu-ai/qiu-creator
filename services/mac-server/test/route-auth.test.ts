import fs from 'node:fs';
import http from 'node:http';
import { createClient } from '@qiu-creator/api-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PUBLIC_ROUTES } from '../src/auth/public-routes.js';
import { requiredAccess } from '../src/auth/scopes.js';
import { MemorySecretStore } from '../src/ai/secret-store.js';
import { buildServer, deviceAllowed } from '../src/index.js';
import { fixedPower } from '../src/power/power-source.js';
import { noWakeLocks } from '../src/power/sleep-guard.js';
import { MemoryPublishSecretStore } from '../src/publishing/secrets.js';
import { makeTempHome, TEST_TOKEN, type TestServer } from './helpers.js';
import { enableRelay, enroll, GATEWAY_PREFIX, pairDevice, request } from './support/relay.js';

let s: TestServer;
/** Routes whose handlers were about to run. */
const reached = new Set<string>();
const home = makeTempHome();

beforeAll(async () => {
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
      limits: {
        tokenFailures: 10_000,
        requestsPerMinute: 10_000,
        connectionsPerMinutePerIp: 10_000,
      },
    },
    config: { home, token: TEST_TOKEN },
  });
  // Outside /api on purpose: a new route is closed wherever it is.
  server.app.get('/added-later', () => ({ open: true }));
  server.app.addHook('preHandler', async (req) => {
    // The 404 answer is not a route.
    if (req.routeOptions.url !== undefined) reached.add(`${req.method} ${req.routeOptions.url}`);
    return Promise.resolve();
  });
  const baseUrl = await server.app.listen({ host: '127.0.0.1', port: 0 });
  s = {
    ...server,
    home,
    baseUrl,
    close: () => server.app.close(),
    client: createClient({ baseUrl, token: TEST_TOKEN }),
  };
});
afterAll(async () => {
  await s.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const agent = new http.Agent({ keepAlive: true, maxSockets: 8 });
afterAll(() => {
  agent.destroy();
});

/** The path goes out exactly as written; `fetch` would tidy it up. */
function status(method: string, path: string, token?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const headers = token === undefined ? {} : { authorization: `Bearer ${token}` };
    http
      .request(s.baseUrl, { agent, method, path, headers }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      })
      .once('error', (err) => {
        reject(new Error(`${method} ${path}`, { cause: err }));
      })
      .end();
  });
}

const hex = (char: string): string => `%${char.charCodeAt(0).toString(16)}`;

/** Other spellings the router resolves to the same route. */
function spellings(path: string): string[] {
  const all = path.replace(/[a-z]/g, hex);
  return [
    path,
    path.replace(/[a-z]/, hex),
    path.replace(/[a-z](?=[^a-z]*$)/, hex),
    all,
    all.replace(/%[0-9a-f]{2}/g, (code) => code.toUpperCase()),
    `${path.replace(/[a-z]/, hex)}?x=/health`,
  ];
}

/** Spellings it may or may not know. */
function slashes(path: string): string[] {
  return [
    path.replace(/(?!^)\//g, '%2f'),
    path.replace(/(?!^)\//, '%2F'),
    path.replaceAll('/', '//'),
    `/${path}`,
    `${path}/`,
    path.replace(/(?!^)\//g, '\\'),
    `/health/..${path}`,
    `/.${path}`,
  ];
}

interface Target {
  key: string;
  method: string;
  route: string;
  path: string;
}

function targets(): Target[] {
  // Node closes a CONNECT request itself; it never gets to a route.
  return s.routes
    .filter(({ method }) => method !== 'CONNECT')
    .map(({ method, url }) => ({
      key: `${method} ${url}`,
      method,
      route: url,
      path: url.replace(/:\w+/g, '1').replace(/\*/g, 'x'),
    }));
}
const isPublic = (t: Target): boolean => PUBLIC_ROUTES.has(t.key.replace(/^HEAD /, 'GET '));

describe('without a token', () => {
  it('only these routes answer', () => {
    expect([...PUBLIC_ROUTES].sort()).toEqual(
      [
        'GET /docs',
        'GET /docs/',
        'GET /docs/json',
        'GET /docs/static/*',
        'GET /docs/static/index.html',
        'GET /docs/static/swagger-initializer.js',
        'GET /docs/yaml',
        'GET /health',
        'GET /media/v1/assets/:id/:variant',
        'GET /media/v1/image-candidates/:jobId/:index',
        'GET /media/v1/works/:id/files/*',
        'GET /media/v1/works/:id/thumbnail',
        'POST /api/v1/devices/pair',
      ].sort(),
    );
    const registered = new Set(targets().map((t) => t.key.replace(/^HEAD /, 'GET ')));
    expect([...PUBLIC_ROUTES].filter((key) => !registered.has(key))).toEqual([]);
  });

  it('every other route refuses, however its path is spelled', async () => {
    const closed = targets().filter((t) => !isPublic(t));
    expect(closed.map((t) => t.key)).toContain('GET /added-later');
    expect(closed.length).toBeGreaterThan(200);
    reached.clear();
    const wrong: string[] = [];
    for (const t of closed) {
      for (const path of spellings(t.path)) {
        const got = await status(t.method, path);
        if (got !== 401) wrong.push(`${t.method} ${path}: ${String(got)}`);
      }
      for (const path of slashes(t.path)) {
        const got = await status(t.method, path);
        if (![400, 401, 404].includes(got)) wrong.push(`${t.method} ${path}: ${String(got)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect([...reached]).toEqual([]);
  }, 60_000);

  it('public routes and unknown paths answer as before', async () => {
    expect(await status('GET', '/health')).toBe(200);
    expect(await status('HEAD', '/health')).toBe(200);
    expect(await status('GET', '/docs/json')).toBe(200);
    expect(await status('GET', '/docs/')).toBe(200);
    // No signature in the link.
    expect(await status('GET', '/media/v1/assets/1/stream')).toBe(400);
    expect(await status('POST', '/api/v1/devices/pair')).toBe(400);
    expect(await status('GET', '/api/v1/devices/pair')).toBe(401);
    expect(await status('GET', '/api/v1/no-such-route')).toBe(401);
    expect(await status('GET', '/api/v1/no-such-route', TEST_TOKEN)).toBe(404);
    expect(await status('GET', '/no-such-route')).toBe(404);
  });
});

describe('with a limited token', () => {
  it('a device and a read-only agent gain nothing from another spelling', async () => {
    const device = await pairDevice(s);
    const readOnly = await s.client.tokens.create({ name: 'reader', scopes: ['read'] });
    const readable = new Set(['read', 'any', 'read_or_own_import']);
    const cases = [
      {
        token: device.token,
        refused: (t: Target) => !deviceAllowed(t.method, t.route),
      },
      {
        token: readOnly.secret,
        refused: (t: Target) => !readable.has(requiredAccess(t.method, t.route)),
      },
    ];
    const wrong: string[] = [];
    for (const { token, refused } of cases) {
      const closed = targets().filter((t) => !isPublic(t) && refused(t));
      expect(closed.length).toBeGreaterThan(30);
      reached.clear();
      for (const t of closed) {
        for (const path of spellings(t.path)) {
          const got = await status(t.method, path, token);
          if (got !== 403) wrong.push(`${t.method} ${path}: ${String(got)}`);
        }
      }
      expect([...reached]).toEqual([]);
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it('an agent limited to a project does not see works outside it', async () => {
    const project = await s.client.projects.create({ name: 'mine' });
    const work = await s.client.works.create({ title: 'other', markdown: 'text' });
    const { secret } = await s.client.tokens.create({
      name: 'limited',
      scopes: ['read', 'write'],
      project_ids: [project.id],
    });
    for (const path of spellings(`/api/v1/works/${work.id}`)) {
      expect([path, await status('GET', path, TEST_TOKEN)]).toEqual([path, 200]);
      expect([path, await status('GET', path, secret)]).toEqual([path, 404]);
      expect([path, await status('GET', `${path.split('?')[0] ?? ''}/revisions`, secret)]).toEqual([
        path,
        404,
      ]);
    }
  });
});

it('through the relay the token must fit the certificate, however the path is spelled', async () => {
  await enableRelay(s);
  const phone = await enroll(s, await pairDevice(s, 'One'));
  const other = await enroll(s, await pairDevice(s, 'Two'));
  const work = await s.client.works.create({ title: 'private', markdown: 'text' });
  reached.clear();
  for (const path of spellings(`/api/v1/works/${work.id}`)) {
    for (const token of [other.token, TEST_TOKEN, null]) {
      const res = await request(s, phone, path, { token });
      expect([path, res.status]).toEqual([path, 401]);
    }
  }
  // Without the gateway's prefix, or with one spelled otherwise, there is no route at all.
  for (const path of spellings(`/api/v1/works/${work.id}`)) {
    for (const prefix of ['', GATEWAY_PREFIX.replace('_g', '%5fg'), GATEWAY_PREFIX.repeat(2)]) {
      for (const token of [phone.token, other.token, TEST_TOKEN, null]) {
        const res = await request(s, phone, path, { token, prefix });
        expect([prefix, path, res.status]).toEqual([prefix, path, 404]);
      }
    }
  }
  expect([...reached]).toEqual([]);
  for (const path of spellings(`/api/v1/works/${work.id}`)) {
    expect([path, (await request(s, phone, path)).status]).toEqual([path, 200]);
  }
});
