import Constants from 'expo-constants';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SegmentedControl } from '../components/SegmentedControl';
import { SymbolIcon } from '../components/SymbolIcon';
import { t, useLocale } from '../i18n';
import { ApiError, createMobileClient, formatApiError, nativeFetch } from '../lib/client';
import {
  EndpointRouter,
  normalizeOptionalServerUrl,
  type ConnectionMode,
} from '../lib/endpointRouter';
import { hapticError, hapticLight, hapticSuccess } from '../lib/haptics';
import { DEFAULT_SERVER_URL } from '../lib/storage';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type PairMode = 'pair' | 'token';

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

function formatRouteChipText(
  label: string,
  latencyMs: number | null,
  reachable: boolean | null,
): string {
  if (latencyMs !== null) return t('mobile.connRouteLatency', { label, ms: latencyMs });
  if (reachable === false) return t('mobile.connRouteUnreachable', { label });
  return t('mobile.connRoutePending', { label });
}

export interface ConnectScreenProps {
  showTitle?: boolean;
  onBack?: () => void;
  onConnected?: () => void;
}

export function ConnectScreen({
  showTitle = false,
  onBack,
  onConnected,
}: ConnectScreenProps): React.JSX.Element {
  const locale = useLocale();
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
    serverVersion,
    sessionName,
    lastError,
    saveConnectionConfig,
    reprobeEndpoints,
  } = useSession();
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  const { width } = useWindowDimensions();
  const isPad = (Platform.OS === 'ios' && Platform.isPad) || width >= 768;

  const hasToken = token.trim() !== '';
  const hasAnySavedUrl = lanUrl !== '' || remoteUrl !== '';

  const pairModeOptions = useMemo<readonly { value: PairMode; label: string }[]>(
    () => [
      { value: 'pair', label: t('mobile.connModePair') },
      { value: 'token', label: t('mobile.connModeToken') },
    ],
    [locale],
  );

  const routingModeOptions = useMemo<readonly { value: ConnectionMode; label: string }[]>(
    () => [
      { value: 'auto', label: t('mobile.connModeAuto') },
      { value: 'lan', label: t('mobile.connModeLan') },
      { value: 'remote', label: t('mobile.connModeRemote') },
    ],
    [locale],
  );

  const [pairMode, setPairMode] = useState<PairMode>('pair');
  const [showRepairForm, setShowRepairForm] = useState(false);
  const [lanUrlInput, setLanUrlInput] = useState(lanUrl);
  const [remoteUrlInput, setRemoteUrlInput] = useState(remoteUrl);
  const [routingModeInput, setRoutingModeInput] = useState<ConnectionMode>(connectionMode);
  const [codeInput, setCodeInput] = useState('');
  const [deviceNameInput, setDeviceNameInput] = useState(() => (isPad ? 'iPad' : 'iPhone'));
  const [tokenInput, setTokenInput] = useState('');
  const [savingUrls, setSavingUrls] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [probing, setProbing] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setLanUrlInput(lanUrl);
    setRemoteUrlInput(remoteUrl);
    setRoutingModeInput(connectionMode);
  }, [lanUrl, remoteUrl, connectionMode]);

  const normalizedLanInput = normalizeOptionalServerUrl(lanUrlInput);
  const normalizedRemoteInput = normalizeOptionalServerUrl(remoteUrlInput);
  const urlsDirty = normalizedLanInput !== lanUrl || normalizedRemoteInput !== remoteUrl;
  const modeDirty = routingModeInput !== connectionMode;
  const routeConfigDirty = urlsDirty || modeDirty;

  const resolveReachableTypedUrl = async (): Promise<string | null> => {
    if (normalizedLanInput === '' && normalizedRemoteInput === '') {
      return null;
    }
    const tempRouter = new EndpointRouter({
      lanUrl: normalizedLanInput,
      remoteUrl: normalizedRemoteInput,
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
    if (!urlsDirty && hasAnySavedUrl) {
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
    }
  };

  const handleSaveRoutes = async () => {
    setSavingUrls(true);
    setFeedback(null);
    hapticLight();
    try {
      const res = await saveConnectionConfig({
        lanUrl: normalizedLanInput,
        remoteUrl: normalizedRemoteInput,
        connectionMode: routingModeInput,
        token,
      });
      if (normalizedLanInput === '' && normalizedRemoteInput === '') {
        hapticSuccess();
        setFeedback({ ok: true, text: t('mobile.connFeedbackClearedUrls') });
        return;
      }
      if (res.ok) {
        hapticSuccess();
        setFeedback({
          ok: true,
          text: res.authOk
            ? t('mobile.connFeedbackSavedConnected', { ms: res.latencyMs })
            : t('mobile.connFeedbackSavedReachable', { ms: res.latencyMs }),
        });
        if (res.authOk) onConnected?.();
      } else {
        hapticError();
        setFeedback({ ok: false, text: res.errorMessage ?? t('mobile.connFeedbackSavedOffline') });
      }
    } finally {
      setSavingUrls(false);
    }
  };

  const handleReprobeRoutes = async () => {
    if (probing || savingUrls || pairing) return;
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

  const handlePairAndConnect = async () => {
    const cleanCode = codeInput.replace(/\D/g, '').slice(0, 6);
    if (cleanCode.length !== 6) {
      hapticError();
      setFeedback({ ok: false, text: t('mobile.connErrNeedSixDigits') });
      return;
    }
    if (normalizedLanInput === '' && normalizedRemoteInput === '') {
      hapticError();
      setFeedback({ ok: false, text: t('mobile.connErrNeedUrlFirst') });
      return;
    }
    const cleanDeviceName = deviceNameInput.trim() || (isPad ? 'iPad' : 'iPhone');

    setPairing(true);
    setFeedback(null);
    hapticLight();
    try {
      const targetUrl = await resolveReachableTypedUrl();
      if (targetUrl === null) {
        hapticError();
        setFeedback({ ok: false, text: t('mobile.connErrNeedUrlFirst') });
        return;
      }
      const pairClient = createMobileClient(targetUrl, '');
      const paired = await pairClient.devices.pair({
        code: cleanCode,
        device_name: cleanDeviceName,
        platform: isPad ? 'ipados' : 'ios',
      });
      const res = await saveConnectionConfig({
        lanUrl: normalizedLanInput,
        remoteUrl: normalizedRemoteInput,
        connectionMode: routingModeInput,
        token: paired.token,
      });
      if (res.ok && res.authOk) {
        hapticSuccess();
        setCodeInput('');
        setShowRepairForm(false);
        setFeedback({
          ok: true,
          text: t('mobile.connFeedbackPaired', { name: paired.device_name }),
        });
        onConnected?.();
      } else {
        hapticError();
        setFeedback({
          ok: false,
          text: res.errorMessage ?? t('mobile.connErrPairedVerifyFailed'),
        });
      }
    } catch (err) {
      hapticError();
      setFeedback({ ok: false, text: formatPairError(err) });
    } finally {
      setPairing(false);
    }
  };

  const handleSaveToken = async () => {
    const cleanToken = tokenInput.trim();
    if (cleanToken === '') {
      hapticError();
      setFeedback({ ok: false, text: t('mobile.connErrNeedToken') });
      return;
    }
    if (normalizedLanInput === '' && normalizedRemoteInput === '') {
      hapticError();
      setFeedback({ ok: false, text: t('mobile.connErrNeedUrlFirst') });
      return;
    }
    setPairing(true);
    setFeedback(null);
    hapticLight();
    try {
      const res = await saveConnectionConfig({
        lanUrl: normalizedLanInput,
        remoteUrl: normalizedRemoteInput,
        connectionMode: routingModeInput,
        token: cleanToken,
      });
      if (res.ok && res.authOk) {
        hapticSuccess();
        setTokenInput('');
        setShowRepairForm(false);
        setFeedback({
          ok: true,
          text: t('mobile.connFeedbackTokenVerified', { ms: res.latencyMs }),
        });
        onConnected?.();
      } else {
        hapticError();
        setFeedback({ ok: false, text: res.errorMessage ?? t('mobile.connErrTokenVerifyFailed') });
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
            setShowRepairForm(false);
            setTokenInput('');
            setFeedback(null);
            await saveConnectionConfig({
              lanUrl: normalizedLanInput,
              remoteUrl: normalizedRemoteInput,
              connectionMode: routingModeInput,
              token: '',
            });
          })();
        },
      },
    ]);
  };

  const handleQuickLocalSimulator = () => {
    hapticLight();
    setLanUrlInput(DEFAULT_SERVER_URL);
    setFeedback(null);
  };

  const statusDotColor =
    status === 'online'
      ? colors.ok
      : status === 'reconnecting'
        ? colors.warn
        : status === 'unconfigured'
          ? colors.ink3
          : colors.bad;

  const statusTitle =
    status === 'online'
      ? activeRoute === 'lan'
        ? t('mobile.connStatusOnlineLan')
        : t('mobile.connStatusOnlineRemote')
      : status === 'reconnecting'
        ? t('mobile.connStatusChecking')
        : status === 'offline'
          ? t('mobile.connStatusOffline')
          : t('mobile.connStatusUnpaired');

  const appVersion = Constants.expoConfig?.version ?? '0.2.0';
  const footerText =
    serverVersion !== null
      ? `v${appVersion} · Mac ${serverVersion} · ${t('mobile.settingsSecurityFooter')}`
      : `v${appVersion} · ${t('mobile.settingsSecurityFooter')}`;

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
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
                  { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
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

        {/* Top Status Card */}
        <View
          style={[
            styles.statusCard,
            {
              backgroundColor: colors.surface,
              borderColor: colors.line,
              borderWidth: theme.hairline,
            },
          ]}
        >
          <View style={styles.statusHeader}>
            <View style={styles.statusTitleGroup}>
              <View style={[styles.statusDot, { backgroundColor: statusDotColor }]} />
              <Text style={[styles.statusTitle, { color: colors.ink }]} numberOfLines={1}>
                {statusTitle}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                void handleReprobeRoutes();
              }}
              disabled={probing || savingUrls || pairing}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={t('mobile.connRecheckA11y')}
              style={({ pressed }) => [
                styles.refreshIconBtn,
                {
                  backgroundColor: colors.sunken,
                  opacity: pressed || probing ? 0.65 : 1,
                },
              ]}
            >
              {probing ? (
                <ActivityIndicator size="small" color={v2.actionPrimary} />
              ) : (
                <SymbolIcon name="arrow.clockwise" size={15} color={colors.ink} />
              )}
            </Pressable>
          </View>

          {hasAnySavedUrl && (
            <View style={styles.routePillsRow}>
              {lanUrl !== '' && (
                <View
                  style={[
                    styles.routeChip,
                    {
                      backgroundColor:
                        status === 'online' && activeRoute === 'lan'
                          ? colors.okSoft
                          : colors.sunken,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.routeChipText,
                      {
                        color:
                          status === 'online' && activeRoute === 'lan'
                            ? colors.ok
                            : lanReachable === false
                              ? colors.ink3
                              : colors.ink2,
                        fontVariant: ['tabular-nums'],
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {formatRouteChipText(t('mobile.connRouteLan'), lanLatencyMs, lanReachable)}
                  </Text>
                </View>
              )}

              {remoteUrl !== '' && (
                <View
                  style={[
                    styles.routeChip,
                    {
                      backgroundColor:
                        status === 'online' && activeRoute === 'remote'
                          ? colors.okSoft
                          : colors.sunken,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.routeChipText,
                      {
                        color:
                          status === 'online' && activeRoute === 'remote'
                            ? colors.ok
                            : remoteReachable === false
                              ? colors.ink3
                              : colors.ink2,
                        fontVariant: ['tabular-nums'],
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {formatRouteChipText(
                      t('mobile.connRouteRemote'),
                      remoteLatencyMs,
                      remoteReachable,
                    )}
                  </Text>
                </View>
              )}
            </View>
          )}

          {status === 'offline' && lastError !== null && hasAnySavedUrl && (
            <View style={[styles.inlineBanner, { backgroundColor: colors.warnSoft }]}>
              <Text style={[styles.inlineBannerText, { color: colors.warn }]} numberOfLines={2}>
                {lastError}
              </Text>
            </View>
          )}
        </View>

        {/* Section 1: Network & Routing */}
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>
            {t('mobile.connNetworkSection')}
          </Text>
          <SegmentedControl
            options={routingModeOptions}
            value={routingModeInput}
            onChange={(nextMode) => {
              void handleRoutingModeChange(nextMode);
            }}
          />

          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.line,
                borderWidth: theme.hairline,
              },
            ]}
          >
            <View style={styles.fieldRow}>
              <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>
                {t('mobile.connLanUrlLabel')}
              </Text>
              <TextInput
                value={lanUrlInput}
                onChangeText={setLanUrlInput}
                placeholder={t('mobile.connLanUrlPlaceholder')}
                placeholderTextColor={colors.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                clearButtonMode="while-editing"
                style={[styles.fieldInput, { color: colors.ink }]}
              />
            </View>

            <View
              style={[
                styles.dividerInset,
                { backgroundColor: colors.line, height: theme.hairline },
              ]}
            />

            <View style={styles.fieldRow}>
              <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>
                {t('mobile.connRemoteUrlLabel')}
              </Text>
              <TextInput
                value={remoteUrlInput}
                onChangeText={setRemoteUrlInput}
                placeholder={t('mobile.connRemoteUrlPlaceholder')}
                placeholderTextColor={colors.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                clearButtonMode="while-editing"
                style={[styles.fieldInput, { color: colors.ink }]}
              />
            </View>
          </View>

          {routeConfigDirty && (
            <Pressable
              onPress={() => {
                void handleSaveRoutes();
              }}
              disabled={savingUrls || pairing}
              accessibilityRole="button"
              accessibilityLabel={t('mobile.connSaveAndProbe')}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: v2.actionPrimary,
                  opacity: pressed || savingUrls ? 0.8 : 1,
                },
              ]}
            >
              {savingUrls ? (
                <ActivityIndicator size="small" color={v2.onActionPrimary} />
              ) : (
                <Text style={[styles.primaryBtnText, { color: v2.onActionPrimary }]}>
                  {t('mobile.connSaveAndProbe')}
                </Text>
              )}
            </Pressable>
          )}

          {__DEV__ && (
            <Pressable
              onPress={handleQuickLocalSimulator}
              style={({ pressed }) => [
                styles.devShortcutBtn,
                { backgroundColor: colors.sunken, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <SymbolIcon name="wifi" size={13} color={colors.accent} />
              <Text style={[styles.devShortcutText, { color: colors.accent }]}>
                {t('mobile.connSimulatorShortcut')}
              </Text>
            </Pressable>
          )}
        </View>

        {/* Section 2: Device Pairing */}
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>
            {t('mobile.connPairingSection')}
          </Text>

          {hasToken && !showRepairForm ? (
            <View
              style={[
                styles.groupedCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: theme.hairline,
                },
              ]}
            >
              <View style={styles.pairedRow}>
                <View style={styles.pairedIdentity}>
                  <SymbolIcon
                    name="checkmark.circle.fill"
                    size={20}
                    color={status === 'online' ? colors.ok : colors.ink3}
                  />
                  <View style={styles.pairedTextGroup}>
                    <Text style={[styles.pairedName, { color: colors.ink }]} numberOfLines={1}>
                      {sessionName ?? t('mobile.connPairedDeviceDefault')}
                    </Text>
                    <Text style={[styles.pairedMeta, { color: colors.ink3 }]} numberOfLines={1}>
                      {status === 'online'
                        ? t('mobile.connTokenVerified')
                        : t('mobile.connTokenSaved')}
                    </Text>
                  </View>
                </View>

                <Pressable
                  onPress={() => {
                    hapticLight();
                    setFeedback(null);
                    setShowRepairForm(true);
                  }}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.compactActionBtn,
                    { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <Text style={[styles.compactActionText, { color: colors.ink }]}>
                    {t('mobile.connRepairBtn')}
                  </Text>
                </Pressable>
              </View>

              <View
                style={[
                  styles.dividerInset,
                  { backgroundColor: colors.line, height: theme.hairline },
                ]}
              />

              <Pressable
                onPress={handleClearToken}
                style={({ pressed }) => [styles.destructiveRow, { opacity: pressed ? 0.65 : 1 }]}
              >
                <Text style={[styles.destructiveText, { color: colors.bad }]}>
                  {t('mobile.connClearTokenBtn')}
                </Text>
              </Pressable>
            </View>
          ) : (
            <>
              <SegmentedControl
                options={pairModeOptions}
                value={pairMode}
                onChange={(nextMode) => {
                  setPairMode(nextMode);
                  setFeedback(null);
                }}
              />

              <View
                style={[
                  styles.groupedCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.line,
                    borderWidth: theme.hairline,
                  },
                ]}
              >
                {pairMode === 'pair' ? (
                  <>
                    <View style={styles.fieldRow}>
                      <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>
                        {t('mobile.connPairCodeLabel')}
                      </Text>
                      <TextInput
                        value={codeInput}
                        onChangeText={(text) => {
                          setCodeInput(text.replace(/\D/g, '').slice(0, 6));
                        }}
                        placeholder="000000"
                        placeholderTextColor={colors.ink3}
                        keyboardType="number-pad"
                        maxLength={6}
                        textContentType="oneTimeCode"
                        autoCorrect={false}
                        style={[styles.codeInput, { color: colors.ink }]}
                      />
                    </View>

                    <View
                      style={[
                        styles.dividerInset,
                        { backgroundColor: colors.line, height: theme.hairline },
                      ]}
                    />

                    <View style={styles.fieldRow}>
                      <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>
                        {t('mobile.connDeviceNameLabel')}
                      </Text>
                      <TextInput
                        value={deviceNameInput}
                        onChangeText={setDeviceNameInput}
                        placeholder={isPad ? 'iPad' : 'iPhone'}
                        placeholderTextColor={colors.ink3}
                        maxLength={100}
                        autoCorrect={false}
                        style={[styles.fieldInput, { color: colors.ink }]}
                      />
                    </View>
                  </>
                ) : (
                  <View style={styles.fieldRow}>
                    <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>
                      {t('mobile.connAccessTokenLabel')}
                    </Text>
                    <TextInput
                      value={tokenInput}
                      onChangeText={setTokenInput}
                      placeholder={t('mobile.connAccessTokenPlaceholder')}
                      placeholderTextColor={colors.ink3}
                      autoCapitalize="none"
                      autoCorrect={false}
                      secureTextEntry
                      style={[styles.fieldInput, { color: colors.ink }]}
                    />
                  </View>
                )}
              </View>

              <View style={styles.actionRow}>
                {showRepairForm && (
                  <Pressable
                    onPress={() => {
                      hapticLight();
                      setShowRepairForm(false);
                      setFeedback(null);
                    }}
                    disabled={pairing}
                    style={({ pressed }) => [
                      styles.secondaryBtn,
                      { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
                    ]}
                  >
                    <Text style={[styles.secondaryBtnText, { color: colors.ink2 }]}>
                      {t('common.cancel')}
                    </Text>
                  </Pressable>
                )}

                <Pressable
                  onPress={() => {
                    if (pairMode === 'pair') {
                      void handlePairAndConnect();
                    } else {
                      void handleSaveToken();
                    }
                  }}
                  disabled={pairing || savingUrls}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    styles.primaryBtnFlex,
                    {
                      backgroundColor: v2.actionPrimary,
                      opacity: pressed || pairing ? 0.8 : 1,
                    },
                  ]}
                >
                  {pairing ? (
                    <ActivityIndicator size="small" color={v2.onActionPrimary} />
                  ) : (
                    <Text style={[styles.primaryBtnText, { color: v2.onActionPrimary }]}>
                      {pairMode === 'pair'
                        ? t('mobile.connPairAndConnect')
                        : t('mobile.connSaveToken')}
                    </Text>
                  )}
                </Pressable>
              </View>
            </>
          )}

          {feedback !== null && (
            <View
              style={[
                styles.inlineBanner,
                { backgroundColor: feedback.ok ? colors.okSoft : colors.badSoft },
              ]}
            >
              <Text
                style={[styles.inlineBannerText, { color: feedback.ok ? colors.ok : colors.bad }]}
              >
                {feedback.text}
              </Text>
            </View>
          )}
        </View>

        {/* Quiet Footer */}
        <Text style={[styles.footerText, { color: colors.ink3 }]}>{footerText}</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 112,
    gap: 20,
    maxWidth: 640,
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
  statusCard: {
    borderRadius: 14,
    borderCurve: 'continuous',
    padding: 14,
    gap: 10,
  },
  statusHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  statusTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flex: 1,
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
  },
  statusTitle: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: -0.2,
    flex: 1,
  },
  refreshIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routePillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  routeChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 9999,
    borderCurve: 'continuous',
  },
  routeChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  section: {
    gap: 10,
  },
  sectionHeader: {
    fontSize: 12.5,
    fontWeight: '600',
    paddingHorizontal: 4,
  },
  groupedCard: {
    borderRadius: 14,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  fieldRow: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    gap: 4,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  fieldInput: {
    fontSize: 14.5,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    minHeight: 28,
    paddingVertical: 2,
  },
  codeInput: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: 6,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    minHeight: 34,
    paddingVertical: 2,
  },
  dividerInset: {
    marginLeft: 16,
  },
  primaryBtn: {
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  primaryBtnFlex: {
    flex: 1,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryBtn: {
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  secondaryBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  devShortcutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
    borderRadius: 10,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
  },
  devShortcutText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  pairedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  pairedIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  pairedTextGroup: {
    flex: 1,
    gap: 2,
  },
  pairedName: {
    fontSize: 15,
    fontWeight: '600',
  },
  pairedMeta: {
    fontSize: 12.5,
  },
  compactActionBtn: {
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 9999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactActionText: {
    fontSize: 13,
    fontWeight: '600',
  },
  destructiveRow: {
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  destructiveText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  inlineBanner: {
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  inlineBannerText: {
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
  },
  footerText: {
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
    paddingHorizontal: 12,
  },
});
