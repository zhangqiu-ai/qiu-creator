import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { createClient } from '@qiu-creator/api-client';
import {
  relayCodeIdInput,
  relayEnrollMessage,
  relayRenewMessage,
  type EnrollDeviceCertificateResponse,
} from '@qiu-creator/contracts';
import type { TestServer } from '../helpers.js';

export const RELAY_HOST = 'm.example.com';

/** What the gateway in the phone app puts in front of every path. */
export const GATEWAY_CODE = randomBytes(32).toString('hex');
export const GATEWAY_PREFIX = `/_g/${GATEWAY_CODE}`;

/** PROXY v2 header as frpc writes it. */
export function proxyHeader(address = '203.0.113.7'): Buffer {
  const head = Buffer.from([
    0x0d, 0x0a, 0x0d, 0x0a, 0x00, 0x0d, 0x0a, 0x51, 0x55, 0x49, 0x54, 0x0a, 0x21, 0x11, 0, 12,
  ]);
  const body = Buffer.alloc(12);
  address.split('.').forEach((part, i) => body.writeUInt8(Number(part), i));
  body.writeUInt16BE(50_000, 8);
  body.writeUInt16BE(8443, 10);
  return Buffer.concat([head, body]);
}

/** A throwaway P-256 key, standing in for the one in the Secure Enclave. */
export function phoneKey(): { privateKey: KeyObject; publicKey: string } {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { d = '', x = '', y = '' } = privateKey.export({ format: 'jwk' });
  // macOS's openssl drops a leading zero from the key in a PKCS#12 file, and Security then
  // reads no identity from it. Only tests pack keys that way.
  if (Buffer.from(d, 'base64url')[0] === 0) return phoneKey();
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x, 'base64url'),
    Buffer.from(y, 'base64url'),
  ]);
  return { privateKey, publicKey: point.toString('base64') };
}

const signText = (key: KeyObject, text: string): string =>
  sign('sha256', Buffer.from(text), key).toString('base64');

const pem = (der: string): string =>
  `-----BEGIN CERTIFICATE-----\n${der.replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`;

/** What the phone presents and trusts on a relay connection. */
export interface Identity {
  key: string;
  cert: string;
  ca: string;
}

export interface Phone extends Identity {
  deviceId: string;
  token: string;
  certificateId: string;
  privateKey: KeyObject;
  enrollment: EnrollDeviceCertificateResponse;
}

export async function enableRelay(server: TestServer): Promise<void> {
  await server.client.relay.update({ enabled: true, relay: { host: RELAY_HOST, port: 8443 } });
}

export async function pairDevice(
  server: TestServer,
  name = 'Phone',
): Promise<{ deviceId: string; token: string }> {
  const { code } = await server.client.devices.createPairCode();
  const paired = await server.client.devices.pair({ code, device_name: name, platform: 'ios' });
  return { deviceId: paired.device_id, token: paired.token };
}

export function enrollRequest(code: string, deviceId: string, key = phoneKey()) {
  const fields = {
    code_id: createHash('sha256').update(relayCodeIdInput(code)).digest('hex').slice(0, 16),
    nonce: randomBytes(16).toString('base64'),
    public_key: key.publicKey,
  };
  const message = relayEnrollMessage({ device_id: deviceId, ...fields });
  return {
    key,
    request: {
      ...fields,
      signature: signText(key.privateKey, message),
      mac: createHmac('sha256', code).update(message).digest('base64'),
    },
  };
}

export async function enroll(
  server: TestServer,
  device: { deviceId: string; token: string },
): Promise<Phone> {
  const { code } = await server.client.relay.createCode();
  const { key, request } = enrollRequest(code, device.deviceId);
  const phone = createClient({ baseUrl: server.baseUrl, token: device.token });
  const enrollment = await phone.relay.enroll(request);
  return {
    ...device,
    certificateId: enrollment.certificate.id,
    privateKey: key.privateKey,
    enrollment,
    key: key.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    cert: pem(enrollment.certificate_der),
    ca: pem(enrollment.ca_der),
  };
}

