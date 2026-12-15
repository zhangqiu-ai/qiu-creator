import type { FetchLike } from '@qiu-creator/api-client';
import type { SessionNetwork } from '@qiu-creator/contracts';
import { AWAY_LIMIT_BYTES, AwayLimitError, isAwayLimit } from './awayMedia.ts';
import type { RelayFailure } from './relayNative.ts';

/** `remote` is the address the user typed, usually Tailscale; `relay` needs a certificate. */
export type ConnectionMode = 'auto' | 'lan' | 'relay' | 'remote';
export type ActiveRoute = 'lan' | 'relay' | 'remote';

export const DEFAULT_FALLBACK_URL = 'http://127.0.0.1:7420';
export const DEFAULT_LAN_PROBE_TIMEOUT_MS = 1800;
export const DEFAULT_LOOPBACK_PROBE_TIMEOUT_MS = 400;
export const DEFAULT_REMOTE_PROBE_TIMEOUT_MS = 5000;
export const DEFAULT_LAN_REQUEST_TIMEOUT_MS = 4000;
export const RELAY_PROBE_TIMEOUT_MS = 3000;
export const RELAY_REQUEST_TIMEOUT_MS = 10_000;
export const REMOTE_REQUEST_TIMEOUT_MS = 15_000;
export const WRITE_TIMEOUT_MS = 60_000;
/** A route must work this long before a faster one may replace it, so they don't alternate. */
export const ROUTE_SETTLE_MS = 30_000;
/** Waiting longer than this for `Retry-After` is worse than showing the error. */
const MAX_RETRY_AFTER_MS = 10_000;
/** One hang-up can be the Mac restarting; a refused certificate is hung up on every time. */
const REFUSALS_TO_END = 2;
const RELAY_FAILURES: ReadonlySet<string> = new Set<RelayFailure>([
  'unreachable',
  'timed_out',
  'untrusted_server',
  'certificate_rejected',
  'closed_before_response',
]);

export interface EndpointProbeResult {
  url: string;
  ok: boolean;
  latencyMs: number | null;
  version: string | null;
  error?: string;
  relayFailure?: RelayFailure;
}

/** The relay as the router needs it. `ensure` gives null on a phone without a certificate. */
export interface RelayRoute {
  ensure: () => Promise<string | null>;
  /** Whether Tailscale is running on this device. */
  tailscaleUp: () => Promise<boolean>;
}

export interface EndpointRouterState {
  lanUrl: string;
  remoteUrl: string;
  mode: ConnectionMode;
  activeRoute: ActiveRoute;
  activeUrl: string;
  lanLatencyMs: number | null;
  remoteLatencyMs: number | null;
  lanReachable: boolean | null;
  remoteReachable: boolean | null;
  discoveredLanUrls: string[];
  endpointEpoch: number;
  /** Without it the router knows two routes only and nothing below ever changes. */
  relayEnrolled: boolean;
  relayLatencyMs: number | null;
  relayReachable: boolean | null;
  relayFailure: RelayFailure | null;
  /** The Mac no longer accepts this phone's certificate: enroll again at home. */
  relayEnded: boolean;
  /** Set by probes on an enrolled phone; null while unknown or when the address isn't Tailscale. */
  tailscaleUp: boolean | null;
}

export interface EndpointRouterOptions {
  lanUrl?: string;
  remoteUrl?: string;
  mode?: ConnectionMode;
  fallbackUrl?: string;
  fetch: FetchLike;
  lanTimeoutMs?: number;
  remoteTimeoutMs?: number;
  lanRequestTimeoutMs?: number;
  now?: () => number;
  relay?: RelayRoute;
}

export interface LegacyConnectionMigrationInput {
  legacyServerUrl: string | null;
  lanUrl: string | null;
  remoteUrl: string | null;
  connectionMode: string | null;
  hasToken?: boolean;
}

export interface MigratedConnectionConfig {
  lanUrl: string;
  remoteUrl: string;
  connectionMode: ConnectionMode;
}

export function normalizeOptionalServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed === '') return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export function isConnectionMode(value: string | null | undefined): value is ConnectionMode {
  return value === 'auto' || value === 'lan' || value === 'relay' || value === 'remote';
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
}

/**
 * Returns true if the URL points to the device's own loopback interface
 * (`localhost`, `::1`, or `127.0.0.0/8`), which is unreachable on a physical
 * iPhone/iPad when connecting to a Mac server.
 */
