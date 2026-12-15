import { createPrivateKey, X509Certificate } from 'node:crypto';
import path from 'node:path';
import type { ImportRelayTunnelRequest } from '@qiu-creator/contracts';
import { z } from 'zod';
import { ServiceError } from '../errors.js';

/** Where the tunnel goes (`app_settings`, not secret). An address, so no DNS answer can move it. */
export const TunnelSettingsSchema = z.object({
  server_ip: z.union([z.ipv4(), z.ipv6()]),
  server_port: z.number().int().min(1).max(65_535),
});
export type TunnelSettings = z.infer<typeof TunnelSettingsSchema>;

/** What proves this Mac to the relay; one Keychain item. */
export const TunnelSecretsSchema = z.object({
  token: z.string().min(1),
  ca_cert: z.string().min(1),
  client_cert: z.string().min(1),
  client_key: z.string().min(1),
});
export type TunnelSecrets = z.infer<typeof TunnelSecretsSchema>;

export interface TunnelConfig {
  server: TunnelSettings;
  secrets: TunnelSecrets;
  /** The relay listener on 127.0.0.1. */
  localPort: number;
  /** The port phones connect to on the relay. */
  remotePort: number;
}

/** The part of frp's output that names the proxy; frps allows one proxy of this name. */
const PROXY_NAME = 'creator';

/** Files in the run folder, all 0600. */
export function tunnelFiles(dir: string, config: TunnelConfig): Record<string, string> {
  const { token, ca_cert, client_cert, client_key } = config.secrets;
  return {
    token,
    'ca.crt': ca_cert,
    'client.crt': client_cert,
    'client.key': client_key,
    'frpc.toml': frpcToml(dir, config),
  };
}

/** docs/evidence/mobile-relay-frp.md §9. */
function frpcToml(dir: string, { server, localPort, remotePort }: TunnelConfig): string {
  // A JSON string is also a TOML basic string.
  const file = (name: string): string => JSON.stringify(path.join(dir, name));
  return `serverAddr = ${JSON.stringify(server.server_ip)}
serverPort = ${String(server.server_port)}
loginFailExit = false
log.disablePrintColor = true
auth.method = "token"
auth.tokenSource.type = "file"
auth.tokenSource.file.path = ${file('token')}
transport.tcpMux = false
transport.poolCount = 2
transport.heartbeatInterval = 5
transport.heartbeatTimeout = 15
transport.tls.enable = true
transport.tls.certFile = ${file('client.crt')}
transport.tls.keyFile = ${file('client.key')}
transport.tls.trustedCaFile = ${file('ca.crt')}

[[proxies]]
name = "${PROXY_NAME}"
type = "tcp"
localIP = "127.0.0.1"
localPort = ${String(localPort)}
remotePort = ${String(remotePort)}
transport.proxyProtocolVersion = "v2"
transport.bandwidthLimit = "320KB"
transport.bandwidthLimitMode = "server"
`;
}

/** Refuse files that cannot work, without repeating any of their text. */
export function checkTunnelImport(
  input: ImportRelayTunnelRequest,
  now: number,
): { server: TunnelSettings; secrets: TunnelSecrets } {
  // What a local proxy answers instead of the real address; the tunnel would go through it.
  if (/^198\.1[89]\./.test(input.server_ip)) {
    throw rejected('the relay address is a proxy placeholder (198.18.0.0/15), not a real one');
  }
  let ca: X509Certificate;
  let cert: X509Certificate;
  let keyFits: boolean;
  try {
    ca = new X509Certificate(input.ca_cert);
    cert = new X509Certificate(input.client_cert);
    keyFits = cert.checkPrivateKey(createPrivateKey(input.client_key));
  } catch {
    throw rejected('a tunnel certificate or its key is not readable PEM');
  }
  if (!keyFits) throw rejected('the tunnel key does not belong to the client certificate');
  if (!ca.ca || !cert.verify(ca.publicKey)) {
    throw rejected('the tunnel client certificate was not issued by the given CA');
  }
  if ([ca, cert].some((c) => now < Date.parse(c.validFrom) || now >= Date.parse(c.validTo))) {
    throw rejected('a tunnel certificate is expired or not valid yet');
  }
  return {
    server: { server_ip: input.server_ip, server_port: input.server_port },
    secrets: {
      token: input.token,
      ca_cert: input.ca_cert,
      client_cert: input.client_cert,
      client_key: input.client_key,
    },
  };
}

function rejected(message: string): ServiceError {
  return new ServiceError(400, 'validation_error', message);
}
