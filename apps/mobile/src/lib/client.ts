import {
  ApiError,
  createClient,
  type CreatorHubClient,
  type FetchLike,
} from '@qiu-creator/api-client';
import type { SessionNetwork } from '@qiu-creator/contracts';
import { fetch as expoFetch } from 'expo/fetch';
import { normalizeServerUrl } from './storage';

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

export async function pingMacServer(serverUrl: string, token: string): Promise<HealthPingResult> {
  const client = createMobileClient(serverUrl, token);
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
        errorMessage: '服務已回應，請輸入 6 位配對碼或貼上存取權杖',
      };
    }
    try {
      const session = await client.session();
      return {
        ok: true,
        latencyMs,
        version: health.version,
        authOk: true,
        sessionName: session.name ?? (session.kind === 'owner' ? '擁有者權杖' : '外部權杖'),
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

export function formatApiError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return '權杖無效或已過期（401）';
    if (err.status === 403) return '目前權杖沒有此操作權限（403）';
    if (err.status === 404) return '找不到指定資源（404）';
    if (err.status === 409) return '內容已在其他裝置更新，請重新載入（409）';
    return err.message;
  }
  if (err instanceof Error) {
    if (/network|fetch|failed to connect|timed out|abort/i.test(err.message)) {
      return '無法連線至 Mac 服務，請確認服務正在執行且網路可達';
    }
    return err.message;
  }
  return '發生未知錯誤';
}

export { ApiError };
