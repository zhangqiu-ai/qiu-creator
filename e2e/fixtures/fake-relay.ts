import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import {
  buildRelayLink,
  CreateRelayCodeResponseSchema,
  DeviceCertificateSchema,
  ListDeviceCertificatesResponseSchema,
  PatchRelayRequestSchema,
  type DeviceCertificate,
  type RelayStatus,
} from '../../packages/contracts/src/relay.js';

/**
 * Stands in for the service's relay routes (docs/mobile-relay-plan.md): no
 * tunnel, no certificates, no network. It answers `/api/v1/relay…` and
 * `/api/v1/devices/certificate…` in front of the test service; everything
 * else reaches the real routes. Set the fields to move it to any state.
 */
export class FakeRelay {
  static readonly RELAY = { host: 'out.example.com', port: 7443 };
  /** Crockford base32, 26 characters; made up. */
  static readonly CODE = '7K3MQX9T4HWAR2VE8NPC6JYDF5';

  status: RelayStatus = {
    enabled: false,
    state: 'off',
    error: null,
    relay: FakeRelay.RELAY,
    local_port: null,
    ca_fingerprint: 'ab'.repeat(32),
    connections: 0,
    alerts: [],
    tunnel: null,
    check: null,
    relay_ip: '203.0.113.10',
    sleep: 'off',
  };
  certificates: DeviceCertificate[] = [];
  codeSeconds = 300;
  codesMade = 0;
  /** The service would still accept the code. */
  codeOpen = false;
  /** Requests that answer 500 until removed, as `METHOD /path`. */
  failing = new Set<string>();
  /** Holds the answer to PATCH until called. */
  release: (() => void) | null = null;
  holdSwitch = false;

  constructor(server: Server) {
    const real = server.listeners('request') as ((
      req: IncomingMessage,
      res: ServerResponse,
    ) => void)[];
    server.removeAllListeners('request');
    server.on('request', (req: IncomingMessage, res: ServerResponse) => {
      const path = (req.url ?? '').split('?')[0] ?? '';
      if (/^\/api\/v1\/(relay|devices\/certificate)/.test(path)) {
        void this.answer(req, res, path);
        return;
      }
      for (const listener of real) listener.call(server, req, res);
    });
  }

  /** On, reached from outside and quick, unless `patch` says otherwise. */
  turnOn(patch: Partial<RelayStatus> = {}): void {
    this.status = {
      ...this.status,
      enabled: true,
      state: 'listening',
      error: null,
      local_port: 17420,
      tunnel: 'connected',
      check: { checked_at: new Date().toISOString(), latency_ms: 45, result: 'ok' },
      sleep: 'active',
      ...patch,
    };
  }

  turnOff(): void {
    this.status = {
      ...this.status,
      enabled: false,
      state: 'off',
      error: null,
      local_port: null,
      tunnel: null,
      check: null,
      sleep: 'off',
    };
  }

  addCertificate(deviceId: string, patch: Partial<DeviceCertificate> = {}): DeviceCertificate {
    const n = String(this.certificates.length + 1);
    const made = DeviceCertificateSchema.parse({
      id: `00000000-0000-4000-8000-${n.padStart(12, '0')}`,
      device_id: deviceId,
      serial: n.padStart(8, '0'),
      fingerprint: n.padStart(64, '0'),
      status: 'active',
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 397 * 86_400_000).toISOString(),
      renew_after: new Date(Date.now() + 60 * 86_400_000).toISOString(),
      last_used_at: null,
      revoked_at: null,
      connected: false,
      ...patch,
    });
    this.certificates = [...this.certificates, made];
    return made;
  }

  private async answer(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const call = `${req.method ?? 'GET'} ${path.replace('/api/v1', '')}`;
    if (this.failing.has(call)) {
      send(500, { error: { code: 'internal_error', message: 'fake failure' } });
      return;
    }
    if (call === 'GET /relay') {
      send(200, this.status);
    } else if (call === 'POST /relay/check') {
      send(200, this.status);
    } else if (call === 'DELETE /devices/certificate-codes') {
      this.codeOpen = false;
      res.writeHead(204).end();
    } else if (call === 'PATCH /relay') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const input = PatchRelayRequestSchema.parse(JSON.parse(Buffer.concat(chunks).toString()));
      if (this.holdSwitch)
        await new Promise<void>((done) => {
          this.release = done;
        });
      if (input.enabled === true) this.turnOn();
      else if (input.enabled === false) this.turnOff();
      send(200, this.status);
    } else if (call === 'GET /devices/certificates') {
      send(200, ListDeviceCertificatesResponseSchema.parse({ items: this.certificates }));
    } else if (call === 'POST /devices/certificate-codes') {
      this.codesMade += 1;
      this.codeOpen = true;
      const ca = 'ab'.repeat(32);
      send(
        201,
        CreateRelayCodeResponseSchema.parse({
          code: FakeRelay.CODE,
          expires_at: new Date(Date.now() + this.codeSeconds * 1000).toISOString(),
          ca_fingerprint: ca,
          relay: FakeRelay.RELAY,
          link: buildRelayLink({
            code: FakeRelay.CODE,
            ca_fingerprint: ca,
            relay: FakeRelay.RELAY,
          }),
        }),
      );
    } else if (call.startsWith('DELETE /devices/certificates/')) {
      const id = decodeURIComponent(call.split('/').at(-1) ?? '');
      const found = this.certificates.find((c) => c.id === id);
      if (found === undefined) {
        send(404, { error: { code: 'not_found', message: 'no such certificate' } });
        return;
      }
      const revoked: DeviceCertificate = {
        ...found,
        status: 'revoked',
        connected: false,
        revoked_at: new Date().toISOString(),
      };
      this.certificates = this.certificates.map((c) => (c.id === id ? revoked : c));
      send(200, revoked);
    } else {
      send(404, { error: { code: 'not_found', message: 'not in the fake' } });
    }
  }
}
