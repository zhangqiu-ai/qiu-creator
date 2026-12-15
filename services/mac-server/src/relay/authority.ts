import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import * as x509 from '@peculiar/x509';

/**
 * The relay's private CA (docs/mobile-relay-plan.md §3–4). The phone trusts
 * this CA and nothing else, and the relay listener trusts only certificates it
 * issued. Keys are P-256 and live in the Keychain, never in SQLite, backups or
 * logs. This module is loaded only when the relay is used.
 */
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' } as const;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Tolerates a phone whose clock is slightly behind the Mac's. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export const CA_DAYS = 3650;
export const LEAF_DAYS = 397;
/** The server certificate is replaced this long before it expires. */
export const SERVER_RENEW_DAYS = 60;

/** The global `crypto`'s own key type: the Mac app compiles this file with the DOM's. */
type WebKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

/** A certificate and its private key, as stored in the Keychain. */
export interface KeyPairPem {
  key: string;
  cert: string;
}

export interface IssuedCertificate {
  der: Buffer;
  serial: string;
  fingerprint: string;
  expiresAt: Date;
}

const sha256Hex = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

export function derOf(pem: string): Buffer {
  return Buffer.from(new x509.X509Certificate(pem).rawData);
}

export function fingerprintOf(pem: string): string {
  return sha256Hex(derOf(pem));
}

/** 127 random bits: positive, never zero, and unique without a counter. */
function newSerial(): string {
  const bytes = randomBytes(16);
  bytes[0] = ((bytes[0] ?? 0) & 0x3f) | 0x40;
  return bytes.toString('hex');
}

function validity(now: number, days: number): { notBefore: Date; notAfter: Date } {
  return {
    notBefore: new Date(now - CLOCK_SKEW_MS),
    // X.509 times have whole seconds.
    notAfter: new Date(Math.floor((now + days * DAY_MS) / 1000) * 1000),
  };
}

async function toPem(cert: x509.X509Certificate, key: WebKey): Promise<KeyPairPem> {
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', key));
  return { key: x509.PemConverter.encode(pkcs8, 'PRIVATE KEY'), cert: cert.toString('pem') };
}

export async function createAuthority(now: number): Promise<KeyPairPem> {
  const keys = await crypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: newSerial(),
    name: 'CN=qiu-creator relay CA',
    ...validity(now, CA_DAYS),
    signingAlgorithm: ALGORITHM,
    keys,
    extensions: [
      new x509.BasicConstraintsExtension(true, 0, true),
      new x509.KeyUsagesExtension(
        x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign,
        true,
      ),
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
    ],
  });
  return toPem(cert, keys.privateKey);
}

async function issue(
  ca: KeyPairPem,
  publicKey: WebKey,
  subject: string,
  usage: x509.ExtendedKeyUsage,
  now: number,
  extra: x509.Extension[] = [],
): Promise<x509.X509Certificate> {
  const issuer = new x509.X509Certificate(ca.cert);
  const signingKey = await crypto.subtle.importKey(
    'pkcs8',
    Buffer.from(x509.PemConverter.decodeFirst(ca.key)),
    ALGORITHM,
    false,
    ['sign'],
  );
  return x509.X509CertificateGenerator.create({
    serialNumber: newSerial(),
    subject,
    issuer: issuer.subject,
    ...validity(now, LEAF_DAYS),
    signingAlgorithm: ALGORITHM,
    publicKey,
    signingKey,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([usage], true),
      await x509.AuthorityKeyIdentifierExtension.create(issuer.publicKey),
      await x509.SubjectKeyIdentifierExtension.create(publicKey),
      ...extra,
    ],
  });
}

export async function issueServerCertificate(
  ca: KeyPairPem,
  host: string,
  now: number,
): Promise<KeyPairPem> {
  const keys = await crypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
  const cert = await issue(
    ca,
    keys.publicKey,
    `CN=${host}`,
    x509.ExtendedKeyUsage.serverAuth,
    now,
    [new x509.SubjectAlternativeNameExtension([{ type: 'dns', value: host }])],
  );
  return toPem(cert, keys.privateKey);
}

/** Whether a stored server certificate still fits `ca` and `host` and is not about to expire. */
export async function serverCertificateFits(
  pair: KeyPairPem,
  ca: KeyPairPem,
  host: string,
  now: number,
): Promise<boolean> {
  const cert = new x509.X509Certificate(pair.cert);
  const names = cert.getExtension(x509.SubjectAlternativeNameExtension)?.names.items ?? [];
  return (
    names.some((n) => n.type === 'dns' && n.value === host) &&
    cert.notAfter.getTime() - now > SERVER_RENEW_DAYS * DAY_MS &&
    (await cert.verify({
      publicKey: new x509.X509Certificate(ca.cert).publicKey,
      signatureOnly: true,
    }))
  );
}

/** `publicKey`: uncompressed P-256 point. The subject only names the device; SQLite decides. */
export async function issueDeviceCertificate(
  ca: KeyPairPem,
  publicKey: Buffer,
  deviceId: string,
  now: number,
): Promise<IssuedCertificate> {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(publicKey), ALGORITHM, true, [
    'verify',
  ]);
  const cert = await issue(ca, key, `CN=${deviceId}`, x509.ExtendedKeyUsage.clientAuth, now);
  const der = Buffer.from(cert.rawData);
  return {
    der,
    serial: cert.serialNumber.toLowerCase(),
    fingerprint: sha256Hex(der),
    expiresAt: cert.notAfter,
  };
}
