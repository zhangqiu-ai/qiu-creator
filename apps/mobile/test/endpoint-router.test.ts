import type { FetchLike } from '@qiu-creator/api-client';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_FALLBACK_URL,
  EndpointRouter,
  isLanUrl,
  isLoopbackUrl,
  migrateLegacyConnection,
  rewriteMediaOrigin,
  rewriteRequestOrigin,
} from '../src/lib/endpointRouter.ts';
import {
  loadStoredConnection,
  resetMemoryStorageForTesting,
  saveStoredConnection,
} from '../src/lib/storage.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function healthResponse(version = '1.2.3'): Response {
  return jsonResponse({
    status: 'ok',
    service: 'creatorhub-mac-server',
    version,
  });
}

void describe('URL classification, legacy migration, and media origin rewriting', async () => {
  await it('classifies RFC 1918, .local, localhost, and loopback as LAN; Tailscale and public domains as remote', () => {
    assert.equal(isLanUrl('http://192.168.1.42:7420'), true);
    assert.equal(isLanUrl('http://10.0.0.5:7420'), true);
    assert.equal(isLanUrl('http://172.16.0.1:7420'), true);
    assert.equal(isLanUrl('http://172.31.255.254:7420'), true);
    assert.equal(isLanUrl('http://my-mac.local:7420'), true);
    assert.equal(isLanUrl('http://localhost:7420'), true);
    assert.equal(isLanUrl('http://127.0.0.1:7420'), true);

    // Non-RFC-1918 / Tailscale / public URLs -> remote
    assert.equal(isLanUrl('http://172.15.0.1:7420'), false);
    assert.equal(isLanUrl('http://172.32.0.1:7420'), false);
    assert.equal(isLanUrl('http://100.64.0.1:7420'), false);
    assert.equal(isLanUrl('http://100.100.55.12:7420'), false);
    assert.equal(isLanUrl('https://my-mac.tail1234.ts.net'), false);
    assert.equal(isLanUrl('https://creator.example.com'), false);
    assert.equal(isLanUrl(''), false);
  });

  await it('migrates legacy server_url into lanUrl or remoteUrl only when both new slots are empty', () => {
    assert.deepEqual(
      migrateLegacyConnection({
        legacyServerUrl: 'http://192.168.1.10:7420/',
        lanUrl: null,
        remoteUrl: null,
        connectionMode: null,
      }),
      {
        lanUrl: 'http://192.168.1.10:7420',
        remoteUrl: '',
        connectionMode: 'auto',
      },
    );

    assert.deepEqual(
      migrateLegacyConnection({
        legacyServerUrl: 'https://studio-mac.ts.net/',
        lanUrl: null,
        remoteUrl: null,
        connectionMode: null,
      }),
      {
        lanUrl: '',
        remoteUrl: 'https://studio-mac.ts.net',
        connectionMode: 'auto',
      },
    );

    // Existing dual config takes precedence over legacy
    assert.deepEqual(
      migrateLegacyConnection({
        legacyServerUrl: 'http://192.168.1.10:7420',
        lanUrl: 'http://192.168.1.99:7420',
        remoteUrl: 'https://studio-mac.ts.net',
        connectionMode: 'remote',
      }),
      {
        lanUrl: 'http://192.168.1.99:7420',
        remoteUrl: 'https://studio-mac.ts.net',
        connectionMode: 'remote',
      },
    );
  });

  await it('uses the server’s own signed media prefix', () => {
    const contracts = readFileSync(
      path.resolve(import.meta.dirname, '../../../packages/contracts/src/works-media.ts'),
      'utf8',
    );
    assert.match(contracts, /export const SIGNED_MEDIA_PREFIX = '\/media\/v1';/);
    assert.equal(
      rewriteMediaOrigin('/media/v1/assets/a1/thumb', 'http://h:1'),
      'http://h:1/media/v1/assets/a1/thumb',
    );
  });

  await it('rewrites the signed media the server really issues (/media/v1) and the API, not external URLs', () => {
    const LAN = 'http://192.168.1.10:7420';
    const TS = 'https://studio-mac.ts.net';
    const sig = '?exp=1790000000&sig=abc%2Bdef';
    // Relative, as the server returns it.
    assert.equal(
      rewriteMediaOrigin(`/media/v1/works/w1/files/img%20a.png${sig}`, `${LAN}/`),
      `${LAN}/media/v1/works/w1/files/img%20a.png${sig}`,
    );
    assert.equal(
      rewriteMediaOrigin(`/media/v1/assets/a1/thumb${sig}`, TS),
      `${TS}/media/v1/assets/a1/thumb${sig}`,
    );
    assert.equal(rewriteMediaOrigin(`/api/v1/works/w1${sig}`, LAN), `${LAN}/api/v1/works/w1${sig}`);
    // Absolute under the other route: LAN <-> Tailscale both ways.
    assert.equal(
      rewriteMediaOrigin(`${LAN}/media/v1/works/w1/thumbnail${sig}`, TS),
      `${TS}/media/v1/works/w1/thumbnail${sig}`,
    );
    assert.equal(
      rewriteMediaOrigin(`${TS}/media/v1/works/w1/thumbnail${sig}#t=3`, LAN),
      `${LAN}/media/v1/works/w1/thumbnail${sig}#t=3`,
    );
    assert.equal(rewriteMediaOrigin(`${LAN}/api/v1/works/w1`, TS), `${TS}/api/v1/works/w1`);
    // External URLs stay.
    for (const external of [
      'https://cdn.example.com/photo.jpg',
      'https://cdn.example.com/static/video.mp4?x=1',
      'data:image/png;base64,AAAA',
    ]) {
      assert.equal(rewriteMediaOrigin(external, LAN), external);
    }
  });

  await it('keeps one route prefix when the base URL carries a path (relay) and swaps it cleanly', () => {
    const RELAY_A = 'http://127.0.0.1:50000/_g/abc';
    const RELAY_B = 'http://127.0.0.1:50000/_g/xyz/';
    const LAN = 'http://192.168.1.10:7420';
    const path = '/media/v1/works/w1/files/a.mp4?exp=1&sig=s';
    assert.equal(rewriteMediaOrigin(path, RELAY_A), `${RELAY_A}${path}`);
    // Prefix to another prefix: the old one is not carried over.
    assert.equal(
      rewriteMediaOrigin(`${RELAY_A}${path}`, RELAY_B),
      `http://127.0.0.1:50000/_g/xyz${path}`,
    );
    // Prefix to no prefix and back.
    assert.equal(rewriteMediaOrigin(`${RELAY_A}${path}`, LAN), `${LAN}${path}`);
    assert.equal(rewriteMediaOrigin(`${LAN}${path}`, RELAY_A), `${RELAY_A}${path}`);
    // Same base again: unchanged (idempotent).
    assert.equal(rewriteMediaOrigin(`${RELAY_A}${path}`, RELAY_A), `${RELAY_A}${path}`);
    // A relative URL that already carries an old prefix.
    assert.equal(
      rewriteMediaOrigin(`/_g/abc${path}`, RELAY_B),
      `http://127.0.0.1:50000/_g/xyz${path}`,
    );
    // The API too, and external URLs stay.
    assert.equal(
      rewriteMediaOrigin(`${RELAY_A}/api/v1/works`, RELAY_B),
      'http://127.0.0.1:50000/_g/xyz/api/v1/works',
    );
    assert.equal(
      rewriteMediaOrigin('https://cdn.example.com/photo.jpg', RELAY_A),
      'https://cdn.example.com/photo.jpg',
    );
  });

  await it('rewrites request URLs onto the active base, with or without a route prefix', () => {
    const LAN = 'http://192.168.1.10:7420';
    const TS = 'https://studio-mac.ts.net';
    const RELAY_A = 'http://127.0.0.1:50000/_g/abc';
    const RELAY_B = 'http://127.0.0.1:50000/_g/xyz';
    assert.equal(rewriteRequestOrigin('/api/v1/works?limit=5', LAN), `${LAN}/api/v1/works?limit=5`);
    assert.equal(
      rewriteRequestOrigin(`${LAN}/api/v1/works?limit=5`, TS),
      `${TS}/api/v1/works?limit=5`,
    );
    assert.equal(rewriteRequestOrigin(`${TS}/api/v1/works`, LAN), `${LAN}/api/v1/works`);
    assert.equal(rewriteRequestOrigin('/api/v1/works', RELAY_A), `${RELAY_A}/api/v1/works`);
    assert.equal(
      rewriteRequestOrigin(`${RELAY_A}/api/v1/works?a=1`, RELAY_B),
      `${RELAY_B}/api/v1/works?a=1`,
    );
    assert.equal(rewriteRequestOrigin(`${RELAY_A}/api/v1/works`, LAN), `${LAN}/api/v1/works`);
    assert.equal(
      rewriteRequestOrigin(`${LAN}/api/v1/works`, `${RELAY_A}/`),
      `${RELAY_A}/api/v1/works`,
    );
    assert.equal(
      rewriteRequestOrigin(`${RELAY_A}/media/v1/assets/a1/thumb?sig=s`, RELAY_B),
      `${RELAY_B}/media/v1/assets/a1/thumb?sig=s`,
    );
    // The health probe carries a prefix too: it is dropped, never repeated.
    assert.equal(rewriteRequestOrigin(`${RELAY_A}/health`, LAN), `${LAN}/health`);
    assert.equal(rewriteRequestOrigin(`${RELAY_A}/health`, RELAY_B), `${RELAY_B}/health`);
    assert.equal(
      rewriteRequestOrigin(`${RELAY_A}/health?probe=1&t=2`, RELAY_B),
      `${RELAY_B}/health?probe=1&t=2`,
    );
    assert.equal(rewriteRequestOrigin('/_g/abc/health', RELAY_B), `${RELAY_B}/health`);
    // Media rewriting does not treat /health as ours (an external /health stays).
    assert.equal(
      rewriteMediaOrigin('https://cdn.example.com/health', LAN),
      'https://cdn.example.com/health',
    );
    // No server path (anything else): the path is kept as it is.
    assert.equal(rewriteRequestOrigin('/health', RELAY_A), `${RELAY_A}/health`);
    assert.equal(rewriteRequestOrigin(`${LAN}/health`, TS), `${TS}/health`);
  });
});

