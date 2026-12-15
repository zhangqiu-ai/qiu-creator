import type { IncomingMessage } from 'node:http';
import { Duplex } from 'node:stream';
import type { TLSSocket } from 'node:tls';
import type { UsableCertificate } from './certificates.js';
import { CHUNK_BYTES, type BandwidthShaper, type TrafficClass } from './shaper.js';

export interface RelaySocketOptions {
  certificate: UsableCertificate;
  /** The phone's public address, from the PROXY header. For limits and logs, never for access. */
  remoteAddress: string;
  shaper: BandwidthShaper;
  headersMs: number;
  idleMs: number;
}

/**
 * What the HTTP server sees instead of the TLS socket: every byte in either
 * direction first gets its turn from the shaper. Its idle timer counts only
 * the phone's silence, never time spent waiting for bandwidth.
 */
export class RelaySocket extends Duplex {
  readonly certificate: UsableCertificate;
  readonly remoteAddress: string;
  readonly encrypted = true;
  /** Set for the length of one request by the request gate. */
  trafficClass: TrafficClass = 'interactive';
  /** Whether a request on this connection already proved the device's token. */
  tokenSeen = false;
  bytesSent = 0;

  private readonly shaper: BandwidthShaper;
  private readonly idleMs: number;
  private readonly headersMs: number;
  /** The HTTP server asked for data and the phone has not sent any yet. */
  private wantsData = false;
  private idleAfterMs = 0;
  private idleTimer: NodeJS.Timeout | undefined;
  private headersTimer: NodeJS.Timeout | undefined;
  private inRequest = false;

  constructor(
    private readonly tls: TLSSocket,
    options: RelaySocketOptions,
  ) {
    super({ allowHalfOpen: false, highWaterMark: CHUNK_BYTES });
    this.certificate = options.certificate;
    this.remoteAddress = options.remoteAddress;
    this.shaper = options.shaper;
    this.headersMs = options.headersMs;
    this.idleMs = options.idleMs;
    this.expectHeaders();
    tls.pause();
    tls.on('data', (chunk: Buffer) => {
      tls.pause();
      void this.receive(chunk);
    });
    tls.on('end', () => this.push(null));
    tls.on('error', () => this.destroy());
    tls.on('close', () => this.destroy());
  }

  requestStarted(): void {
    this.inRequest = true;
    clearTimeout(this.headersTimer);
    this.headersTimer = undefined;
  }

  requestEnded(): void {
    this.inRequest = false;
    this.trafficClass = 'interactive';
  }

  /** Same meaning as `net.Socket`: one `timeout` event after `ms` of silence; 0 turns it off. */
  setTimeout(ms: number, listener?: () => void): this {
    clearTimeout(this.idleTimer);
    this.idleAfterMs = ms;
    if (listener !== undefined) this.once('timeout', listener);
    if (ms > 0) {
      this.idleTimer = setTimeout(() => {
        // Not waiting for the phone (bandwidth, or the handler reads slowly): not its silence.
        if (this.wantsData) this.emit('timeout');
        else this.setTimeout(ms);
      }, ms);
      this.idleTimer.unref();
    }
    return this;
  }

  override _read(): void {
    if (this.wantsData) return;
    this.wantsData = true;
    this.touch();
    this.tls.resume();
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (err?: Error | null) => void) {
    this.send(chunk).then(() => {
      done();
    }, done);
  }

  override _final(done: (err?: Error | null) => void): void {
    this.tls.end(() => {
      done();
    });
  }

  override _destroy(err: Error | null, done: (err: Error | null) => void): void {
    clearTimeout(this.idleTimer);
    clearTimeout(this.headersTimer);
    this.tls.destroy();
    done(err);
  }

  private async receive(chunk: Buffer): Promise<void> {
    this.wantsData = false;
    if (!this.inRequest && this.headersTimer === undefined) this.expectHeaders();
    for (let at = 0; at < chunk.length; at += CHUNK_BYTES) {
      await this.shaper.acquire(this.trafficClass, Math.min(CHUNK_BYTES, chunk.length - at));
    }
    if (!this.destroyed) this.push(chunk);
  }

  private async send(chunk: Buffer): Promise<void> {
    for (let at = 0; at < chunk.length; at += CHUNK_BYTES) {
      const piece = chunk.subarray(at, at + CHUNK_BYTES);
      await this.shaper.acquire(this.trafficClass, piece.length);
      if (this.destroyed) return;
      await this.sendPiece(piece);
      this.bytesSent += piece.length;
      this.touch();
    }
  }

  private sendPiece(piece: Buffer): Promise<void> {
    return new Promise((resolve) => {
      const started = performance.now();
      // A phone that stopped reading would hold its place for ever.
      const stalled = setTimeout(() => this.destroy(), this.idleMs);
      const finish = (): void => {
        clearTimeout(stalled);
        this.off('close', finish);
        resolve();
      };
      this.once('close', finish);
      this.tls.write(piece, () => {
        this.shaper.report(performance.now() - started);
        finish();
      });
    });
  }

  private touch(): void {
    if (this.idleAfterMs > 0) this.setTimeout(this.idleAfterMs);
  }

  private expectHeaders(): void {
    this.headersTimer = setTimeout(() => this.destroy(), this.headersMs);
    this.headersTimer.unref();
  }
}

/** The relay connection a request came in on; null for the LAN listener. */
export function relaySocketOf(req: IncomingMessage): RelaySocket | null {
  const socket: unknown = req.socket;
  return socket instanceof RelaySocket ? socket : null;
}
