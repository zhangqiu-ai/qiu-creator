import type { FetchLike } from '@qiu-creator/api-client';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EndpointRouter,
  isLanUrl,
  migrateLegacyConnection,
  rewriteMediaOrigin,
} from '../src/lib/endpointRouter.ts';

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

  await it('rewrites relative and CreatorHub API media URLs without altering external URLs', () => {
    assert.equal(
      rewriteMediaOrigin('/api/v1/media/signed?sig=abc', 'http://192.168.1.10:7420/'),
      'http://192.168.1.10:7420/api/v1/media/signed?sig=abc',
    );
    assert.equal(
      rewriteMediaOrigin(
        'http://192.168.1.10:7420/api/v1/media/signed?sig=abc',
        'https://studio-mac.ts.net',
      ),
      'https://studio-mac.ts.net/api/v1/media/signed?sig=abc',
    );
    assert.equal(
      rewriteMediaOrigin('https://cdn.example.com/photo.jpg', 'http://192.168.1.10:7420'),
      'https://cdn.example.com/photo.jpg',
    );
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
