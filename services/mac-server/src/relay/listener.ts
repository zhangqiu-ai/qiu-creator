import { constants, createHash } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import type { KeyPairPem } from './authority.js';
import { withoutGatewayPrefix } from './gateway-path.js';
import { addressKey, parseProxyHeader } from './proxy-protocol.js';
import { RelaySocket } from './relay-socket.js';
import type { RelayRuntime } from './runtime.js';
import { SELF_CHECK_REPLY } from './self-check.js';

/** Only the tunnel client on this Mac may connect. Not configurable. */
const LISTEN_HOST = '127.0.0.1';
const MAX_HEADER_BYTES = 16 * 1024;
const KEEP_ALIVE_MS = 60_000;

interface Peer {
  address: string;
  key: string;
  verified: boolean;
}

/**
 * The relay's own entrance (docs/mobile-relay-plan.md §5.1), apart from the LAN
 * port: PROXY v2 header, limits by source address, TLS 1.3 with a client
 * certificate, certificate lookup in SQLite. Only then does a connection reach
 * the HTTP parser.
 */
export class RelayListener {
  private readonly tcp: net.Server;
  private readonly tls: tls.Server;
  private readonly http: http.Server;
  /** Raw connections; TLS sockets are matched by the tunnel client's local port. */
  private readonly peers = new Map<number, Peer>();
  private readonly raw = new Set<net.Socket>();
  private readonly verified = new Map<RelaySocket, string>();
  private closed = false;
  /** Fingerprint of the certificate this Mac checks the relay with; it gets no further than that. */
  selfCheck: string | null = null;

  constructor(
    private readonly runtime: RelayRuntime,
    keys: { ca: KeyPairPem; server: KeyPairPem },
    handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  ) {
    this.tcp = net.createServer((socket) => {
      this.accept(socket);
    });
    this.tls = tls.createServer({
      ...contextOf(keys),
      requestCert: true,
      rejectUnauthorized: true,
      handshakeTimeout: runtime.limits.handshakeMs,
      // Every connection shows its certificate again; nothing is resumed.
      secureOptions: constants.SSL_OP_NO_TICKET,
      ALPNProtocols: ['http/1.1'],
    });
    this.tls.on('secureConnection', (socket) => {
      this.verify(socket);
    });
    this.tls.on('tlsClientError', (_err, socket) => socket.destroy());
    this.http = http.createServer({ maxHeaderSize: MAX_HEADER_BYTES }, (req, res) => {
      const { socket } = req;
      if (socket instanceof RelaySocket) {
        const relaySocket: RelaySocket = socket;
        relaySocket.requestStarted();
        res.once('close', () => {
          relaySocket.requestEnded();
        });
      }
      // Before anything can route, log or repeat it.
      req.url = withoutGatewayPrefix(req.url);
      handler(req, res);
    });
    // `RelaySocket` enforces the header and idle limits; long uploads have no total limit.
    this.http.requestTimeout = 0;
    this.http.headersTimeout = 0;
    this.http.keepAliveTimeout = KEEP_ALIVE_MS;
    this.http.on('clientError', (_err, socket) => socket.destroy());
  }

  get connections(): number {
    return this.verified.size;
  }

  isConnected(certificateId: string): boolean {
    for (const id of this.verified.values()) if (id === certificateId) return true;
    return false;
  }

