import type { FetchLike } from '@qiu-creator/api-client';
import type { SessionNetwork } from '@qiu-creator/contracts';

export type ConnectionMode = 'auto' | 'lan' | 'remote';
export type ActiveRoute = 'lan' | 'remote';

export const DEFAULT_FALLBACK_URL = 'http://127.0.0.1:7420';
export const DEFAULT_LAN_PROBE_TIMEOUT_MS = 1800;
export const DEFAULT_LOOPBACK_PROBE_TIMEOUT_MS = 400;
export const DEFAULT_REMOTE_PROBE_TIMEOUT_MS = 5000;
export const DEFAULT_LAN_REQUEST_TIMEOUT_MS = 4000;

export interface EndpointProbeResult {
  url: string;
  ok: boolean;
  latencyMs: number | null;
  version: string | null;
  error?: string;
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
  return value === 'auto' || value === 'lan' || value === 'remote';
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
    };
  }

  getActiveUrl(): string {
    return this.activeUrl;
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
    const nextMode = next.mode ?? this.mode;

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
          return {
            url: cleanUrl,
            ok: false,
            latencyMs: null,
            version: null,
            error: `http_${res.status}`,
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
  probeLanUpgrade(): Promise<EndpointRouterState | null> {
    if (this.mode !== 'auto' || this.activeRoute !== 'remote') {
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
