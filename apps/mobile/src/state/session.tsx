import { mt } from '../i18n/memory';
import { rt } from '../i18n/relay';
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
  useSyncExternalStore,
} from 'react';
import { Alert, AppState } from 'react-native';
import { retireRegistration } from '../lib/reminderReceipts';
import {
  createMobileClient,
  createTimedFetch,
  nativeFetch,
  pingMacServer,
  type HealthPingResult,
} from '../lib/client';
import {
  EndpointRouter,
  isLanUrl,
  isLoopbackUrl,
  normalizeOptionalServerUrl,
  type ActiveRoute,
  type ConnectionMode,
  type EndpointRouterState,
} from '../lib/endpointRouter';
import { relayGateway, relayLink, relayNative } from '../lib/relay';
import {
  relayRoute,
  type EnrollmentOutcome,
  type EnrollmentStep,
  type RelayLinkSnapshot,
} from '../lib/relayLink';
import type { RelayInvitation } from '../lib/relayEnrollment';
import { loadStoredConnection, normalizeServerUrl, saveStoredConnection } from '../lib/storage';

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
  relay: RelayLinkSnapshot;
  relayLatencyMs: number | null;
  relayReachable: boolean | null;
  relayEnded: boolean;
  tailscaleUp: boolean | null;
  enrollForRelay: (
    invitation: RelayInvitation,
    signal: AbortSignal,
    onStep: (step: EnrollmentStep) => void,
  ) => Promise<EnrollmentOutcome>;
  dismissRelayNotice: () => void;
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
const CONSECUTIVE_FAILURES_FOR_OFFLINE = 2;
const TRANSIENT_RETRY_DELAY_MS = 300;
const WAKEUP_RETRY_DELAY_MS = 1_500;
/** The Mac sends a heartbeat every 15 seconds. */
const SSE_IDLE_TIMEOUT_MS = 45_000;
const SSE_RECONNECT_DELAY_MS = 5_000;

function hasAnyUrl(lanUrl: string, remoteUrl: string): boolean {
  return lanUrl.trim() !== '' || remoteUrl.trim() !== '';
}

const UNCONFIGURED_PING_RESULT: HealthPingResult = {
  ok: false,
  latencyMs: 0,
  version: null,
  authOk: false,
  sessionName: null,
  errorMessage: null,
};

