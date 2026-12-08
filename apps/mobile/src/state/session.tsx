import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { ChangeEvent } from '@qiu-creator/contracts';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import {
  createMobileClient,
  nativeFetch,
  pingMacServer,
  type HealthPingResult,
} from '../lib/client';
import {
  EndpointRouter,
  isLanUrl,
  normalizeOptionalServerUrl,
  type ActiveRoute,
  type ConnectionMode,
  type EndpointRouterState,
} from '../lib/endpointRouter';
import {
  DEFAULT_SERVER_URL,
  loadStoredConnection,
  normalizeServerUrl,
  saveStoredConnection,
} from '../lib/storage';

export type ConnectionStatus = 'online' | 'reconnecting' | 'offline' | 'unconfigured';

export interface SaveConnectionConfigInput {
  lanUrl: string;
  remoteUrl: string;
  connectionMode: ConnectionMode;
  token: string;
}

export interface SessionContextValue {
  ready: boolean;
  /** Alias of `activeServerUrl` kept for backward compatibility. */
  serverUrl: string;
  activeServerUrl: string;
  activeRoute: ActiveRoute;
  lanUrl: string;
  remoteUrl: string;
  connectionMode: ConnectionMode;
  lanLatencyMs: number | null;
  remoteLatencyMs: number | null;
  lanReachable: boolean | null;
  remoteReachable: boolean | null;
  discoveredLanUrls: string[];
  /** Increments whenever the active endpoint URL or route changes. */
  endpointEpoch: number;
  token: string;
  client: CreatorHubClient;
  status: ConnectionStatus;
  latencyMs: number | null;
  serverVersion: string | null;
  sessionName: string | null;
  lastError: string | null;
  syncMode: 'sse' | 'polling' | 'idle';
  /** Increments whenever a remote change event arrives from Mac. */
  changeEpoch: number;
  lastEvent: ChangeEvent | null;
  saveConnectionConfig: (input: SaveConnectionConfigInput) => Promise<HealthPingResult>;
  reprobeEndpoints: () => Promise<HealthPingResult>;
  updateConnection: (nextUrl: string, nextToken: string) => Promise<HealthPingResult>;
  refreshHealth: () => Promise<HealthPingResult>;
  /** Probe an arbitrary server URL (e.g. currently typed input) without overwriting saved config. */
  testServerUrl: (url: string, overrideToken?: string) => Promise<HealthPingResult>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const POLL_INTERVAL_MS = 10_000;
const HEALTH_INTERVAL_MS = 30_000;

function isUnconfigured(lanUrl: string, remoteUrl: string, tok: string): boolean {
  return tok.trim() === '' && lanUrl.trim() === '' && remoteUrl.trim() === '';
}

export function SessionProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const routerRef = useRef<EndpointRouter | null>(null);
  if (routerRef.current === null) {
    routerRef.current = new EndpointRouter({
      fallbackUrl: DEFAULT_SERVER_URL,
      fetch: nativeFetch,
    });
  }
  const router = routerRef.current;

  const [ready, setReady] = useState(false);
  const [routerState, setRouterState] = useState<EndpointRouterState>(() => router.getState());
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<ConnectionStatus>('unconfigured');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [sessionName, setSessionName] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [syncMode, setSyncMode] = useState<'sse' | 'polling' | 'idle'>('idle');
  const [changeEpoch, setChangeEpoch] = useState(0);
  const [lastEvent, setLastEvent] = useState<ChangeEvent | null>(null);
  const [reconnectTick, setReconnectTick] = useState(0);
  const lastSeqRef = useRef<number>(0);
  const appStateRef = useRef<string>(AppState.currentState ?? 'active');
  const tokenRef = useRef<string>('');
  tokenRef.current = token;

  useEffect(() => {
    return router.onChange((next) => {
      setRouterState(next);
    });
  }, [router]);

  const routerFetch = useMemo(() => router.createFetch(), [router]);

  // Keep `client` referentially stable across LAN <-> Remote switches so screens
  // like WorkDetailScreen never reset loading state or wipe unsaved drafts.
  const client = useMemo(
    () => createMobileClient(() => router.getActiveUrl(), token, routerFetch),
    [router, routerFetch, token],
  );

