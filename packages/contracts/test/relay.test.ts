import { createECDH, createHash, createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DevicePublicKeySchema,
  EnrollDeviceCertificateRequestSchema,
  ImportRelayTunnelRequestSchema,
  PatchRelayRequestSchema,
  RelayCodeSchema,
  RelayHostSchema,
  RelayStatusSchema,
  buildRelayLink,
  normalizeRelayCode,
  parseRelayLink,
  relayCodeIdInput,
  relayEnrollMessage,
  relayEnrollResponseMessage,
  relayRenewMessage,
} from '../src/index.js';

const CODE = '0123456789ABCDEFGHJKMNPQRS';
const LINK = {
  code: CODE,
  ca_fingerprint: 'ab'.repeat(32),
  relay: { host: 'm.example.com', port: 8443 },
};

describe('relay code', () => {
  it('reads a typed code whatever its case, grouping and look-alike letters', () => {
    expect(normalizeRelayCode('oi23-4567 89ab-cdef-ghjk-mnpq-rs')).toBe(CODE);
    expect(normalizeRelayCode('OL23456789ABCDEFGHJKMNPQRS')).toBe(CODE);
    expect(RelayCodeSchema.safeParse(normalizeRelayCode(CODE.toLowerCase())).success).toBe(true);
    expect(RelayCodeSchema.safeParse(`${CODE}0`).success).toBe(false);
    expect(RelayCodeSchema.safeParse(CODE.replace('S', 'U')).success).toBe(false);
  });
});

describe('relay link', () => {
  it('round-trips', () => {
    const link = buildRelayLink(LINK);
    expect(link).toBe(
      `qiu-creator://relay?v=1&code=${CODE}&ca=${LINK.ca_fingerprint}&host=m.example.com&port=8443`,
    );
    expect(parseRelayLink(link)).toEqual(LINK);
  });

  it.each([
    ['another scheme', (l: string) => l.replace('qiu-creator://', 'https://')],
    ['another version', (l: string) => l.replace('v=1', 'v=2')],
    ['a missing field', (l: string) => l.replace(/&ca=[^&]*/, '')],
    ['a repeated field', (l: string) => `${l}&host=evil.example.com`],
    ['an IP address', (l: string) => l.replace('m.example.com', '127.0.0.1')],
    ['a host with a path', (l: string) => l.replace('m.example.com', 'm.example.com/x')],
    ['a bad port', (l: string) => l.replace('8443', '99999')],
    ['an empty port', (l: string) => l.replace('8443', '')],
  ])('refuses %s', (_name, change) => {
    expect(parseRelayLink(change(buildRelayLink(LINK)))).toBeNull();
  });
});

describe('relay host', () => {
  it.each(['localhost', '10.0.0.1', '-a.example.com', 'a..example.com', 'm.example.com:8443', ''])(
    'refuses %j',
    (host) => {
      expect(RelayHostSchema.safeParse(host).success).toBe(false);
    },
  );
  it('lower-cases', () => {
    expect(RelayHostSchema.parse('M.Example.COM')).toBe('m.example.com');
  });
});

describe('enrollment request', () => {
  it('accepts what a P-256 key and HMAC produce', () => {
    const ecdh = createECDH('prime256v1');
    const request = {
      code_id: 'ab'.repeat(8),
      nonce: randomBytes(16).toString('base64'),
      public_key: ecdh.generateKeys('base64'),
      signature: randomBytes(71).toString('base64'),
      mac: createHmac('sha256', CODE).update('x').digest('base64'),
    };
    expect(EnrollDeviceCertificateRequestSchema.parse(request)).toEqual(request);
    expect(
      EnrollDeviceCertificateRequestSchema.safeParse({
        ...request,
        nonce: randomBytes(8).toString('base64'),
      }).success,
    ).toBe(false);
  });

  it('refuses a compressed or SPKI public key', () => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    for (const key of [
      ecdh.getPublicKey('base64', 'compressed'),
      publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    ]) {
      expect(DevicePublicKeySchema.safeParse(key).success).toBe(false);
    }
  });
});

// Fixed vectors: the phone builds the same strings, so any change here breaks enrolled clients.
describe('signed messages', () => {
  it('are stable', () => {
    expect(createHash('sha256').update(relayCodeIdInput(CODE)).digest('hex').slice(0, 16)).toMatch(
      /^[0-9a-f]{16}$/,
    );
    expect(relayCodeIdInput(CODE)).toBe(`qiu-creator/relay-code-id/v1\n${CODE}`);
    expect(relayEnrollMessage({ device_id: 'd', code_id: 'c', nonce: 'n', public_key: 'p' })).toBe(
      'qiu-creator/relay-enroll/v1\nd\nc\nn\np',
    );
    expect(
      relayEnrollResponseMessage({
        device_id: 'd',
        nonce: 'n',
        certificate_der: 'cert',
        ca_der: 'ca',
        relay: LINK.relay,
      }),
    ).toBe('qiu-creator/relay-enroll-response/v1\nd\nn\ncert\nca\nm.example.com\n8443');
    expect(
      relayRenewMessage({ device_id: 'd', certificate_id: 'c', nonce: 'n', public_key: 'p' }),
    ).toBe('qiu-creator/relay-renew/v1\nd\nc\nn\np');
  });
});

it('a relay change must change something', () => {
  expect(PatchRelayRequestSchema.safeParse({}).success).toBe(false);
  expect(PatchRelayRequestSchema.parse({ enabled: false })).toEqual({ enabled: false });
});

it('the status tells an open listener apart from a working tunnel', () => {
  const status = {
    enabled: true,
    state: 'listening',
    error: null,
    relay: { host: 'm.example.com', port: 8443 },
    local_port: 7421,
    ca_fingerprint: 'a'.repeat(64),
    connections: 0,
    tunnel: 'disconnected',
    check: { checked_at: '2026-12-15T00:00:00.000Z', latency_ms: null, result: 'failed' },
    relay_ip: '203.0.113.9',
    sleep: 'on_battery',
    alerts: [],
  };
  expect(RelayStatusSchema.parse(status)).toEqual(status);
  for (const relay_ip of ['2001:db8::1', null]) {
    expect(RelayStatusSchema.safeParse({ ...status, relay_ip }).success).toBe(true);
  }
  // Rule text is built from it, so nothing but an address may pass.
  expect(RelayStatusSchema.safeParse({ ...status, relay_ip: 'm.example.com' }).success).toBe(false);
  expect(RelayStatusSchema.safeParse({ ...status, tunnel: undefined }).success).toBe(false);
});

it('a tunnel import takes an address and a one-line token, and nothing else', () => {
  const input = {
    relay: LINK.relay,
    server_ip: '203.0.113.9',
    server_port: 7000,
    token: 'a-test-token-of-enough-length',
    ca_cert: 'ca',
    client_cert: 'cert',
    client_key: 'key',
  };
  const accepts = (change: object): boolean =>
    ImportRelayTunnelRequestSchema.safeParse({ ...input, ...change }).success;
  expect(accepts({})).toBe(true);
  expect(accepts({ server_ip: '2001:db8::1' })).toBe(true);
  expect(accepts({ server_ip: 'm.example.com' })).toBe(false);
  expect(accepts({ server_port: 0 })).toBe(false);
  for (const token of [
    'short',
    'a-test-token\nwith = "a second line"',
    'has a space in the middle',
  ]) {
    expect(accepts({ token })).toBe(false);
  }
  expect(accepts({ client_key: '' })).toBe(false);
  expect(accepts({ ca_cert: 'x'.repeat(16_385) })).toBe(false);
  expect(accepts({ enabled: true })).toBe(false);
});