export function SessionProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const routerRef = useRef<EndpointRouter | null>(null);
  if (routerRef.current === null) {
    routerRef.current = new EndpointRouter({
      fallbackUrl: '',
      fetch: nativeFetch,
      relay: relayRoute(relayNative, relayGateway),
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
  const statusRef = useRef<ConnectionStatus>('unconfigured');
  statusRef.current = status;
  const consecutiveFailuresRef = useRef<number>(0);
  /** False while the keychain could not say whether this phone is enrolled. */
  const relayReadRef = useRef(true);
  const inflightBackgroundCheckRef = useRef<Promise<boolean> | null>(null);

  const relay = useSyncExternalStore(relayLink.subscribe, relayLink.snapshot);

  /** Pings the chosen route; on an enrolled phone it also knows when there is none to ping. */
  const pingRoute = useCallback(
    async (
      url: string,
      tok: string,
      options?: Parameters<typeof pingMacServer>[2],
    ): Promise<HealthPingResult> => {
      const { relayEnrolled, mode, tailscaleUp } = router.getState();
      if (!relayEnrolled) return pingMacServer(url, tok, options);
      const off = mode === 'remote' && tailscaleUp === false;
      if (off || url === '') {
        const errorMessage = rt(off ? 'tailscaleOffBody' : 'reachFailed');
        return { ...UNCONFIGURED_PING_RESULT, errorMessage };
      }
      const res = await pingMacServer(url, tok, options);
      // The gateway's own answers say nothing a person could use.
      return !res.ok && router.getState().activeRoute === 'relay'
        ? { ...res, errorMessage: rt('reachFailed') }
        : res;
    },
    [router],
  );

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
    (res: HealthPingResult, hasToken: boolean, options?: { isBackground?: boolean }) => {
      const isBackground = options?.isBackground === true;
      void relayLink.refresh(res.ok && res.authOk);

      if (!hasToken) {
        consecutiveFailuresRef.current = 0;
        setLatencyMs(res.ok ? res.latencyMs : null);
        setServerVersion(res.version);
        setSessionName(res.sessionName);
        setLastError(res.errorMessage);
        setStatus(res.ok ? 'unconfigured' : 'offline');
        return;
      }

      if (res.ok && res.authOk) {
        consecutiveFailuresRef.current = 0;
        setLatencyMs(res.latencyMs);
        setServerVersion(res.version);
        setSessionName(res.sessionName);
        setLastError(null);
        setStatus('online');
        if (res.network !== undefined) {
          void router.applySessionNetwork(res.network);
        }
        const { activeRoute, activeUrl } = router.getState();
        if (activeRoute === 'lan') void relayLink.renewIfDue(activeUrl, tokenRef.current);
        return;
      }

      if (res.ok && !res.authOk) {
        // Definitive auth error (e.g. 401/403), not a transient network blip.
        consecutiveFailuresRef.current = CONSECUTIVE_FAILURES_FOR_OFFLINE;
        setLatencyMs(res.latencyMs);
        setServerVersion(res.version);
        setSessionName(null);
        setLastError(res.errorMessage);
        setStatus('offline');
        return;
      }

      // Network failure: apply anti-flapping hysteresis on background ticks when previously online.
      consecutiveFailuresRef.current += 1;
      if (
        isBackground &&
        (statusRef.current === 'online' || statusRef.current === 'reconnecting') &&
        consecutiveFailuresRef.current < CONSECUTIVE_FAILURES_FOR_OFFLINE
      ) {
        setStatus('reconnecting');
        return;
      }

      setLatencyMs(null);
      setLastError(res.errorMessage);
      setStatus('offline');
    },
    [router],
  );

  const reprobeEndpoints = useCallback(async (): Promise<HealthPingResult> => {
    const activeToken = tokenRef.current.trim();
    if (!router.hasAnyEndpoint()) {
      consecutiveFailuresRef.current = 0;
      setStatus('unconfigured');
      setLatencyMs(null);
      setLastError(null);
      return UNCONFIGURED_PING_RESULT;
    }

    const best = await router.resolveBestEndpoint();
    if (best.activeUrl === '' && !best.relayEnrolled) {
      consecutiveFailuresRef.current = 0;
      setStatus('unconfigured');
      setLatencyMs(null);
      setLastError(null);
      return UNCONFIGURED_PING_RESULT;
    }

    const res = await pingRoute(best.activeUrl, activeToken);
    applyPingResult(res, activeToken !== '', { isBackground: false });
    return res;
  }, [router, pingRoute, applyPingResult]);

  const runBackgroundCheck = useCallback(
    (options?: { now?: boolean }): Promise<boolean> => {
      if (inflightBackgroundCheckRef.current !== null) {
        return inflightBackgroundCheckRef.current;
      }

      const task = (async (): Promise<boolean> => {
        const activeToken = tokenRef.current.trim();
        const current = router.getState();
        if (!router.hasAnyEndpoint() || activeToken === '') {
          return false;
        }

        const wasOnline = statusRef.current === 'online';
        const pingOpts = wasOnline
          ? { retryOnNetworkError: true, retryDelayMs: TRANSIENT_RETRY_DELAY_MS }
          : undefined;

        // When healthy on remote in auto mode, silently check if LAN is back without
        // disrupting the active remote connection if LAN is unreachable.
        if (current.mode === 'auto' && current.activeRoute !== 'lan' && wasOnline) {
          const upgraded = await router.probeLanUpgrade(options);
          if (upgraded !== null) {
            const lanPing = await pingRoute(upgraded.activeUrl, activeToken, pingOpts);
            if (lanPing.ok) {
              applyPingResult(lanPing, true, { isBackground: true });
              return lanPing.authOk;
            }
          }

          const remotePing = await pingRoute(
            current.activeRoute === 'relay'
              ? (relayGateway.baseUrl ?? current.activeUrl)
              : current.activeUrl,
            activeToken,
            pingOpts,
          );
          if (remotePing.ok) {
            applyPingResult(remotePing, true, { isBackground: true });
            return remotePing.authOk;
          }

          // Remote failed even after fast retry -> probe alternate route before flipping UI.
          const best = await router.resolveBestEndpoint();
          const failoverPing =
            best.activeUrl !== '' && best.activeUrl !== current.activeUrl
              ? await pingRoute(best.activeUrl, activeToken)
              : remotePing;
          applyPingResult(failoverPing, true, { isBackground: true });
          return failoverPing.ok && failoverPing.authOk;
        }

        const best = await router.resolveBestEndpoint();
        if (best.activeUrl === '' && !best.relayEnrolled) return false;

        let res = await pingRoute(best.activeUrl, activeToken, pingOpts);
        // If currently online and the active route failed with a network error,
        // try failing over to the alternate route before flipping UI to offline.
        if (!res.ok && wasOnline && current.mode === 'auto') {
          const switched = await router.triggerFailover(best.activeRoute);
          const alternateUrl = router.getActiveUrl();
          if (switched && alternateUrl !== '' && alternateUrl !== best.activeUrl) {
            res = await pingRoute(alternateUrl, activeToken);
          }
        }

        applyPingResult(res, true, { isBackground: true });
        return res.ok && res.authOk;
      })().finally(() => {
        inflightBackgroundCheckRef.current = null;
      });

      inflightBackgroundCheckRef.current = task;
      return task;
    },
    [router, pingRoute, applyPingResult],
  );

  const refreshHealth = useCallback(async (): Promise<HealthPingResult> => {
    return reprobeEndpoints();
  }, [reprobeEndpoints]);

  const testServerUrl = useCallback(
    async (url: string, overrideToken?: string): Promise<HealthPingResult> => {
      const normalized = normalizeOptionalServerUrl(url);
      const currentActive = router.getActiveUrl();
      const effectiveToken =
        overrideToken !== undefined
          ? overrideToken.trim()
          : normalized !== '' && normalized === currentActive
            ? tokenRef.current.trim()
            : '';
      const res = await pingMacServer(normalized, effectiveToken);
      if (normalized !== '' && normalized === currentActive) {
        applyPingResult(res, effectiveToken !== '', { isBackground: false });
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

      const old = router.getState();
      const retired = await retireRegistration(
        {
          token: tokenRef.current,
          urls: old.mode === 'auto' ? [old.activeUrl, old.lanUrl, old.remoteUrl] : [old.activeUrl],
        },
        cleanToken,
        hasAnyUrl(cleanLan, cleanRemote),
        (url, previousToken) =>
          createMobileClient(url, previousToken, createTimedFetch(nativeFetch, 2500)).reminders,
      );
      if (!retired) {
        Alert.alert(mt('oldDevice'), mt('revokeHint'));
      }

      if (tokenRef.current !== '' && cleanToken !== tokenRef.current) await relayLink.forget();
      router.configure({
        lanUrl: cleanLan,
        remoteUrl: cleanRemote,
        mode: input.connectionMode,
      });
      setToken(cleanToken);
      tokenRef.current = cleanToken;
      consecutiveFailuresRef.current = 0;

      const preferredLegacy =
        input.connectionMode === 'remote'
          ? cleanRemote || cleanLan
          : cleanLan !== '' && !isLoopbackUrl(cleanLan)
            ? cleanLan
            : cleanRemote || cleanLan;

      await saveStoredConnection({
        serverUrl: preferredLegacy,
        lanUrl: cleanLan,
        remoteUrl: cleanRemote,
        connectionMode: input.connectionMode,
        token: cleanToken,
      });

      if (!router.hasAnyEndpoint()) {
        setStatus('unconfigured');
        setLatencyMs(null);
        setServerVersion(null);
        setSessionName(null);
        setLastError(null);
        return UNCONFIGURED_PING_RESULT;
      }

      setStatus('reconnecting');
      const best = await router.resolveBestEndpoint();
      if (best.activeUrl === '' && !best.relayEnrolled) {
        setStatus('unconfigured');
        setLatencyMs(null);
        setLastError(null);
        return UNCONFIGURED_PING_RESULT;
      }

      const res = await pingRoute(best.activeUrl, cleanToken);
      applyPingResult(res, cleanToken !== '', { isBackground: false });
      return res;
    },
    [router, pingRoute, applyPingResult],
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
    let coldWakeupTimer: ReturnType<typeof setTimeout> | null = null;
    void loadStoredConnection().then(async (stored) => {
      relayReadRef.current = await relayLink.attach(router);
      if (isAborted()) return;
      router.configure({
        lanUrl: stored.lanUrl,
        remoteUrl: stored.remoteUrl,
        mode: stored.connectionMode,
      });
      setToken(stored.token);
      tokenRef.current = stored.token;
      setReady(true);

      if (!router.hasAnyEndpoint()) {
        // Stay cleanly idle on first launch on a real device instead of
        // probing 127.0.0.1:7420 and showing a red offline error banner.
        setStatus('unconfigured');
        setLatencyMs(null);
        setServerVersion(null);
        setSessionName(null);
        setLastError(null);
        return;
      }

      setStatus('reconnecting');
      const best = await router.resolveBestEndpoint();
      if (isAborted()) return;
      if (best.activeUrl === '' && !best.relayEnrolled) {
        setStatus('unconfigured');
        return;
      }
      const res = await pingRoute(best.activeUrl, stored.token);
      if (isAborted()) return;
      applyPingResult(res, stored.token.trim() !== '', { isBackground: false });

      // On cold launch, Tailscale / VPN on-demand may still be waking up.
      // Schedule one 1.5s follow-up probe if the initial network check failed.
      if (!res.ok && stored.token.trim() !== '') {
        coldWakeupTimer = setTimeout(() => {
          if (isAborted()) return;
          void runBackgroundCheck().then((online) => {
            if (online && !isAborted()) {
              setReconnectTick((tick) => tick + 1);
            }
          });
        }, WAKEUP_RETRY_DELAY_MS);
      }
    });
    return () => {
      controller.abort();
      if (coldWakeupTimer !== null) {
        clearTimeout(coldWakeupTimer);
      }
    };
  }, [router, pingRoute, applyPingResult, runBackgroundCheck]);

  // Immediate foreground auto-reconnect, silent LAN upgrade, and 1.5s Tailscale wake-up retry
  useEffect(() => {
    let wakeupTimer: ReturnType<typeof setTimeout> | null = null;
    const clearWakeupTimer = () => {
      if (wakeupTimer !== null) {
        clearTimeout(wakeupTimer);
        wakeupTimer = null;
      }
    };

    const subscription = AppState.addEventListener('change', (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (nextState !== 'active') {
        clearWakeupTimer();
        return;
      }
      if (prevState !== 'active') {
        clearWakeupTimer();
        if (!ready || !router.hasAnyEndpoint()) {
          return;
        }
        const check = async (): Promise<boolean> => {
          if (!relayReadRef.current) relayReadRef.current = await relayLink.attach(router);
          return runBackgroundCheck({ now: true });
        };
        void check().then((online) => {
          if (online) {
            if (tokenRef.current.trim() !== '') {
              setReconnectTick((tick) => tick + 1);
            }
            return;
          }
          // Tailscale / VPN tunnel often needs ~1-1.5s to wake up after app resume.
          if (appStateRef.current === 'active' && tokenRef.current.trim() !== '') {
            clearWakeupTimer();
            wakeupTimer = setTimeout(() => {
              wakeupTimer = null;
              if (appStateRef.current !== 'active') return;
              void runBackgroundCheck().then((retryOnline) => {
                if (retryOnline && tokenRef.current.trim() !== '') {
                  setReconnectTick((tick) => tick + 1);
                }
              });
            }, WAKEUP_RETRY_DELAY_MS);
          }
        });
      }
    });
    return () => {
      clearWakeupTimer();
      subscription.remove();
    };
  }, [ready, router, runBackgroundCheck]);

  // Another network may be home, or may have lost the route in use.
  useEffect(() => {
    if (!ready || !relay.enrolled || relayNative === null) return;
    const subscription = relayNative.addListener('onNetworkChange', () => {
      if (appStateRef.current === 'active') void runBackgroundCheck({ now: true });
    });
    return () => {
      subscription.remove();
    };
  }, [ready, relay.enrolled, runBackgroundCheck]);

  // Periodic health check & automatic silent upgrade back to LAN when returning to home Wi-Fi
  useEffect(() => {
    if (!ready || token.trim() === '') return;
    const timer = setInterval(() => {
      void runBackgroundCheck();
    }, HEALTH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [ready, token, runBackgroundCheck]);

  const isOffline = status === 'offline' || status === 'unconfigured';

  // Live change sync: SSE via `client.events.subscribe` with graceful fallback to polling `/api/v1/changes`
  // Reconnects cleanly whenever `endpointEpoch` increments after a LAN <-> Remote route switch.
  useEffect(() => {
    if (!ready || token.trim() === '' || isOffline) {
      setSyncMode('idle');
      return;
    }

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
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
      const handleSseDrop = () => {
        if (isAborted()) return;
        startPolling();
        if (router.getState().relayEnrolled) {
          // Away from home a stream may just end; if its route still works, open it again.
          void runBackgroundCheck({ now: true }).then((online) => {
            if (!online || isAborted()) return;
            reconnectTimer = setTimeout(() => {
              setReconnectTick((tick) => tick + 1);
            }, SSE_RECONNECT_DELAY_MS);
          });
          return;
        }
        // Immediately attempt failover to the alternate healthy route so SSE
        // reconnects via endpointEpoch instead of sitting on a dead socket.
        void router.triggerFailover().then((switched) => {
          if (!switched && !isAborted()) {
            void runBackgroundCheck();
          }
        });
      };
      try {
        await client.events.subscribe(handleEvent, {
          lastEventId: lastSeqRef.current > 0 ? lastSeqRef.current : undefined,
          signal: controller.signal,
          idleTimeoutMs: router.getState().relayEnrolled ? SSE_IDLE_TIMEOUT_MS : undefined,
        });
        handleSseDrop();
      } catch {
        handleSseDrop();
      }
    };

    void runSse();

    return () => {
      controller.abort();
      if (pollTimer !== null) clearInterval(pollTimer);
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    };
  }, [
    ready,
    token,
    isOffline,
    client,
    reconnectTick,
    routerState.endpointEpoch,
    router,
    runBackgroundCheck,
  ]);

  const enrollForRelay = useCallback<SessionContextValue['enrollForRelay']>(
    async (invitation, signal, onStep) => {
      const outcome = await relayLink.enroll(invitation, tokenRef.current, signal, onStep);
      if (outcome === 'ok') void reprobeEndpoints();
      return outcome;
    },
    [reprobeEndpoints],
  );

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
      relay,
      relayLatencyMs: routerState.relayLatencyMs,
      relayReachable: routerState.relayReachable,
      relayEnded: routerState.relayEnded,
      tailscaleUp: routerState.tailscaleUp,
      enrollForRelay,
      dismissRelayNotice: relayLink.dismissNotice,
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
      relay,
      enrollForRelay,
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