export function renewRequest(phone: Phone, key = phoneKey()) {
  const fields = {
    certificate_id: phone.certificateId,
    nonce: randomBytes(16).toString('base64'),
    public_key: key.publicKey,
  };
  const message = relayRenewMessage({ device_id: phone.deviceId, ...fields });
  return {
    key,
    request: {
      ...fields,
      signature: signText(key.privateKey, message),
      current_signature: signText(phone.privateKey, message),
    },
  };
}

export async function renew(server: TestServer, phone: Phone): Promise<Phone> {
  const { key, request } = renewRequest(phone);
  const client = createClient({ baseUrl: server.baseUrl, token: phone.token });
  const renewed = await client.relay.renew(request);
  return {
    ...phone,
    certificateId: renewed.certificate.id,
    privateKey: key.privateKey,
    key: key.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    cert: pem(renewed.certificate_der),
  };
}

export interface ConnectOptions {
  address?: string;
  /** Sent instead of a PROXY header; null sends nothing before TLS. */
  header?: Buffer | null;
  tls?: tls.ConnectionOptions;
  port?: number;
}

export function relayPort(server: TestServer): number {
  const port = server.relay.status().local_port;
  if (port === null) throw new Error('the relay is not listening');
  return port;
}

/** A TLS connection as it arrives through the relay. Resolves once the handshake is done. */
export function connect(
  server: TestServer,
  identity: Partial<Identity>,
  options: ConnectOptions = {},
): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const raw = net.connect(options.port ?? relayPort(server), '127.0.0.1', () => {
      const header = options.header === undefined ? proxyHeader(options.address) : options.header;
      if (header !== null) raw.write(header);
      const socket = tls.connect({
        socket: raw,
        servername: RELAY_HOST,
        ...identity,
        ...options.tls,
      });
      socket.once('secureConnect', () => {
        resolve(socket);
      });
      socket.once('error', reject);
      socket.once('close', () => {
        reject(new Error('closed during the handshake'));
      });
    });
    raw.once('error', reject);
  });
}

export interface RelayResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

export interface RequestOptions extends ConnectOptions {
  method?: string;
  /** null: no Authorization header; undefined: the phone's own token. */
  token?: string | null;
  headers?: Record<string, string>;
  body?: Buffer | string;
  /** In front of the path; by default what the phone sends. */
  prefix?: string;
}

/** Open one request over its own connection and hand back the live response. */
export async function open(
  server: TestServer,
  phone: Phone,
  path: string,
  options: RequestOptions = {},
): Promise<http.IncomingMessage> {
  const socket = await connect(server, phone, options);
  const token = options.token === undefined ? phone.token : options.token;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        createConnection: () => socket,
        host: RELAY_HOST,
        path: `${options.prefix ?? GATEWAY_PREFIX}${path}`,
        method: options.method ?? 'GET',
        headers: {
          ...(token === null ? {} : { authorization: `Bearer ${token}` }),
          ...(options.body === undefined
            ? {}
            : { 'content-length': String(Buffer.byteLength(options.body)) }),
          ...options.headers,
        },
      },
      resolve,
    );
    req.once('error', reject);
    req.end(options.body);
  });
}

export async function request(
  server: TestServer,
  phone: Phone,
  path: string,
  options: RequestOptions = {},
): Promise<RelayResponse> {
  const res = await open(server, phone, path, options);
  const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk as Buffer);
  return { status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) };
}

/** Whether a connection ends without any answer: refused before the HTTP server. */
export async function refused(
  server: TestServer,
  identity: Partial<Identity>,
  options: ConnectOptions = {},
): Promise<boolean> {
  let socket: tls.TLSSocket;
  try {
    socket = await connect(server, identity, options);
  } catch {
    return true;
  }
  // TLS 1.3 clients finish first and learn of a refused certificate afterwards.
  return new Promise((resolve) => {
    socket.on('error', () => undefined);
    socket.once('data', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('close', () => {
      resolve(true);
    });
    socket.write(`GET /health HTTP/1.1\r\nhost: ${RELAY_HOST}\r\n\r\n`);
  });
}

export async function until(condition: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 5));
  }
}
