import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  EndpointEditSheet,
  PairingCodeSheet,
  TokenPasteSheet,
  type EndpointKind,
} from '../components/ConnectionSheets';
import { InsetRow, InsetSection } from '../components/InsetGroup';
import { TAB_BAR_CLEARANCE } from '../components/LiquidGlassTabBar';
import { RelayNoticeBanner } from '../components/RelayNoticeBanner';
import { RelayCodeSheet } from '../components/RelaySheets';
import { SegmentedControl } from '../components/SegmentedControl';
import { SymbolIcon } from '../components/SymbolIcon';
import { t, useLocale } from '../i18n';
import { rt } from '../i18n/relay';
import { ApiError, createMobileClient, formatApiError, nativeFetch } from '../lib/client';
import { connectionIntent } from '../lib/connectionIntent';
import {
  EndpointRouter,
  isTailscaleUrl,
  normalizeOptionalServerUrl,
  type ActiveRoute,
  type ConnectionMode,
} from '../lib/endpointRouter';
import { hapticError, hapticLight, hapticSuccess } from '../lib/haptics';
import { relayInvitations } from '../lib/relayInvitations';
import { isSlow } from '../lib/relayNotice';
import { milliseconds, remoteName, routeLatency, routeName, shortDate } from '../lib/routeDisplay';
import { useDeviceName } from '../lib/useDeviceName';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { DiagnosticsScreen } from './DiagnosticsScreen';

function formatPairError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 400 || err.status === 401) {
      return t('mobile.connErrInvalidPairCode');
    }
    if (err.status === 429) {
      return t('mobile.connErrRateLimited');
    }
  }
  return formatApiError(err);
}

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

function formatShortHost(rawUrl: string): string | undefined {
  const trimmed = rawUrl.trim();
  if (trimmed === '') return undefined;
  return trimmed.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

function extractFriendlyHost(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed === '') return null;
  let host: string;
  try {
    const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
      ? trimmed
      : `http://${trimmed}`;
    host = new URL(withScheme).hostname;
  } catch {
    host = trimmed
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '')
      .replace(/:\d+$/, '');
  }
  const clean = host.trim().replace(/^\[|\]$/g, '');
  if (clean === '' || clean === 'localhost' || IPV4_RE.test(clean) || clean.includes(':')) {
    return null;
  }
  const lower = clean.toLowerCase();
  if (lower.endsWith('.ts.net') || lower.endsWith('.local') || lower.endsWith('.lan')) {
    const firstLabel = clean.split('.')[0]?.trim() ?? '';
    return firstLabel !== '' ? firstLabel : clean;
  }
  return clean;
}

function deriveMacDisplayName(activeRoute: ActiveRoute, lanUrl: string, remoteUrl: string): string {
  const ordered = activeRoute === 'lan' ? [lanUrl, remoteUrl] : [remoteUrl, lanUrl];
  for (const url of ordered) {
    const friendly = extractFriendlyHost(url);
    if (friendly !== null) return friendly;
  }
  return 'Mac';
}

export interface ConnectScreenProps {
  showTitle?: boolean;
  onBack?: () => void;
  onConnected?: () => void;
  /** Where the page of its own is; without it the diagnostics open in place. */
  onOpenDiagnostics?: () => void;
}

