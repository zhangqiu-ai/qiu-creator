import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import net, { type LookupFunction } from 'node:net';
import tls from 'node:tls';
import type { RelayCheck, RelayEndpoint } from '@qiu-creator/contracts';
import { issueDeviceCertificate, type KeyPairPem } from './authority.js';

/** Direct is about 45 ms each way; through a proxy 1.5–5 s was measured (plan §2.2). */
const SLOW_MS = 300;
const SAMPLES = 3;
const TIMEOUT_MS = 5_000;
/** The listener answers the check with this and hangs up. */
export const SELF_CHECK_REPLY = 'ok';

/**
 * The Mac calling itself from outside. The certificate lives in memory and is
 * not in SQLite, so the listener accepts it for nothing but `SELF_CHECK_REPLY`.
 */
export interface SelfCheckIdentity extends KeyPairPem {
  ca: string;
  fingerprint: string;
}

export async function selfCheckIdentity(ca: KeyPairPem, now: number): Promise<SelfCheckIdentity> {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x = '', y = '' } = publicKey.export({ format: 'jwk' });
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x, 'base64url'),
    Buffer.from(y, 'base64url'),
  ]);
  const { der, fingerprint } = await issueDeviceCertificate(ca, point, 'self-check', now);
  return {
    ca: ca.cert,
    key: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    cert: new X509Certificate(der).toString(),
    fingerprint,
  };
}

export interface CheckOutcome extends Omit<RelayCheck, 'checked_at'> {
  /** Why connections failed, in words for the log: never an address, a name or a certificate. */
  failures: string[];
}

/**
 * The whole way: DNS, relay, tunnel, TLS with our own CA, and our listener's
 * answer. `failed` once `giveUpAfter` of the three connections failed.
 */
export async function checkRelay(
  relay: RelayEndpoint,
  identity: SelfCheckIdentity,
  lookup?: LookupFunction,
  giveUpAfter = 2,
): Promise<CheckOutcome> {
  const samples: number[] = [];
  const failures: string[] = [];
  for (let i = 0; i < SAMPLES; i += 1) {
    try {
      samples.push(await handshake(relay, identity, lookup));
    } catch (err) {
      failures.push(err instanceof CheckError ? err.message : 'other');
      if (failures.length >= giveUpAfter) return { latency_ms: null, result: 'failed', failures };
    }
  }
  samples.sort((a, b) => a - b);
  const latency = Math.round(samples[Math.floor((samples.length - 1) / 2)] ?? 0);
  return { latency_ms: latency, result: latency > SLOW_MS ? 'slow' : 'ok', failures };
}

type Stage = 'connecting' | 'in the handshake' | 'waiting for the answer';

class CheckError extends Error {}

/** Only fixed words: the messages of Node and OpenSSL hold addresses and certificate names. */
function reasonOf(err: Error, stage: Stage): CheckError {
  if (err instanceof CheckError) return err;
  const { code = '', syscall } = err as NodeJS.ErrnoException;
  if (syscall === 'getaddrinfo' || code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new CheckError('dns');
  }
  if (code === 'ETIMEDOUT') return new CheckError(`timeout ${stage}`);
  if (code === 'ECONNREFUSED') return new CheckError('refused');
  if (code === 'ECONNRESET' || code === 'EPIPE') return new CheckError(`closed ${stage}`);
  if (/^E[A-Z]+$/.test(code)) return new CheckError(`network ${code}`);
  return new CheckError(stage === 'connecting' ? 'other' : `tls ${stage}`);
}

/**
 * Time of the TLS handshake alone: a local proxy answers the TCP connect by
 * itself, so only the handshake shows the real distance.
 */
function handshake(
  { host, port }: RelayEndpoint,
  identity: SelfCheckIdentity,
  lookup?: LookupFunction,
): Promise<number> {
  return new Promise((resolve, reject) => {
    let stage: Stage = 'connecting';
    const raw = net.connect({ host, port, ...(lookup === undefined ? {} : { lookup }) });
    // The first reason counts; destroying a socket brings on others.
    const fail = (err: Error): void => {
      reject(reasonOf(err, stage));
      raw.destroy();
    };
    const timer = setTimeout(() => {
      fail(new CheckError(`timeout ${stage}`));
    }, TIMEOUT_MS);
    raw.once('close', () => {
      clearTimeout(timer);
      fail(new CheckError(`closed ${stage}`));
    });
    raw.on('error', fail);
    raw.once('connect', () => {
      stage = 'in the handshake';
      const started = performance.now();
      let took = 0;
      let reply = '';
      const socket = tls.connect({
        socket: raw,
        servername: host,
        ca: identity.ca,
        key: identity.key,
        cert: identity.cert,
        minVersion: 'TLSv1.3',
      });
      socket.once('secureConnect', () => {
        took = performance.now() - started;
        stage = 'waiting for the answer';
      });
      socket.on('error', fail);
      socket.on('data', (chunk: Buffer) => {
        reply += chunk.toString('latin1');
        if (reply !== SELF_CHECK_REPLY) return;
        resolve(took);
        raw.destroy();
      });
    });
  });
}