  const applyPingResult = useCallback(
    (res: HealthPingResult, hasToken: boolean) => {
      setLatencyMs(res.latencyMs);
      setServerVersion(res.version);
      setSessionName(res.sessionName);
      setLastError(res.errorMessage);
      if (!hasToken) {
        setStatus(res.ok ? 'unconfigured' : 'offline');
      } else if (res.ok && res.authOk) {
        setStatus('online');
      } else {
        setStatus('offline');
      }
      if (res.network !== undefined) {
        void router.applySessionNetwork(res.network);
      }
    },
    [router],
  );

  const reprobeEndpoints = useCallback(async (): Promise<HealthPingResult> => {
    const activeToken = tokenRef.current;
    const best = await router.resolveBestEndpoint();
    const res = await pingMacServer(best.activeUrl, activeToken);
    applyPingResult(res, activeToken.trim() !== '');
    return res;
  }, [router, applyPingResult]);

  const refreshHealth = useCallback(async (): Promise<HealthPingResult> => {
    return reprobeEndpoints();
  }, [reprobeEndpoints]);

  const testServerUrl = useCallback(
    async (url: string, overrideToken?: string): Promise<HealthPingResult> => {
      const normalized = normalizeServerUrl(url);
      const currentActive = router.getActiveUrl();
      const effectiveToken =
        overrideToken !== undefined
          ? overrideToken.trim()
          : normalized === currentActive
            ? tokenRef.current.trim()
            : '';
      const res = await pingMacServer(normalized, effectiveToken);
      if (normalized === currentActive) {
        applyPingResult(res, effectiveToken !== '');
      }
      return res;
    },
    [router, applyPingResult],
  );

  const saveConnectionConfig = useCallback(
    async (input: SaveConnectionConfigInput): Promise<HealthPingResult> => {
      const cleanLan = normalizeOptionalServerUrl(input.lanUrl);
      const cleanRemote = normalizeOptionalServerUrl(input.remoteUrl);
      const cleanToken = input.token.trim();

      router.configure({
        lanUrl: cleanLan,
        remoteUrl: cleanRemote,
        mode: input.connectionMode,
      });
      setToken(cleanToken);
      tokenRef.current = cleanToken;
      setStatus('reconnecting');

      const preferredLegacy =
        input.connectionMode === 'remote'
          ? cleanRemote || cleanLan || DEFAULT_SERVER_URL
          : cleanLan || cleanRemote || DEFAULT_SERVER_URL;

      await saveStoredConnection({
        serverUrl: preferredLegacy,
        lanUrl: cleanLan,
        remoteUrl: cleanRemote,
        connectionMode: input.connectionMode,
        token: cleanToken,
      });

      const best = await router.resolveBestEndpoint();
      const res = await pingMacServer(best.activeUrl, cleanToken);
      applyPingResult(res, cleanToken !== '');
      return res;
    },
    [router, applyPingResult],
  );

  const updateConnection = useCallback(
    async (nextUrl: string, nextToken: string): Promise<HealthPingResult> => {
      const normalized = normalizeServerUrl(nextUrl);
      const current = router.getState();
      const lanUrl = isLanUrl(normalized) ? normalized : current.lanUrl;
      const remoteUrl = isLanUrl(normalized) ? current.remoteUrl : normalized;
      return saveConnectionConfig({
        lanUrl,
        remoteUrl,
        connectionMode: current.mode,
        token: nextToken,
      });
    },
    [router, saveConnectionConfig],
  );

  // Initial load from SecureStore
  useEffect(() => {
    const controller = new AbortController();
    const isAborted = (): boolean => controller.signal.aborted;
    void loadStoredConnection().then(async (stored) => {
      if (isAborted()) return;
      router.configure({
        lanUrl: stored.lanUrl,
        remoteUrl: stored.remoteUrl,
        mode: stored.connectionMode,
      });
      setToken(stored.token);
      tokenRef.current = stored.token;
      setReady(true);

      if (isUnconfigured(stored.lanUrl, stored.remoteUrl, stored.token)) {
        // Stay cleanly idle on first launch on a real device instead of
        // probing 127.0.0.1:7420 and showing a red offline error banner.
        setStatus('unconfigured');
        setLatencyMs(null);
        setServerVersion(null);
        setSessionName(null);
        setLastError(null);
        return;
      }

      const best = await router.resolveBestEndpoint();
      if (isAborted()) return;
      const res = await pingMacServer(best.activeUrl, stored.token);
      if (isAborted()) return;
      applyPingResult(res, stored.token.trim() !== '');
    });
    return () => {
      controller.abort();
    };
  }, [router, applyPingResult]);

