import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import {
  PairDeviceRequestSchema,
  type CreatePairCodeResponse,
  type PairDeviceRequest,
  type PairDeviceResponse,
  type PairedDevice,
} from '@qiu-creator/contracts';
import { ServiceError } from '../errors.js';
import type { TokenService } from './token-service.js';

export interface DevicePairingOptions {
  /** How long a 6-digit pairing code remains valid (default 5 minutes). */
  codeTtlMs?: number;
  /** Sliding window for pairing rate limiting (default 5 minutes). */
  rateLimitWindowMs?: number;
  /** Maximum pairing attempts per client IP inside the window (default 10). */
  rateLimitMaxPerIp?: number;
  /** Maximum pairing attempts across all IPs inside the window (default 30). */
  rateLimitMaxGlobal?: number;
  /** Clock source for deterministic tests. */
  now?: () => number;
}

const DEFAULT_CODE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_RATE_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_RATE_MAX_PER_IP = 10;
const DEFAULT_RATE_MAX_GLOBAL = 30;
const MAX_ACTIVE_CODES = 5;

interface ActiveCode {
  digest: Buffer;
  expiresAtMs: number;
}

const sha256 = (value: string): Buffer => createHash('sha256').update(value).digest();

/**
 * Manages short-lived, single-use 6-digit mobile pairing codes and
 * exchanges them for revocable `chd_...` device tokens (QC-230).
 */
export class DevicePairingService {
  private readonly codeTtlMs: number;
  private readonly rateWindowMs: number;
  private readonly rateMaxPerIp: number;
  private readonly rateMaxGlobal: number;
  private readonly now: () => number;

  private readonly activeCodes: ActiveCode[] = [];
  private readonly attemptsByIp = new Map<string, number[]>();
  private globalAttempts: number[] = [];

  constructor(
    private readonly tokens: TokenService,
    options: DevicePairingOptions = {},
  ) {
    this.codeTtlMs = options.codeTtlMs ?? DEFAULT_CODE_TTL_MS;
    this.rateWindowMs = options.rateLimitWindowMs ?? DEFAULT_RATE_WINDOW_MS;
    this.rateMaxPerIp = options.rateLimitMaxPerIp ?? DEFAULT_RATE_MAX_PER_IP;
    this.rateMaxGlobal = options.rateLimitMaxGlobal ?? DEFAULT_RATE_MAX_GLOBAL;
    this.now = options.now ?? Date.now;
  }

  /** Issue a fresh 6-digit single-use pairing code (owner only). */
  createPairCode(): CreatePairCodeResponse {
    const nowMs = this.now();
    this.pruneExpiredCodes(nowMs);
    let code = '';
    let digest: Buffer = Buffer.alloc(0);
    for (let i = 0; i < 16; i += 1) {
      code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      digest = sha256(code);
      if (!this.activeCodes.some((c) => timingSafeEqual(c.digest, digest))) break;
    }
    const expiresAtMs = nowMs + this.codeTtlMs;
    this.activeCodes.push({ digest, expiresAtMs });
    while (this.activeCodes.length > MAX_ACTIVE_CODES) {
      this.activeCodes.shift();
    }
    return {
      code,
      expires_at: new Date(expiresAtMs).toISOString(),
    };
  }

  /**
   * Exchange a single-use pairing code for a revocable device token.
   * Rate-limited per IP and globally to prevent brute-forcing 6-digit codes.
   */
  pair(input: PairDeviceRequest, clientIp: string): PairDeviceResponse {
    const nowMs = this.now();
    this.enforceRateLimit(clientIp, nowMs);

    const req = PairDeviceRequestSchema.parse(input);
    this.pruneExpiredCodes(nowMs);

    const presented = sha256(req.code);
    let matchedIndex = -1;
    for (let i = 0; i < this.activeCodes.length; i += 1) {
      const entry = this.activeCodes[i];
      if (entry !== undefined && timingSafeEqual(entry.digest, presented)) {
        matchedIndex = i;
      }
    }
    if (matchedIndex === -1) {
      throw new ServiceError(401, 'invalid_pairing_code', 'pairing code is invalid or expired');
    }

    // Consume immediately so the code can never be reused.
    this.activeCodes.splice(matchedIndex, 1);
    return this.tokens.createDevice(req.device_name, req.platform);
  }

  listDevices(): PairedDevice[] {
    return this.tokens.listDevices();
  }

  revokeDevice(id: string): PairedDevice {
    return this.tokens.revokeDevice(id);
  }

  private pruneExpiredCodes(nowMs: number): void {
    for (let i = this.activeCodes.length - 1; i >= 0; i -= 1) {
      const entry = this.activeCodes[i];
      if (entry !== undefined && entry.expiresAtMs <= nowMs) {
        this.activeCodes.splice(i, 1);
      }
    }
  }

  private enforceRateLimit(clientIp: string, nowMs: number): void {
    const cutoff = nowMs - this.rateWindowMs;

    this.globalAttempts = this.globalAttempts.filter((t) => t > cutoff);
    const ipAttempts = (this.attemptsByIp.get(clientIp) ?? []).filter((t) => t > cutoff);

    if (
      ipAttempts.length >= this.rateMaxPerIp ||
      this.globalAttempts.length >= this.rateMaxGlobal
    ) {
      const oldestIp = ipAttempts[0];
      const oldestGlobal = this.globalAttempts[0];
      const blockingOldest =
        ipAttempts.length >= this.rateMaxPerIp ? (oldestIp ?? nowMs) : (oldestGlobal ?? nowMs);
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((blockingOldest + this.rateWindowMs - nowMs) / 1000),
      );
      throw new ServiceError(429, 'rate_limited', 'too many pairing attempts; try again later', {
        retry_after_seconds: retryAfterSeconds,
      });
    }

    ipAttempts.push(nowMs);
    this.attemptsByIp.set(clientIp, ipAttempts);
    this.globalAttempts.push(nowMs);
  }
}
