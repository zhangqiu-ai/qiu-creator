/**
 * Stands in for the Mac's relay listener (docs/mobile-relay-plan.md section 5): TLS 1.3 with a
 * required device certificate, then the gateway's path prefix is removed. It counts what got as
 * far as HTTP, because a refused connection must get nowhere near it.
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import type { SecureVersion, TLSSocket } from 'node:tls';
import type { Authority, Issued } from './certificates.ts';

const PREFIX = /^\/_g\/[0-9a-f]{64}(?=\/)/;

export interface FakeRelayOptions {
  server: Issued;
  /** Sent after the leaf, for tests with a longer chain. */
  intermediates?: Authority[];
  /** The authority device certificates must come from. */
  clientCa: Authority;
  port?: number;
  minVersion?: SecureVersion;
  maxVersion?: SecureVersion;
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void;
}

export interface FakeRelay {
  port: number;
  /** Requests that reached HTTP. */
  requests: string[];
  /** SHA-256 of each device certificate seen on a request. */
  devices: Set<string>;
  connections: () => number;
  close: () => Promise<void>;
}

export async function startFakeRelay(options: FakeRelayOptions): Promise<FakeRelay> {
  if (options.server.key === null) throw new Error('the server certificate needs its key');
  const requests: string[] = [];
  const devices = new Set<string>();
  let connections = 0;
  const server = https.createServer(
    {
      key: options.server.key.export({ format: 'pem', type: 'pkcs8' }),
      cert: [options.server, ...(options.intermediates ?? [])].map((c) => c.pem).join(''),
      ca: options.clientCa.pem,
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: options.minVersion ?? 'TLSv1.3',
      maxVersion: options.maxVersion ?? 'TLSv1.3',
    },
    (req, res) => {
      const der = (req.socket as TLSSocket).getPeerCertificate().raw;
      devices.add(createHash('sha256').update(der).digest('hex'));
      const url = req.url ?? '';
      if (!PREFIX.test(url)) {
        res.writeHead(404).end();
        return;
      }
      req.url = url.replace(PREFIX, '');
      requests.push(`${req.method ?? ''} ${req.url}`);
      options.handler(req, res);
    },
  );
  server.on('connection', () => (connections += 1));
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    requests,
    devices,
    connections: () => connections,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

/** Passes requests on to a plain HTTP service, streaming both ways. */
export function forwardTo(baseUrl: string): FakeRelayOptions['handler'] {
  return (req, res) => {
    const upstream = http.request(
      `${baseUrl}${req.url ?? '/'}`,
      { method: req.method ?? 'GET', headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        res.flushHeaders();
        answer.pipe(res);
      },
    );
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  };
}