  listen(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      this.tcp.once('error', reject);
      this.tcp.listen({ host: LISTEN_HOST, port }, () => {
        this.tcp.off('error', reject);
        this.tcp.on('error', () => undefined);
        const address = this.tcp.address();
        resolve(address !== null && typeof address === 'object' ? address.port : port);
      });
    });
  }

  /** A renewed server certificate; open connections keep the old one. */
  useKeys(keys: { ca: KeyPairPem; server: KeyPairPem }): void {
    this.tls.setSecureContext(contextOf(keys));
  }

  /** Cut connections that use one of these certificates. */
  disconnect(certificateIds: readonly string[]): void {
    for (const [socket, id] of this.verified) {
      if (certificateIds.includes(id)) socket.destroy();
    }
  }

  /** Stop listening and cut everything at once. */
  async close(): Promise<void> {
    this.closed = true;
    const done = new Promise<void>((resolve) => {
      this.tcp.close(() => {
        resolve();
      });
    });
    for (const socket of this.verified.keys()) socket.destroy();
    for (const socket of this.raw) socket.destroy();
    await done;
  }

  private accept(socket: net.Socket): void {
    const { limits } = this.runtime;
    socket.on('error', () => socket.destroy());
    if (this.closed || this.raw.size >= limits.connections) {
      socket.destroy();
      return;
    }
    if (this.raw.size - this.verified.size >= limits.unverifiedConnections) {
      socket.destroy();
      return;
    }
    this.raw.add(socket);
    socket.setNoDelay(true);
    const port = socket.remotePort ?? -1;
    const timer = setTimeout(() => socket.destroy(), limits.proxyHeaderMs);
    socket.once('close', () => {
      clearTimeout(timer);
      this.raw.delete(socket);
      const peer = this.peers.get(port);
      this.peers.delete(port);
      if (peer !== undefined && !peer.verified && !this.closed) this.runtime.tlsFailed(peer.key);
    });

    let head = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk]);
      const header = parseProxyHeader(head);
      if (header.kind === 'incomplete') return;
      clearTimeout(timer);
      socket.off('data', onData);
      if (header.kind === 'invalid' || !this.admit(header.address)) {
        socket.destroy();
        return;
      }
      this.peers.set(port, {
        address: header.address,
        key: addressKey(header.address),
        verified: false,
      });
      socket.pause();
      if (head.length > header.length) socket.unshift(head.subarray(header.length));
      this.tls.emit('connection', socket);
    };
    socket.on('data', onData);
  }

  private admit(address: string): boolean {
    const { limits, connectionRate, tlsGuard } = this.runtime;
    const key = addressKey(address);
    if (tlsGuard.remaining(key) > 0) return false;
    if (connectionRate.hit(key) > limits.connectionsPerMinutePerIp) return false;
    let open = 0;
    for (const peer of this.peers.values()) if (peer.key === key) open += 1;
    return open < limits.connectionsPerIp;
  }

  private verify(socket: tls.TLSSocket): void {
    const peer = this.peers.get(socket.remotePort ?? -1);
    const presented = socket.getPeerCertificate();
    // TLS only proved the signature; SQLite decides whether it may still be used.
    const fingerprint =
      this.closed || !socket.authorized || !('raw' in presented)
        ? null
        : createHash('sha256').update(presented.raw).digest('hex');
    if (peer !== undefined && fingerprint !== null && fingerprint === this.selfCheck) {
      peer.verified = true;
      socket.on('error', () => socket.destroy());
      socket.setTimeout(this.runtime.limits.handshakeMs, () => socket.destroy());
      socket.end(SELF_CHECK_REPLY);
      return;
    }
    const certificate =
      fingerprint === null
        ? null
        : this.runtime.certificates.usable(presented.serialNumber.toLowerCase(), fingerprint);
    if (peer === undefined || certificate === null) {
      socket.destroy();
      return;
    }
    peer.verified = true;
    const relaySocket = new RelaySocket(socket, {
      certificate,
      remoteAddress: peer.address,
      shaper: this.runtime.shaper,
      headersMs: this.runtime.limits.headersMs,
      idleMs: this.runtime.limits.idleMs,
    });
    this.verified.set(relaySocket, certificate.id);
    relaySocket.once('close', () => this.verified.delete(relaySocket));
    this.http.emit('connection', relaySocket);
  }
}

function contextOf(keys: { ca: KeyPairPem; server: KeyPairPem }): tls.SecureContextOptions {
  return {
    ca: keys.ca.cert,
    cert: keys.server.cert,
    key: keys.server.key,
    minVersion: 'TLSv1.3',
  };
}