void describe('EndpointRouter probing and mode selection', async () => {
  await it('prefers LAN in auto mode when both LAN and remote are reachable', async () => {
    const fakeFetch: FetchLike = (url) => {
      if (url === 'http://192.168.1.10:7420/health') return Promise.resolve(healthResponse());
      if (url === 'https://mac.ts.net/health') return Promise.resolve(healthResponse());
      return Promise.reject(new Error(`unexpected url: ${url}`));
    };

    const router = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: fakeFetch,
    });

    const state = await router.resolveBestEndpoint();
    assert.equal(state.activeRoute, 'lan');
    assert.equal(state.activeUrl, 'http://192.168.1.10:7420');
    assert.equal(state.lanReachable, true);
    assert.equal(state.remoteReachable, true);
    assert.ok(state.lanLatencyMs !== null);
    assert.ok(state.remoteLatencyMs !== null);
  });

  await it('falls back quickly to remote when LAN times out in auto mode', async () => {
    const fakeFetch: FetchLike = (url, init) => {
      if (url === 'http://192.168.1.10:7420/health') {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        });
      }
      if (url === 'https://mac.ts.net/health') {
        return Promise.resolve(healthResponse());
      }
      return Promise.reject(new Error(`unexpected url: ${url}`));
    };

    const router = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      lanTimeoutMs: 40,
      remoteTimeoutMs: 500,
      fetch: fakeFetch,
    });

    const start = Date.now();
    const state = await router.resolveBestEndpoint();
    const elapsed = Date.now() - start;

    assert.equal(state.activeRoute, 'remote');
    assert.equal(state.activeUrl, 'https://mac.ts.net');
    assert.equal(state.lanReachable, false);
    assert.equal(state.remoteReachable, true);
    assert.equal(state.endpointEpoch, 1);
    assert.ok(elapsed < 400, `expected fast LAN timeout fallback, took ${elapsed}ms`);
  });

  await it('stays on LAN when remote fails in auto mode', async () => {
    const fakeFetch: FetchLike = (url) => {
      if (url === 'http://192.168.1.10:7420/health') return Promise.resolve(healthResponse());
      return Promise.reject(new TypeError('Network request failed'));
    };

    const router = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: fakeFetch,
    });

    const state = await router.resolveBestEndpoint();
    assert.equal(state.activeRoute, 'lan');
    assert.equal(state.lanReachable, true);
    assert.equal(state.remoteReachable, false);
  });

  await it('respects forced lan and remote modes without switching', async () => {
    const fakeFetch: FetchLike = (url) => {
      if (url === 'https://mac.ts.net/health') return Promise.resolve(healthResponse());
      return Promise.reject(new TypeError('LAN unreachable'));
    };

    const lanOnly = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'lan',
      fetch: fakeFetch,
    });
    const lanState = await lanOnly.resolveBestEndpoint();
    assert.equal(lanState.activeRoute, 'lan');
    assert.equal(lanState.activeUrl, 'http://192.168.1.10:7420');
    assert.equal(lanState.lanReachable, false);

    const remoteOnly = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'remote',
      fetch: (url) => {
        if (url === 'http://192.168.1.10:7420/health') return Promise.resolve(healthResponse());
        return Promise.reject(new TypeError('Remote unreachable'));
      },
    });
    const remoteState = await remoteOnly.resolveBestEndpoint();
    assert.equal(remoteState.activeRoute, 'remote');
    assert.equal(remoteState.activeUrl, 'https://mac.ts.net');
    assert.equal(remoteState.remoteReachable, false);
  });

  await it('automatically upgrades back to LAN when returning to home Wi-Fi', async () => {
    let lanOnline = false;
    const fakeFetch: FetchLike = (url) => {
      if (url === 'http://192.168.1.10:7420/health') {
        if (!lanOnline) return Promise.reject(new TypeError('LAN unreachable'));
        return Promise.resolve(healthResponse());
      }
      if (url === 'https://mac.ts.net/health') return Promise.resolve(healthResponse());
      return Promise.reject(new Error(`unexpected url: ${url}`));
    };

    const router = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: fakeFetch,
    });

    const awayState = await router.resolveBestEndpoint();
    assert.equal(awayState.activeRoute, 'remote');
    assert.equal(awayState.endpointEpoch, 1);

    // User returns home: LAN is now reachable
    lanOnline = true;
    const homeState = await router.resolveBestEndpoint();
    assert.equal(homeState.activeRoute, 'lan');
    assert.equal(homeState.activeUrl, 'http://192.168.1.10:7420');
    assert.equal(homeState.endpointEpoch, 2);
  });
});

