import { createHash } from 'node:crypto';
import http from 'node:http';
import { Duplex } from 'node:stream';
import type { TLSSocket } from 'node:tls';
import { vi } from 'vitest';
import { withoutGatewayPrefix } from '../../src/relay/gateway-path.js';
import { RelaySocket } from '../../src/relay/relay-socket.js';
import type { TestServer } from '../helpers.js';
import { GATEWAY_PREFIX, RELAY_HOST, type Phone, type RequestOptions } from './relay.js';

const KB = 1024;
/** What one connection may have under way in one direction before the sender has to wait. */
const WINDOW_BYTES = 64 * KB;
/** Turns of the event loop without file work after which nothing is left to do at this instant. */
const QUIET_TURNS = 6;
/** Far more than any instant needs: something is moving without ever waiting for the clock. */
const MAX_TURNS = 100_000;

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Let everything that can happen now happen, file reads and writes included. */
async function settle(): Promise<void> {
  let turns = 0;
  for (let quiet = 0; quiet < QUIET_TURNS; quiet += 1) {
    if ((turns += 1) > MAX_TURNS) throw new Error('endless work at one virtual instant');
    await turn();
    if (process.getActiveResourcesInfo().some((name) => name.startsWith('FSReq'))) quiet = -1;
  }
}

/**
 * Timers and `performance.now()` that move only when `advance` is called, one
 * millisecond at a time and never while there is still work to do. However busy
 * the machine is, everything happens at the same virtual time in every run, so
 * a measured delay is waiting the relay code decided on, not a slow computer.
 * `Date`, files and SQLite stay real.
 */
export class VirtualClock {
  constructor() {
    const started = performance.now();
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
    });
    // The service already read the real clock; time must not go backwards for it.
    vi.advanceTimersByTime(Math.ceil(started) + 1);
  }

  async advance(ms: number): Promise<void> {
    await settle();
    for (let i = 0; i < ms; i += 1) {
      vi.advanceTimersByTime(1);
      await settle();
    }
  }

  /** Advance until `promise` is done. */
  async until<T>(promise: Promise<T>, maxMs = 60_000): Promise<T> {
    const state = { done: false };
    const finish = (): void => {
      state.done = true;
    };
    promise.then(finish, finish);
    await settle();
    for (let i = 0; !state.done; i += 1) {
      if (i > maxMs) throw new Error('nothing happened in time on the virtual clock');
      await this.advance(1);
    }
    return promise;
  }

  stop(): void {
    vi.useRealTimers();
  }
}

/** One end of a connection over the link. */
class End extends Duplex {
  peer!: End;
  /** Sent by this end and not yet read by the other. */
  private underWay = 0;
  private waiting: (() => void) | undefined;
  private arrived = 0;

  constructor(private readonly link: VirtualLink) {
    super({ highWaterMark: 16 * KB, allowHalfOpen: false });
  }

  // What `http` expects of a socket.
  setTimeout(): this {
    return this;
  }
  setNoDelay(): this {
    return this;
  }
  setKeepAlive(): this {
    return this;
  }
  ref(): this {
    return this;
  }
  unref(): this {
    return this;
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void): void {
    this.underWay += chunk.length;
    this.link.carry(chunk.length, () => {
      if (this.peer.destroyed) return;
      this.peer.arrived += chunk.length;
      this.peer.push(chunk);
    });
    if (this.underWay <= WINDOW_BYTES) done();
    else this.waiting = done;
  }

  override _read(): void {
    const { arrived, peer } = this;
    this.arrived = 0;
    peer.underWay -= arrived;
    if (peer.underWay <= WINDOW_BYTES) {
      const { waiting } = peer;
      peer.waiting = undefined;
      waiting?.();
    }
  }

  override _final(done: () => void): void {
    this.link.carry(0, () => this.peer.push(null));
    done();
  }

