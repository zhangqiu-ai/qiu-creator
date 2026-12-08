import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import { ConnectionPill } from '../components/ConnectionPill';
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

type ConnectMode = 'pair' | 'token';

const CONNECT_MODE_OPTIONS: readonly { value: ConnectMode; label: string }[] = [
  { value: 'pair', label: '6 位配對碼' },
  { value: 'token', label: '手動貼權杖' },
];

const ROUTING_MODE_OPTIONS: readonly { value: ConnectionMode; label: string }[] = [
  { value: 'auto', label: '自動切換' },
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
      return '配對碼無效或已過期，請在 Mac 端重新產生';
    }
    if (err.status === 429) {
      return '嘗試次數過多，請稍後再試（429）';
    }
  }
  return formatApiError(err);
}

function formatEndpointLatency(
  url: string,
  latencyMs: number | null,
  reachable: boolean | null,
): string {
  if (url.trim() === '') return '未設定';
  if (latencyMs !== null) return `${latencyMs} ms`;
  if (reachable === false) return '無法連線';
  return '—';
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
    activeServerUrl,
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
    syncMode,
    saveConnectionConfig,
    reprobeEndpoints,
  } = useSession();
  const { theme, preference, setPreference } = useTheme();
  const { colors } = theme;
  const { width } = useWindowDimensions();
  const isPad = (Platform.OS === 'ios' && Platform.isPad) || width >= 768;

  const [mode, setMode] = useState<ConnectMode>('pair');
  const [lanUrlInput, setLanUrlInput] = useState(lanUrl);
  const [remoteUrlInput, setRemoteUrlInput] = useState(remoteUrl);
  const [routingModeInput, setRoutingModeInput] = useState<ConnectionMode>(connectionMode);
  const [codeInput, setCodeInput] = useState('');
  const [deviceNameInput, setDeviceNameInput] = useState(() => (isPad ? 'iPad' : 'iPhone'));
  const [tokenInput, setTokenInput] = useState(token);
  const [testing, setTesting] = useState(false);
  const [probing, setProbing] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setLanUrlInput(lanUrl);
    setRemoteUrlInput(remoteUrl);
    setRoutingModeInput(connectionMode);
    setTokenInput(token);
  }, [lanUrl, remoteUrl, connectionMode, token]);

  const resolveReachableTypedUrl = async (): Promise<string | null> => {
    const cleanLan = normalizeOptionalServerUrl(lanUrlInput);
    const cleanRemote = normalizeOptionalServerUrl(remoteUrlInput);
    if (cleanLan === '' && cleanRemote === '') {
      return null;
    }
    const tempRouter = new EndpointRouter({
      lanUrl: cleanLan,
      remoteUrl: cleanRemote,
      mode: routingModeInput,
      fetch: nativeFetch,
    });
    const best = await tempRouter.resolveBestEndpoint();
    if (best.activeRoute === 'lan' && best.lanReachable === true) return best.activeUrl;
    if (best.activeRoute === 'remote' && best.remoteReachable === true) return best.activeUrl;
    // Fallback to whichever URL is selected so caller sees the concrete error.
    return best.activeUrl;
  };

  const handlePairAndConnect = async () => {
    const cleanCode = codeInput.replace(/\D/g, '').slice(0, 6);
    if (cleanCode.length !== 6) {
      hapticError();
      setFeedback({ ok: false, text: '請輸入完整的 6 位數字配對碼' });
      return;
    }
    const cleanLan = normalizeOptionalServerUrl(lanUrlInput);
    const cleanRemote = normalizeOptionalServerUrl(remoteUrlInput);
    if (cleanLan === '' && cleanRemote === '') {
      hapticError();
      setFeedback({ ok: false, text: '請至少填寫區網位址或遠端位址' });
      return;
    }
    const cleanDeviceName = deviceNameInput.trim() || (isPad ? 'iPad' : 'iPhone');

    setTesting(true);
    setFeedback(null);
    hapticLight();
    try {
      const targetUrl = await resolveReachableTypedUrl();
      if (targetUrl === null) {
        hapticError();
        setFeedback({ ok: false, text: '請至少填寫區網位址或遠端位址' });
        return;
      }
      const pairClient = createMobileClient(targetUrl, '');
      const paired = await pairClient.devices.pair({
        code: cleanCode,
        device_name: cleanDeviceName,
        platform: isPad ? 'ipados' : 'ios',
      });
      const res = await saveConnectionConfig({
        lanUrl: cleanLan,
        remoteUrl: cleanRemote,
        connectionMode: routingModeInput,
        token: paired.token,
      });
      if (res.ok && res.authOk) {
        hapticSuccess();
        setCodeInput('');
        setFeedback({
          ok: true,
          text: `已配對「${paired.device_name}」並連線成功（${res.latencyMs}ms）`,
        });
        onConnected?.();
      } else {
        hapticError();
        setFeedback({
          ok: false,
          text: res.errorMessage ?? '配對成功但無法驗證連線',
        });
      }
    } catch (err) {
      hapticError();
      setFeedback({
        ok: false,
        text: formatPairError(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveAndTest = async () => {
    const cleanLan = normalizeOptionalServerUrl(lanUrlInput);
    const cleanRemote = normalizeOptionalServerUrl(remoteUrlInput);
    if (cleanLan === '' && cleanRemote === '') {
      hapticError();
      setFeedback({ ok: false, text: '請至少填寫區網位址或遠端位址' });
      return;
    }
    setTesting(true);
    setFeedback(null);
    hapticLight();
    try {
      const res = await saveConnectionConfig({
        lanUrl: cleanLan,
        remoteUrl: cleanRemote,
        connectionMode: routingModeInput,
        token: tokenInput,
      });
      if (res.ok && res.authOk) {
        hapticSuccess();
        setFeedback({
          ok: true,
          text: `連線成功（${res.latencyMs}ms）· 服務版本 ${res.version ?? 'dev'}`,
        });
        onConnected?.();
      } else {
        hapticError();
        setFeedback({
          ok: false,
          text: res.errorMessage ?? '無法驗證連線',
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleReprobeRoutes = async () => {
    setProbing(true);
    setFeedback(null);
    hapticLight();
    try {
      const res = await reprobeEndpoints();
      if (res.ok) {
        hapticSuccess();
        const versionSuffix = res.version !== null ? ` · 版本 ${res.version}` : '';
        const detail = res.authOk
          ? `偵測完成 · ${res.latencyMs}ms${versionSuffix} · 權杖已驗證`
          : `服務可達 · ${res.latencyMs}ms${versionSuffix}`;
        setFeedback({ ok: true, text: detail });
      } else {
        hapticError();
        setFeedback({
          ok: false,
          text: res.errorMessage ?? '目前區網與遠端位址皆無法連線',
        });
      }
    } finally {
      setProbing(false);
    }
  };

  const handleQuickLocalSimulator = () => {
    hapticLight();
    setLanUrlInput(DEFAULT_SERVER_URL);
    setFeedback({
      ok: true,
      text:
        mode === 'pair'
          ? `已將區網位址填入模擬器本機 ${DEFAULT_SERVER_URL}，請輸入 6 位配對碼後點「配對並連線」。`
          : `已將區網位址填入模擬器本機 ${DEFAULT_SERVER_URL}，請填入權杖後點「儲存並測試連線」。`,
    });
  };

  const activeRouteLabel = activeRoute === 'lan' ? '區網直連' : '遠端連線';

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {showTitle && <Text style={[styles.padTitle, { color: colors.ink }]}>連線與設定</Text>}

        {/* Live Status Card */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.surface,
              borderColor: colors.line,
              borderWidth: theme.hairline,
            },
          ]}
        >
          <View style={styles.statusHeader}>
            <View style={styles.statusTitleRow}>
              <SymbolIcon name="laptopcomputer" size={18} color={colors.accent} />
              <Text style={[styles.cardTitle, { color: colors.ink }]}>Mac 服務狀態</Text>
            </View>
            <ConnectionPill />
          </View>

          <View
            style={[styles.divider, { backgroundColor: colors.line, height: theme.hairline }]}
          />

          <View style={styles.metaGrid}>
            <View style={styles.metaItem}>
              <Text style={[styles.metaLabel, { color: colors.ink3 }]}>目前路線</Text>
              <Text style={[styles.metaValue, { color: colors.ink }]} numberOfLines={1}>
                {status === 'online' ? activeRouteLabel : '—'}
              </Text>
            </View>
            <View style={styles.metaItem}>
              <Text style={[styles.metaLabel, { color: colors.ink3 }]}>即時同步</Text>
              <Text style={[styles.metaValue, { color: colors.ink }]}>
                {syncMode === 'sse' ? 'SSE 串流' : syncMode === 'polling' ? '輪詢備援' : '待命'}
              </Text>
            </View>
            <View style={styles.metaItem}>
              <Text style={[styles.metaLabel, { color: colors.ink3 }]}>區網延遲</Text>
              <Text
                style={[styles.metaValue, { color: colors.ink, fontVariant: ['tabular-nums'] }]}
              >
                {formatEndpointLatency(lanUrl, lanLatencyMs, lanReachable)}
              </Text>
            </View>
            <View style={styles.metaItem}>
              <Text style={[styles.metaLabel, { color: colors.ink3 }]}>遠端延遲</Text>
              <Text
                style={[styles.metaValue, { color: colors.ink, fontVariant: ['tabular-nums'] }]}
              >
                {formatEndpointLatency(remoteUrl, remoteLatencyMs, remoteReachable)}
              </Text>
            </View>
            <View style={styles.metaItem}>
              <Text style={[styles.metaLabel, { color: colors.ink3 }]}>權杖身分</Text>
              <Text style={[styles.metaValue, { color: colors.ink }]} numberOfLines={1}>
                {sessionName ?? (status === 'online' ? '已驗證' : '未驗證')}
              </Text>
            </View>
            <View style={styles.metaItem}>
              <Text style={[styles.metaLabel, { color: colors.ink3 }]}>服務版本</Text>
              <Text style={[styles.metaValue, { color: colors.ink }]} numberOfLines={1}>
                {serverVersion ?? '—'}
              </Text>
            </View>
          </View>

          {activeServerUrl !== '' && (
            <Text style={[styles.activeUrlText, { color: colors.ink3 }]} numberOfLines={1}>
              使用中位址：{activeServerUrl}
            </Text>
          )}

          <Pressable
            onPress={() => {
              void handleReprobeRoutes();
            }}
            disabled={testing || probing}
            accessibilityRole="button"
            accessibilityLabel="重新偵測路線"
            style={({ pressed }) => [
              styles.reprobeBtn,
              {
                backgroundColor: colors.sunken,
                opacity: pressed || probing ? 0.72 : 1,
              },
            ]}
          >
            {probing ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <SymbolIcon name="arrow.clockwise" size={14} color={colors.accent} />
            )}
            <Text style={[styles.reprobeBtnText, { color: colors.accent }]}>重新偵測路線</Text>
          </Pressable>

          {lastError !== null && status !== 'online' && (
            <View style={[styles.notice, { backgroundColor: colors.warnSoft }]}>
              <Text style={[styles.noticeText, { color: colors.warn }]}>{lastError}</Text>
            </View>
          )}
        </View>

        {/* Connection Form (Apple HIG Inset Grouped) */}
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>連線路線模式</Text>
          <SegmentedControl
            options={ROUTING_MODE_OPTIONS}
            value={routingModeInput}
            onChange={(nextRoutingMode) => {
              setRoutingModeInput(nextRoutingMode);
              setFeedback(null);
            }}
          />

          <Text style={[styles.sectionHeader, { color: colors.ink3, marginTop: 6 }]}>
            MAC 連線設定
          </Text>
          <SegmentedControl
            options={CONNECT_MODE_OPTIONS}
            value={mode}
            onChange={(nextMode) => {
              setMode(nextMode);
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
            <View style={styles.fieldRow}>
              <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>
                區網位址（如 http://192.168.1.x:7420）
              </Text>
              <TextInput
                value={lanUrlInput}
                onChangeText={setLanUrlInput}
                placeholder="http://192.168.1.x:7420"
                placeholderTextColor={colors.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={[styles.fieldInput, { color: colors.ink }]}
              />
              <Text style={[styles.fieldHint, { color: colors.ink3 }]}>
                同 Wi-Fi 下優先直連，圖片與影片載入最快（可留空）
              </Text>
            </View>

            <View
              style={[
                styles.dividerInset,
                { backgroundColor: colors.line, height: theme.hairline },
              ]}
            />

            <View style={styles.fieldRow}>
              <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>
                遠端位址（如 https://...）
              </Text>
              <TextInput
                value={remoteUrlInput}
                onChangeText={setRemoteUrlInput}
                placeholder="https://<你的Mac>.ts.net"
                placeholderTextColor={colors.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={[styles.fieldInput, { color: colors.ink }]}
              />
              <Text style={[styles.fieldHint, { color: colors.ink3 }]}>
                外出或離開區網時自動切換至 Tailscale HTTPS 連線（可留空）
              </Text>
            </View>

            <View
              style={[
                styles.dividerInset,
                { backgroundColor: colors.line, height: theme.hairline },
              ]}
            />

            {mode === 'pair' ? (
              <>
                <View style={styles.fieldRow}>
                  <View style={styles.fieldLabelRow}>
                    <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>6 位配對碼</Text>
                    <Text style={[styles.fieldHint, { color: colors.ink3 }]}>
                      在 Mac「設定 → 行動裝置」產生
                    </Text>
                  </View>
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
                  placeholder="貼上 Mac 端產生的 Bearer 權杖"
                  placeholderTextColor={colors.ink3}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                  style={[styles.fieldInput, { color: colors.ink }]}
                />
              </View>
            )}
          </View>

          <View style={styles.btnRow}>
            <Pressable
              onPress={() => {
                if (mode === 'pair') {
                  void handlePairAndConnect();
                } else {
                  void handleSaveAndTest();
                }
              }}
              disabled={testing}
              style={({ pressed }) => [
                styles.primaryBtn,
                { backgroundColor: colors.accent, opacity: pressed || testing ? 0.8 : 1 },
              ]}
            >
              {testing ? (
                <ActivityIndicator size="small" color={colors.onAccent} />
              ) : (
                <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>
                  {mode === 'pair' ? '配對並連線' : '儲存並測試連線'}
                </Text>
              )}
            </Pressable>
          </View>

          <Pressable
            onPress={handleQuickLocalSimulator}
            style={({ pressed }) => [
              styles.helperBtn,
              {
                backgroundColor: colors.sunken,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <SymbolIcon name="wifi" size={14} color={colors.accent} />
            <Text style={[styles.helperBtnText, { color: colors.accent }]}>
              快速填入 iOS 模擬器本機位址（127.0.0.1:7420）
            </Text>
          </Pressable>

          {feedback !== null && (
            <View
              style={[
                styles.notice,
                { backgroundColor: feedback.ok ? colors.okSoft : colors.badSoft },
              ]}
            >
              <Text style={[styles.noticeText, { color: feedback.ok ? colors.ok : colors.bad }]}>
                {feedback.text}
              </Text>
            </View>
          )}
        </View>

        {/* Appearance */}
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>外觀主題</Text>
          <SegmentedControl options={THEME_OPTIONS} value={preference} onChange={setPreference} />
        </View>

        {/* Security Boundary Card */}
        <View
          style={[
            styles.securityCard,
            {
              backgroundColor: colors.surface,
              borderColor: colors.line,
              borderWidth: theme.hairline,
            },
          ]}
        >
          <View style={styles.securityHeader}>
            <SymbolIcon name="lock.shield.fill" size={18} color={colors.ok} />
            <Text style={[styles.securityTitle, { color: colors.ink }]}>資料與金鑰安全邊界</Text>
          </View>
          <Text style={[styles.securityBody, { color: colors.ink2 }]}>
            AI 金鑰與公眾號密鑰僅存於 Mac，絕不下發至手機。Mac 是唯一權威內容源，本 App
            僅以加密儲存的存取權杖透過受保護 API 進行同步，遠端連線請搭配 Tailscale 私人網路使用。
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 112,
    gap: 20,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  padTitle: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  card: {
    borderRadius: 14,
    padding: 16,
    gap: 12,
  },
  statusHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  statusTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  divider: {
    width: '100%',
  },
  metaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  metaItem: {
    width: '46%',
    gap: 2,
  },
  metaLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  metaValue: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  activeUrlText: {
    fontSize: 12,
    fontWeight: '500',
  },
  reprobeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 38,
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  reprobeBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  section: {
    gap: 8,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.4,
    paddingHorizontal: 6,
  },
  groupedCard: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  fieldRow: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 4,
  },
  fieldLabelRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  fieldHint: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  fieldInput: {
    fontSize: 15.5,
    minHeight: 34,
    paddingVertical: 4,
  },
  codeInput: {
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: 10,
    fontVariant: ['tabular-nums'],
    minHeight: 44,
    paddingVertical: 6,
  },
  dividerInset: {
    marginLeft: 14,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  primaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 15.5,
    fontWeight: '600',
  },
  helperBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  helperBtnText: {
    fontSize: 13,
    fontWeight: '500',
  },
  notice: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  noticeText: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '500',
  },
  securityCard: {
    borderRadius: 14,
    padding: 16,
    gap: 8,
  },
  securityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  securityTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  securityBody: {
    fontSize: 13.5,
    lineHeight: 20,
  },
});
