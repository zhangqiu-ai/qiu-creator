import Constants from 'expo-constants';
import React, { useEffect, useState } from 'react';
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
import { ApiError, createMobileClient, formatApiError, nativeFetch } from '../lib/client';
import {
  EndpointRouter,
  normalizeOptionalServerUrl,
  type ConnectionMode,
} from '../lib/endpointRouter';
import { hapticError, hapticLight, hapticSuccess } from '../lib/haptics';
import { DEFAULT_SERVER_URL, type ThemePreference } from '../lib/storage';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type PairMode = 'pair' | 'token';

const PAIR_MODE_OPTIONS: readonly { value: PairMode; label: string }[] = [
  { value: 'pair', label: '配對碼' },
  { value: 'token', label: '權杖' },
];

const ROUTING_MODE_OPTIONS: readonly { value: ConnectionMode; label: string }[] = [
  { value: 'auto', label: '自動' },
  { value: 'lan', label: '僅區網' },
  { value: 'remote', label: '僅遠端' },
];

const THEME_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'system', label: '跟隨系統' },
  { value: 'light', label: '淺色' },
  { value: 'dark', label: '深色' },
];

function formatPairError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 400 || err.status === 401) {
      return '配對碼無效或已過期，請在 Mac 重新產生';
    }
    if (err.status === 429) {
      return '嘗試次數過多，請稍後再試';
    }
  }
  return formatApiError(err);
}

function formatRouteChipText(
  label: string,
  latencyMs: number | null,
  reachable: boolean | null,
): string {
  if (latencyMs !== null) return `${label} · ${latencyMs}ms`;
  if (reachable === false) return `${label} · 未達`;
  return `${label} · 待偵測`;
}

export interface ConnectScreenProps {
  showTitle?: boolean;
  onConnected?: () => void;
}