  override _destroy(err: Error | null, done: (err: Error | null) => void): void {
    // Closing takes its turn too: what was sent before it still arrives.
    this.link.carry(0, () => this.peer.destroy());
    done(err);
  }
}

/** One first-in-first-out link for both directions and all connections. */
class VirtualLink {
  carried = 0;
  private freeAt = 0;

  constructor(
    private readonly bytesPerSecond: number,
    private readonly delayMs: number,
  ) {}

  carry(bytes: number, deliver: () => void): void {
    const now = performance.now();
    this.freeAt = Math.max(this.freeAt, now) + (bytes / this.bytesPerSecond) * 1000;
    // Whole milliseconds, rounded up, keep the order; equal timers fire first come first served.
    setTimeout(
      () => {
        this.carried += bytes;
        deliver();
      },
      Math.ceil(this.freeAt - now) + this.delayMs,
    );
  }
}

/**
 * The relay without a network: the service's own app, request gate, shaper and
 * `RelaySocket`, reached over a link in memory that stands in for the ECS
 * machine (3 Mbps, shared by everything). TLS, PROXY headers and certificates
 * are left to the tests on real sockets.
 */
export class VirtualRelay {
  private readonly link: VirtualLink;
  private readonly server: http.Server;
  private readonly ends: Duplex[] = [];

  constructor(
    private readonly service: TestServer,
    private readonly phone: Phone,
    { bytesPerSecond = 375_000, delayMs = 20 } = {},
  ) {
    this.link = new VirtualLink(bytesPerSecond, delayMs);
    // As in `RelayListener`.
    this.server = http.createServer((req, res) => {
      const socket = req.socket as unknown as RelaySocket;
      socket.requestStarted();
      res.once('close', () => {
        socket.requestEnded();
      });
      req.url = withoutGatewayPrefix(req.url);
      service.app.routing(req, res);
    });
    this.server.requestTimeout = 0;
    this.server.headersTimeout = 0;
  }

  /** Bytes that came through the link, both directions. */
  get carried(): number {
    return this.link.carried;
  }

  connect(): Duplex {
    const phoneEnd = new End(this.link);
    const macEnd = new End(this.link);
    phoneEnd.peer = macEnd;
    macEnd.peer = phoneEnd;
    phoneEnd.on('error', () => undefined);
    this.ends.push(phoneEnd, macEnd);
    const { runtime } = this.service.relay;
    const der = Buffer.from(this.phone.enrollment.certificate_der, 'base64');
    const certificate = runtime.certificates.usable(
      this.phone.enrollment.certificate.serial,
      createHash('sha256').update(der).digest('hex'),
    );
    if (certificate === null) throw new Error('the phone has no usable certificate');
    const { headersMs, idleMs } = runtime.limits;
    const socket = new RelaySocket(macEnd as unknown as TLSSocket, {
      certificate,
      remoteAddress: '203.0.113.7',
      shaper: runtime.shaper,
      headersMs,
      idleMs,
    });
    this.server.emit('connection', socket);
    return phoneEnd;
  }

  /** The live response; a connection of its own unless one is given. */
  open(
    path: string,
    options: Pick<RequestOptions, 'method' | 'token' | 'headers' | 'body'> & {
      agent?: http.Agent;
    } = {},
  ): Promise<http.IncomingMessage> {
    const { agent, body, method = 'GET', token = this.phone.token } = options;
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          ...(agent === undefined ? { createConnection: () => this.connect() } : { agent }),
          host: RELAY_HOST,
          path: `${GATEWAY_PREFIX}${path}`,
          method,
          headers: {
            ...(token === null ? {} : { authorization: `Bearer ${token}` }),
            ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }),
            ...options.headers,
          },
        },
        resolve,
      );
      req.once('error', reject);
      req.end(body);
    });
  }

  /** The gateway's warm connection: one for all requests. */
  warmConnection(): http.Agent {
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    agent.createConnection = () => this.connect();
    return agent;
  }

  close(): void {
    for (const end of this.ends) end.destroy();
  }
}
