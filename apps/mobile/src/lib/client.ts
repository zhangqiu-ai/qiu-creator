import {
  ApiError,
  createClient,
  type CreatorHubClient,
  type FetchLike,
} from '@qiu-creator/api-client';
import { ErrorCodeSchema, type SessionNetwork } from '@qiu-creator/contracts';
import { fetch as expoFetch } from 'expo/fetch';
import { t } from '../i18n/index.ts';
import { rt } from '../i18n/relay.ts';
import { isAwayLimit } from './awayMedia.ts';
import { DEFAULT_REMOTE_PROBE_TIMEOUT_MS, normalizeOptionalServerUrl } from './endpointRouter.ts';
import { normalizeServerUrl } from './storage.ts';

/**
 * Adapter bridging `expo/fetch` (which supports native iOS streaming/SSE)
 * to `@qiu-creator/api-client`'s `FetchLike` signature without `any`.
 */
export const nativeFetch: FetchLike = async (input, init) => {
  const fetchInit: Parameters<typeof expoFetch>[1] = {};
  if (init?.method !== undefined) fetchInit.method = init.method;
  if (init?.headers !== undefined) {
    if (init.headers instanceof Headers) {
      const record: Record<string, string> = {};
      init.headers.forEach((value, key) => {
        record[key] = value;
      });
      fetchInit.headers = record;
    } else if (Array.isArray(init.headers)) {
      const record: Record<string, string> = {};
      for (const [key, value] of init.headers) {
        record[key] = value;
      }
      fetchInit.headers = record;
    } else {
      fetchInit.headers = init.headers;
    }
  }
  if (typeof init?.body === 'string' || init?.body instanceof Uint8Array) {
    fetchInit.body = init.body;
  }
  if (init?.signal != null) {
    fetchInit.signal = init.signal;
  }
  return expoFetch(input, fetchInit);
};

/**
 * Wraps a `FetchLike` with both `AbortController` and a `Promise.race` safety
 * timer so a stuck native iOS socket never hangs indefinitely.
 */
export function createTimedFetch(
  baseFetch: FetchLike,
  timeoutMs: number = DEFAULT_REMOTE_PROBE_TIMEOUT_MS,
): FetchLike {
  return async (input, init) => {
    const controller = new AbortController();
    const callerSignal = init?.signal ?? undefined;
    let onCallerAbort: (() => void) | null = null;
    if (callerSignal !== undefined) {
      if (callerSignal.aborted) {
        controller.abort();
      } else {
        onCallerAbort = () => {
          controller.abort();
        };
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }

    let rejectTimeout: ((reason: Error) => void) | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      rejectTimeout = reject;
    });
    const timer = setTimeout(() => {
      controller.abort();
      rejectTimeout?.(new Error('Request timed out'));
    }, timeoutMs);

    try {
      const reqPromise = baseFetch(input, { ...init, signal: controller.signal });
      // Suppress late abort rejection if timeoutPromise wins the race.
      reqPromise.catch(() => undefined);
      return await Promise.race([reqPromise, timeoutPromise]);
    } finally {
      clearTimeout(timer);
      if (callerSignal !== undefined && onCallerAbort !== null) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  };
}

export function createMobileClient(
  serverUrl: string | (() => string),
  token: string,
  customFetch: FetchLike = nativeFetch,
): CreatorHubClient {
  return createClient({
    baseUrl: typeof serverUrl === 'function' ? serverUrl : normalizeServerUrl(serverUrl),
    token: token.trim(),
    fetch: customFetch,
  });
}

export interface HealthPingResult {
  ok: boolean;
  latencyMs: number;
  version: string | null;
  authOk: boolean;
  sessionName: string | null;
  errorMessage: string | null;
  network?: SessionNetwork;
}

export interface PingMacServerOptions {
  timeoutMs?: number;
  fetch?: FetchLike;
  /** Retry once after a short delay on transient network/timeout errors. */
  retryOnNetworkError?: boolean;
  retryDelayMs?: number;
}

const DEFAULT_PING_RETRY_DELAY_MS = 300;

