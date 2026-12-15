import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import './relay/workspace-sources.ts';
import { EndpointRouter, type EndpointRouterState } from '../src/lib/endpointRouter.ts';
import { RelayGateway } from '../src/lib/relayGateway.ts';
import type { EnrollmentStep } from '../src/lib/relayLink.ts';
import type { RelayCredential, RelayNative, RelayNetwork } from '../src/lib/relayNative.ts';
import { NoticeGate, relayNoticeOf, relaySlowedByVpn } from '../src/lib/relayNotice.ts';
import type { StoredRelay } from '../src/lib/storage.ts';

const { buildRelayLink, normalizeRelayCode } = await import('@qiu-creator/contracts');
const { relayInvitations, takeRelayLink } = await import('../src/lib/relayInvitations.ts');
const { milliseconds, routeLatency } = await import('../src/lib/routeDisplay.ts');
const { RelayLink, relayRoute } = await import('../src/lib/relayLink.ts');

const CODE = normalizeRelayCode('7K3MQX9T4HWAR2VE8NPC6JYDF5');
const LAN = 'http://192.168.1.10:7420';
const GATEWAY = `http://127.0.0.1:51000/_g/${'a'.repeat(64)}`;
const quiet: RelayNetwork = {
  vpnAddresses: [],
  networkId: 'net-1',
  handshakes: [],
  relayAddress: null,
};
const slow = { ...quiet, handshakes: [1800, 1900, 200, 1700, 2000] };
const credential: RelayCredential = {
  keyId: 'key',
  certificateId: 'certificate',
  renewAfter: '2027-02-13T00:00:00.000Z',
  host: 'out.example.com',
  port: '443',
  caDer: '',
};

void describe('a scanned link', async () => {
  const link = buildRelayLink({
    code: CODE,
    ca_fingerprint: 'ab'.repeat(32),
    relay: { host: 'out.example.com', port: 443 },
  });

  await it('is kept out of navigation, on a cold start and in an open app', () => {
    for (const initial of [true, false]) {
      relayInvitations.clear();
      const path = takeRelayLink(link, initial);
      assert.equal(path, initial ? '/' : null);
      const offered = relayInvitations.current();
      assert.ok(offered !== null && offered !== 'unreadable');
      assert.equal(offered.code, CODE);
      assert.equal(offered.expected?.relay.host, 'out.example.com');
    }
    relayInvitations.clear();
    assert.equal(relayInvitations.current(), null);
  });

  await it('never reaches navigation when it is incomplete or written differently', () => {
    for (const path of [
      `qiu-creator://relay?code=${CODE}`,
      `QIU-CREATOR://RELAY?v=2&code=${CODE}`,
      `qiu-creator:///relay?code=${CODE}`,
      `/relay?code=${CODE}`,
      `relay/?code=${CODE}`,
      `qiu-creator://relay/x?code=${CODE}`,
    ]) {
      relayInvitations.clear();
      assert.equal(takeRelayLink(path, true), '/', path);
      assert.equal(relayInvitations.current(), 'unreadable');
    }
    relayInvitations.clear();
  });

  await it('leaves every other link alone', () => {
    for (const path of [
      '/',
      '/works',
      'qiu-creator://work/1',
      '/relayed',
      'qiu-creator://settings',
    ]) {
      assert.equal(takeRelayLink(path, false), path);
    }
    assert.equal(relayInvitations.current(), null);
  });

  await it('is never written to a log by this code', () => {
    const root = path.join(import.meta.dirname, '..');
    for (const file of [
      'app/+native-intent.ts',
      'src/lib/relayInvitations.ts',
      'src/lib/relayLink.ts',
      'src/lib/relayEnrollment.ts',
      'src/components/RelayEnrollment.tsx',
      'src/components/RelaySheets.tsx',
    ]) {
      assert.doesNotMatch(readFileSync(path.join(root, file), 'utf8'), /console\./, file);
    }
  });
});

