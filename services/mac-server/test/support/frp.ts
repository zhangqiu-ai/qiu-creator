import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'reflect-metadata';
import * as x509 from '@peculiar/x509';
import type { ImportRelayTunnelRequest } from '@qiu-creator/contracts';
import { FRP } from '../../scripts/build-frpc.js';
import { RELAY_HOST } from './relay.js';

const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const DAY = 86_400_000;
const CACHE = fileURLToPath(new URL('../../native/frpc/.build/', import.meta.url));
const ARCHIVE = path.join(CACHE, FRP.archive);

/** Fetched by `pnpm build:frpc`; tests never download anything. */
export const hasFrp = fs.existsSync(ARCHIVE) && fs.existsSync(path.join(CACHE, 'frpc'));

interface Pair {
  key: string;
  cert: string;
}

/** Throwaway tunnel certificates; unrelated to the CA that phones trust. */
export async function tunnelCertificates(clientDays = 30): Promise<{
  ca: string;
  server: Pair;
  client: Pair;
}> {
  const caKeys = await webcrypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
  const ca = await x509.X509CertificateGenerator.createSelfSigned({
    name: 'CN=test tunnel CA',
    notBefore: new Date(Date.now() - 60 * DAY),
    notAfter: new Date(Date.now() + 60 * DAY),
    signingAlgorithm: ALGORITHM,
    keys: caKeys,
    extensions: [new x509.BasicConstraintsExtension(true, 0, true)],
  });
  const issue = async (
    subject: string,
    usage: x509.ExtendedKeyUsage,
    days: number,
  ): Promise<Pair> => {
    const keys = await webcrypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
    const cert = await x509.X509CertificateGenerator.create({
      subject,
      issuer: ca.subject,
      notBefore: new Date(Date.now() - 30 * DAY),
      notAfter: new Date(Date.now() + days * DAY),
      signingAlgorithm: ALGORITHM,
      publicKey: keys.publicKey,
      signingKey: caKeys.privateKey,
      extensions: [
        new x509.ExtendedKeyUsageExtension([usage]),
        new x509.SubjectAlternativeNameExtension([{ type: 'ip', value: '127.0.0.1' }]),
      ],
    });
    const pkcs8 = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey));
    return { key: x509.PemConverter.encode(pkcs8, 'PRIVATE KEY'), cert: cert.toString('pem') };
  };
  return {
    ca: ca.toString('pem'),
    server: await issue('CN=relay', x509.ExtendedKeyUsage.serverAuth, 30),
    client: await issue('CN=mac', x509.ExtendedKeyUsage.clientAuth, clientDays),
  };
}

export const TUNNEL_TOKEN = 'test-tunnel-token-0123456789';

export async function tunnelImport(
  ports: { control: number; public: number },
  certificates?: Awaited<ReturnType<typeof tunnelCertificates>>,
): Promise<ImportRelayTunnelRequest> {
  const { ca, client } = certificates ?? (await tunnelCertificates());
  return {
    relay: { host: RELAY_HOST, port: ports.public },
    server_ip: '127.0.0.1',
    server_port: ports.control,
    token: TUNNEL_TOKEN,
    ca_cert: ca,
    client_cert: client.cert,
    client_key: client.key,
  };
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address !== null && typeof address === 'object') resolve(address.port);
      });
    });
  });
}

function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

/** The real relay server on loopback, set up as deploy/relay/frps.toml does. */
export class Frps {
  private child: ChildProcess | null = null;

  constructor(
    private readonly dir: string,
    readonly ports: { control: number; public: number },
    certificates: Awaited<ReturnType<typeof tunnelCertificates>>,
  ) {
    execFileSync('/usr/bin/tar', [
      '-xzf',
      ARCHIVE,
      '-C',
      dir,
      '--strip-components',
      '1',
      `${FRP.archive.replace('.tar.gz', '')}/frps`,
    ]);
    const file = (name: string, text: string): string => {
      const target = path.join(dir, name);
      fs.writeFileSync(target, text, { mode: 0o600 });
      return JSON.stringify(target);
    };
    fs.writeFileSync(
      path.join(dir, 'frps.toml'),
      `bindAddr = "127.0.0.1"
proxyBindAddr = "127.0.0.1"
bindPort = ${String(ports.control)}
auth.method = "token"
auth.tokenSource.type = "file"
auth.tokenSource.file.path = ${file('token', TUNNEL_TOKEN)}
allowPorts = [{ single = ${String(ports.public)} }]
maxPortsPerClient = 1
detailedErrorsToClient = false
transport.tcpMux = false
transport.maxPoolCount = 5
transport.heartbeatTimeout = 15
transport.tls.force = true
transport.tls.certFile = ${file('server.crt', certificates.server.cert)}
transport.tls.keyFile = ${file('server.key', certificates.server.key)}
transport.tls.trustedCaFile = ${file('ca.crt', certificates.ca)}
`,
    );
  }

  /** Resolves once it accepts connections. */
  async start(): Promise<void> {
    this.child = spawn(path.join(this.dir, 'frps'), ['-c', path.join(this.dir, 'frps.toml')], {
      env: { PATH: '/usr/bin:/bin' },
      stdio: 'ignore',
    });
    while (!(await accepts(this.ports.control))) await new Promise((r) => setTimeout(r, 10));
  }

  async stop(): Promise<void> {
    const { child } = this;
    this.child = null;
    if (child === null) return;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await exited;
  }
}
