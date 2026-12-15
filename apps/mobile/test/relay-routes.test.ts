/** The third route: home, then the relay, then Tailscale (docs/mobile-relay-plan.md 8.1). */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EndpointRouter,
  isTailscaleUrl,
  ROUTE_SETTLE_MS,
  type ConnectionMode,
  type RelayRoute,
} from '../src/lib/endpointRouter.ts';

const LAN = 'http://192.168.1.10:7420';
const TAILSCALE = 'http://100.100.5.6:7420';
const GATEWAY = `http://127.0.0.1:51000/_g/${'a'.repeat(64)}`;
const REOPENED = `http://127.0.0.1:52000/_g/${'b'.repeat(64)}`;

const health = (): Response =>
  Response.json({ status: 'ok', service: 'creatorhub-mac-server', version: '1' });
const refused = (reason: string): Response =>
  new Response(null, { status: 502, headers: { 'x-relay-failure': reason } });
const down = (): Promise<Response> => Promise.reject(new TypeError('Network request failed'));

type Answer = (path: string, init: RequestInit | undefined) => Response | Promise<Response>;

/** A network whose places answer, or not, per base URL. Every request is written down. */
function network(
  places: Record<string, Answer>,
  options: {
    mode?: ConnectionMode;
    lanUrl?: string;
    remoteUrl?: string;
    enrolled?: boolean;
    relay?: Partial<RelayRoute>;
    now?: () => number;
    lanRequestTimeoutMs?: number;
  } = {},
) {
  const calls: string[] = [];
  const router = new EndpointRouter({
    lanUrl: options.lanUrl ?? LAN,
    remoteUrl: options.remoteUrl ?? TAILSCALE,
    lanTimeoutMs: 60,
    remoteTimeoutMs: 60,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.lanRequestTimeoutMs === undefined
      ? {}
      : { lanRequestTimeoutMs: options.lanRequestTimeoutMs }),
    relay: {
      ensure: () => Promise.resolve(GATEWAY),
      tailscaleUp: () => Promise.resolve(false),
      ...options.relay,
    },
    fetch: (input, init) => {
      const base = Object.keys(places).find((place) => input.startsWith(`${place}/`));
      const path = base === undefined ? input : input.slice(base.length);
      calls.push(`${base ?? ''} ${init?.method ?? 'GET'} ${path}`);
      const answer = base === undefined ? undefined : places[base];
      return answer === undefined ? down() : Promise.resolve(answer(path, init));
    },
  });
  if (options.enrolled !== false) router.setRelayEnrolled(true);
  router.configure({ mode: options.mode ?? 'auto' });
  const asked = (base: string): string[] => calls.filter((call) => call.startsWith(`${base} `));
  return { router, calls, asked, fetch: router.createFetch() };
}

void describe('a phone without a certificate', async () => {
  await it('never opens the gateway or asks about Tailscale, whatever happens', async () => {
    const untouched = (): never => assert.fail('the relay must not be used');
    const net = network(
      { [TAILSCALE]: health },
      { enrolled: false, relay: { ensure: untouched, tailscaleUp: untouched } },
    );
    await net.router.resolveBestEndpoint();
    assert.equal(net.router.getState().activeRoute, 'remote');
    await net.router.probeLanUpgrade();
    await net.router.triggerFailover();
    assert.equal((await net.fetch('/api/v1/works')).status, 200);
    assert.equal(net.router.getState().relayEnrolled, false);
  });

  await it('makes the same requests and choices as a router that has no relay at all', async () => {
    for (const up of [[LAN], [TAILSCALE], [LAN, TAILSCALE], []]) {
      for (const mode of ['auto', 'lan', 'remote'] as const) {
        const run = async (relay: boolean): Promise<unknown> => {
          const calls: string[] = [];
          const router = new EndpointRouter({
            lanUrl: LAN,
            remoteUrl: TAILSCALE,
            mode,
            lanTimeoutMs: 60,
            remoteTimeoutMs: 60,
            now: () => 0,
            ...(relay
              ? {
                  relay: {
                    ensure: () => down().then(() => null),
                    tailscaleUp: () => down().then(() => true),
                  },
                }
              : {}),
            fetch: (input, init) => {
              calls.push(
                `${init?.method ?? 'GET'} ${input} ${JSON.stringify(init?.headers ?? {})}`,
              );
              return up.some((base) => input.startsWith(base)) ? Promise.resolve(health()) : down();
            },
          });
          const states = [await router.resolveBestEndpoint()];
          const send = router.createFetch();
          const answers = [];
          for (const method of ['GET', 'POST']) {
            answers.push(await send('/api/v1/works', { method }).then((r) => r.status, String));
          }
          await router.probeLanUpgrade();
          await router.triggerFailover();
          await router.applySessionNetwork({ lan_accessible: true, lan_urls: [LAN], port: 7420 });
          states.push(router.getState());
          return { calls, states, answers };
        };
        assert.deepEqual(await run(true), await run(false), `${mode} with ${up.join(' and ')}`);
      }
    }
  });

  await it('cannot be locked to the relay', () => {
    const { router } = network({}, { enrolled: false, mode: 'relay' });
    assert.equal(router.getState().mode, 'auto');
  });
});