export function ConnectScreen({
  showTitle = false,
  onConnected,
}: ConnectScreenProps): React.JSX.Element {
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
  const { theme, preference, setPreference } = useTheme();
  const { colors } = theme;
  const { width } = useWindowDimensions();
  const isPad = (Platform.OS === 'ios' && Platform.isPad) || width >= 768;

  const hasToken = token.trim() !== '';
  const hasAnySavedUrl = lanUrl !== '' || remoteUrl !== '';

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
        setFeedback({ ok: true, text: '已清除連線位址' });
        return;
      }
      if (res.ok) {
        hapticSuccess();
        setFeedback({
          ok: true,
          text: res.authOk
            ? `已儲存並連線（${res.latencyMs}ms）`
            : `已儲存 · 服務可達（${res.latencyMs}ms）`,
        });
        if (res.authOk) onConnected?.();
      } else {
        hapticError();
        setFeedback({ ok: false, text: res.errorMessage ?? '已儲存，但目前無法連線' });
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
      setFeedback({ ok: false, text: '請輸入完整的 6 位配對碼' });
      return;
    }
    if (normalizedLanInput === '' && normalizedRemoteInput === '') {
      hapticError();
      setFeedback({ ok: false, text: '請先填寫區網或遠端位址' });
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
        setFeedback({ ok: false, text: '請先填寫區網或遠端位址' });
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
        setFeedback({ ok: true, text: `已配對「${paired.device_name}」` });
        onConnected?.();
      } else {
        hapticError();
        setFeedback({ ok: false, text: res.errorMessage ?? '配對成功但無法驗證連線' });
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
      setFeedback({ ok: false, text: '請貼上存取權杖' });
      return;
    }
    if (normalizedLanInput === '' && normalizedRemoteInput === '') {
      hapticError();
      setFeedback({ ok: false, text: '請先填寫區網或遠端位址' });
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
        setFeedback({ ok: true, text: `權杖已驗證（${res.latencyMs}ms）` });
        onConnected?.();
      } else {
        hapticError();
        setFeedback({ ok: false, text: res.errorMessage ?? '無法驗證權杖' });
      }
    } finally {
      setPairing(false);
    }
  };

  const handleClearToken = () => {
    Alert.alert('清除裝置權杖', '清除後需要重新配對或輸入權杖才能同步 Mac 資料。', [
      { text: '取消', style: 'cancel' },
      {
        text: '清除',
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
        ? '已透過區網連線'
        : '已透過遠端連線'
      : status === 'reconnecting'
        ? '連線中…'
        : status === 'offline'
          ? 'Mac 離線'
          : '尚未連線';

  const appVersion = Constants.expoConfig?.version ?? '0.2.0';
  const footerText =
    serverVersion !== null
      ? `v${appVersion} · Mac ${serverVersion} · 金鑰僅存於 Mac`
      : `v${appVersion} · 金鑰僅存於 Mac，透過加密通道同步`;

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {showTitle && <Text style={[styles.padTitle, { color: colors.ink }]}>連線與設定</Text>}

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
              accessibilityRole="button"
              accessibilityLabel="重新偵測連線"
              style={({ pressed }) => [
                styles.refreshIconBtn,
                {
                  backgroundColor: colors.sunken,
                  opacity: pressed || probing ? 0.65 : 1,
                },
              ]}
            >
              {probing ? (
                <ActivityIndicator size="small" color={colors.accent} />
              ) : (
                <SymbolIcon name="arrow.clockwise" size={15} color={colors.accent} />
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
                    {formatRouteChipText('區網', lanLatencyMs, lanReachable)}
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
                    {formatRouteChipText('遠端', remoteLatencyMs, remoteReachable)}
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
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>網路路線</Text>
          <SegmentedControl
            options={ROUTING_MODE_OPTIONS}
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
              <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>區網位址</Text>
              <TextInput
                value={lanUrlInput}
                onChangeText={setLanUrlInput}
                placeholder="http://192.168.1.x:7420"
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
              <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>遠端位址</Text>
              <TextInput
                value={remoteUrlInput}
                onChangeText={setRemoteUrlInput}
                placeholder="https://<你的Mac>.ts.net"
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
              accessibilityLabel="儲存並偵測"
              style={({ pressed }) => [
                styles.primaryBtn,
                { backgroundColor: colors.accent, opacity: pressed || savingUrls ? 0.8 : 1 },
              ]}
            >
              {savingUrls ? (
                <ActivityIndicator size="small" color={colors.onAccent} />
              ) : (
                <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>儲存並偵測</Text>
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
                填入模擬器本機（127.0.0.1:7420）
              </Text>
            </Pressable>
          )}
        </View>

        {/* Section 2: Device Pairing */}
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>裝置配對</Text>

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
                      {sessionName ?? '已配對裝置'}
                    </Text>
                    <Text style={[styles.pairedMeta, { color: colors.ink3 }]} numberOfLines={1}>
                      {status === 'online' ? '權杖已驗證' : '已儲存權杖'}
                    </Text>
                  </View>
                </View>

                <Pressable
                  onPress={() => {
                    hapticLight();
                    setFeedback(null);
                    setShowRepairForm(true);
                  }}
                  style={({ pressed }) => [
                    styles.compactActionBtn,
                    { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <Text style={[styles.compactActionText, { color: colors.accent }]}>重新配對</Text>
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
                <Text style={[styles.destructiveText, { color: colors.bad }]}>清除權杖</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <SegmentedControl
                options={PAIR_MODE_OPTIONS}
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
                      <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>6 位配對碼</Text>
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
                      <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>裝置名稱</Text>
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
                    <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>存取權杖</Text>
                    <TextInput
                      value={tokenInput}
                      onChangeText={setTokenInput}
                      placeholder="貼上 Mac 產生的存取權杖"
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
                    <Text style={[styles.secondaryBtnText, { color: colors.ink2 }]}>取消</Text>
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
                    { backgroundColor: colors.accent, opacity: pressed || pairing ? 0.8 : 1 },
                  ]}
                >
                  {pairing ? (
                    <ActivityIndicator size="small" color={colors.onAccent} />
                  ) : (
                    <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>
                      {pairMode === 'pair' ? '配對並連線' : '儲存權杖'}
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

        {/* Section 3: Appearance */}
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>外觀</Text>
          <SegmentedControl options={THEME_OPTIONS} value={preference} onChange={setPreference} />
        </View>

        {/* Minimal Footer */}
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
    paddingBottom: 96,
    gap: 22,
    maxWidth: 640,
    width: '100%',
    alignSelf: 'center',
  },
  padTitle: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  statusCard: {
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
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
    gap: 10,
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
  },
  refreshIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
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
    paddingVertical: 5,
    borderRadius: 999,
  },
  routeChipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  inlineBanner: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  inlineBannerText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  section: {
    gap: 10,
  },
  sectionHeader: {
    fontSize: 12.5,
    fontWeight: '600',
    letterSpacing: 0.3,
    paddingHorizontal: 6,
  },
  groupedCard: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  fieldRow: {
    paddingHorizontal: 15,
    paddingVertical: 11,
    gap: 3,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  fieldInput: {
    fontSize: 15.5,
    minHeight: 32,
    paddingVertical: 2,
  },
  codeInput: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: 8,
    fontVariant: ['tabular-nums'],
    minHeight: 36,
    paddingVertical: 4,
  },
  dividerInset: {
    marginLeft: 15,
  },
  pairedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 12,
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
    fontSize: 15.5,
    fontWeight: '600',
  },
  pairedMeta: {
    fontSize: 12,
    fontWeight: '500',
  },
  compactActionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9,
  },
  compactActionText: {
    fontSize: 13,
    fontWeight: '600',
  },
  destructiveRow: {
    paddingHorizontal: 15,
    paddingVertical: 13,
    alignItems: 'center',
  },
  destructiveText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtn: {
    minHeight: 44,
    borderRadius: 12,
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
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  secondaryBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
  devShortcutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  devShortcutText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  footerText: {
    fontSize: 12,
    textAlign: 'center',
    paddingTop: 4,
    paddingHorizontal: 16,
    lineHeight: 18,
  },
});
