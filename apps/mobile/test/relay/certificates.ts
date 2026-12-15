/**
 * Throwaway X.509 certificates for tests, written by hand because Node can read certificates but
 * not issue them, and tests need ones no sensible tool would make (expired, no purpose, …).
 */
import {
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  X509Certificate,
  type KeyObject,
} from 'node:crypto';

const tlv = (tag: number, ...parts: Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts);
  const { length } = body;
  // The shortest form is mandatory: Security framework refuses anything longer.
  const size =
    length < 0x80 ? [length] : length < 0x100 ? [0x81, length] : [0x82, length >> 8, length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const seq = (...parts: Uint8Array[]): Buffer => tlv(0x30, ...parts);
const oid = (hex: string): Buffer => tlv(0x06, Buffer.from(hex, 'hex'));
const int = (bytes: Uint8Array): Buffer => tlv(0x02, bytes);
const bits = (bytes: Uint8Array, unused = 0): Buffer => tlv(0x03, Buffer.from([unused]), bytes);
const TRUE = tlv(0x01, Buffer.from([0xff]));

const name = (cn: string): Buffer =>
  seq(tlv(0x31, seq(oid('550403'), tlv(0x0c, Buffer.from(cn, 'utf8')))));
/** UTCTime, as RFC 5280 requires for dates before 2050. */
const time = (at: Date): Buffer =>
  tlv(
    0x17,
    Buffer.from(
      at
        .toISOString()
        .replace(/[-:T]|\.\d+/g, '')
        .slice(2),
      'latin1',
    ),
  );
const extension = (id: string, value: Uint8Array, critical = false): Buffer =>
  seq(oid(id), ...(critical ? [TRUE] : []), tlv(0x04, value));

const ECDSA_SHA256 = seq(oid('2a8648ce3d040302'));
const PURPOSES = { server: '2b06010505070301', client: '2b06010505070302' };

export interface Issued {
  der: Buffer;
  pem: string;
  key: KeyObject | null;
}

export interface Authority extends Issued {
  name: string;
  key: KeyObject;
}

interface Request {
  cn: string;
  dns?: string[];
  purpose?: keyof typeof PURPOSES | null;
  ca?: boolean;
  notBefore?: Date;
  notAfter?: Date;
  /** Certify this key instead of a new one (the phone keeps its private key). */
  publicKey?: KeyObject;
}

const DAY = 86_400_000;

/**
 * macOS's openssl drops a leading zero from the key in a PKCS#12 file, and Security then reads no
 * identity from it. Only tests pack keys that way.
 */
function newKey(): { publicKey: KeyObject; privateKey: KeyObject } {
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { d = '' } = pair.privateKey.export({ format: 'jwk' });
  return Buffer.from(d, 'base64url')[0] === 0 ? newKey() : pair;
}

function build(request: Request, issuer: Authority | null): Issued {
  const pair =
    request.publicKey === undefined ? newKey() : { publicKey: request.publicKey, privateKey: null };
  const signer = issuer?.key ?? pair.privateKey;
  if (signer === null) throw new Error('a self-signed certificate needs its own key');
  const extensions = [
    extension('551d13', request.ca === true ? seq(TRUE) : seq(), true),
    extension(
      '551d0f',
      request.ca === true ? bits(Buffer.from([0x06]), 1) : bits(Buffer.from([0x80]), 7),
      true,
    ),
  ];
  if (request.purpose != null)
    extensions.push(extension('551d25', seq(oid(PURPOSES[request.purpose]))));
  if (request.dns !== undefined) {
    extensions.push(extension('551d11', seq(...request.dns.map((d) => tlv(0x82, Buffer.from(d))))));
  }
  const serial = randomBytes(16);
  serial[0] = 0x01;
  const body = seq(
    tlv(0xa0, int(Buffer.from([2]))),
    int(serial),
    ECDSA_SHA256,
    name(issuer?.name ?? request.cn),
    seq(
      time(request.notBefore ?? new Date(Date.now() - DAY)),
      time(request.notAfter ?? new Date(Date.now() + 397 * DAY - 2 * DAY)),
    ),
    name(request.cn),
    pair.publicKey.export({ format: 'der', type: 'spki' }),
    tlv(0xa3, seq(...extensions)),
  );
  const der = seq(body, ECDSA_SHA256, bits(sign('sha256', body, signer)));
  return { der, pem: toPem(der), key: pair.privateKey };
}

const toPem = (der: Buffer): string =>
  `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/(.{64})(?!$)/g, '$1\n')}\n-----END CERTIFICATE-----\n`;

export function makeAuthority(
  cn = 'Test relay CA',
  dates: Pick<Request, 'notBefore' | 'notAfter'> = {},
  parent: Authority | null = null,
): Authority {
  const issued = build(
    { cn, ca: true, notAfter: new Date(Date.now() + 3650 * DAY), ...dates },
    parent,
  );
  if (issued.key === null) throw new Error('unreachable');
  return { ...issued, key: issued.key, name: cn };
}

export const issueServer = (
  ca: Authority,
  host: string,
  overrides: Partial<Request> = {},
): Issued => build({ cn: host, dns: [host], purpose: 'server', ...overrides }, ca);

export const issueDevice = (ca: Authority, overrides: Partial<Request> = {}): Issued =>
  build({ cn: 'device', purpose: 'client', ...overrides }, ca);

/** A key in the form the phone sends it: an uncompressed P-256 point in base64. */
export function publicKeyFromPoint(base64: string): KeyObject {
  const header = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');
  return createPublicKey({
    key: Buffer.concat([header, Buffer.from(base64, 'base64')]),
    format: 'der',
    type: 'spki',
  });
}

/** Whether `ca` signed this certificate and it certifies the public half of `key`. */
export function isIssuedFor(certificate: Buffer, key: KeyObject, ca: Buffer): boolean {
  const parsed = new X509Certificate(certificate);
  return parsed.verify(new X509Certificate(ca).publicKey) && parsed.checkPrivateKey(key);
}