void describe('choosing a route', async () => {
  await it('takes the LAN without waiting for the relay, and never asks for Tailscale', async () => {
    let answerRelay: (res: Response) => void = () => undefined;
    const net = network({
      [LAN]: health,
      [GATEWAY]: () => new Promise((resolve) => (answerRelay = resolve)),
      [TAILSCALE]: health,
    });
    const state = await net.router.resolveBestEndpoint();
    assert.equal(state.activeRoute, 'lan');
    assert.equal(net.asked(GATEWAY).length, 1, 'both are asked at the same time');
    assert.equal(net.asked(TAILSCALE).length, 0);
    answerRelay(health());
  });

  await it('uses the relay away from home, through the prefix of the gateway', async () => {
    const net = network({ [GATEWAY]: health });
    const state = await net.router.resolveBestEndpoint();
    assert.equal(state.activeRoute, 'relay');
    assert.equal(state.activeUrl, GATEWAY);
    await net.fetch(`${LAN}/api/v1/works?limit=1`);
    assert.equal(net.calls.at(-1), `${GATEWAY} GET /api/v1/works?limit=1`);
  });

  await it('asks for Tailscale only when it is running and the relay failed', async () => {
    const off = network({ [TAILSCALE]: health, [GATEWAY]: () => refused('unreachable') });
    await off.router.resolveBestEndpoint();
    assert.equal(off.asked(TAILSCALE).length, 0);
    assert.equal(off.router.getState().tailscaleUp, false);
    assert.equal(off.router.getState().relayFailure, 'unreachable');

    const on = network(
      { [TAILSCALE]: health, [GATEWAY]: () => refused('unreachable') },
      { relay: { tailscaleUp: () => Promise.resolve(true) } },
    );
    assert.equal((await on.router.resolveBestEndpoint()).activeRoute, 'remote');
  });

  await it('always tries an address that has nothing to do with Tailscale', async () => {
    const own = 'https://mac.example.com';
    assert.equal(isTailscaleUrl(own), false);
    assert.equal(isTailscaleUrl(TAILSCALE), true);
    assert.equal(isTailscaleUrl('my-mac.tail1234.ts.net'), true);
    assert.equal(isTailscaleUrl('http://100.128.0.1'), false);
    const net = network(
      { [own]: health, [GATEWAY]: () => refused('unreachable') },
      { remoteUrl: own },
    );
    assert.equal((await net.router.resolveBestEndpoint()).activeRoute, 'remote');
  });

  await it('stays on the route the user locked', async () => {
    const relay = network({ [LAN]: health, [GATEWAY]: health }, { mode: 'relay' });
    assert.equal((await relay.router.resolveBestEndpoint()).activeRoute, 'relay');
    assert.equal(relay.asked(LAN).length, 0);

    const tailscale = network({ [LAN]: health, [TAILSCALE]: health }, { mode: 'remote' });
    const state = await tailscale.router.resolveBestEndpoint();
    assert.equal(state.activeRoute, 'remote');
    assert.equal(state.tailscaleUp, false);
    assert.equal(tailscale.calls.length, 0, 'nothing to wait for while Tailscale is off');
  });

  await it('keeps the LAN address in use while it works', async () => {
    const other = 'http://192.168.1.11:7420';
    const net = network({ [LAN]: health, [other]: health, [GATEWAY]: health });
    await net.router.resolveBestEndpoint();
    await net.router.applySessionNetwork({ lan_accessible: true, lan_urls: [other], port: 7420 });
    const { endpointEpoch } = net.router.getState();
    for (let i = 0; i < 3; i += 1) await net.router.resolveBestEndpoint();
    assert.equal(net.router.getState().activeUrl, LAN);
    assert.equal(net.router.getState().endpointEpoch, endpointEpoch);
  });

  await it('finds the Mac at home even when locked to another route', async () => {
    const net = network({ [LAN]: health, [GATEWAY]: health }, { mode: 'relay' });
    assert.equal(await net.router.findLan(), LAN);
    assert.equal(await network({ [GATEWAY]: health }).router.findLan(), null);
  });

  await it('forgets the relay when the certificate is removed', async () => {
    const net = network({ [GATEWAY]: health }, { mode: 'relay' });
    await net.router.resolveBestEndpoint();
    net.router.setRelayEnrolled(false);
    const state = net.router.getState();
    assert.equal(state.mode, 'auto');
    assert.notEqual(state.activeRoute, 'relay');
    assert.doesNotMatch(JSON.stringify(state), /_g/);
  });
});

