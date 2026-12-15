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
  RelayLink,
} from '@qiu-creator/contracts';
import { RelayGateway } from '../src/lib/relayGateway.ts';
import type { RelayCredential, RelayCredentialInput, RelayNative } from '../src/lib/relayNative.ts';
import { issueDevice, makeAuthority, publicKeyFromPoint } from './relay/certificates.ts';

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
const { enrollForRelay, relayRenewalDue, renewRelayCertificate } =
  await import('../src/lib/relayEnrollment.ts');

const CODE = '0123456789ABCDEFGHJKMNPQRS';
const DEVICE = '0197a000-0000-7000-8000-000000000001';
const ca = makeAuthority();
const link: RelayLink = {
  code: CODE,
  ca_fingerprint: createHash('sha256').update(ca.der).digest('hex'),
  relay: { host: 'm.example.com', port: 8443 },
};
const hmac = (key: string, message: string): string =>
  createHmac('sha256', key).update(message).digest('base64');

/** The Swift module's behaviour with Node's crypto in place of the Secure Enclave. */
class FakeNative implements RelayNative {
  keys = new Map<string, KeyObject>();
  installed: RelayCredentialInput | null = null;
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
    const keyId = `key-${this.keys.size}`;
    this.keys.set(keyId, privateKey);
    const point = publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
    return Promise.resolve({ keyId, publicKey: point.toString('base64') });
  };
  sign = (keyId: string, message: string): Promise<string> => {
    const key = this.keys.get(keyId);
    if (key === undefined) return Promise.reject(new Error('unknown key'));
    return Promise.resolve(sign('sha256', Buffer.from(message), key).toString('base64'));
  };
  install = (input: RelayCredentialInput): Promise<void> => {
    this.installed = input;
    return Promise.resolve();
  };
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

/** Checks requests the way the Mac must, then answers; `tamper` plays someone on the LAN. */
function mac(
  tamper: (answer: EnrollDeviceCertificateResponse) => EnrollDeviceCertificateResponse = (a) => a,
): Pick<CreatorHubRelayApi, 'ownCertificates' | 'enroll' | 'renew'> {
  let currentKey: KeyObject | null = null;
  const check = (key: KeyObject | null, message: string, signature: string): void => {
    assert.ok(key !== null);
    assert.ok(verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64')));
  };
  const certify = (point: string): string => {
    currentKey = publicKeyFromPoint(point);
    return issueDevice(ca, { publicKey: currentKey }).der.toString('base64');
  };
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
        ca_der: ca.der.toString('base64'),
        relay: link.relay,
      };
      return Promise.resolve(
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

void describe('relay enrollment', () => {
  let native = new FakeNative();
  beforeEach(() => {
    native = new FakeNative();
  });

  void it('proves both sides with the code, then stores the certificate', async () => {
    await enrollForRelay(mac(), native, link);
    assert.equal(native.installed?.certificateId, FIRST);
    assert.equal(native.installed.host, 'm.example.com');
    assert.equal(native.installed.port, 8443);
    assert.equal(native.installed.caDer, ca.der.toString('base64'));
  });

  const impostor = makeAuthority();
  const impostorDer = impostor.der.toString('base64');
  for (const [title, tamper] of [
    ['a CA swapped on the way', (a) => ({ ...a, ca_der: impostorDer })],
    ['a certificate swapped on the way', (a) => ({ ...a, certificate_der: impostorDer })],
    ['another relay address', (a) => ({ ...a, relay: { host: 'evil.example.com', port: 8443 } })],
    ['a missing proof', (a) => ({ ...a, mac: hmac('wrong', 'x') })],
  ] satisfies [string, Parameters<typeof mac>[0]][]) {
    void it(`stores nothing after ${title}`, async () => {
      await assert.rejects(enrollForRelay(mac(tamper), native, link), {
        problem: 'mac_not_proven',
      });
      assert.equal(native.installed, null);
    });
  }

  void it('checks the CA and address against the QR code even with a valid proof', async () => {
    for (const other of [
      { ...link, ca_fingerprint: 'ab'.repeat(32) },
      { ...link, relay: { host: 'other.example.com', port: 8443 } },
      { ...link, relay: { host: 'm.example.com', port: 8444 } },
    ]) {
      await assert.rejects(enrollForRelay(mac(), native, other), { problem: 'mac_not_proven' });
    }
    assert.equal(native.installed, null);
  });

  void it('renews with both keys and keeps the pinned CA and address', async () => {
    const server = mac();
    await assert.rejects(renewRelayCertificate(server, native), { problem: 'not_enrolled' });
    await enrollForRelay(server, native, link);
    const before = native.installed;
    await renewRelayCertificate(server, native);
    assert.equal(native.installed?.certificateId, SECOND);
    assert.notEqual(native.installed.keyId, before?.keyId);
    assert.equal(native.installed.caDer, before?.caDer);
    assert.equal(native.installed.host, before?.host);
  });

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