  // Immediate foreground auto-reconnect & LAN/Remote re-probe when returning from background
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (prevState !== 'active' && nextState === 'active') {
        const current = router.getState();
        if (!ready || isUnconfigured(current.lanUrl, current.remoteUrl, tokenRef.current)) {
          return;
        }
        void reprobeEndpoints();
        if (tokenRef.current.trim() !== '') {
          setReconnectTick((tick) => tick + 1);
        }
      }
    });
    return () => {
      subscription.remove();
    };
  }, [ready, router, reprobeEndpoints]);

  // Periodic health check & automatic upgrade back to LAN when returning to home Wi-Fi
  useEffect(() => {
    if (!ready || token.trim() === '') return;
    const timer = setInterval(() => {
      void reprobeEndpoints();
    }, HEALTH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [ready, token, reprobeEndpoints]);

  // Live change sync: SSE via `client.events.subscribe` with graceful fallback to polling `/api/v1/changes`
  // Reconnects cleanly whenever `endpointEpoch` increments after a LAN <-> Remote route switch.
  useEffect(() => {
    if (!ready || token.trim() === '' || status === 'offline') {
      setSyncMode('idle');
      return;
    }

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const controller = new AbortController();
    const isAborted = (): boolean => controller.signal.aborted;

    const handleEvent = (ev: ChangeEvent) => {
      if (ev.seq > lastSeqRef.current) {
        lastSeqRef.current = ev.seq;
      }
      setLastEvent(ev);
      setChangeEpoch((prev) => prev + 1);
    };

    const startPolling = () => {
      if (isAborted() || pollTimer !== null) return;
      setSyncMode('polling');
      pollTimer = setInterval(() => {
        void client
          .changes({ since: lastSeqRef.current, limit: 50 })
          .then((page) => {
            if (isAborted()) return;
            for (const item of page.items) {
              handleEvent(item);
            }
            if (page.next_since > lastSeqRef.current) {
              lastSeqRef.current = page.next_since;
            }
          })
          .catch(() => {
            // Keep polling quietly; periodic health ping updates status
          });
      }, POLL_INTERVAL_MS);
    };

    const runSse = async () => {
      try {
        // Seed latest seq first so we don't replay ancient history
        const initial = await client.changes({ since: lastSeqRef.current, limit: 1 });
        if (isAborted()) return;
        if (lastSeqRef.current === 0 && initial.next_since > 0) {
          lastSeqRef.current = initial.next_since;
        }
      } catch {
        // Ignore seed error and still attempt SSE/polling
      }

      if (isAborted()) return;
      setSyncMode('sse');
      try {
        await client.events.subscribe(handleEvent, {
          lastEventId: lastSeqRef.current > 0 ? lastSeqRef.current : undefined,
          signal: controller.signal,
        });
        if (!isAborted()) {
          // Stream ended normally; fall back to polling to stay fresh
          startPolling();
        }
      } catch {
        if (!isAborted()) {
          startPolling();
        }
      }
    };

    void runSse();

    return () => {
      controller.abort();
      if (pollTimer !== null) clearInterval(pollTimer);
    };
  }, [ready, token, status, client, reconnectTick, routerState.endpointEpoch]);

  const value = useMemo<SessionContextValue>(
    () => ({
      ready,
      serverUrl: routerState.activeUrl,
      activeServerUrl: routerState.activeUrl,
      activeRoute: routerState.activeRoute,
      lanUrl: routerState.lanUrl,
      remoteUrl: routerState.remoteUrl,
      connectionMode: routerState.mode,
      lanLatencyMs: routerState.lanLatencyMs,
      remoteLatencyMs: routerState.remoteLatencyMs,
      lanReachable: routerState.lanReachable,
      remoteReachable: routerState.remoteReachable,
      discoveredLanUrls: routerState.discoveredLanUrls,
      endpointEpoch: routerState.endpointEpoch,
      token,
      client,
      status,
      latencyMs,
      serverVersion,
      sessionName,
      lastError,
      syncMode,
      changeEpoch,
      lastEvent,
      saveConnectionConfig,
      reprobeEndpoints,
      updateConnection,
      refreshHealth,
      testServerUrl,
    }),
    [
      ready,
      routerState,
      token,
      client,
      status,
      latencyMs,
      serverVersion,
      sessionName,
      lastError,
      syncMode,
      changeEpoch,
      lastEvent,
      saveConnectionConfig,
      reprobeEndpoints,
      updateConnection,
      refreshHealth,
      testServerUrl,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (ctx === null) {
    throw new Error('useSession must be used within SessionProvider');
  }
  return ctx;
}