async function pingMacServerOnce(
  cleanUrl: string,
  token: string,
  options?: PingMacServerOptions,
): Promise<HealthPingResult> {
  const timedFetch = createTimedFetch(
    options?.fetch ?? nativeFetch,
    options?.timeoutMs ?? DEFAULT_REMOTE_PROBE_TIMEOUT_MS,
  );
  const client = createMobileClient(cleanUrl, token, timedFetch);
  const start = Date.now();
  try {
    const health = await client.health();
    const latencyMs = Math.max(1, Date.now() - start);
    if (token.trim() === '') {
      return {
        ok: true,
        latencyMs,
        version: health.version,
        authOk: false,
        sessionName: null,
        errorMessage: t('mobile.errNeedTokenOrPair'),
      };
    }
    try {
      const session = await client.session();
      return {
        ok: true,
        latencyMs,
        version: health.version,
        authOk: true,
        sessionName:
          session.name ??
          (session.kind === 'owner' ? t('mobile.tokenOwner') : t('mobile.tokenAgent')),
        errorMessage: null,
        network: session.network,
      };
    } catch (authErr) {
      return {
        ok: true,
        latencyMs,
        version: health.version,
        authOk: false,
        sessionName: null,
        errorMessage: formatApiError(authErr),
      };
    }
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.max(1, Date.now() - start),
      version: null,
      authOk: false,
      sessionName: null,
      errorMessage: formatApiError(err),
    };
  }
}

export async function pingMacServer(
  serverUrl: string,
  token: string,
  options?: PingMacServerOptions,
): Promise<HealthPingResult> {
  const cleanUrl = normalizeOptionalServerUrl(serverUrl);
  if (cleanUrl === '') {
    return {
      ok: false,
      latencyMs: 0,
      version: null,
      authOk: false,
      sessionName: null,
      errorMessage: t('mobile.errNoServerUrl'),
    };
  }

  const first = await pingMacServerOnce(cleanUrl, token, options);
  if (first.ok || options?.retryOnNetworkError !== true) {
    return first;
  }

  const delayMs = options.retryDelayMs ?? DEFAULT_PING_RETRY_DELAY_MS;
  if (delayMs > 0) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, delayMs);
    });
  }
  return pingMacServerOnce(cleanUrl, token, options);
}

const GENERIC_HTTP_ERROR_CODES = new Set<string>([
  'unauthorized',
  'forbidden',
  'not_found',
  'revision_conflict',
]);

const GENERIC_DETAIL_ERROR_CODES = new Set<string>([
  'validation_error',
  'internal_error',
  'trash_failed',
]);

function extractApiErrorDetail(err: ApiError): string | null {
  const raw = (err.body?.error.message ?? err.message).trim();
  if (raw === '' || /^HTTP \d{3}\b/i.test(raw)) return null;
  return raw;
}

export function formatApiError(err: unknown): string {
  if (isAwayLimit(err)) return rt('tooLargeAway');
  if (err instanceof ApiError) {
    const detail = extractApiErrorDetail(err);
    if (
      typeof err.code === 'string' &&
      err.code !== '' &&
      !GENERIC_HTTP_ERROR_CODES.has(err.code)
    ) {
      const parsed = ErrorCodeSchema.safeParse(err.code);
      if (parsed.success) {
        const base = t(`errors.${parsed.data}`);
        if (
          (GENERIC_DETAIL_ERROR_CODES.has(parsed.data) || err.status >= 500) &&
          detail !== null &&
          detail !== base
        ) {
          return `${base}: ${detail}`;
        }
        return base;
      }
    }
    if (err.status === 401) return t('mobile.errUnauthorized401');
    if (err.status === 403) return t('mobile.errForbidden403');
    if (err.status === 404) return t('mobile.errNotFound404');
    if (err.status === 409) return t('mobile.errConflict409');
    const parsed = ErrorCodeSchema.safeParse(err.code);
    if (parsed.success) {
      const base = t(`errors.${parsed.data}`);
      if (
        (GENERIC_DETAIL_ERROR_CODES.has(parsed.data) || err.status === 400 || err.status >= 500) &&
        detail !== null &&
        detail !== base
      ) {
        return `${base}: ${detail}`;
      }
      return base;
    }
    return detail ?? (err.message || t('mobile.errUnknown'));
  }
  if (err instanceof Error) {
    if (/network|fetch|failed to connect|timed out|abort/i.test(err.message)) {
      return t('mobile.errNetworkUnreachable');
    }
    return err.message;
  }
  return t('mobile.errUnknown');
}

export { ApiError };
