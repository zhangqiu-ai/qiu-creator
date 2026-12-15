import assert from 'node:assert/strict';
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import { registerHooks } from 'node:module';
import { beforeEach, describe, it } from 'node:test';
import type { CreatorHubRelayApi } from '@qiu-creator/api-client';
import type {
  DeviceCertificate,
  EnrollDeviceCertificateResponse,
  RenewDeviceCertificateResponse,
} from '@qiu-creator/contracts';
import { RelayGateway } from '../src/lib/relayGateway.ts';
import type {
  RelayCredential,
  RelayCredentialInput,
  RelayNative,
  RelayRenewalInput,
} from '../src/lib/relayNative.ts';
import {
  isIssuedFor,
  issueDevice,
  makeAuthority,
  publicKeyFromPoint,
  type Authority,
} from './relay/certificates.ts';

// Workspace packages import their TypeScript files as `.js`, which only bundlers resolve.
registerHooks({
  resolve: (specifier, context, nextResolve) => {
    const isSource =
      specifier.startsWith('.') && context.parentURL?.includes('/packages/') === true;
    return nextResolve(isSource ? specifier.replace(/\.js$/, '.ts') : specifier, context);
  },
});
const {
  EnrollDeviceCertificateRequestSchema,
  RenewDeviceCertificateRequestSchema,
  relayCodeIdInput,
  relayEnrollMessage,
  relayEnrollResponseMessage,
  relayRenewMessage,
} = await import('@qiu-creator/contracts');
const { buildRelayLink } = await import('@qiu-creator/contracts');
const { enrollForRelay, readRelayInvitation, relayRenewalDue, renewRelayCertificate } =
  await import('../src/lib/relayEnrollment.ts');

const CODE = '0123456789ABCDEFGHJKMNPQRS';
const DEVICE = '0197a000-0000-7000-8000-000000000001';
const ca = makeAuthority();
const expected = {
  ca_fingerprint: createHash('sha256').update(ca.der).digest('hex'),
  relay: { host: 'm.example.com', port: 8443 },
};
const scanned = { code: CODE, expected };
const typed = { code: CODE, expected: null };
const hmac = (key: string, message: string): string =>
  createHmac('sha256', key).update(message).digest('base64');

/** The Swift module's behaviour with Node's crypto in place of the Secure Enclave. */
class FakeNative implements RelayNative {
  private made = 0;
  keys = new Map<string, KeyObject>();
  installed: RelayCredentialInput | null = null;
  replaced: RelayCredentialInput | null = null;
  ensure = (): Promise<string | null> => Promise.resolve(null);
  stop = (): Promise<void> => Promise.resolve();
  lastFailure = (): Promise<null> => Promise.resolve(null);
  remove = (): Promise<void> => Promise.resolve();
  credential = (): Promise<RelayCredential | null> => {
    if (this.installed === null) return Promise.resolve(null);
    const { keyId, certificateId, renewAfter, host, port, caDer } = this.installed;
    return Promise.resolve({ keyId, certificateId, renewAfter, host, port: String(port), caDer });
  };
  createKey = (): Promise<{ keyId: string; publicKey: string }> => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const keyId = `key-${this.made++}`;
    this.keys.set(keyId, privateKey);
    const point = publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
    return Promise.resolve({ keyId, publicKey: point.toString('base64') });
  };
  sign = (keyId: string, message: string): Promise<string> => {
    const key = this.keys.get(keyId);
    if (key === undefined) return Promise.reject(new Error('unknown key'));
    return Promise.resolve(sign('sha256', Buffer.from(message), key).toString('base64'));
  };
  install = (input: RelayCredentialInput): Promise<void> => this.store(input);
  installRenewal = (input: RelayRenewalInput): Promise<void> => {
    if (this.installed === null) return Promise.reject(new Error('not enrolled'));
    this.replaced = this.installed;
    return this.store({ ...this.installed, ...input });
  };
  discardUnused = (): Promise<void> => {
    const used = [this.installed?.keyId, this.replaced?.keyId];
    for (const id of this.keys.keys()) if (!used.includes(id)) this.keys.delete(id);
    return Promise.resolve();
  };
  /** The check that RelayTrust.isOurDeviceCertificate does; relay-gateway.test.ts covers that one. */
  private store(input: RelayCredentialInput): Promise<void> {
    const key = this.keys.get(input.keyId);
    const [certificate, authority] = [input.certificateDer, input.caDer].map((der) =>
      Buffer.from(der, 'base64'),
    );
    if (
      key === undefined ||
      certificate === undefined ||
      authority === undefined ||
      !isIssuedFor(certificate, key, authority)
    ) {
      return Promise.reject(new Error('not our certificate'));
    }
    this.installed = input;
    return Promise.resolve();
  }
  randomBytes = (count: number): Promise<string> =>
    Promise.resolve(randomBytes(count).toString('base64'));
  sha256 = (base64: string): Promise<string> =>
    Promise.resolve(createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex'));
  sha256Text = (text: string): Promise<string> =>
    Promise.resolve(createHash('sha256').update(text).digest('hex'));
  hmac = (key: string, message: string): Promise<string> => Promise.resolve(hmac(key, message));
}

