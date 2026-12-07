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
import { createMobileClient, pingMacServer, type HealthPingResult } from '../lib/client';
import {
  DEFAULT_SERVER_URL,
  loadStoredConnection,
  normalizeServerUrl,
  saveStoredConnection,
} from '../lib/storage';

export type ConnectionStatus = 'online' | 'reconnecting' | 'offline' | 'unconfigured';

export interface SessionContextValue {
  ready: boolean;
  serverUrl: string;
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
  updateConnection: (nextUrl: string, nextToken: string) => Promise<HealthPingResult>;
  refreshHealth: () => Promise<HealthPingResult>;
  /** Probe an arbitrary server URL (e.g. currently typed input) without overwriting saved config. */
  testServerUrl: (url: string, overrideToken?: string) => Promise<HealthPingResult>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const POLL_INTERVAL_MS = 10_000;
const HEALTH_INTERVAL_MS = 30_000;

function isUnconfiguredDefault(url: string, tok: string): boolean {
  return tok.trim() === '' && normalizeServerUrl(url) === DEFAULT_SERVER_URL;
}

export function SessionProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [ready, setReady] = useState(false);
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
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

  const client = useMemo(() => createMobileClient(serverUrl, token), [serverUrl, token]);

  const applyPingResult = useCallback((res: HealthPingResult, hasToken: boolean) => {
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
  }, []);

  const refreshHealth = useCallback(async (): Promise<HealthPingResult> => {
    const res = await pingMacServer(serverUrl, token);
    applyPingResult(res, token.trim() !== '');
    return res;
  }, [serverUrl, token, applyPingResult]);

  const testServerUrl = useCallback(
    async (url: string, overrideToken?: string): Promise<HealthPingResult> => {
      const normalized = normalizeServerUrl(url);
      const effectiveToken =
        overrideToken !== undefined
          ? overrideToken.trim()
          : normalized === serverUrl
            ? token.trim()
            : '';
      const res = await pingMacServer(normalized, effectiveToken);
      if (normalized === serverUrl) {
        applyPingResult(res, effectiveToken !== '');
      }
      return res;
    },
    [serverUrl, token, applyPingResult],
  );

  const updateConnection = useCallback(
    async (nextUrl: string, nextToken: string): Promise<HealthPingResult> => {
      const normalized = normalizeServerUrl(nextUrl);
      const cleanToken = nextToken.trim();
      setServerUrl(normalized);
      setToken(cleanToken);
      setStatus('reconnecting');
      await saveStoredConnection({ serverUrl: normalized, token: cleanToken });
      const res = await pingMacServer(normalized, cleanToken);
      applyPingResult(res, cleanToken !== '');
      return res;
    },
    [applyPingResult],
  );

  // Initial load from SecureStore
  useEffect(() => {
    const controller = new AbortController();
    const isAborted = (): boolean => controller.signal.aborted;
    void loadStoredConnection().then(async (stored) => {
      if (isAborted()) return;
      setServerUrl(stored.serverUrl);
      setToken(stored.token);
      setReady(true);
      if (isUnconfiguredDefault(stored.serverUrl, stored.token)) {
        // Stay cleanly idle on first launch on a real device instead of
        // probing 127.0.0.1:7420 and showing a red offline error banner.
        setStatus('unconfigured');
        setLatencyMs(null);
        setServerVersion(null);
        setSessionName(null);
        setLastError(null);
        return;
      }
      const res = await pingMacServer(stored.serverUrl, stored.token);
      if (isAborted()) return;
      applyPingResult(res, stored.token.trim() !== '');
    });
    return () => {
      controller.abort();
    };
  }, [applyPingResult]);

  // Immediate foreground auto-reconnect when returning from background / VPN apps
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (prevState !== 'active' && nextState === 'active') {
        if (!ready || isUnconfiguredDefault(serverUrl, token)) {
          return;
        }
        void refreshHealth();
        if (token.trim() !== '') {
          setReconnectTick((tick) => tick + 1);
        }
      }
    });
    return () => {
      subscription.remove();
    };
  }, [ready, serverUrl, token, refreshHealth]);

  // Periodic health check when configured
  useEffect(() => {
    if (!ready || token.trim() === '') return;
    const timer = setInterval(() => {
      void pingMacServer(serverUrl, token).then((res) => {
        applyPingResult(res, true);
      });
    }, HEALTH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [ready, serverUrl, token, applyPingResult]);

  // Live change sync: SSE via `client.events.subscribe` with graceful fallback to polling `/api/v1/changes`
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
  }, [ready, token, status, client, reconnectTick]);

  const value = useMemo<SessionContextValue>(
    () => ({
      ready,
      serverUrl,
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
      updateConnection,
      refreshHealth,
      testServerUrl,
    }),
    [
      ready,
      serverUrl,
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