void describe('EndpointRouter transparent failover, coalescing, and auto-discovery', async () => {
  await it('transparently retries GET on remote when LAN fails, and does not double-retry unsafe POST', async () => {
    const calls: { method: string; url: string }[] = [];
    const fakeFetch: FetchLike = (url, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ method, url });
      if (url.startsWith('http://192.168.1.10:7420')) {
        return Promise.reject(new TypeError('Network request failed'));
      }
      if (url === 'https://mac.ts.net/health') {
        return Promise.resolve(healthResponse());
      }
      if (url === 'https://mac.ts.net/api/v1/works') {
        return Promise.resolve(jsonResponse({ ok: true, via: 'remote' }));
      }
      return Promise.reject(new Error(`unexpected url: ${url}`));
    };

    const router = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: fakeFetch,
    });
    const dynamicFetch = router.createFetch();

    // GET fails on LAN -> probes remote -> switches -> transparently retries on remote
    const res = await dynamicFetch('http://192.168.1.10:7420/api/v1/works', { method: 'GET' });
    assert.equal(res.status, 200);
    assert.equal(router.getState().activeRoute, 'remote');
    assert.deepEqual(calls, [
      { method: 'GET', url: 'http://192.168.1.10:7420/api/v1/works' },
      { method: 'GET', url: 'https://mac.ts.net/health' },
      { method: 'GET', url: 'https://mac.ts.net/api/v1/works' },
    ]);

    // Reset back to LAN to test unsafe POST without Idempotency-Key
    const postCalls: { method: string; url: string }[] = [];
    const postRouter = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: (url, init) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        postCalls.push({ method, url });
        if (url.startsWith('http://192.168.1.10:7420')) {
          return Promise.reject(new TypeError('Network request failed'));
        }
        if (url === 'https://mac.ts.net/health') return Promise.resolve(healthResponse());
        return Promise.resolve(jsonResponse({ ok: true }));
      },
    });
    const postFetch = postRouter.createFetch();

    await assert.rejects(
      () =>
        postFetch('http://192.168.1.10:7420/api/v1/works', {
          method: 'POST',
          body: JSON.stringify({ title: 'Draft' }),
        }),
      /Network request failed/,
    );
    // Route switched to remote for subsequent requests, but POST was NOT retried automatically
    assert.equal(postRouter.getState().activeRoute, 'remote');
    assert.deepEqual(postCalls, [
      { method: 'POST', url: 'http://192.168.1.10:7420/api/v1/works' },
      { method: 'GET', url: 'https://mac.ts.net/health' },
    ]);

    // POST *with* Idempotency-Key IS safely retried
    const idemRouter = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: (url) => {
        if (url.startsWith('http://192.168.1.10:7420')) {
          return Promise.reject(new TypeError('Network request failed'));
        }
        if (url === 'https://mac.ts.net/health') return Promise.resolve(healthResponse());
        return Promise.resolve(jsonResponse({ created: true }));
      },
    });
    const idemRes = await idemRouter.createFetch()('http://192.168.1.10:7420/api/v1/works', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'key-123' },
      body: JSON.stringify({ title: 'Safe Draft' }),
    });
    assert.equal(idemRes.status, 200);
    assert.equal(idemRouter.getState().activeRoute, 'remote');
  });

  await it('coalesces concurrent failovers so 5 parallel failures trigger only 1 remote health probe', async () => {
    let remoteHealthProbes = 0;
    const fakeFetch: FetchLike = async (url) => {
      if (url.startsWith('http://192.168.1.10:7420')) {
        throw new TypeError('LAN down');
      }
      if (url === 'https://mac.ts.net/health') {
        remoteHealthProbes += 1;
        await new Promise((r) => setTimeout(r, 20));
        return healthResponse();
      }
      if (url.startsWith('https://mac.ts.net/api/v1/item/')) {
        return jsonResponse({ ok: true, url });
      }
      throw new Error(`unexpected url: ${url}`);
    };

    const router = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: fakeFetch,
    });
    const dynamicFetch = router.createFetch();

    const results = await Promise.all([
      dynamicFetch('http://192.168.1.10:7420/api/v1/item/1'),
      dynamicFetch('http://192.168.1.10:7420/api/v1/item/2'),
      dynamicFetch('http://192.168.1.10:7420/api/v1/item/3'),
      dynamicFetch('http://192.168.1.10:7420/api/v1/item/4'),
      dynamicFetch('http://192.168.1.10:7420/api/v1/item/5'),
    ]);

    assert.equal(remoteHealthProbes, 1);
    assert.equal(router.getState().activeRoute, 'remote');
    assert.equal(router.getState().endpointEpoch, 1);
    for (const r of results) {
      assert.equal(r.status, 200);
    }
  });

  await it('adopts reachable discovered LAN URL from session.network without overwriting a reachable manual lanUrl', async () => {
    const fakeFetch: FetchLike = (url) => {
      if (url === 'http://192.168.1.50:7420/health') return Promise.resolve(healthResponse());
      if (url === 'https://mac.ts.net/health') return Promise.resolve(healthResponse());
      return Promise.reject(new TypeError('unreachable'));
    };

    // Case 1: no manual lanUrl -> adopts discovered LAN URL
    const router = new EndpointRouter({
      lanUrl: '',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: fakeFetch,
    });
    assert.equal(router.getState().activeRoute, 'remote');

    const discovered = await router.applySessionNetwork({
      lan_accessible: true,
      lan_urls: ['http://192.168.1.99:7420', 'http://192.168.1.50:7420'],
      port: 7420,
    });
    assert.ok(discovered !== null);
    assert.equal(discovered.activeRoute, 'lan');
    assert.equal(discovered.activeUrl, 'http://192.168.1.50:7420');
    // Manual lanUrl remains untouched
    assert.equal(discovered.lanUrl, '');

    // Case 2: reachable manual lanUrl is never overwritten
    const manualRouter = new EndpointRouter({
      lanUrl: 'http://192.168.1.50:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: fakeFetch,
    });
    await manualRouter.resolveBestEndpoint();
    assert.equal(manualRouter.getState().lanReachable, true);
    const ignored = await manualRouter.applySessionNetwork({
      lan_accessible: true,
      lan_urls: ['http://10.0.0.8:7420'],
      port: 7420,
    });
    assert.equal(ignored, null);
    assert.equal(manualRouter.getState().activeUrl, 'http://192.168.1.50:7420');
  });

  await it('does not retry SSE inline on failure, but triggers background failover and respects caller abort', async () => {
    let sseCalls = 0;
    const router = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: (url) => {
        if (url.endsWith('/api/v1/events')) {
          sseCalls += 1;
          return Promise.reject(new TypeError('SSE stream dropped'));
        }
        if (url === 'https://mac.ts.net/health') return Promise.resolve(healthResponse());
        return Promise.reject(new TypeError('unexpected'));
      },
    });
    const dynamicFetch = router.createFetch();

    await assert.rejects(
      () =>
        dynamicFetch('http://192.168.1.10:7420/api/v1/events', {
          headers: { accept: 'text/event-stream' },
        }),
      /SSE stream dropped/,
    );
    // Wait a tick for background failover to finish
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sseCalls, 1);
    assert.equal(router.getState().activeRoute, 'remote');
    assert.equal(router.getState().endpointEpoch, 1);

    // Caller-initiated abort must NOT trigger failover
    let remoteProbes = 0;
    const abortRouter = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: (url, init) => {
        if (url === 'https://mac.ts.net/health') {
          remoteProbes += 1;
          return Promise.resolve(healthResponse());
        }
        if (init?.signal?.aborted) {
          return Promise.reject(new Error('aborted by caller'));
        }
        return Promise.reject(new Error('unexpected'));
      },
    });
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        abortRouter.createFetch()('http://192.168.1.10:7420/api/v1/works', {
          signal: ac.signal,
        }),
      /aborted by caller/,
    );
    assert.equal(remoteProbes, 0);
    assert.equal(abortRouter.getState().activeRoute, 'lan');
  });
});