void describe('what the app says about the connection', async () => {
  const state = (next: Partial<EndpointRouterState>): EndpointRouterState => {
    const router = new EndpointRouter({ fetch: () => Promise.reject(new Error('offline')) });
    return { ...router.getState(), relayEnrolled: true, activeRoute: 'relay', ...next };
  };
  const vpn = { ...slow, vpnAddresses: ['198.18.0.1'] };
  const tailscale = { ...slow, vpnAddresses: ['100.100.5.6'] };

  await it('names Shadowrocket only when a VPN other than Tailscale is on', () => {
    assert.equal(relayNoticeOf(state({}), true, vpn), 'slow_vpn');
    assert.equal(relayNoticeOf(state({}), true, slow), 'slow_network');
    assert.equal(relayNoticeOf(state({}), true, tailscale), 'slow_network');
    const failed = state({ relayFailure: 'unreachable' });
    assert.deepEqual([vpn, slow, tailscale].map(relaySlowedByVpn), [true, false, false]);
    assert.equal(relayNoticeOf(failed, false, vpn), 'unreachable_vpn');
    assert.equal(relayNoticeOf(failed, false, quiet), 'unreachable');
  });

  await it('judges slowness by the median of five, and only on the relay', () => {
    const times = (handshakes: number[]): RelayNetwork => ({ ...quiet, handshakes });
    assert.equal(relayNoticeOf(state({}), true, times([2000, 2000, 2000, 2000])), null);
    assert.equal(relayNoticeOf(state({}), true, times([200, 2000, 200, 2000, 200])), null);
    assert.equal(relayNoticeOf(state({}), true, times([800, 800, 800, 800, 800])), null);
    assert.equal(relayNoticeOf(state({ activeRoute: 'lan' }), true, slow), null);
  });

  await it('asks to enroll again instead of blaming the network, but not while at home', () => {
    const ended = state({ relayEnded: true, relayFailure: 'certificate_rejected' });
    assert.equal(relayNoticeOf(ended, false, vpn), 'ended');
    assert.equal(relayNoticeOf({ ...ended, activeRoute: 'lan' }, true, quiet), null);
  });

  await it('says at once that a locked Tailscale is off', () => {
    assert.equal(
      relayNoticeOf(state({ mode: 'remote', tailscaleUp: false }), false, vpn),
      'tailscale_off',
    );
  });

  await it('says nothing on a phone that is not enrolled', () => {
    const other = state({ relayEnrolled: false, relayFailure: 'unreachable', relayEnded: true });
    assert.equal(relayNoticeOf(other, false, vpn), null);
    assert.equal(relayNoticeOf(other, true, vpn), null);
  });

  await it('mentions a slow network once a day, and takes it back when it recovers', () => {
    const gate = new NoticeGate(null);
    assert.equal(gate.pass('slow_vpn', 'a', 'mon'), 'slow_vpn');
    assert.equal(gate.pass('slow_vpn', 'a', 'mon'), 'slow_vpn', 'stays while it is true');
    assert.equal(gate.pass(null, 'a', 'mon'), null);
    assert.equal(gate.pass('slow_vpn', 'a', 'mon'), null);
    assert.equal(gate.pass('slow_network', 'b', 'mon'), 'slow_network', 'another network');
    gate.dismiss();
    assert.equal(gate.pass('slow_network', 'b', 'mon'), null);
    assert.equal(new NoticeGate(gate.key).pass('slow_network', 'b', 'mon'), null, 'a new launch');
    assert.equal(gate.pass('slow_network', 'b', 'tue'), 'slow_network');
    assert.equal(gate.pass('ended', 'b', 'tue'), 'ended');
    assert.equal(gate.pass('ended', 'b', 'tue'), 'ended');
  });
});