export function isLoopbackUrl(raw: string): boolean {
  const normalized = normalizeOptionalServerUrl(raw);
  if (normalized === '') return false;
  let hostname: string;
  try {
    hostname = new URL(normalized).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (hostname === 'localhost' || hostname === '::1') return true;
  const octets = parseIpv4Octets(hostname);
  if (octets === null) return false;
  return octets[0] === 127;
}

/** Tailscale's own addresses and names. Anything else the user typed may work without Tailscale. */
export function isTailscaleUrl(raw: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(normalizeOptionalServerUrl(raw)).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hostname.endsWith('.ts.net') || isTailscaleAddress(hostname);
}

/** 100.64.0.0/10. */
export function isTailscaleAddress(address: string): boolean {
  const octets = parseIpv4Octets(address);
  return octets !== null && octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

/**
 * Classify whether a server URL points to the local network (RFC 1918 IPv4,
 * `.local` mDNS, `localhost`, or loopback). Tailscale CGNAT (`100.64.0.0/10`),
 * `*.ts.net`, and public domains return `false`.
 */
export function isLanUrl(raw: string): boolean {
  const normalized = normalizeOptionalServerUrl(raw);
  if (normalized === '') return false;
  let hostname: string;
  try {
    hostname = new URL(normalized).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (hostname === 'localhost' || hostname === '::1') return true;
  if (hostname.endsWith('.local')) return true;

  const octets = parseIpv4Octets(hostname);
  if (octets === null) return false;
  const [a, b] = octets;
  // Loopback 127.0.0.0/8
  if (a === 127) return true;
  // RFC 1918 private ranges: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

/**
 * Migrate legacy single-URL storage (`qc.mobile.server_url`) into the dual
 * `lanUrl` + `remoteUrl` model without losing existing user configuration.
 *
 * Loopback legacy URLs (`127.0.0.1` / `localhost`) are dropped when no token
 * is stored (or when they match the old simulator default) so physical devices
 * never get poisoned with an unreachable `127.0.0.1:7420` LAN URL.
 */
export function migrateLegacyConnection(
  input: LegacyConnectionMigrationInput,
): MigratedConnectionConfig {
  const connectionMode: ConnectionMode = isConnectionMode(input.connectionMode)
    ? input.connectionMode
    : 'auto';
  let lanUrl = normalizeOptionalServerUrl(input.lanUrl ?? '');
  let remoteUrl = normalizeOptionalServerUrl(input.remoteUrl ?? '');

  if (lanUrl === '' && remoteUrl === '' && input.legacyServerUrl !== null) {
    const legacy = normalizeOptionalServerUrl(input.legacyServerUrl);
    if (legacy !== '') {
      if (isLoopbackUrl(legacy)) {
        if (input.hasToken === true && legacy !== DEFAULT_FALLBACK_URL) {
          lanUrl = legacy;
        }
      } else if (isLanUrl(legacy)) {
        lanUrl = legacy;
      } else {
        remoteUrl = legacy;
      }
    }
  }

  // Heal poisoned loopback LAN defaults (e.g. `http://127.0.0.1:7420`) when a
  // real remote URL is configured and the user is not explicitly forcing LAN mode.
  if (connectionMode !== 'lan' && remoteUrl !== '' && isLoopbackUrl(lanUrl)) {
    lanUrl = '';
  }

  return { lanUrl, remoteUrl, connectionMode };
}

/**
 * The signed media prefix, as in `SIGNED_MEDIA_PREFIX` of @qiu-creator/contracts (a value import
 * does not load under the node test runner; a test keeps the two equal).
 */
const SIGNED_MEDIA_PREFIX = '/media/v1';

/**
 * Paths the server serves: the authenticated API and the signed media. Everything before one
 * of them in a URL's path is a route prefix of some earlier base URL (a relay path such as
 * `/_g/abc`), never part of the resource.
 */
const SERVER_PATH_MARKERS = [`${SIGNED_MEDIA_PREFIX}/`, '/api/v1/'] as const;

function trimBase(base: string): string {
  return base.trim().replace(/\/+$/, '');
}

/** The resource path from the first server marker on (dropping any earlier route prefix), or null. */
function serverPathOf(pathname: string): string | null {
  let at = -1;
  for (const marker of SERVER_PATH_MARKERS) {
    const i = pathname.indexOf(marker);
    if (i !== -1 && (at === -1 || i < at)) at = i;
  }
  return at === -1 ? null : pathname.slice(at);
}

/**
 * Rewrite a CreatorHub URL (relative, or absolute under a previous base URL) onto the active
 * base URL, which may carry a path prefix (`http://127.0.0.1:50000/_g/abc`). The server's own
 * paths are `/api/v1/` and the signed media's `/media/v1/`; a prefix from an earlier base is
 * dropped, not repeated. External URLs are returned unchanged.
 */
export function rewriteMediaOrigin(url: string, activeBaseUrl: string): string {
  const cleanBase = trimBase(activeBaseUrl);
  if (cleanBase === '' || url === '') return url;
  if (url.startsWith('/')) {
    const queryAt = url.search(/[?#]/);
    const path = queryAt === -1 ? url : url.slice(0, queryAt);
    const own = serverPathOf(path);
    return `${cleanBase}${own === null ? url : `${own}${queryAt === -1 ? '' : url.slice(queryAt)}`}`;
  }
  try {
    const parsed = new URL(url);
    const own = serverPathOf(parsed.pathname);
    if (own === null) return url;
    return `${cleanBase}${own}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
}

function getHeaderValue(headers: RequestInit['headers'], targetLower: string): string | null {
  if (headers === undefined) return null;
  if (headers instanceof Headers) {
    return headers.get(targetLower);
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      if (key.toLowerCase() === targetLower) return value;
    }
    return null;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === targetLower && typeof value === 'string') {
      return value;
    }
  }
  return null;
}

function isSseRequest(init?: RequestInit): boolean {
  const accept = getHeaderValue(init?.headers, 'accept');
  return accept !== null && accept.toLowerCase().includes('text/event-stream');
}

function isSlowAiRequest(url: string): boolean {
  let pathname = url;
  if (!url.startsWith('/')) {
    try {
      pathname = new URL(url).pathname;
    } catch {
      pathname = url;
    }
  } else {
    const queryIdx = url.indexOf('?');
    if (queryIdx !== -1) pathname = url.slice(0, queryIdx);
  }
  return pathname.startsWith('/api/v1/ai/') || pathname.includes('/conversation');
}

/** Request paths: the server paths, or a trailing `/health` (the probe), after any route prefix. */
function requestPathOf(pathname: string): string | null {
  const own = serverPathOf(pathname);
  if (own !== null) return own;
  return pathname.endsWith('/health') ? '/health' : null;
}

/** Rewrite a request URL onto the active base URL (with its path prefix, if any); see rewriteMediaOrigin. */
export function rewriteRequestOrigin(input: string, activeBaseUrl: string): string {
  const cleanBase = trimBase(activeBaseUrl);
  if (cleanBase === '') return input;
  if (input.startsWith('/')) {
    const queryAt = input.search(/[?#]/);
    const path = queryAt === -1 ? input : input.slice(0, queryAt);
    const own = requestPathOf(path);
    return `${cleanBase}${own === null ? input : `${own}${queryAt === -1 ? '' : input.slice(queryAt)}`}`;
  }
  try {
    const parsed = new URL(input);
    // Without a server path or `/health`, the path is the resource as it stands.
    const own = requestPathOf(parsed.pathname) ?? parsed.pathname;
    return `${cleanBase}${own}${parsed.search}${parsed.hash}`;
  } catch {
    return input;
  }
}

/** The gateway answers 502 with its reason when it cannot use the Mac. */
function relayFailureOf(res: Response): RelayFailure | null {
  const reason = res.status === 502 ? res.headers.get('x-relay-failure') : null;
  return reason !== null && RELAY_FAILURES.has(reason) ? (reason as RelayFailure) : null;
}

function isRefusal(failure: RelayFailure | null): boolean {
  return failure === 'certificate_rejected' || failure === 'closed_before_response';
}

/** Milliseconds to wait, or null when the answer doesn't say or asks for too long. */
function retryAfterMs(res: Response): number | null {
  const seconds = Number(res.headers.get('retry-after') ?? Number.NaN);
  const ms = seconds * 1000;
  return ms > 0 && ms <= MAX_RETRY_AFTER_MS ? ms : null;
}

function wait(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

export class EndpointRouter {
  private lanUrl: string;
  private remoteUrl: string;
  private mode: ConnectionMode;
  private activeRoute: ActiveRoute;
  private activeUrl: string;
  private lanLatencyMs: number | null = null;
  private remoteLatencyMs: number | null = null;
  private lanReachable: boolean | null = null;
  private remoteReachable: boolean | null = null;
  private discoveredLanUrls: string[] = [];
  private adoptedDiscoveredLanUrl = '';
  private endpointEpoch = 0;

  private readonly relay: RelayRoute | null;
  private relayEnrolled = false;
  private relayUrl: string | null = null;
  private relayLatencyMs: number | null = null;
  private relayReachable: boolean | null = null;
  private relayFailure: RelayFailure | null = null;
  private relayRefusals = 0;
  private tailscaleUp: boolean | null = null;
  /** When the active route was chosen or last failed. */
  private unsettledAt = Number.NEGATIVE_INFINITY;

  private readonly fallbackUrl: string;
  private readonly baseFetch: FetchLike;
  private readonly lanTimeoutMs: number;
  private readonly remoteTimeoutMs: number;
  private readonly lanRequestTimeoutMs: number;
  private readonly now: () => number;
  private readonly listeners = new Set<(state: EndpointRouterState) => void>();

  private inflightProbe: Promise<EndpointRouterState> | null = null;
  private inflightLanUpgrade: Promise<EndpointRouterState | null> | null = null;
  private inflightFailover: Promise<boolean> | null = null;

  constructor(options: EndpointRouterOptions) {
    this.fallbackUrl = normalizeOptionalServerUrl(options.fallbackUrl ?? '');
    this.lanUrl = normalizeOptionalServerUrl(options.lanUrl ?? '');
    this.remoteUrl = normalizeOptionalServerUrl(options.remoteUrl ?? '');
    this.mode = options.mode ?? 'auto';
    this.baseFetch = options.fetch;
    this.lanTimeoutMs = options.lanTimeoutMs ?? DEFAULT_LAN_PROBE_TIMEOUT_MS;
    this.remoteTimeoutMs = options.remoteTimeoutMs ?? DEFAULT_REMOTE_PROBE_TIMEOUT_MS;
    this.lanRequestTimeoutMs = options.lanRequestTimeoutMs ?? DEFAULT_LAN_REQUEST_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
    this.relay = options.relay ?? null;

    const initial = this.computeDefaultSelection();
    this.activeRoute = initial.route;
    this.activeUrl = initial.url;
  }

  getState(): EndpointRouterState {
    return {
      lanUrl: this.lanUrl,
      remoteUrl: this.remoteUrl,
      mode: this.mode,
      activeRoute: this.activeRoute,
      activeUrl: this.activeUrl,
      lanLatencyMs: this.lanLatencyMs,
      remoteLatencyMs: this.remoteLatencyMs,
      lanReachable: this.lanReachable,
      remoteReachable: this.remoteReachable,
      discoveredLanUrls: [...this.discoveredLanUrls],
      endpointEpoch: this.endpointEpoch,
      relayEnrolled: this.relayEnrolled,
      relayLatencyMs: this.relayLatencyMs,
      relayReachable: this.relayReachable,
      relayFailure: this.relayFailure,
      relayEnded: this.relayRefusals >= REFUSALS_TO_END,
      tailscaleUp: this.tailscaleUp,
    };
  }

  getActiveUrl(): string {
    return this.activeUrl;
  }

  /**
   * Turns the third route on or off: call it once the phone has, or no longer has, a certificate.
   * Starting over also clears what was learned about the replaced certificate.
   */
  setRelayEnrolled(enrolled: boolean): void {
    this.relayEnrolled = enrolled && this.relay !== null;
    this.relayUrl = null;
    this.relayLatencyMs = null;
    this.relayReachable = null;
    this.relayFailure = null;
    this.relayRefusals = 0;
    this.tailscaleUp = null;
    if (!this.relayEnrolled && (this.activeRoute === 'relay' || this.mode === 'relay')) {
      this.configure({});
    } else {
      this.emit();
    }
  }

  /** Whether there is anywhere to connect to. */
  hasAnyEndpoint(): boolean {
    return this.lanUrl !== '' || this.remoteUrl !== '' || this.relayEnrolled;
  }

  /** The Mac on this network, whatever the mode is; null when the phone isn't at home. */
  async findLan(): Promise<string | null> {
    return (await this.probeLanInOrder(this.lanCandidates()))?.url ?? null;
  }

  onChange(listener: (state: EndpointRouterState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  configure(next: { lanUrl?: string; remoteUrl?: string; mode?: ConnectionMode }): void {
    const nextLan =
      next.lanUrl !== undefined ? normalizeOptionalServerUrl(next.lanUrl) : this.lanUrl;
    const nextRemote =
      next.remoteUrl !== undefined ? normalizeOptionalServerUrl(next.remoteUrl) : this.remoteUrl;
    const wanted = next.mode ?? this.mode;
    const nextMode = wanted === 'relay' && !this.relayEnrolled ? 'auto' : wanted;

    const lanChanged = nextLan !== this.lanUrl;
    const remoteChanged = nextRemote !== this.remoteUrl;

    this.lanUrl = nextLan;
    this.remoteUrl = nextRemote;
    this.mode = nextMode;

    if (lanChanged) {
      this.lanLatencyMs = null;
      this.lanReachable = null;
      if (this.lanUrl !== '') {
        this.adoptedDiscoveredLanUrl = '';
      }
    }
    if (remoteChanged) {
      this.remoteLatencyMs = null;
      this.remoteReachable = null;
    }

    const prevRoute = this.activeRoute;
    const prevUrl = this.activeUrl;

    if (this.mode === 'lan') {
      const effectiveLan = this.effectiveLanUrl();
      this.activeRoute = 'lan';
      this.activeUrl = effectiveLan || this.fallbackUrl;
    } else if (this.mode === 'remote') {
      this.activeRoute = 'remote';
      this.activeUrl = this.remoteUrl || this.fallbackUrl;
    } else if (this.relayEnrolled && (this.mode === 'relay' || this.activeRoute === 'relay')) {
      this.activeRoute = 'relay';
      this.activeUrl = this.relayUrl ?? this.fallbackUrl;
    } else {
      // Auto mode: keep current route if its URL still exists and isn't a
      // loopback URL shadowed by a real remoteUrl; otherwise pick default.
      const effectiveLan = this.effectiveLanUrl();
      const lanShadowedByRemote = isLoopbackUrl(effectiveLan) && this.remoteUrl !== '';
      if (this.activeRoute === 'lan' && effectiveLan !== '' && !lanShadowedByRemote) {
        this.activeUrl = effectiveLan;
      } else if (this.activeRoute === 'remote' && this.remoteUrl !== '') {
        this.activeUrl = this.remoteUrl;
      } else {
        const selected = this.computeDefaultSelection();
        this.activeRoute = selected.route;
        this.activeUrl = selected.url;
      }
    }

    if (this.activeRoute !== prevRoute || this.activeUrl !== prevUrl) {
      this.endpointEpoch += 1;
    }
    this.emit();
  }

  async probeEndpoint(url: string, timeoutMs: number): Promise<EndpointProbeResult> {
    const cleanUrl = normalizeOptionalServerUrl(url);
    if (cleanUrl === '') {
      return { url: '', ok: false, latencyMs: null, version: null, error: 'empty_url' };
    }
    const controller = new AbortController();
    let settled = false;
    const start = this.now();

    let resolveTimeout: ((value: EndpointProbeResult) => void) | undefined;
    const timeoutPromise = new Promise<EndpointProbeResult>((resolve) => {
      resolveTimeout = resolve;
    });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        controller.abort();
        resolveTimeout?.({
          url: cleanUrl,
          ok: false,
          latencyMs: null,
          version: null,
          error: 'timeout',
        });
      }
    }, timeoutMs);

    const fetchPromise = (async (): Promise<EndpointProbeResult> => {
      try {
        const res = await this.baseFetch(`${cleanUrl}/health`, {
          method: 'GET',
          headers: { accept: 'application/json' },
          signal: controller.signal,
        });
        if (!res.ok) {
          const relayFailure = relayFailureOf(res);
          return {
            url: cleanUrl,
            ok: false,
            latencyMs: null,
            version: null,
            error: `http_${res.status}`,
            ...(relayFailure === null ? {} : { relayFailure }),
          };
        }
        const data: unknown = await res.json();
        if (
          typeof data !== 'object' ||
          data === null ||
          (data as Record<string, unknown>)['service'] !== 'creatorhub-mac-server'
        ) {
          return {
            url: cleanUrl,
            ok: false,
            latencyMs: null,
            version: null,
            error: 'unexpected_service',
          };
        }
        const rawVersion = (data as Record<string, unknown>)['version'];
        return {
          url: cleanUrl,
          ok: true,
          latencyMs: Math.max(1, this.now() - start),
          version: typeof rawVersion === 'string' ? rawVersion : null,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'network_error';
        return { url: cleanUrl, ok: false, latencyMs: null, version: null, error: message };
      } finally {
        settled = true;
      }
    })();

    try {
      return await Promise.race([fetchPromise, timeoutPromise]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Probe configured endpoints concurrently (respecting `mode`) and switch to
   * the best reachable route. Concurrent calls are coalesced.
   */
  resolveBestEndpoint(): Promise<EndpointRouterState> {
    if (this.inflightProbe !== null) {
      return this.inflightProbe;
    }
    this.inflightProbe = this.runResolveBestEndpoint().finally(() => {
      this.inflightProbe = null;
    });
    return this.inflightProbe;
  }

  probeAll(): Promise<EndpointRouterState> {
    return this.resolveBestEndpoint();
  }

  /**
   * Immediately probe the alternate route and switch to it if reachable.
   * No-op outside `'auto'` mode. Coalesced across concurrent callers (e.g. SSE
   * drop + in-flight API failure).
   */
  triggerFailover(failedRoute?: ActiveRoute): Promise<boolean> {
    if (this.mode !== 'auto') {
      return Promise.resolve(false);
    }
    const route = failedRoute ?? this.activeRoute;
    if (!this.hasAlternateEndpoint(route)) {
      return Promise.resolve(false);
    }
    return this.failoverToAlternate(route);
  }

  /**
   * Silently probe LAN candidates in the background while currently connected
   * via `'remote'` in `'auto'` mode. Only switches to `'lan'` if a LAN endpoint
   * succeeds; never disrupts the active remote connection on failure.
   */
  probeLanUpgrade(options?: { now?: boolean }): Promise<EndpointRouterState | null> {
    if (this.mode !== 'auto' || this.activeRoute === 'lan') {
      return Promise.resolve(null);
    }
    if (
      this.relayEnrolled &&
      options?.now !== true &&
      this.now() - this.unsettledAt < ROUTE_SETTLE_MS
    ) {
      return Promise.resolve(null);
    }
    if (this.inflightLanUpgrade !== null) {
      return this.inflightLanUpgrade;
    }
    this.inflightLanUpgrade = this.runProbeLanUpgrade().finally(() => {
      this.inflightLanUpgrade = null;
    });
    return this.inflightLanUpgrade;
  }

  /**
   * Learn candidate LAN URLs returned by `GET /api/v1/session`. In `'auto'`
   * mode, if no manual `lanUrl` is configured (or the manual `lanUrl` is
   * currently unreachable), probes discovered LAN candidates and adopts a
   * reachable one without overwriting a reachable manual `lanUrl`.
   */
  async applySessionNetwork(
    network: SessionNetwork | undefined,
  ): Promise<EndpointRouterState | null> {
    if (network === undefined || !network.lan_accessible || network.lan_urls.length === 0) {
      return null;
    }
    const candidates = network.lan_urls
      .map((u) => normalizeOptionalServerUrl(u))
      .filter((u) => u !== '' && !isLoopbackUrl(u));
    if (candidates.length === 0) return null;

    this.discoveredLanUrls = candidates;

    if (this.mode !== 'auto') {
      this.emit();
      return null;
    }

    // Never overwrite or replace a user's reachable manual LAN URL.
    if (this.lanUrl !== '' && this.lanReachable === true) {
      this.emit();
      return null;
    }

    const winner = await this.probeLanCandidates(candidates);
    if (winner === null) {
      this.emit();
      return null;
    }

    this.adoptedDiscoveredLanUrl = winner.url;
    this.lanReachable = true;
    this.lanLatencyMs = winner.latencyMs;
    this.switchRoute('lan', winner.url);
    return this.getState();
  }

  /**
   * Returns a `FetchLike` wrapper for a single referentially stable
   * `CreatorHubClient`. Dynamically rewrites every request to the active route
   * and performs coalesced failover + transparent retry on safe requests when
   * the active route encounters a network error in `'auto'` mode.
   */
  createFetch(): FetchLike {
    return async (input: string, init?: RequestInit): Promise<Response> => {
      if (this.relayEnrolled) return this.fetchOverRoutes(input, init);
      const attemptedRoute = this.activeRoute;
      const targetUrl = rewriteRequestOrigin(input, this.activeUrl);
      const isSse = isSseRequest(init);
      const method = (init?.method ?? 'GET').toUpperCase();
      const hasIdempotencyKey = getHeaderValue(init?.headers, 'idempotency-key') !== null;
      const isSafeToRetry = method === 'GET' || method === 'HEAD' || hasIdempotencyKey;
      const callerSignal = init?.signal ?? undefined;

      const isSlowAi = isSlowAiRequest(targetUrl);

      const shouldGuardLanTimeout =
        !isSse &&
        !isSlowAi &&
        (method === 'GET' || method === 'HEAD') &&
        this.mode === 'auto' &&
        attemptedRoute === 'lan' &&
        this.remoteUrl !== '' &&
        this.lanRequestTimeoutMs > 0;

      let timeoutController: AbortController | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let onCallerAbort: (() => void) | null = null;

      let effectiveInit = init;
      let timeoutRacePromise: Promise<never> | null = null;
      if (shouldGuardLanTimeout) {
        timeoutController = new AbortController();
        if (callerSignal !== undefined) {
          if (callerSignal.aborted) {
            timeoutController.abort();
          } else {
            onCallerAbort = () => {
              timeoutController?.abort();
            };
            callerSignal.addEventListener('abort', onCallerAbort, { once: true });
          }
        }
        let rejectTimeout: ((reason: Error) => void) | undefined;
        timeoutRacePromise = new Promise<never>((_resolve, reject) => {
          rejectTimeout = reject;
        });
        timer = setTimeout(() => {
          timeoutController?.abort();
          rejectTimeout?.(new Error('LAN request timed out'));
        }, this.lanRequestTimeoutMs);
        effectiveInit = { ...init, signal: timeoutController.signal };
      }

      try {
        const reqPromise = this.baseFetch(targetUrl, effectiveInit);
        if (timeoutRacePromise !== null) {
          // Suppress late abort rejection if timeoutRacePromise settles first.
          reqPromise.catch(() => undefined);
          return await Promise.race([reqPromise, timeoutRacePromise]);
        }
        return await reqPromise;
      } catch (err) {
        // Respect caller-initiated cancellation without triggering failover.
        if (callerSignal?.aborted === true) {
          throw err;
        }

        if (this.mode !== 'auto' || !this.hasAlternateEndpoint(attemptedRoute)) {
          throw err;
        }

        if (isSse) {
          // Do not retry SSE inline; failover bumps endpointEpoch so SessionProvider reconnects cleanly.
          void this.failoverToAlternate(attemptedRoute);
          throw err;
        }

        const switched = await this.failoverToAlternate(attemptedRoute);
        if (!switched || !isSafeToRetry) {
          throw err;
        }

        const retryUrl = rewriteRequestOrigin(input, this.activeUrl);
        return await this.baseFetch(retryUrl, init);
      } finally {
        if (timer !== null) clearTimeout(timer);
        if (callerSignal !== undefined && onCallerAbort !== null) {
          callerSignal.removeEventListener('abort', onCallerAbort);
        }
      }
    };
  }

  /** `createFetch` on an enrolled phone. */
  private readonly largeUploads = new Set<string>();

  private async fetchOverRoutes(input: string, init?: RequestInit): Promise<Response> {
    const method = (init?.method ?? 'GET').toUpperCase();
    const reads = method === 'GET' || method === 'HEAD';
    const safe = reads || getHeaderValue(init?.headers, 'idempotency-key') !== null;
    const sse = isSseRequest(init);

    let usedUrl = '';
    const attempt = async (route: ActiveRoute): Promise<Response> => {
      // Opening the gateway first means a request never waits on an address iOS took back.
      if (route === 'relay' && this.relayUrl === null) await this.refreshRelayUrl();
      usedUrl = this.activeUrl;
      const url = rewriteRequestOrigin(input, usedUrl);
      const upload = serverPathOf(url.split('?')[0] ?? url);
      const announced = Number(getHeaderValue(init?.headers, 'upload-length') ?? 0);
      if (
        route === 'relay' &&
        (announced > AWAY_LIMIT_BYTES || (upload !== null && this.largeUploads.has(upload)))
      ) {
        throw new AwayLimitError();
      }
      const slow = sse || isSlowAiRequest(input) || (serverPathOf(url) ?? '').includes('/ai/');
      const readLimits = {
        lan: this.mode === 'auto' ? this.lanRequestTimeoutMs : null,
        relay: RELAY_REQUEST_TIMEOUT_MS,
        remote: REMOTE_REQUEST_TIMEOUT_MS,
      };
      const limit = reads ? readLimits[route] : WRITE_TIMEOUT_MS;
      const res = await this.fetchWithin(url, init, slow ? null : limit);
      const failure = route === 'relay' ? relayFailureOf(res) : null;
      // Its next parts must not follow the phone out of the house.
      const location = announced > AWAY_LIMIT_BYTES ? res.headers.get('location') : null;
      if (location !== null) this.largeUploads.add(serverPathOf(location) ?? location);
      if (failure === null) return res;
      this.recordRelayFailure(failure);
      // Another route would not make the Mac accept this phone again, so say so instead.
      if (isRefusal(failure)) return res;
      throw new Error(`Network request failed: relay ${failure}`);
    };

    const attempted = this.activeRoute;
    try {
      const res = await attempt(attempted);
      const pause = res.status === 429 && safe && !sse ? retryAfterMs(res) : null;
      if (pause === null) return res;
      await wait(pause, init?.signal);
      return init?.signal?.aborted === true ? res : await attempt(this.activeRoute);
    } catch (err) {
      if (init?.signal?.aborted === true || isAwayLimit(err)) throw err;
      if (this.activeUrl === usedUrl) this.unsettledAt = this.now();
      const reopened = attempted === 'relay' && (await this.reopenRelay(usedUrl));
      if (!reopened && (this.mode !== 'auto' || !this.hasAlternateEndpoint(attempted))) throw err;
      if (sse) {
        // The stream reconnects by itself when the epoch changes.
        if (!reopened) void this.failoverToAlternate(attempted);
        throw err;
      }
      const switched = reopened || (await this.failoverToAlternate(attempted));
      if (!switched || !safe) throw err;
      return await attempt(this.activeRoute);
    }
  }

  /** Waits at most this long for the answer to begin; the body may take as long as it needs. */
  private async fetchWithin(
    url: string,
    init: RequestInit | undefined,
    timeoutMs: number | null,
  ): Promise<Response> {
    if (timeoutMs === null) return this.baseFetch(url, init);
    const controller = new AbortController();
    const caller = init?.signal;
    const abort = () => {
      controller.abort();
    };
    if (caller?.aborted === true) abort();
    // Stays after the headers: cancelling the body must keep working.
    caller?.addEventListener('abort', abort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        abort();
        reject(new Error('Network request timed out'));
      }, timeoutMs);
    });
    const request = this.baseFetch(url, { ...init, signal: controller.signal });
    request.catch(() => undefined);
    try {
      return await Promise.race([request, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async refreshRelayUrl(): Promise<string | null> {
    const url = (await this.relay?.ensure().catch(() => null)) ?? null;
    this.relayUrl = url;
    if (url !== null && this.activeRoute === 'relay') this.switchRoute('relay', url);
    return url;
  }

  /** iOS may have closed the gateway under a request; true when it is back at a new address. */
  private async reopenRelay(failedUrl: string): Promise<boolean> {
    if (this.activeRoute !== 'relay') return false;
    const url = await this.refreshRelayUrl();
    return url !== null && url !== failedUrl;
  }

  private recordRelayFailure(failure: RelayFailure | null): void {
    this.relayFailure = failure;
    if (failure === null) this.relayRefusals = 0;
    else if (isRefusal(failure)) this.relayRefusals += 1;
  }

  private async probeRelay(): Promise<boolean> {
    const url = await this.refreshRelayUrl();
    const probe = url === null ? null : await this.probeEndpoint(url, RELAY_PROBE_TIMEOUT_MS);
    this.relayReachable = probe?.ok ?? false;
    this.relayLatencyMs = probe?.latencyMs ?? null;
    if (probe !== null) {
      this.recordRelayFailure(probe.ok ? null : (probe.relayFailure ?? 'timed_out'));
    }
    return this.relayReachable;
  }

  /** Tailscale cannot run next to another VPN, so it is only asked when it is running. */
  private async probeRemote(): Promise<boolean> {
    if (this.remoteUrl === '') return false;
    this.tailscaleUp = isTailscaleUrl(this.remoteUrl)
      ? ((await this.relay?.tailscaleUp().catch(() => false)) ?? false)
      : null;
    const probe =
      this.tailscaleUp === false
        ? null
        : await this.probeEndpoint(this.remoteUrl, this.remoteTimeoutMs);
    this.remoteReachable = probe?.ok ?? false;
    this.remoteLatencyMs = probe?.latencyMs ?? null;
    return this.remoteReachable;
  }

  /** A loopback address means the Mac itself, which only a simulator can reach. */
  private lanCandidates(): string[] {
    const excludeLoopback = this.remoteUrl !== '';
    const urls = [this.effectiveLanUrl(), this.lanUrl, ...this.discoveredLanUrls];
    return [...new Set(urls)].filter((u) => u !== '' && !(excludeLoopback && isLoopbackUrl(u)));
  }

  /** All at once, but the first wins without waiting, so the address in use stays in use. */
  private async probeLanInOrder(candidates: string[]): Promise<EndpointProbeResult | null> {
    const [first, ...rest] = candidates;
    if (first === undefined) return null;
    const others = this.probeLanCandidates(rest);
    const preferred = await this.probeEndpoint(first, this.lanTimeoutMs);
    return preferred.ok ? preferred : others;
  }

  private async probeLan(): Promise<boolean> {
    const candidates = this.lanCandidates();
    const winner = await this.probeLanInOrder(candidates);
    if (candidates.length > 0) {
      this.lanReachable = winner !== null;
      this.lanLatencyMs = winner?.latencyMs ?? null;
    }
    if (winner === null) return false;
    if (winner.url !== this.lanUrl) this.adoptedDiscoveredLanUrl = winner.url;
    this.switchRoute('lan', winner.url);
    return true;
  }

  /** LAN, then the relay, then Tailscale; a working LAN is taken without waiting for the relay. */
  private async resolveOverRoutes(): Promise<EndpointRouterState> {
    if (this.mode === 'lan') {
      const url = this.effectiveLanUrl();
      if (!(await this.probeLan()) && url !== '') this.switchRoute('lan', url);
    } else if (this.mode === 'relay') {
      await this.probeRelay();
      this.switchRoute('relay', this.relayUrl ?? this.fallbackUrl);
    } else if (this.mode === 'remote') {
      await this.probeRemote();
      this.switchRoute('remote', this.remoteUrl || this.fallbackUrl);
    } else {
      const relay = this.probeRelay();
      if (await this.probeLan()) {
        void relay.then(() => {
          this.emit();
        });
      } else if (await relay) {
        this.switchRoute('relay', this.relayUrl ?? this.fallbackUrl);
      } else if (await this.probeRemote()) {
        this.switchRoute('remote', this.remoteUrl);
      } else if (this.activeUrl === '' && this.relayUrl !== null) {
        this.switchRoute('relay', this.relayUrl);
      } else {
        this.emit();
      }
    }
    return this.getState();
  }

  private async failoverOverRoutes(failedRoute: ActiveRoute): Promise<boolean> {
    if (failedRoute === 'lan') {
      this.lanReachable = false;
      this.lanLatencyMs = null;
    } else if (failedRoute === 'remote') {
      this.remoteReachable = false;
      this.remoteLatencyMs = null;
    }
    if (failedRoute !== 'lan' && (await this.probeLan())) return true;
    if (failedRoute !== 'relay' && (await this.probeRelay()) && this.relayUrl !== null) {
      this.switchRoute('relay', this.relayUrl);
      return true;
    }
    if (failedRoute !== 'remote' && (await this.probeRemote())) {
      this.switchRoute('remote', this.remoteUrl);
      return true;
    }
    this.emit();
    return false;
  }

  private effectiveLanUrl(): string {
    if (this.lanUrl !== '' && !isLoopbackUrl(this.lanUrl)) {
      return this.lanUrl;
    }
    if (this.adoptedDiscoveredLanUrl !== '') {
      return this.adoptedDiscoveredLanUrl;
    }
    return this.lanUrl;
  }

  private hasAlternateEndpoint(currentRoute: ActiveRoute): boolean {
    if (this.relayEnrolled) {
      return currentRoute !== 'relay' || this.remoteUrl !== '' || this.lanCandidates().length > 0;
    }
    if (currentRoute === 'lan') return this.remoteUrl !== '';
    const lan = this.effectiveLanUrl();
    if (lan !== '' && !isLoopbackUrl(lan)) return true;
    return this.discoveredLanUrls.length > 0;
  }

  private computeDefaultSelection(): { route: ActiveRoute; url: string } {
    const effectiveLan = this.effectiveLanUrl();
    if (this.mode === 'lan') {
      return { route: 'lan', url: effectiveLan || this.fallbackUrl };
    }
    if (this.mode === 'remote') {
      return { route: 'remote', url: this.remoteUrl || this.fallbackUrl };
    }
    // Auto mode: prefer non-loopback LAN first; if LAN is empty or loopback
    // and remoteUrl is configured, start on remoteUrl instead of 127.0.0.1.
    if (effectiveLan !== '' && !isLoopbackUrl(effectiveLan)) {
      return { route: 'lan', url: effectiveLan };
    }
    if (this.remoteUrl !== '') {
      return { route: 'remote', url: this.remoteUrl };
    }
    if (effectiveLan !== '') {
      return { route: 'lan', url: effectiveLan };
    }
    return { route: 'lan', url: this.fallbackUrl };
  }

  private switchRoute(nextRoute: ActiveRoute, nextUrl: string): void {
    const changed = this.activeRoute !== nextRoute || this.activeUrl !== nextUrl;
    this.activeRoute = nextRoute;
    this.activeUrl = nextUrl;
    if (changed) {
      this.endpointEpoch += 1;
      this.unsettledAt = this.now();
    }
    this.emit();
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private async probeLanCandidates(candidates: string[]): Promise<EndpointProbeResult | null> {
    const results = await Promise.all(
      candidates.map((candidate) => this.probeEndpoint(candidate, this.lanTimeoutMs)),
    );
    const reachable = results.filter((r) => r.ok);
    if (reachable.length === 0) return null;
    reachable.sort((a, b) => (a.latencyMs ?? Infinity) - (b.latencyMs ?? Infinity));
    return reachable[0] ?? null;
  }

  private async runProbeLanUpgrade(): Promise<EndpointRouterState | null> {
    if (this.relayEnrolled) {
      if (await this.probeLan()) return this.getState();
      this.emit();
      return null;
    }
    const candidates: string[] = [];
    const addCandidate = (url: string) => {
      if (url === '' || candidates.includes(url)) return;
      if (this.remoteUrl !== '' && isLoopbackUrl(url)) return;
      candidates.push(url);
    };
    addCandidate(this.lanUrl);
    for (const discovered of this.discoveredLanUrls) {
      addCandidate(discovered);
    }
    if (candidates.length === 0) return null;

    const winner = await this.probeLanCandidates(candidates);
    if (winner === null) {
      this.lanReachable = false;
      this.lanLatencyMs = null;
      this.emit();
      return null;
    }

    this.lanReachable = true;
    this.lanLatencyMs = winner.latencyMs;
    if (winner.url !== this.lanUrl) {
      this.adoptedDiscoveredLanUrl = winner.url;
    }
    if (this.mode === 'auto') {
      this.switchRoute('lan', winner.url);
    } else {
      this.emit();
    }
    return this.getState();
  }

  private async runResolveBestEndpoint(): Promise<EndpointRouterState> {
    if (this.relayEnrolled) return this.resolveOverRoutes();
    const effectiveLan = this.effectiveLanUrl();

    if (this.mode === 'lan') {
      if (effectiveLan !== '') {
        const lanRes = await this.probeEndpoint(effectiveLan, this.lanTimeoutMs);
        this.lanReachable = lanRes.ok;
        this.lanLatencyMs = lanRes.latencyMs;
        this.switchRoute('lan', effectiveLan);
      } else {
        this.emit();
      }
      return this.getState();
    }

    if (this.mode === 'remote') {
      if (this.remoteUrl !== '') {
        const remoteRes = await this.probeEndpoint(this.remoteUrl, this.remoteTimeoutMs);
        this.remoteReachable = remoteRes.ok;
        this.remoteLatencyMs = remoteRes.latencyMs;
        this.switchRoute('remote', this.remoteUrl);
      } else {
        this.emit();
      }
      return this.getState();
    }

    // Auto mode: probe LAN and Remote concurrently with Promise.allSettled.
    // When lanUrl is loopback (127.0.0.1/localhost) and remoteUrl is configured,
    // use a tight fast-fail timeout so physical devices never stall on loopback.
    const lanProbeTimeoutMs =
      this.lanUrl !== '' && isLoopbackUrl(this.lanUrl) && this.remoteUrl !== ''
        ? Math.min(this.lanTimeoutMs, DEFAULT_LOOPBACK_PROBE_TIMEOUT_MS)
        : this.lanTimeoutMs;

    const lanProbePromise: Promise<EndpointProbeResult | null> =
      this.lanUrl !== ''
        ? this.probeEndpoint(this.lanUrl, lanProbeTimeoutMs).then(async (res) => {
            if (res.ok) return res;
            if (this.discoveredLanUrls.length > 0) {
              const others = this.discoveredLanUrls.filter((u) => u !== this.lanUrl);
              if (others.length > 0) {
                const discovered = await this.probeLanCandidates(others);
                if (discovered !== null) return discovered;
              }
            }
            return res;
          })
        : this.discoveredLanUrls.length > 0
          ? this.probeLanCandidates(this.discoveredLanUrls)
          : effectiveLan !== ''
            ? this.probeEndpoint(effectiveLan, this.lanTimeoutMs)
            : Promise.resolve(null);

    const remoteProbePromise: Promise<EndpointProbeResult | null> =
      this.remoteUrl !== ''
        ? this.probeEndpoint(this.remoteUrl, this.remoteTimeoutMs)
        : Promise.resolve(null);

    const [lanSettled, remoteSettled] = await Promise.allSettled([
      lanProbePromise,
      remoteProbePromise,
    ]);
    const lanRes = lanSettled.status === 'fulfilled' ? lanSettled.value : null;
    const remoteRes = remoteSettled.status === 'fulfilled' ? remoteSettled.value : null;

    if (lanRes !== null) {
      this.lanReachable = lanRes.ok;
      this.lanLatencyMs = lanRes.latencyMs;
      if (lanRes.ok && lanRes.url !== this.lanUrl) {
        this.adoptedDiscoveredLanUrl = lanRes.url;
      }
    }
    if (remoteRes !== null) {
      this.remoteReachable = remoteRes.ok;
      this.remoteLatencyMs = remoteRes.latencyMs;
    }

    if (lanRes !== null && lanRes.ok) {
      this.switchRoute('lan', lanRes.url);
    } else if (remoteRes !== null && remoteRes.ok) {
      this.switchRoute('remote', remoteRes.url);
    } else if (
      this.activeRoute === 'lan' &&
      this.remoteUrl !== '' &&
      (effectiveLan === '' || isLoopbackUrl(effectiveLan))
    ) {
      // Never leave activeUrl stuck on an empty or loopback LAN address when remoteUrl is configured.
      this.switchRoute('remote', this.remoteUrl);
    } else {
      this.emit();
    }

    return this.getState();
  }

  private failoverToAlternate(failedRoute: ActiveRoute): Promise<boolean> {
    if (this.activeRoute !== failedRoute) {
      // Another concurrent request already switched routes.
      return Promise.resolve(true);
    }
    if (this.inflightFailover !== null) {
      return this.inflightFailover;
    }

    this.inflightFailover = (async (): Promise<boolean> => {
      if (this.relayEnrolled) return this.failoverOverRoutes(failedRoute);
      const alternateRoute: ActiveRoute = failedRoute === 'lan' ? 'remote' : 'lan';

      if (failedRoute === 'lan') {
        this.lanReachable = false;
        this.lanLatencyMs = null;
      } else {
        this.remoteReachable = false;
        this.remoteLatencyMs = null;
      }

      if (alternateRoute === 'remote') {
        if (this.remoteUrl === '') return false;
        const probe = await this.probeEndpoint(this.remoteUrl, this.remoteTimeoutMs);
        this.remoteReachable = probe.ok;
        this.remoteLatencyMs = probe.latencyMs;
        if (probe.ok) {
          this.switchRoute('remote', probe.url);
          return true;
        }
        this.emit();
        return false;
      }

      // Failing over from remote -> LAN: probe all non-loopback LAN candidates.
      const lanCandidates: string[] = [];
      const addCandidate = (url: string) => {
        if (url === '' || lanCandidates.includes(url)) return;
        if (isLoopbackUrl(url)) return;
        lanCandidates.push(url);
      };
      addCandidate(this.lanUrl);
      for (const discovered of this.discoveredLanUrls) {
        addCandidate(discovered);
      }
      if (lanCandidates.length === 0) {
        this.emit();
        return false;
      }

      const winner = await this.probeLanCandidates(lanCandidates);
      if (winner !== null) {
        this.lanReachable = true;
        this.lanLatencyMs = winner.latencyMs;
        if (winner.url !== this.lanUrl) {
          this.adoptedDiscoveredLanUrl = winner.url;
        }
        this.switchRoute('lan', winner.url);
        return true;
      }

      this.lanReachable = false;
      this.lanLatencyMs = null;
      this.emit();
      return false;
    })().finally(() => {
      this.inflightFailover = null;
    });

    return this.inflightFailover;
  }
}