void describe('EndpointRouter stability, loopback protection, and silent LAN upgrade', async () => {
  await it('drops loopback legacy URLs on migration and never defaults unconfigured router to 127.0.0.1', () => {
    assert.equal(isLoopbackUrl('http://127.0.0.1:7420'), true);
    assert.equal(isLoopbackUrl('http://localhost:7420'), true);
    assert.equal(isLoopbackUrl('http://[::1]:7420'), true);
    assert.equal(isLoopbackUrl('http://192.168.1.10:7420'), false);
    assert.equal(isLoopbackUrl('https://mac.ts.net'), false);

    // Unpaired legacy 127.0.0.1 -> dropped cleanly
    assert.deepEqual(
      migrateLegacyConnection({
        legacyServerUrl: DEFAULT_FALLBACK_URL,
        lanUrl: null,
        remoteUrl: null,
        connectionMode: null,
        hasToken: false,
      }),
      { lanUrl: '', remoteUrl: '', connectionMode: 'auto' },
    );

    // Even with a token, the old simulator default 127.0.0.1:7420 is dropped on migration
    assert.deepEqual(
      migrateLegacyConnection({
        legacyServerUrl: DEFAULT_FALLBACK_URL,
        lanUrl: null,
        remoteUrl: null,
        connectionMode: null,
        hasToken: true,
      }),
      { lanUrl: '', remoteUrl: '', connectionMode: 'auto' },
    );

    // Unconfigured router has empty activeUrl (never 127.0.0.1:7420)
    const emptyRouter = new EndpointRouter({
      fetch: () => Promise.reject(new Error('should not fetch')),
    });
    assert.equal(emptyRouter.getState().activeUrl, '');
  });

  await it('never leaves activeUrl stuck on 127.0.0.1 when remoteUrl is configured', async () => {
    const router = new EndpointRouter({
      lanUrl: 'http://127.0.0.1:7420',
      remoteUrl: 'https://featuremacbook-air.tail98d494.ts.net',
      mode: 'auto',
      fetch: () => Promise.reject(new TypeError('offline')),
    });

    // Even before probing, default selection prefers real remoteUrl over loopback lanUrl
    assert.equal(router.getState().activeRoute, 'remote');
    assert.equal(router.getState().activeUrl, 'https://featuremacbook-air.tail98d494.ts.net');

    // Even if both probes fail, activeUrl remains remoteUrl (never 127.0.0.1)
    const afterProbe = await router.resolveBestEndpoint();
    assert.equal(afterProbe.activeRoute, 'remote');
    assert.equal(afterProbe.activeUrl, 'https://featuremacbook-air.tail98d494.ts.net');
  });

  await it('enforces hard Promise.race timeout even when fetch ignores AbortSignal', async () => {
    const neverSettlingFetch: FetchLike = (url) => {
      if (url === 'http://192.168.1.10:7420/health') {
        return new Promise<Response>(() => {
          // Intentionally ignore AbortSignal to simulate a stuck native iOS socket
        });
      }
      if (url === 'https://mac.ts.net/health') {
        return Promise.resolve(healthResponse());
      }
      if (url === 'https://mac.ts.net/api/v1/works') {
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      return new Promise<Response>(() => {
        // Stuck LAN API request
      });
    };

    const router = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      lanTimeoutMs: 30,
      remoteTimeoutMs: 500,
      lanRequestTimeoutMs: 30,
      fetch: neverSettlingFetch,
    });

    // 1. resolveBestEndpoint must not hang when LAN fetch ignores AbortSignal
    const start = Date.now();
    const state = await router.resolveBestEndpoint();
    const elapsed = Date.now() - start;
    assert.equal(state.activeRoute, 'remote');
    assert.equal(state.activeUrl, 'https://mac.ts.net');
    assert.equal(state.lanReachable, false);
    assert.equal(state.remoteReachable, true);
    assert.ok(elapsed < 400, `probe should time out quickly, took ${elapsed}ms`);

    // 2. createFetch must also time out stuck LAN GET and transparently failover to remote
    const router2 = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      lanTimeoutMs: 30,
      remoteTimeoutMs: 500,
      lanRequestTimeoutMs: 30,
      fetch: neverSettlingFetch,
    });
    const res = await router2.createFetch()('http://192.168.1.10:7420/api/v1/works');
    assert.equal(res.status, 200);
    assert.equal(router2.getState().activeRoute, 'remote');
  });

  await it('silently upgrades Remote -> LAN via probeLanUpgrade without disrupting active Remote on failure', async () => {
    let lanOnline = false;
    let remoteProbes = 0;
    const fakeFetch: FetchLike = (url) => {
      if (url === 'http://192.168.1.10:7420/health') {
        if (!lanOnline) return Promise.reject(new TypeError('LAN unreachable'));
        return Promise.resolve(healthResponse());
      }
      if (url === 'https://mac.ts.net/health') {
        remoteProbes += 1;
        return Promise.resolve(healthResponse());
      }
      return Promise.reject(new Error(`unexpected url: ${url}`));
    };

    const router = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: fakeFetch,
    });

    const initial = await router.resolveBestEndpoint();
    assert.equal(initial.activeRoute, 'remote');
    assert.equal(initial.remoteReachable, true);
    const epochBefore = initial.endpointEpoch;
    const remoteProbesBefore = remoteProbes;

    // While away from home: probeLanUpgrade fails silently, never touching remote or bumping epoch
    const noUpgrade = await router.probeLanUpgrade();
    assert.equal(noUpgrade, null);
    assert.equal(router.getState().activeRoute, 'remote');
    assert.equal(router.getState().remoteReachable, true);
    assert.equal(router.getState().lanReachable, false);
    assert.equal(router.getState().endpointEpoch, epochBefore);
    assert.equal(remoteProbes, remoteProbesBefore);

    // Return home: probeLanUpgrade detects LAN and upgrades cleanly
    lanOnline = true;
    const upgraded = await router.probeLanUpgrade();
    assert.ok(upgraded !== null);
    assert.equal(upgraded.activeRoute, 'lan');
    assert.equal(upgraded.activeUrl, 'http://192.168.1.10:7420');
    assert.equal(upgraded.lanReachable, true);
    assert.equal(upgraded.endpointEpoch, epochBefore + 1);
  });

  await it('updates URLs via configure() and immediately selects the newly reachable route', async () => {
    const fakeFetch: FetchLike = (url) => {
      if (url === 'http://192.168.1.88:7420/health') return Promise.resolve(healthResponse());
      if (url === 'https://mac.ts.net/health') return Promise.resolve(healthResponse());
      return Promise.reject(new TypeError('unreachable'));
    };

    const router = new EndpointRouter({
      lanUrl: 'http://127.0.0.1:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: fakeFetch,
    });
    await router.resolveBestEndpoint();
    assert.equal(router.getState().activeRoute, 'remote');

    // User edits LAN URL to their Mac's real LAN IP without re-pairing
    router.configure({ lanUrl: 'http://192.168.1.88:7420', mode: 'auto' });
    const next = await router.resolveBestEndpoint();
    assert.equal(next.activeRoute, 'lan');
    assert.equal(next.activeUrl, 'http://192.168.1.88:7420');
    assert.equal(next.lanReachable, true);
  });

  await it('heals poisoned 127.0.0.1 lanUrl when remoteUrl is configured in auto mode and promotes remote fast', async () => {
    // 1. migrateLegacyConnection strips loopback lanUrl when remoteUrl is set in auto mode
    assert.deepEqual(
      migrateLegacyConnection({
        legacyServerUrl: null,
        lanUrl: 'http://127.0.0.1:7420',
        remoteUrl: 'https://featuremacbook-air.tail98d494.ts.net',
        connectionMode: 'auto',
        hasToken: true,
      }),
      {
        lanUrl: '',
        remoteUrl: 'https://featuremacbook-air.tail98d494.ts.net',
        connectionMode: 'auto',
      },
    );

    // Preserves 127.0.0.1 when explicitly in forced lan mode or when no remoteUrl is set
    assert.deepEqual(
      migrateLegacyConnection({
        legacyServerUrl: null,
        lanUrl: 'http://127.0.0.1:7420',
        remoteUrl: 'https://featuremacbook-air.tail98d494.ts.net',
        connectionMode: 'lan',
        hasToken: true,
      }),
      {
        lanUrl: 'http://127.0.0.1:7420',
        remoteUrl: 'https://featuremacbook-air.tail98d494.ts.net',
        connectionMode: 'lan',
      },
    );

    // 2. saveStoredConnection + loadStoredConnection also never persists 127.0.0.1 alongside remoteUrl in auto mode
    resetMemoryStorageForTesting();
    await saveStoredConnection({
      lanUrl: 'http://127.0.0.1:7420',
      remoteUrl: 'https://featuremacbook-air.tail98d494.ts.net',
      connectionMode: 'auto',
      token: 'tok-test',
    });
    const loaded = await loadStoredConnection();
    assert.equal(loaded.lanUrl, '');
    assert.equal(loaded.remoteUrl, 'https://featuremacbook-air.tail98d494.ts.net');
    assert.equal(loaded.serverUrl, 'https://featuremacbook-air.tail98d494.ts.net');
    resetMemoryStorageForTesting();

    // 3. Even if EndpointRouter is constructed with loopback lanUrl + remoteUrl,
    // auto mode promotes remote fast even when loopback hangs
    const router = new EndpointRouter({
      lanUrl: 'http://127.0.0.1:7420',
      remoteUrl: 'https://featuremacbook-air.tail98d494.ts.net',
      mode: 'auto',
      lanTimeoutMs: 1800,
      remoteTimeoutMs: 5000,
      fetch: (url) => {
        if (url === 'http://127.0.0.1:7420/health') {
          return new Promise<Response>(() => {
            // Simulate blocked loopback socket
          });
        }
        if (url === 'https://featuremacbook-air.tail98d494.ts.net/health') {
          return Promise.resolve(healthResponse());
        }
        return Promise.reject(new Error(`unexpected url: ${url}`));
      },
    });

    const start = Date.now();
    const state = await router.resolveBestEndpoint();
    const elapsed = Date.now() - start;

    assert.equal(state.activeRoute, 'remote');
    assert.equal(state.activeUrl, 'https://featuremacbook-air.tail98d494.ts.net');
    assert.equal(state.lanReachable, false);
    assert.equal(state.remoteReachable, true);
    assert.ok(elapsed < 1000, `expected loopback fast-fail (<1000ms), took ${elapsed}ms`);
  });

  await it('fails over seamlessly in both directions via triggerFailover (including discovered LAN) and respects forced modes', async () => {
    let lanOnline = true;
    let remoteOnline = true;

    const router = new EndpointRouter({
      lanUrl: 'http://192.168.1.10:7420',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: (url) => {
        if (url === 'http://192.168.1.10:7420/health') {
          return lanOnline
            ? Promise.resolve(healthResponse())
            : Promise.reject(new TypeError('LAN down'));
        }
        if (url === 'https://mac.ts.net/health') {
          return remoteOnline
            ? Promise.resolve(healthResponse())
            : Promise.reject(new TypeError('Remote down'));
        }
        return Promise.reject(new Error(`unexpected url: ${url}`));
      },
    });

    await router.resolveBestEndpoint();
    assert.equal(router.getState().activeRoute, 'lan');

    // Active LAN drops -> triggerFailover switches to remote immediately
    lanOnline = false;
    const toRemote = await router.triggerFailover();
    assert.equal(toRemote, true);
    assert.equal(router.getState().activeRoute, 'remote');
    assert.equal(router.getState().activeUrl, 'https://mac.ts.net');
    assert.equal(router.getState().endpointEpoch, 1);

    // User returns home and remote drops -> triggerFailover switches back to LAN
    lanOnline = true;
    remoteOnline = false;
    const toLan = await router.triggerFailover();
    assert.equal(toLan, true);
    assert.equal(router.getState().activeRoute, 'lan');
    assert.equal(router.getState().activeUrl, 'http://192.168.1.10:7420');
    assert.equal(router.getState().endpointEpoch, 2);

    // Forced lan-only / remote-only modes never switch on triggerFailover
    router.configure({ mode: 'lan' });
    lanOnline = false;
    remoteOnline = true;
    assert.equal(await router.triggerFailover(), false);
    assert.equal(router.getState().activeRoute, 'lan');

    router.configure({ mode: 'remote' });
    lanOnline = true;
    remoteOnline = false;
    assert.equal(await router.triggerFailover(), false);
    assert.equal(router.getState().activeRoute, 'remote');

    // Remote -> discovered LAN failover works even when manual lanUrl is empty
    let discoveredLanOnline = false;
    const discoveredRouter = new EndpointRouter({
      lanUrl: '',
      remoteUrl: 'https://mac.ts.net',
      mode: 'auto',
      fetch: (url) => {
        if (url === 'http://192.168.1.77:7420/health') {
          return discoveredLanOnline
            ? Promise.resolve(healthResponse())
            : Promise.reject(new TypeError('LAN unreachable'));
        }
        if (url === 'https://mac.ts.net/health') {
          return Promise.resolve(healthResponse());
        }
        return Promise.reject(new TypeError('unreachable'));
      },
    });
    // Learn discovered LAN while away (currently unreachable)
    await discoveredRouter.applySessionNetwork({
      lan_accessible: true,
      lan_urls: ['http://192.168.1.77:7420'],
      port: 7420,
    });
    assert.equal(discoveredRouter.getState().activeRoute, 'remote');

    // Later back on home Wi-Fi when remote drops -> triggerFailover adopts discovered LAN
    discoveredLanOnline = true;
    const switchedToDiscovered = await discoveredRouter.triggerFailover('remote');
    assert.equal(switchedToDiscovered, true);
    assert.equal(discoveredRouter.getState().activeRoute, 'lan');
    assert.equal(discoveredRouter.getState().activeUrl, 'http://192.168.1.77:7420');
  });
});