void describe('moving between routes', async () => {
  await it('repeats a read or a keyed write once on another route, and no other write', async () => {
    const atHome = { current: true };
    const net = network({
      [LAN]: () => (atHome.current ? health() : down()),
      [GATEWAY]: health,
    });
    const leaveHome = async (): Promise<void> => {
      atHome.current = true;
      await net.router.resolveBestEndpoint();
      assert.equal(net.router.getState().activeRoute, 'lan');
      atHome.current = false;
      net.calls.length = 0;
    };
    const sent = (): string[] => net.calls.filter((call) => call.includes('/api/v1/'));

    await leaveHome();
    assert.equal((await net.fetch('/api/v1/works')).status, 200);
    assert.deepEqual(sent(), [`${LAN} GET /api/v1/works`, `${GATEWAY} GET /api/v1/works`]);

    await leaveHome();
    const headers = { 'idempotency-key': 'k' };
    assert.equal((await net.fetch('/api/v1/works', { method: 'POST', headers })).status, 200);
    assert.equal(sent().length, 2);

    await leaveHome();
    await assert.rejects(net.fetch('/api/v1/works', { method: 'POST' }));
    assert.deepEqual(sent(), [`${LAN} POST /api/v1/works`]);
    assert.equal(net.router.getState().activeRoute, 'relay', 'the next request has a route');
  });

  await it('leaves the relay only when it cannot be reached, not when it answers no', async () => {
    for (const status of [401, 403, 409, 429]) {
      const net = network({
        [GATEWAY]: (path) => (path === '/health' ? health() : new Response(null, { status })),
      });
      await net.router.resolveBestEndpoint();
      const before = net.calls.length;
      assert.equal((await net.fetch('/api/v1/works')).status, status);
      assert.equal(net.calls.length, before + 1, `${String(status)} is an answer`);
      assert.equal(net.router.getState().activeRoute, 'relay');
    }
  });

  await it('reports a certificate that the Mac no longer accepts, without changing route', async () => {
    for (const reason of ['certificate_rejected', 'closed_before_response']) {
      let accepted = true;
      const net = network(
        { [GATEWAY]: () => (accepted ? health() : refused(reason)), [TAILSCALE]: health },
        { relay: { tailscaleUp: () => Promise.resolve(true) } },
      );
      await net.router.resolveBestEndpoint();
      accepted = false;
      assert.equal((await net.fetch('/api/v1/works')).status, 502);
      assert.equal(net.asked(TAILSCALE).length, 0);
      assert.equal(net.router.getState().relayEnded, false, 'once may be the Mac restarting');
      await net.fetch('/api/v1/works');
      assert.equal(net.router.getState().relayEnded, true);
      accepted = true;
      await net.router.resolveBestEndpoint();
      assert.equal(net.router.getState().relayEnded, false);
    }
  });

  await it('does not call an unreachable Mac an ended enrollment', async () => {
    const net = network({ [GATEWAY]: () => refused('unreachable') });
    for (let i = 0; i < 3; i += 1) await net.router.resolveBestEndpoint();
    assert.equal(net.router.getState().relayEnded, false);
    await assert.rejects(net.fetch('/api/v1/works'), /Network request failed/);
  });

  await it('finds the gateway again when iOS closed it, and repeats only what is safe', async () => {
    let open = GATEWAY;
    const net = network(
      {
        [GATEWAY]: () => (open === GATEWAY ? health() : down()),
        [REOPENED]: health,
      },
      { relay: { ensure: () => Promise.resolve(open) } },
    );
    await net.router.resolveBestEndpoint();
    open = REOPENED;
    net.calls.length = 0;
    assert.equal((await net.fetch('/api/v1/works')).status, 200);
    assert.deepEqual(net.calls, [`${GATEWAY} GET /api/v1/works`, `${REOPENED} GET /api/v1/works`]);
    open = GATEWAY;
    await net.router.resolveBestEndpoint();
    open = REOPENED;
    await assert.rejects(net.fetch('/api/v1/works', { method: 'POST' }));
    assert.equal(net.router.getState().activeUrl, REOPENED);
  });

  await it('waits for Retry-After once, and not for long ones', async () => {
    const limited = (after: string): Answer => {
      let first = true;
      return (path) => {
        if (path === '/health' || !first) return health();
        first = false;
        return new Response(null, { status: 429, headers: { 'retry-after': after } });
      };
    };
    const soon = network({ [GATEWAY]: limited('0.02') });
    await soon.router.resolveBestEndpoint();
    assert.equal((await soon.fetch('/api/v1/works')).status, 200);
    const late = network({ [GATEWAY]: limited('60') });
    await late.router.resolveBestEndpoint();
    assert.equal((await late.fetch('/api/v1/works')).status, 429);
    const write = network({ [GATEWAY]: limited('0.02') });
    await write.router.resolveBestEndpoint();
    assert.equal((await write.fetch('/api/v1/works', { method: 'POST' })).status, 429);
  });

  await it('limits how long an answer may take to begin, except for AI and streams', async () => {
    const slowly: Answer = (path) =>
      path === '/health'
        ? health()
        : new Promise((resolve) =>
            setTimeout(() => {
              resolve(health());
            }, 60),
          );
    const net = network({ [LAN]: slowly, [GATEWAY]: health }, { lanRequestTimeoutMs: 20 });
    await net.router.resolveBestEndpoint();
    await net.fetch('/api/v1/ai/rewrite', { method: 'POST' });
    await net.fetch('/api/v1/works/1/ai/extract');
    await net.fetch('/api/v1/events', { headers: { accept: 'text/event-stream' } });
    assert.equal(net.asked(GATEWAY).length, 1, 'only the probe');
    await net.fetch('/api/v1/works');
    assert.equal(net.router.getState().activeRoute, 'relay');
  });

  await it('goes back home only after the route settled, or at once on a new network', async () => {
    let now = 0;
    let home = false;
    const net = network(
      { [LAN]: () => (home ? health() : down()), [GATEWAY]: health },
      { now: () => now },
    );
    await net.router.resolveBestEndpoint();
    home = true;
    now = ROUTE_SETTLE_MS - 1;
    assert.equal(await net.router.probeLanUpgrade(), null);
    now = ROUTE_SETTLE_MS;
    assert.equal((await net.router.probeLanUpgrade())?.activeRoute, 'lan');

    home = false;
    await net.router.triggerFailover();
    assert.equal(net.router.getState().activeRoute, 'relay');
    home = true;
    assert.equal(await net.router.probeLanUpgrade(), null);
    assert.equal((await net.router.probeLanUpgrade({ now: true }))?.activeRoute, 'lan');
  });

  await it('lets the caller cancel without trying another route', async () => {
    const controller = new AbortController();
    controller.abort();
    // The LAN is chosen but doesn't answer, so another route would be next.
    const net = network({ [GATEWAY]: health });
    await assert.rejects(net.fetch('/api/v1/works', { signal: controller.signal }));
    assert.equal(net.calls.filter((call) => call.includes('/api/v1/')).length, 1);
  });
});