const record = (id: string): DeviceCertificate => ({
  id,
  device_id: DEVICE,
  serial: '01',
  fingerprint: 'ab'.repeat(32),
  status: 'pending',
  created_at: '2026-12-15T00:00:00.000Z',
  expires_at: '2028-01-16T00:00:00.000Z',
  renew_after: '2027-02-13T00:00:00.000Z',
  last_used_at: null,
  revoked_at: null,
});

const FIRST = '0197a000-0000-7000-8000-000000000002';
const SECOND = '0197a000-0000-7000-8000-000000000003';

interface MacOptions {
  /** Someone on the LAN changing the answer, who cannot make a new proof. */
  tamper?: (answer: EnrollDeviceCertificateResponse) => EnrollDeviceCertificateResponse;
  /** What the proven answer contains, for a Mac that knows the code but makes a mistake. */
  issuer?: Authority;
  caDer?: Buffer;
  certifyOtherKey?: boolean;
  fail?: Error;
}

/** Checks requests the way the Mac must, then answers. */
function mac({
  tamper = (a) => a,
  issuer = ca,
  caDer = ca.der,
  certifyOtherKey = false,
  fail,
}: MacOptions = {}): Pick<CreatorHubRelayApi, 'ownCertificates' | 'enroll' | 'renew'> {
  let currentKey: KeyObject | null = null;
  const check = (key: KeyObject | null, message: string, signature: string): void => {
    assert.ok(key !== null);
    assert.ok(verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64')));
  };
  const certify = (point: string): string => {
    currentKey = publicKeyFromPoint(point);
    const options = certifyOtherKey ? {} : { publicKey: currentKey };
    return issueDevice(issuer, options).der.toString('base64');
  };
  const orFail = <T>(answer: T): Promise<T> =>
    fail === undefined ? Promise.resolve(answer) : Promise.reject(fail);
  return {
    ownCertificates: () => Promise.resolve({ device_id: DEVICE, items: [] }),
    enroll: (input) => {
      const request = EnrollDeviceCertificateRequestSchema.parse(input);
      assert.equal(JSON.stringify(request).includes(CODE), false, 'the code never travels');
      const id = createHash('sha256').update(relayCodeIdInput(CODE)).digest('hex').slice(0, 16);
      assert.equal(request.code_id, id);
      const message = relayEnrollMessage({ device_id: DEVICE, ...request });
      check(publicKeyFromPoint(request.public_key), message, request.signature);
      assert.equal(request.mac, hmac(CODE, message));
      const answer = {
        certificate_der: certify(request.public_key),
        ca_der: caDer.toString('base64'),
        relay: expected.relay,
      };
      return orFail(
        tamper({
          ...answer,
          certificate: record(FIRST),
          mac: hmac(
            CODE,
            relayEnrollResponseMessage({ device_id: DEVICE, nonce: request.nonce, ...answer }),
          ),
        }),
      );
    },
    renew: (input) => {
      const request = RenewDeviceCertificateRequestSchema.parse(input);
      assert.equal(request.certificate_id, FIRST);
      const message = relayRenewMessage({ device_id: DEVICE, ...request });
      check(currentKey, message, request.current_signature);
      check(publicKeyFromPoint(request.public_key), message, request.signature);
      return Promise.resolve({
        certificate: record(SECOND),
        certificate_der: certify(request.public_key),
      });
    },
  };
}

/** The part of `ApiError` that says why; Node cannot load the class itself. */
const refusal = (code: string): Error => Object.assign(new Error('refused'), { code });

void describe('relay invitation', () => {
  const link = { code: CODE, ...expected };

  void it('reads the link of the QR code', () => {
    assert.deepEqual(readRelayInvitation(` ${buildRelayLink(link)}\n`), scanned);
  });

  void it('reads a typed code with separators, lower case and look-alike letters', () => {
    assert.deepEqual(readRelayInvitation('o123-4567 89ab-cdef ghjk-mnpq-rs'), typed);
    assert.deepEqual(readRelayInvitation('0l23456789ABCDEFGHJKMNPQRS'), typed);
  });

  void it('reads nothing else', () => {
    for (const text of [
      '',
      CODE.slice(1),
      `${CODE}0`,
      buildRelayLink(link).replace('v=1', 'v=2'),
    ]) {
      assert.equal(readRelayInvitation(text), null);
    }
  });
});

void describe('relay enrollment', () => {
  let native = new FakeNative();
  beforeEach(() => {
    native = new FakeNative();
  });
  const assertNothingKept = (): void => {
    assert.equal(native.installed, null);
    assert.equal(native.keys.size, 0, 'the new key must be deleted');
  };

  for (const [title, invitation] of [
    ['a scanned link', scanned],
    ['a typed code', typed],
  ] as const) {
    void it(`proves both sides with ${title}, then stores the certificate`, async () => {
      await enrollForRelay(mac(), native, invitation);
      assert.equal(native.installed?.certificateId, FIRST);
      assert.equal(native.installed.host, 'm.example.com');
      assert.equal(native.installed.port, 8443);
      assert.equal(native.installed.caDer, ca.der.toString('base64'));
    });
  }

  const impostor = makeAuthority();
  const impostorDer = impostor.der.toString('base64');
  for (const [title, tamper] of [
    ['a CA swapped on the way', (a) => ({ ...a, ca_der: impostorDer })],
    [
      'a certificate swapped on the way',
      (a) => ({ ...a, certificate_der: issueDevice(ca).der.toString('base64') }),
    ],
    ['another relay host', (a) => ({ ...a, relay: { host: 'evil.example.com', port: 8443 } })],
    ['another relay port', (a) => ({ ...a, relay: { host: 'm.example.com', port: 8444 } })],
    ['a wrong proof', (a) => ({ ...a, mac: hmac('wrong', 'x') })],
  ] satisfies [string, NonNullable<MacOptions['tamper']>][]) {
    void it(`keeps nothing after ${title}, even with only a typed code`, async () => {
      await assert.rejects(enrollForRelay(mac({ tamper }), native, typed), {
        problem: 'mac_not_proven',
      });
      assertNothingKept();
    });
  }

  for (const [title, wrong] of [
    ['CA', { ...expected, ca_fingerprint: 'ab'.repeat(32) }],
    ['host', { ...expected, relay: { host: 'other.example.com', port: 8443 } }],
    ['port', { ...expected, relay: { host: 'm.example.com', port: 8444 } }],
  ] as const) {
    void it(`checks the ${title} against the QR code even with a valid proof`, async () => {
      await assert.rejects(enrollForRelay(mac(), native, { code: CODE, expected: wrong }), {
        problem: 'mac_not_proven',
      });
      assertNothingKept();
    });
  }

  void it('keeps nothing when the proven certificate is from another CA or for another key', async () => {
    for (const options of [{ issuer: impostor }, { certifyOtherKey: true }]) {
      await assert.rejects(enrollForRelay(mac(options), native, typed), /not our certificate/);
      assertNothingKept();
    }
  });

  for (const [code, problem] of [
    ['invalid_relay_code', 'code_invalid'],
    ['relay_certificate_invalid', 'enroll_again'],
    ['relay_unavailable', 'relay_off'],
  ] as const) {
    void it(`reports ${code} as ${problem} and keeps nothing`, async () => {
      const server = mac({ fail: refusal(code) });
      await assert.rejects(enrollForRelay(server, native, scanned), { problem });
      assertNothingKept();
    });
  }

  void it('passes other failures on, deletes the new key and never mentions the code', async () => {
    const failure = new Error('offline');
    await assert.rejects(enrollForRelay(mac({ fail: failure }), native, scanned), (err) => {
      assert.equal(err, failure);
      return true;
    });
    assertNothingKept();
    await assert.rejects(
      enrollForRelay(mac({ tamper: (a) => ({ ...a, mac: hmac('x', 'x') }) }), native, scanned),
      (err: Error) => !`${err.message}${err.stack ?? ''}${JSON.stringify(err)}`.includes(CODE),
    );
  });

  void it('runs overlapping attempts one after the other', async () => {
    const results = await Promise.allSettled([
      enrollForRelay(mac({ fail: new Error('offline') }), native, scanned),
      enrollForRelay(mac(), native, scanned),
    ]);
    assert.deepEqual(
      results.map((r) => r.status),
      ['rejected', 'fulfilled'],
    );
    assert.equal(native.keys.size, 1);
  });
});

void describe('relay renewal', () => {
  let native = new FakeNative();
  beforeEach(() => {
    native = new FakeNative();
  });

  void it('needs an enrollment first', async () => {
    await assert.rejects(renewRelayCertificate(mac(), native), { problem: 'not_enrolled' });
  });

  void it('signs with both keys and keeps the replaced certificate, the CA and the address', async () => {
    const server = mac();
    await enrollForRelay(server, native, scanned);
    const before = native.installed;
    await renewRelayCertificate(server, native);
    assert.equal(native.installed?.certificateId, SECOND);
    assert.notEqual(native.installed.keyId, before?.keyId);
    assert.equal(native.installed.caDer, before?.caDer);
    assert.equal(native.installed.host, before?.host);
    assert.equal(native.replaced, before);
    assert.equal(native.keys.size, 2);
  });

  const other = makeAuthority();
  const swap =
    (issuer: Authority) =>
    (answer: RenewDeviceCertificateResponse): RenewDeviceCertificateResponse => ({
      ...answer,
      certificate_der: issueDevice(issuer).der.toString('base64'),
    });
  const refuse = (error: Error) => (): never => {
    throw error;
  };
  for (const [title, change, problem] of [
    ['a certificate from another CA', swap(other), /not our certificate/],
    ['a certificate for another key', swap(ca), /not our certificate/],
    ['a refusal', refuse(refusal('relay_certificate_invalid')), { problem: 'enroll_again' }],
    ['a lost connection', refuse(new Error('offline')), /offline/],
  ] as const) {
    void it(`keeps using the current certificate after ${title}`, async () => {
      const server = mac();
      await enrollForRelay(server, native, scanned);
      const before = native.installed;
      const renew: typeof server.renew = async (input) => change(await server.renew(input));
      await assert.rejects(renewRelayCertificate({ ...server, renew }, native), problem);
      assert.equal(native.installed, before);
      assert.deepEqual([...native.keys.keys()], [before?.keyId], 'the new key must be deleted');
    });
  }

  void it('knows when renewal is due', () => {
    const due = '2027-02-13T00:00:00.000Z';
    assert.equal(relayRenewalDue(due, new Date('2027-02-12T23:59:59Z')), false);
    assert.equal(relayRenewalDue(due, new Date('2027-02-13T00:00:00Z')), true);
  });
});

void describe('relay gateway in the app', () => {
  const appState = (): {
    emit: (state: string) => void;
    addEventListener: (type: 'change', l: (state: string) => void) => { remove: () => void };
  } => {
    const listeners = new Set<(state: string) => void>();
    return {
      emit: (state) => {
        for (const listener of listeners) listener(state);
      },
      addEventListener: (_type, listener) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      },
    };
  };
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  void it('checks at launch and on every return to the foreground, and follows a new address', async () => {
    const urls = ['http://127.0.0.1:1/_g/a', 'http://127.0.0.1:2/_g/b'];
    let calls = 0;
    const gateway = new RelayGateway({ ensure: () => Promise.resolve(urls[calls++] ?? null) });
    const state = appState();
    const stop = gateway.watch(state);
    await settle();
    assert.equal(gateway.baseUrl, urls[0]);
    state.emit('inactive');
    state.emit('background');
    await settle();
    assert.equal(calls, 1);
    state.emit('active');
    await settle();
    assert.equal(gateway.baseUrl, urls[1]);
    stop();
    state.emit('active');
    await settle();
    assert.equal(calls, 2);
  });

  void it('stays off without a certificate, without the module, or when it cannot start', async () => {
    for (const native of [
      null,
      { ensure: () => Promise.resolve(null) },
      { ensure: () => Promise.reject(new Error('x')) },
    ]) {
      const gateway = new RelayGateway(native);
      assert.equal(await gateway.ensure(), null);
      assert.equal(gateway.baseUrl, null);
    }
  });

  void it('shares one check between overlapping callers', async () => {
    let calls = 0;
    const gateway = new RelayGateway({
      ensure: () => {
        calls += 1;
        return Promise.resolve('http://127.0.0.1:1/_g/a');
      },
    });
    await Promise.all([gateway.ensure(), gateway.ensure()]);
    assert.equal(calls, 1);
  });
});