export function ConnectScreen({
  showTitle = false,
  onBack,
  onConnected,
  onOpenDiagnostics,
}: ConnectScreenProps): React.JSX.Element {
  const locale = useLocale();
  const session = useSession();
  const {
    activeRoute,
    lanUrl,
    remoteUrl,
    connectionMode,
    lanLatencyMs,
    remoteLatencyMs,
    lanReachable,
    remoteReachable,
    token,
    status,
    sessionName,
    lastError,
    saveConnectionConfig,
    reprobeEndpoints,
    relay,
    relayReachable,
    relayEnded,
    tailscaleUp,
  } = session;
  const { theme } = useTheme();
  const { colors, hairline, isDark } = theme;
  const { width } = useWindowDimensions();
  const isPad = (Platform.OS === 'ios' && Platform.isPad) || width >= 768;

  const hasToken = token.trim() !== '';
  const hasAnySavedUrl = lanUrl !== '' || remoteUrl !== '';
  const defaultDeviceName = isPad ? 'iPad' : 'iPhone';

  const routingModeOptions = useMemo<readonly { value: ConnectionMode; label: string }[]>(
    () =>
      relay.enrolled
        ? [
            { value: 'auto', label: rt('modeAuto') },
            { value: 'lan', label: rt('modeHome') },
            { value: 'relay', label: rt('modeAway') },
            {
              value: 'remote',
              label: remoteUrl === '' || isTailscaleUrl(remoteUrl) ? 'Tailscale' : rt('modeOther'),
            },
          ]
        : [
            { value: 'auto', label: t('mobile.connModeAuto') },
            { value: 'lan', label: t('mobile.connModeLan') },
            { value: 'remote', label: t('mobile.connModeRemote') },
          ],
    [locale, relay.enrolled, remoteUrl],
  );

  const [routingModeInput, setRoutingModeInput] = useState<ConnectionMode>(connectionMode);
  const [probing, setProbing] = useState(false);
  const [savingEndpoint, setSavingEndpoint] = useState(false);
  const [pairing, setPairing] = useState(false);

  // Focused pageSheet states
  const [editingEndpoint, setEditingEndpoint] = useState<EndpointKind | null>(null);
  const [endpointError, setEndpointError] = useState<string | null>(null);
  const [pairSheetOpen, setPairSheetOpen] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);
  const [tokenSheetOpen, setTokenSheetOpen] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const device = useDeviceName();
  const [codeSheetOpen, setCodeSheetOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  // iOS shows one sheet at a time, so an open one would keep out what enrollment asks for next.
  useEffect(
    () =>
      relayInvitations.subscribe(() => {
        if (relayInvitations.current() === null) return;
        setCodeSheetOpen(false);
        setPairSheetOpen(false);
        setTokenSheetOpen(false);
        setEditingEndpoint(null);
      }),
    [],
  );
  const intent = useSyncExternalStore(connectionIntent.subscribe, connectionIntent.current);
  useEffect(() => {
    if (intent === null) return;
    connectionIntent.set(null);
    setDiagnosticsOpen(false);
    if (intent === 'code') setCodeSheetOpen(true);
    // Without an address there is nothing to send the pairing code to; the page shows both.
    else if (hasAnySavedUrl) setPairSheetOpen(true);
  }, [intent, hasAnySavedUrl]);

  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setRoutingModeInput(connectionMode);
  }, [connectionMode]);

  const resolveReachableSavedUrl = async (): Promise<string | null> => {
    if (lanUrl === '' && remoteUrl === '') {
      return null;
    }
    const tempRouter = new EndpointRouter({
      lanUrl,
      remoteUrl,
      mode: routingModeInput,
      fetch: nativeFetch,
    });
    const best = await tempRouter.resolveBestEndpoint();
    if (best.activeRoute === 'lan' && best.lanReachable === true) return best.activeUrl;
    if (best.activeRoute === 'remote' && best.remoteReachable === true) return best.activeUrl;
    return best.activeUrl !== '' ? best.activeUrl : null;
  };

  const handleRoutingModeChange = async (nextMode: ConnectionMode) => {
    setRoutingModeInput(nextMode);
    setFeedback(null);
    if (!hasAnySavedUrl && !relay.enrolled) return;
    setProbing(true);
    try {
      await saveConnectionConfig({
        lanUrl,
        remoteUrl,
        connectionMode: nextMode,
        token,
      });
    } finally {
      setProbing(false);
    }
  };

  const handleReprobeRoutes = async () => {
    if (probing || savingEndpoint || pairing) return;
    setProbing(true);
    setFeedback(null);
    hapticLight();
    try {
      const res = await reprobeEndpoints();
      if (res.ok) {
        hapticSuccess();
      } else if (hasAnySavedUrl) {
        hapticError();
      }
    } finally {
      setProbing(false);
    }
  };

  const handleSaveEndpoint = async (kind: EndpointKind, rawUrl: string) => {
    const normalized = normalizeOptionalServerUrl(rawUrl);
    const nextLan = kind === 'lan' ? normalized : lanUrl;
    const nextRemote = kind === 'remote' ? normalized : remoteUrl;

    setSavingEndpoint(true);
    setEndpointError(null);
    setFeedback(null);
    hapticLight();
    try {
      const res = await saveConnectionConfig({
        lanUrl: nextLan,
        remoteUrl: nextRemote,
        connectionMode: routingModeInput,
        token,
      });
      if (nextLan === '' && nextRemote === '') {
        hapticSuccess();
        setEditingEndpoint(null);
        setFeedback({ ok: true, text: t('mobile.connFeedbackClearedUrls') });
        return;
      }
      if (res.ok) {
        hapticSuccess();
        setEditingEndpoint(null);
        setFeedback({
          ok: true,
          text: res.authOk
            ? t('mobile.connFeedbackSavedConnected', { ms: res.latencyMs })
            : t('mobile.connFeedbackSavedReachable', { ms: res.latencyMs }),
        });
        if (res.authOk) onConnected?.();
      } else {
        hapticError();
        setEndpointError(res.errorMessage ?? t('mobile.connFeedbackSavedOffline'));
      }
    } finally {
      setSavingEndpoint(false);
    }
  };

  const handlePairAndConnect = async (rawCode: string, rawDeviceName: string) => {
    const cleanCode = rawCode.replace(/\D/g, '').slice(0, 6);
    if (cleanCode.length !== 6) {
      hapticError();
      setPairError(t('mobile.connErrNeedSixDigits'));
      return;
    }
    if (!hasAnySavedUrl) {
      hapticError();
      setPairError(t('mobile.connErrNeedUrlFirst'));
      return;
    }
    const cleanDeviceName = rawDeviceName.trim() || defaultDeviceName;

    setPairing(true);
    setPairError(null);
    setFeedback(null);
    hapticLight();
    try {
      const targetUrl = await resolveReachableSavedUrl();
      if (targetUrl === null) {
        hapticError();
        setPairError(t('mobile.connErrNeedUrlFirst'));
        return;
      }
      const pairClient = createMobileClient(targetUrl, '');
      const paired = await pairClient.devices.pair({
        code: cleanCode,
        device_name: cleanDeviceName,
        platform: isPad ? 'ipados' : 'ios',
      });
      const res = await saveConnectionConfig({
        lanUrl,
        remoteUrl,
        connectionMode: routingModeInput,
        token: paired.token,
      });
      if (res.ok && res.authOk) {
        hapticSuccess();
        setPairSheetOpen(false);
        setFeedback({
          ok: true,
          text: t('mobile.connFeedbackPaired', { name: paired.device_name }),
        });
        onConnected?.();
      } else {
        hapticError();
        setPairError(res.errorMessage ?? t('mobile.connErrPairedVerifyFailed'));
      }
    } catch (err) {
      hapticError();
      setPairError(formatPairError(err));
    } finally {
      setPairing(false);
    }
  };

  const handleSaveToken = async (rawToken: string) => {
    const cleanToken = rawToken.trim();
    if (cleanToken === '') {
      hapticError();
      setTokenError(t('mobile.connErrNeedToken'));
      return;
    }
    if (!hasAnySavedUrl) {
      hapticError();
      setTokenError(t('mobile.connErrNeedUrlFirst'));
      return;
    }
    setPairing(true);
    setTokenError(null);
    setFeedback(null);
    hapticLight();
    try {
      const res = await saveConnectionConfig({
        lanUrl,
        remoteUrl,
        connectionMode: routingModeInput,
        token: cleanToken,
      });
      if (res.ok && res.authOk) {
        hapticSuccess();
        setTokenSheetOpen(false);
        setFeedback({
          ok: true,
          text: t('mobile.connFeedbackTokenVerified', { ms: res.latencyMs }),
        });
        onConnected?.();
      } else {
        hapticError();
        setTokenError(res.errorMessage ?? t('mobile.connErrTokenVerifyFailed'));
      }
    } finally {
      setPairing(false);
    }
  };

  const handleClearToken = () => {
    Alert.alert(t('mobile.connClearTokenTitle'), t('mobile.connClearTokenMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('mobile.connClearConfirm'),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setFeedback(null);
            await saveConnectionConfig({
              lanUrl,
              remoteUrl,
              connectionMode: routingModeInput,
              token: '',
            });
          })();
        },
      },
    ]);
  };

  const okTint = isDark ? '#30D158' : colors.ok;
  const warnTint = isDark ? '#FFD60A' : colors.warn;
  const badTint = isDark ? '#FF453A' : colors.bad;

  const slow = status === 'online' && activeRoute === 'relay' && isSlow(relay.network);
  const statusTint =
    status === 'online'
      ? slow
        ? warnTint
        : okTint
      : status === 'reconnecting'
        ? warnTint
        : status === 'offline'
          ? badTint
          : colors.ink3;

  const statusPillBg =
    status === 'online'
      ? slow
        ? colors.warnSoft
        : colors.okSoft
      : status === 'reconnecting'
        ? colors.warnSoft
        : status === 'offline'
          ? colors.badSoft
          : colors.fill;

  const statusPillLabel =
    status === 'online'
      ? routeName(session)
      : status === 'reconnecting'
        ? t('mobile.pillChecking')
        : status === 'offline'
          ? t('mobile.pillOffline')
          : t('mobile.pillUnpaired');

  const lanHost = formatShortHost(lanUrl);
  const remoteHost = formatShortHost(remoteUrl);
  const lanConfigured = lanHost !== undefined;
  const remoteConfigured = remoteHost !== undefined;
  const lanProbeOk = lanConfigured && lanReachable === true && lanLatencyMs !== null;
  const remoteProbeOk = remoteConfigured && remoteReachable === true && remoteLatencyMs !== null;

  const activeLatency =
    activeRoute === 'relay'
      ? routeLatency(session)
      : activeRoute === 'lan'
        ? lanProbeOk
          ? lanLatencyMs
          : null
        : remoteProbeOk
          ? remoteLatencyMs
          : null;

  const macDisplayName = deriveMacDisplayName(activeRoute, lanUrl, remoteUrl);

  const statusHeadline =
    status === 'online'
      ? macDisplayName
      : status === 'reconnecting'
        ? t('mobile.connStatusChecking')
        : status === 'offline'
          ? t('mobile.connStatusOffline')
          : t('mobile.connStatusUnpaired');

  const notSetLabel = locale === 'zh-Hans' ? '未设置' : locale === 'en' ? 'Not set' : '未設定';
  const unreachableLabel =
    locale === 'zh-Hans' ? '不可达' : locale === 'en' ? 'Unreachable' : '不可達';

  // Enrolled rows say why a route is idle under its name, so the trailing text is only a time.
  const inMs = (value: number): string =>
    relay.enrolled ? milliseconds(value) : `${String(value)}ms`;
  const idleColor = relay.enrolled ? colors.ink3 : colors.accent;

  const lanLatencyText = lanProbeOk
    ? inMs(lanLatencyMs)
    : relay.enrolled
      ? ''
      : lanConfigured && lanReachable === false
        ? unreachableLabel
        : '—';

  const remoteLatencyText = remoteProbeOk
    ? inMs(remoteLatencyMs)
    : relay.enrolled
      ? ''
      : remoteConfigured && remoteReachable === false
        ? unreachableLabel
        : '—';

  if (diagnosticsOpen) {
    return (
      <DiagnosticsScreen
        header={
          <View style={styles.padHeaderRow}>
            <Pressable
              onPress={() => {
                hapticLight();
                setDiagnosticsOpen(false);
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('mobile.headerConnection')}
              style={({ pressed }) => [
                styles.backChip,
                { backgroundColor: colors.fill, opacity: pressed ? 0.65 : 1 },
              ]}
            >
              <SymbolIcon name="chevron.left" size={14} color={colors.ink} />
              <Text style={[styles.backChipText, { color: colors.ink }]}>
                {t('mobile.headerConnection')}
              </Text>
            </Pressable>
            <Text style={[styles.padTitle, { color: colors.ink }]}>{rt('diagnostics')}</Text>
          </View>
        }
      />
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.scrollContent, { paddingBottom: TAB_BAR_CLEARANCE + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        {(showTitle || onBack !== undefined) && (
          <View style={styles.padHeaderRow}>
            {onBack !== undefined && (
              <Pressable
                onPress={() => {
                  hapticLight();
                  onBack();
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.headerSettings')}
                style={({ pressed }) => [
                  styles.backChip,
                  { backgroundColor: colors.fill, opacity: pressed ? 0.65 : 1 },
                ]}
              >
                <SymbolIcon name="chevron.left" size={14} color={colors.ink} />
                <Text style={[styles.backChipText, { color: colors.ink }]}>
                  {t('mobile.headerSettings')}
                </Text>
              </Pressable>
            )}
            {showTitle && (
              <Text style={[styles.padTitle, { color: colors.ink }]}>
                {t('mobile.headerConnection')}
              </Text>
            )}
          </View>
        )}

        <RelayNoticeBanner />

        {/* Group 1: Live Connection Status + Routing Mode */}
        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionTitle, { color: colors.ink2 }]} numberOfLines={1}>
            {t('mobile.settingsMacRowTitle')}
          </Text>
          <InsetSection>
            <View style={styles.statusRow}>
              <View style={styles.iconSlot}>
                <SymbolIcon name="laptopcomputer" size={22} color={statusTint} weight="regular" />
              </View>

              <View style={styles.statusCenter}>
                <View style={styles.statusTopLine}>
                  <Text style={[styles.statusHeadline, { color: colors.ink }]} numberOfLines={1}>
                    {statusHeadline}
                  </Text>
                  <View style={[styles.statusPill, { backgroundColor: statusPillBg }]}>
                    <View style={[styles.statusPillDot, { backgroundColor: statusTint }]} />
                    <Text style={[styles.statusPillText, { color: statusTint }]} numberOfLines={1}>
                      {status === 'online' && activeLatency !== null
                        ? `${statusPillLabel} · ${inMs(activeLatency)}`
                        : statusPillLabel}
                    </Text>
                  </View>
                </View>
                {status === 'offline' &&
                  lastError !== null &&
                  hasAnySavedUrl &&
                  relay.notice === null && (
                    <Text style={[styles.statusErrorSub, { color: badTint }]} numberOfLines={1}>
                      {lastError}
                    </Text>
                  )}
              </View>

              <Pressable
                onPress={() => {
                  void handleReprobeRoutes();
                }}
                disabled={probing || savingEndpoint || pairing}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.connRecheckA11y')}
                style={({ pressed }) => [
                  styles.refreshBtn,
                  {
                    backgroundColor: colors.fill,
                    opacity: pressed || probing ? 0.6 : 1,
                  },
                ]}
              >
                {probing ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <SymbolIcon
                    name="arrow.clockwise"
                    size={15}
                    color={colors.accent}
                    weight="semibold"
                  />
                )}
              </Pressable>
            </View>

            <View
              style={[styles.insetDivider, { height: hairline, backgroundColor: colors.border }]}
            />

            <View style={styles.segmentRow}>
              <SegmentedControl
                options={routingModeOptions}
                value={routingModeInput}
                onChange={(nextMode) => {
                  void handleRoutingModeChange(nextMode);
                }}
              />
            </View>
          </InsetSection>
        </View>

        {/* Group 2: Endpoint Nodes (Shadowrocket Server Row Style) */}
        <InsetSection title={relay.enrolled ? rt('routes') : t('mobile.connNetworkSection')}>
          <InsetRow
            icon="wifi"
            iconColor={
              status === 'online' && activeRoute === 'lan' && lanConfigured
                ? okTint
                : lanConfigured
                  ? idleColor
                  : colors.ink3
            }
            title={relay.enrolled ? rt('home') : t('mobile.connLanUrlLabel')}
            subtitle={
              !relay.enrolled
                ? (lanHost ?? notSetLabel)
                : status === 'online' && activeRoute === 'lan'
                  ? rt('inUse')
                  : lanReachable === true
                    ? rt('standby')
                    : lanConfigured
                      ? rt('notHome')
                      : notSetLabel
            }
            chevron
            onPress={() => {
              hapticLight();
              setEndpointError(null);
              setEditingEndpoint('lan');
            }}
            right={
              <Text
                style={[
                  styles.latencyValue,
                  {
                    color: lanProbeOk ? okTint : colors.ink3,
                  },
                ]}
                numberOfLines={1}
              >
                {lanLatencyText}
              </Text>
            }
          />
          {relay.enrolled && (
            <InsetRow
              icon="location"
              iconColor={status === 'online' && activeRoute === 'relay' ? statusTint : colors.ink3}
              title={rt('relay')}
              subtitle={rt(
                relayEnded
                  ? 'enrollAgainShort'
                  : status === 'online' && activeRoute === 'relay'
                    ? 'inUse'
                    : relayReachable === false
                      ? 'unreachableShort'
                      : 'standby',
              )}
              right={
                status === 'online' && activeRoute === 'relay' && activeLatency !== null ? (
                  <Text style={[styles.latencyValue, { color: statusTint }]} numberOfLines={1}>
                    {milliseconds(activeLatency)}
                  </Text>
                ) : undefined
              }
            />
          )}
          <InsetRow
            icon="network"
            iconColor={
              status === 'online' && activeRoute === 'remote' && remoteConfigured
                ? okTint
                : remoteConfigured
                  ? idleColor
                  : colors.ink3
            }
            title={relay.enrolled ? remoteName(remoteUrl) : t('mobile.connRemoteUrlLabel')}
            subtitle={
              !relay.enrolled || !remoteConfigured
                ? (remoteHost ?? notSetLabel)
                : status === 'online' && activeRoute === 'remote'
                  ? rt('inUse')
                  : tailscaleUp === false
                    ? rt('notRunning')
                    : remoteReachable === false
                      ? rt('unreachableShort')
                      : rt('standby')
            }
            chevron
            isLast
            onPress={() => {
              hapticLight();
              setEndpointError(null);
              setEditingEndpoint('remote');
            }}
            right={
              <Text
                style={[
                  styles.latencyValue,
                  {
                    color: remoteProbeOk ? okTint : colors.ink3,
                  },
                ]}
                numberOfLines={1}
              >
                {remoteLatencyText}
              </Text>
            }
          />
        </InsetSection>

        {relay.supported && (
          <InsetSection title={rt('relay')} footer={relay.enrolled ? undefined : rt('relayFooter')}>
            {relay.enrolled && (
              <InsetRow
                icon={isPad ? 'ipad' : 'iphone'}
                title={device}
                right={
                  <Text
                    style={[styles.latencyValue, { color: relayEnded ? badTint : colors.ink2 }]}
                    numberOfLines={1}
                  >
                    {relayEnded
                      ? rt('ended')
                      : relay.expiresAt === null
                        ? rt('enrolled')
                        : rt('expires', { date: shortDate(relay.expiresAt) })}
                  </Text>
                }
              />
            )}
            <InsetRow
              icon="qrcode"
              title={rt('useCode')}
              chevron
              isLast={!relay.enrolled}
              onPress={() => {
                hapticLight();
                setCodeSheetOpen(true);
              }}
            />
            {relay.enrolled && (
              <InsetRow
                icon="waveform.path.ecg"
                title={rt('diagnostics')}
                chevron
                isLast
                onPress={() => {
                  hapticLight();
                  if (onOpenDiagnostics !== undefined) onOpenDiagnostics();
                  else setDiagnosticsOpen(true);
                }}
              />
            )}
          </InsetSection>
        )}

        {/* Group 3: Pairing & Authorization */}
        <InsetSection
          title={t('mobile.connPairingSection')}
          footer={t('mobile.settingsSecurityFooter')}
        >
          <InsetRow
            icon="qrcode"
            title={t('mobile.connPairCodeLabel')}
            subtitle={hasToken && sessionName !== null ? sessionName : undefined}
            chevron
            onPress={() => {
              hapticLight();
              setPairError(null);
              setPairSheetOpen(true);
            }}
            right={
              <Text
                style={[
                  styles.authValue,
                  {
                    color: hasToken ? (status === 'online' ? okTint : colors.ink2) : colors.accent,
                  },
                ]}
                numberOfLines={1}
              >
                {hasToken
                  ? status === 'online'
                    ? t('mobile.connTokenVerified')
                    : t('mobile.connTokenSaved')
                  : t('mobile.connPairAndConnect')}
              </Text>
            }
          />
          <InsetRow
            icon="lock.shield"
            title={t('mobile.connAccessTokenLabel')}
            chevron
            isLast={!hasToken}
            onPress={() => {
              hapticLight();
              setTokenError(null);
              setTokenSheetOpen(true);
            }}
          />
          {hasToken && (
            <InsetRow
              icon="trash"
              title={t('mobile.connClearTokenBtn')}
              destructive
              isLast
              onPress={handleClearToken}
            />
          )}
        </InsetSection>

        {feedback !== null && (
          <View
            style={[
              styles.feedbackStrip,
              { backgroundColor: feedback.ok ? colors.okSoft : colors.badSoft },
            ]}
          >
            <Text style={[styles.feedbackText, { color: feedback.ok ? okTint : badTint }]}>
              {feedback.text}
            </Text>
          </View>
        )}
      </ScrollView>

      <RelayCodeSheet
        visible={codeSheetOpen}
        onClose={() => {
          setCodeSheetOpen(false);
        }}
      />

      <EndpointEditSheet
        visible={editingEndpoint !== null}
        kind={editingEndpoint ?? 'lan'}
        initialUrl={editingEndpoint === 'remote' ? remoteUrl : lanUrl}
        saving={savingEndpoint}
        errorText={endpointError}
        onSave={(kind, rawUrl) => {
          void handleSaveEndpoint(kind, rawUrl);
        }}
        onClose={() => {
          setEditingEndpoint(null);
          setEndpointError(null);
        }}
      />

      <PairingCodeSheet
        visible={pairSheetOpen}
        defaultDeviceName={defaultDeviceName}
        pairing={pairing}
        errorText={pairError}
        onPair={(code, name) => {
          void handlePairAndConnect(code, name);
        }}
        onClose={() => {
          setPairSheetOpen(false);
          setPairError(null);
        }}
      />

      <TokenPasteSheet
        visible={tokenSheetOpen}
        saving={pairing}
        errorText={tokenError}
        onSave={(rawToken) => {
          void handleSaveToken(rawToken);
        }}
        onClose={() => {
          setTokenSheetOpen(false);
          setTokenError(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 22,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  padHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 2,
  },
  backChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    height: 32,
    borderRadius: 9999,
    borderCurve: 'continuous',
  },
  backChipText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  padTitle: {
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  sectionBlock: {
    width: '100%',
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '400',
    letterSpacing: 0.15,
    paddingLeft: 18,
    paddingBottom: 7,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 13,
    minHeight: 56,
  },
  iconSlot: {
    width: 28,
    marginRight: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusCenter: {
    flex: 1,
    paddingRight: 10,
    gap: 3,
  },
  statusTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  statusHeadline: {
    fontSize: 16.5,
    fontWeight: '600',
    letterSpacing: -0.25,
    flexShrink: 1,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  statusPillDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  statusErrorSub: {
    fontSize: 12.5,
  },
  refreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  insetDivider: {
    marginLeft: 16,
  },
  segmentRow: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  latencyValue: {
    fontSize: 15,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  authValue: {
    fontSize: 15,
    fontWeight: '500',
    textAlign: 'right',
    flexShrink: 1,
  },
  feedbackStrip: {
    borderRadius: 14,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  feedbackText: {
    fontSize: 13.5,
    fontWeight: '500',
    lineHeight: 19,
  },
});