void describe('this phone and its certificate', async () => {
  interface Setup {
    enrolled?: boolean;
    atHome?: boolean;
    answer?: () => Promise<never>;
    renewAfter?: string;
    now?: string;
    network?: RelayNetwork;
  }

  function setup({ enrolled = false, atHome = true, answer, network = quiet, ...rest }: Setup) {
    const used: string[] = [];
    let stored: StoredRelay | null = { expiresAt: null, relayAddress: null, slowNotice: null };
    let held = enrolled
      ? { ...credential, renewAfter: rest.renewAfter ?? credential.renewAfter }
      : null;
    const unused = (): never => assert.fail('not expected here');
    const native: RelayNative = {
      ensure: () => Promise.resolve(held === null ? null : GATEWAY),
      stop: () => Promise.resolve(),
      lastFailure: () => Promise.resolve(null),
      network: () => Promise.resolve(used.includes('measure') ? slow : network),
      measure: () => {
        used.push('measure');
        return Promise.resolve();
      },
      addListener: unused,
      credential: () => Promise.resolve(held),
      createKey: () => {
        used.push('createKey');
        return Promise.resolve({ keyId: 'new', publicKey: 'p' });
      },
      sign: () => Promise.resolve('s'),
      install: unused,
      installRenewal: () => {
        used.push('installRenewal');
        return Promise.resolve();
      },
      discardUnused: () => Promise.resolve(),
      remove: () => {
        used.push('remove');
        held = null;
        return Promise.resolve();
      },
      randomBytes: () => Promise.resolve('AAAAAAAAAAAAAAAAAAAAAA=='),
      sha256: () => Promise.resolve('0'.repeat(64)),
      sha256Text: () => Promise.resolve('0'.repeat(64)),
      hmac: () => Promise.resolve('m'),
    };
    const gateway = new RelayGateway(native);
    const router = new EndpointRouter({
      lanUrl: LAN,
      lanTimeoutMs: 50,
      relay: relayRoute(native, gateway),
      fetch: (input) =>
        atHome && input.startsWith(LAN)
          ? Promise.resolve(Response.json({ service: 'creatorhub-mac-server', version: '1' }))
          : Promise.reject(new TypeError('Network request failed')),
    });
    const refuse = answer ?? unused;
    const link = new RelayLink({
      native,
      gateway,
      api: (lanUrl, token) => {
        used.push(`${lanUrl} ${token}`);
        return {
          ownCertificates: () =>
            answer === undefined ? Promise.resolve({ device_id: 'd', items: [] }) : refuse(),
          enroll: refuse,
          renew: () =>
            Promise.resolve({
              certificate: {
                ...{ id: 'next', device_id: 'd', serial: '1', fingerprint: '', status: 'pending' },
                ...{ created_at: '', expires_at: '2029-01-16T00:00:00.000Z' },
                ...{
                  renew_after: '2028-02-13T00:00:00.000Z',
                  last_used_at: null,
                  revoked_at: null,
                  connected: false,
                },
                status: 'pending',
              },
              certificate_der: '',
            }),
        };
      },
      storage: {
        load: () => Promise.resolve(stored ?? assert.fail('nothing stored')),
        save: (next) => {
          stored = next;
          return Promise.resolve();
        },
      },
      now: () => new Date(rest.now ?? '2026-12-15T00:00:00.000Z'),
    });
    const enroll = async (token = 'token', signal = new AbortController().signal) => {
      const steps: EnrollmentStep[] = [];
      await link.attach(router);
      const outcome = await link.enroll({ code: CODE, expected: null }, token, signal, (step) => {
        steps.push(step);
      });
      return { outcome, steps };
    };
    return { link, router, used, enroll, stored: () => stored };
  }

  const refusal = (status: number, code?: string) => (): Promise<never> =>
    Promise.reject(Object.assign(new Error('no'), { status, code }));

  await it('does nothing without the native module or a certificate', async () => {
    const router = new EndpointRouter({ fetch: () => Promise.reject(new Error('offline')) });
    const bare = new RelayLink({
      native: null,
      gateway: new RelayGateway(null),
      api: () => assert.fail('no requests'),
      storage: { load: () => assert.fail('nothing to read'), save: () => assert.fail('no writes') },
    });
    const before = JSON.stringify(router.getState());
    assert.equal(await bare.attach(router), true);
    await bare.refresh(true);
    await bare.renewIfDue(LAN, 'token');
    await bare.forget();
    assert.equal(bare.snapshot().supported, false);
    assert.equal(JSON.stringify(router.getState()), before);

    const { link, router: other, used } = setup({});
    await link.attach(other);
    await link.refresh(false);
    await link.renewIfDue(LAN, 'token');
    await link.forget();
    assert.equal(link.snapshot().enrolled, false);
    assert.equal(other.getState().relayEnrolled, false);
    assert.deepEqual(used, []);
  });

  await it('explains why enrolling did not work', async () => {
    assert.equal((await setup({}).enroll('')).outcome, 'unpaired');
    assert.deepEqual(await setup({ atHome: false }).enroll(), {
      outcome: 'away',
      steps: ['finding'],
    });
    const cases = [
      [403, 'invalid_relay_code', 'code_invalid'],
      [409, 'relay_unavailable', 'relay_off'],
      [401, 'unauthorized', 'unpaired'],
      [403, 'forbidden', 'unpaired'],
      [404, 'not_found', 'mac_too_old'],
      [500, undefined, 'failed'],
    ] as const;
    for (const [status, code, outcome] of cases) {
      const phone = setup({ answer: refusal(status, code) });
      assert.deepEqual(await phone.enroll(), { outcome, steps: ['finding', 'proving'] });
      assert.equal(phone.link.snapshot().enrolled, false);
    }
  });

  await it('stores nothing after the user cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const phone = setup({});
    assert.equal((await phone.enroll('token', controller.signal)).outcome, 'cancelled');
    assert.deepEqual(phone.used, []);
  });

  await it('renews at home once it is due, and not more than once an hour', async () => {
    const early = setup({ enrolled: true });
    await early.link.attach(early.router);
    await early.link.renewIfDue(LAN, 'token');
    assert.deepEqual(early.used, []);

    const due = setup({ enrolled: true, now: '2027-03-01T00:00:00.000Z' });
    await due.link.attach(due.router);
    await due.link.renewIfDue(LAN, 'token');
    await due.link.renewIfDue(LAN, 'token');
    assert.deepEqual(due.used, [`${LAN} token`, 'createKey', 'installRenewal']);
    assert.equal(due.link.snapshot().expiresAt, '2029-01-16T00:00:00.000Z');
    assert.equal(due.stored()?.expiresAt, '2029-01-16T00:00:00.000Z');
  });

  await it('remembers the real address of the relay, not one the VPN made up', async () => {
    const seen = async (relayAddress: string): Promise<string | null> => {
      const phone = setup({ enrolled: true, network: { ...quiet, relayAddress } });
      await phone.link.attach(phone.router);
      await phone.link.refresh(true);
      return phone.link.snapshot().relayAddress;
    };
    assert.equal(await seen('203.0.113.10'), '203.0.113.10');
    assert.equal(await seen('198.18.0.44'), null);
    assert.equal(await seen('198.19.255.1'), null);
  });

  await it('gives one response time for the relay, the one its notices go by', () => {
    const session = {
      activeRoute: 'relay' as const,
      relay: { enrolled: true, network: slow },
      remoteUrl: '',
      latencyMs: 30,
      lanLatencyMs: 4,
      remoteLatencyMs: null,
    };
    assert.equal(routeLatency(session), 1800);
    assert.equal(routeLatency({ ...session, relay: { enrolled: true, network: quiet } }), 30);
    assert.equal(routeLatency({ ...session, activeRoute: 'lan' }), 4);
    assert.equal(routeLatency({ ...session, activeRoute: 'remote' }), 30);
    assert.deepEqual([7, 960, 1840, 12345].map(milliseconds), [
      '7 ms',
      '960 ms',
      '1,840 ms',
      '12,345 ms',
    ]);
  });

  await it('shows what a new measurement found at once', async () => {
    const phone = setup({ enrolled: true });
    await phone.link.attach(phone.router);
    await phone.link.refresh(true);
    assert.deepEqual(phone.link.snapshot().network.handshakes, []);
    await phone.link.measure();
    assert.deepEqual(phone.link.snapshot().network.handshakes, slow.handshakes);
  });

  await it('drops the certificate with the pairing it belongs to', async () => {
    const phone = setup({ enrolled: true });
    await phone.link.attach(phone.router);
    assert.equal(phone.router.getState().relayEnrolled, true);
    await phone.link.forget();
    assert.deepEqual(phone.used, ['remove']);
    assert.equal(phone.stored(), null);
    assert.equal(phone.link.snapshot().enrolled, false);
    assert.equal(phone.router.getState().relayEnrolled, false);
  });
});
