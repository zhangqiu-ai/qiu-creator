import { mt } from '../i18n/memory';
import { BriefSchedulesSettings } from '../components/BriefSchedulesSettings';
import { MemorySettings } from '../components/MemorySettings';
import type {
  AiModelChoice,
  AiOutputLanguage,
  BotBriefSettings,
  TextScript,
  WechatLayoutTheme,
} from '@qiu-creator/contracts';
import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application';
import { setStringAsync } from 'expo-clipboard';
import { versionLabel } from '../lib/diagnostics';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActionSheetIOS,
  Alert,
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  AiModelPickerSheet,
  type AiModelError,
  type AiModelItem,
} from '../components/AiModelPickerSheet';
import { InsetRow, InsetSection } from '../components/InsetGroup';
import { OptionPickerSheet, type OptionPickerItem } from '../components/OptionPickerSheet';
import {
  getSystemLocale,
  LANGUAGE_PREFERENCES,
  LOCALE_NAMES,
  setLanguagePreference,
  t,
  useLanguagePreference,
  useLocale,
  type LanguagePreference,
} from '../i18n';
import { briefSettingsSummary } from '../lib/briefSchedules';
import { hapticError, hapticLight, hapticSelection, hapticSuccess } from '../lib/haptics';
import { flushOfflineDrafts, listOfflineDrafts } from '../lib/offlineDrafts';
import type { ThemePreference } from '../lib/storage';
import type { ActiveRoute } from '../lib/endpointRouter';
import { routeLatency, routeName } from '../lib/routeDisplay';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

export interface SettingsScreenProps {
  showTitle?: boolean;
  onOpenConnection?: () => void;
}

function localizedOutputLanguage(lang: AiOutputLanguage): string {
  switch (lang) {
    case 'follow':
      return t('mobile.modelLangFollow');
    case 'zh-Hans':
      return t('mobile.modelLangZhHans');
    case 'zh-Hant':
      return t('mobile.modelLangZhHant');
    case 'en':
      return t('mobile.modelLangEn');
  }
}

function localizedWechatPreset(theme: WechatLayoutTheme): string {
  switch (theme) {
    case 'sujian':
      return t('mobile.wechatPresetSujian');
    case 'qingdan':
      return t('mobile.wechatPresetQingdan');
    case 'liubai':
      return t('mobile.wechatPresetLiubai');
    case 'moxian':
      return t('mobile.wechatPresetMoxian');
  }
}

function localizedThemeLabel(pref: ThemePreference): string {
  switch (pref) {
    case 'system':
      return t('mobile.settingsThemeSystem');
    case 'light':
      return t('mobile.settingsThemeLight');
    case 'dark':
      return t('mobile.settingsThemeDark');
  }
}

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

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

function deriveMacDisplayName(
  activeRoute: ActiveRoute,
  lanUrl: string,
  remoteUrl: string,
): string | undefined {
  const ordered = activeRoute === 'lan' ? [lanUrl, remoteUrl] : [remoteUrl, lanUrl];
  for (const url of ordered) {
    const friendly = extractFriendlyHost(url);
    if (friendly !== null) return friendly;
  }
  if (lanUrl.trim() !== '' || remoteUrl.trim() !== '') {
    return 'Mac';
  }
  return undefined;
}

export function SettingsScreen({
  showTitle = false,
  onOpenConnection,
}: SettingsScreenProps): React.JSX.Element {
  const router = useRouter();
  const locale = useLocale();
  const langPref = useLanguagePreference();
  const { theme, preference: themePref, setPreference: setThemePref } = useTheme();
  const { colors, isDark } = theme;
  const canvas = isDark ? colors.bg : colors.surface;
  const session = useSession();
  const { client, status, activeRoute, lanUrl, remoteUrl, serverVersion, syncMode, changeEpoch } =
    session;

  const isConnected = status === 'online';

  // AI & creation preferences (loaded from Mac when online)
  const [models, setModels] = useState<AiModelItem[]>([]);
  const [modelErrors, setModelErrors] = useState<AiModelError[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [selectedModel, setSelectedModel] = useState<AiModelChoice | null>(null);
  const [outputLanguage, setOutputLanguage] = useState<AiOutputLanguage>('follow');
  const [savingPref, setSavingPref] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [briefSettings, setBriefSettings] = useState<BotBriefSettings | null>(null);
  const [schedulesCount, setSchedulesCount] = useState<number | null>(null);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);

  // Picker sheets
  const [themeSheetOpen, setThemeSheetOpen] = useState(false);
  const [langSheetOpen, setLangSheetOpen] = useState(false);

  const [readyProviderCount, setReadyProviderCount] = useState<number | null>(null);
  const [usageSummary, setUsageSummary] = useState<{ calls: number; costUsd: number } | null>(null);
  const [textScript, setTextScript] = useState<TextScript | null>(null);
  const [wechatPreset, setWechatPreset] = useState<WechatLayoutTheme | null>(null);

  // Offline drafts & local cache
  const [offlineCount, setOfflineCount] = useState(0);
  const [syncingDrafts, setSyncingDrafts] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);

  const systemResolvedLocale = getSystemLocale();

  const themeOptions = useMemo<readonly OptionPickerItem<ThemePreference>[]>(
    () => [
      { value: 'system', label: t('mobile.settingsThemeSystem') },
      { value: 'light', label: t('mobile.settingsThemeLight') },
      { value: 'dark', label: t('mobile.settingsThemeDark') },
    ],
    [locale],
  );

  const languageOptions = useMemo<readonly OptionPickerItem<LanguagePreference>[]>(
    () =>
      LANGUAGE_PREFERENCES.map((pref) => ({
        value: pref,
        label: pref === 'system' ? t('mobile.settingsLanguageSystem') : LOCALE_NAMES[pref],
        subtitle:
          pref === 'system'
            ? t('mobile.settingsLanguageSystemHint', {
                name: LOCALE_NAMES[systemResolvedLocale],
              })
            : undefined,
      })),
    [locale, systemResolvedLocale],
  );

  const refreshOfflineCount = useCallback(async () => {
    const drafts = await listOfflineDrafts();
    setOfflineCount(drafts.length);
  }, []);

  const loadMacSettings = useCallback(async () => {
    if (!isConnected) return;
    setModelsLoading(true);
    try {
      const [
        modelsRes,
        prefsRes,
        providersRes,
        usageRes,
        scriptRes,
        wechatRes,
        briefRes,
        schedulesRes,
      ] = await Promise.allSettled([
        client.ai.models('chat'),
        client.ai.preferences(),
        client.ai.providers(),
        client.ai.usage(),
        client.settings.textScript(),
        client.settings.wechatLayoutTheme(),
        client.bot.getBrief(),
        client.bot.listSchedules(),
      ]);

      if (modelsRes.status === 'fulfilled') {
        setModels(modelsRes.value.items);
        setModelErrors(modelsRes.value.errors);
      }

      if (prefsRes.status === 'fulfilled') {
        setOutputLanguage(prefsRes.value.output_language);
        const remembered =
          prefsRes.value.last_models.rewrite ?? prefsRes.value.last_models.suggestions ?? null;
        if (remembered !== null) {
          setSelectedModel(remembered);
        } else if (modelsRes.status === 'fulfilled') {
          const def =
            modelsRes.value.items.find((i) => i.default) ?? modelsRes.value.items[0] ?? null;
          if (def !== null) {
            setSelectedModel({ provider: def.provider, model: def.model });
          }
        }
      }

      if (providersRes.status === 'fulfilled') {
        setReadyProviderCount(providersRes.value.items.filter((p) => p.key_configured).length);
      }

      if (usageRes.status === 'fulfilled') {
        let calls = 0;
        let costUsd = 0;
        for (const item of usageRes.value.by_provider) {
          calls += item.jobs;
          costUsd += item.cost_usd;
        }
        setUsageSummary({ calls, costUsd });
      }

      if (scriptRes.status === 'fulfilled') {
        setTextScript(scriptRes.value.script);
      }

      if (wechatRes.status === 'fulfilled') {
        setWechatPreset(wechatRes.value.effective);
      }

      if (briefRes.status === 'fulfilled') {
        setBriefSettings(briefRes.value);
      }

      if (schedulesRes.status === 'fulfilled') {
        setSchedulesCount(schedulesRes.value.items.length);
      }
    } finally {
      setModelsLoading(false);
    }
  }, [client, isConnected]);

  useEffect(() => {
    void refreshOfflineCount();
  }, [refreshOfflineCount, changeEpoch]);

  useEffect(() => {
    void loadMacSettings();
  }, [loadMacSettings, changeEpoch]);

  const handleSelectModel = async (choice: AiModelChoice) => {
    setSelectedModel(choice);
    setSavingPref(true);
    try {
      await client.ai.patchPreferences({
        last_models: { rewrite: choice, suggestions: choice },
      });
      hapticSuccess();
    } catch {
      hapticError();
    } finally {
      setSavingPref(false);
    }
  };

  const handleSelectOutputLanguage = async (lang: AiOutputLanguage) => {
    setOutputLanguage(lang);
    setSavingPref(true);
    try {
      await client.ai.patchPreferences({ output_language: lang });
      hapticSuccess();
    } catch {
      hapticError();
    } finally {
      setSavingPref(false);
    }
  };

  const handleOpenThemePicker = () => {
    hapticLight();
    if (Platform.OS === 'ios') {
      const order: readonly ThemePreference[] = ['system', 'light', 'dark'];
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: t('mobile.settingsThemeLabel'),
          options: [
            t('mobile.settingsThemeSystem'),
            t('mobile.settingsThemeLight'),
            t('mobile.settingsThemeDark'),
            t('common.cancel'),
          ],
          cancelButtonIndex: 3,
          userInterfaceStyle: isDark ? 'dark' : 'light',
        },
        (buttonIndex) => {
          const picked = order[buttonIndex];
          if (picked !== undefined) {
            hapticSelection();
            setThemePref(picked);
          }
        },
      );
      return;
    }
    setThemeSheetOpen(true);
  };

  const handleLanguageChange = (pref: LanguagePreference) => {
    hapticSelection();
    void setLanguagePreference(pref);
  };

  const handleSyncAllOffline = async () => {
    if (syncingDrafts || !isConnected) return;
    setSyncingDrafts(true);
    setSyncMessage(null);
    hapticLight();
    try {
      const results = await flushOfflineDrafts(client);
      const synced = results.filter((r) => r.status === 'synced').length;
      const conflict = results.filter((r) => r.status === 'conflict').length;
      await refreshOfflineCount();
      if (conflict > 0) {
        hapticError();
        setSyncMessage(t('mobile.settingsSyncResultWithConflict', { synced, conflict }));
      } else {
        hapticSuccess();
        setSyncMessage(t('mobile.settingsSyncResult', { synced }));
      }
    } catch {
      hapticError();
    } finally {
      setSyncingDrafts(false);
    }
  };

  const handleClearImageCache = async () => {
    if (clearingCache) return;
    setClearingCache(true);
    setCacheMessage(null);
    hapticLight();
    try {
      await Promise.all([Image.clearDiskCache(), Image.clearMemoryCache()]);
      hapticSuccess();
      setCacheMessage(t('mobile.settingsImageCacheCleared'));
    } catch {
      hapticError();
    } finally {
      setClearingCache(false);
    }
  };

  const handleOpenConnection = () => {
    hapticLight();
    if (onOpenConnection !== undefined) {
      onOpenConnection();
    } else {
      router.push('/settings/connection');
    }
  };

  const effectiveLatency = routeLatency(session);

  const { ok: okTint, warn: warnTint, bad: badTint } = colors;

  const connectionIconTint =
    status === 'online'
      ? okTint
      : status === 'reconnecting'
        ? warnTint
        : status === 'offline'
          ? badTint
          : colors.ink3;

  const routeShortLabel = routeName(session);

  const connectionValue =
    status === 'online'
      ? effectiveLatency !== null
        ? t('mobile.connRouteLatency', { label: routeShortLabel, ms: effectiveLatency })
        : routeShortLabel
      : status === 'reconnecting'
        ? t('mobile.connStatusChecking')
        : status === 'offline'
          ? t('mobile.connStatusOffline')
          : t('mobile.settingsServerNotConnected');

  const currentLanguageLabel =
    langPref === 'system' ? t('mobile.settingsLanguageSystem') : LOCALE_NAMES[langPref];

  const appVersionLabel = versionLabel(
    nativeApplicationVersion,
    nativeBuildVersion,
    t('mobile.settingsUnknownBuild'),
  );
  const serverVersionLabel =
    serverVersion !== null && serverVersion.trim() !== ''
      ? serverVersion.trim().startsWith('v')
        ? serverVersion.trim()
        : `v${serverVersion.trim()}`
      : t('mobile.settingsServerNotConnected');
  const macHostSubtitle = deriveMacDisplayName(activeRoute, lanUrl, remoteUrl);
  const syncChannelText = syncMode === 'sse' ? 'SSE' : syncMode === 'polling' ? 'Polling' : '—';

  const usageValue =
    usageSummary === null
      ? '—'
      : usageSummary.costUsd > 0
        ? `${t('mobile.settingsUsageCalls', { calls: usageSummary.calls })} · $${usageSummary.costUsd.toFixed(2)}`
        : t('mobile.settingsUsageCalls', { calls: usageSummary.calls });

  const providersText =
    readyProviderCount === null
      ? '—'
      : readyProviderCount > 0
        ? t('mobile.settingsAiProvidersReady', { count: readyProviderCount })
        : t('mobile.settingsAiProvidersNone');

  return (
    <View style={[styles.root, { backgroundColor: canvas }]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {showTitle && (
          <Text accessibilityRole="header" style={[styles.padTitle, { color: colors.ink }]}>
            {t('mobile.headerSettings')}
          </Text>
        )}

        {/* Group 1: Mac Connection */}
        <SettingsGroup title={t('mobile.settingsSectionMac')}>
          <SettingsRow
            icon="laptopcomputer"
            iconColor={connectionIconTint}
            title={t('mobile.settingsMacRowTitle')}
            subtitle={macHostSubtitle}
            accessibilityLabel={[t('mobile.settingsMacRowTitle'), macHostSubtitle, connectionValue]
              .filter(Boolean)
              .join(' · ')}
            chevron
            isLast
            onPress={handleOpenConnection}
            right={
              <Text
                style={[
                  styles.statusValue,
                  {
                    color: status === 'unconfigured' ? colors.ink2 : connectionIconTint,
                  },
                ]}
                numberOfLines={1}
              >
                {connectionValue}
              </Text>
            }
          />
        </SettingsGroup>

        {/* Group 2: Appearance & Language */}
        <SettingsGroup title={t('mobile.settingsSectionAppearance')}>
          <SettingsRow
            icon="circle.lefthalf.filled"
            title={t('mobile.settingsThemeLabel')}
            value={localizedThemeLabel(themePref)}
            chevron
            onPress={handleOpenThemePicker}
          />
          <SettingsRow
            icon="globe"
            title={t('mobile.settingsLanguageLabel')}
            value={currentLanguageLabel}
            chevron
            isLast
            onPress={() => {
              hapticLight();
              setLangSheetOpen(true);
            }}
          />
        </SettingsGroup>

        {/* Group 3: AI & Creation Preferences (when connected to Mac) */}
        {isConnected && (
          <SettingsGroup title={t('mobile.settingsSectionAi')}>
            <SettingsRow
              icon="brain"
              title={mt('memory')}
              chevron
              onPress={() => {
                setMemoryOpen(true);
              }}
            />
            <SettingsRow
              icon="calendar.badge.clock"
              title={t('botReply.briefTab')}
              subtitle={briefSettingsSummary(briefSettings, schedulesCount)}
              chevron
              onPress={() => {
                hapticLight();
                setBriefOpen(true);
              }}
            />
            <SettingsRow
              icon="sparkles"
              title={t('mobile.settingsDefaultModel')}
              value={selectedModel?.model ?? t('mobile.botDefaultModel')}
              chevron
              onPress={() => {
                hapticLight();
                setModelSheetOpen(true);
              }}
            />
            <SettingsRow
              icon="globe"
              title={t('mobile.settingsOutputLanguage')}
              value={localizedOutputLanguage(outputLanguage)}
              chevron
              onPress={() => {
                hapticLight();
                setModelSheetOpen(true);
              }}
            />
            <SettingsRow
              icon="cpu"
              title={t('mobile.settingsAiProvidersStatus')}
              right={
                <Text
                  style={[
                    styles.statusValue,
                    {
                      color:
                        readyProviderCount !== null && readyProviderCount > 0
                          ? okTint
                          : colors.ink2,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {providersText}
                </Text>
              }
            />
            <SettingsRow
              icon="chart.bar"
              title={t('mobile.settingsMonthlyUsage')}
              value={usageValue}
            />
            <SettingsRow
              icon="textformat"
              title={t('mobile.settingsEditorFont')}
              value={textScript !== null ? LOCALE_NAMES[textScript] : '—'}
            />
            <SettingsRow
              icon="doc.richtext"
              title={t('mobile.settingsWechatPreset')}
              value={wechatPreset !== null ? localizedWechatPreset(wechatPreset) : '—'}
              isLast
            />
          </SettingsGroup>
        )}

        {/* Group 4: Offline Drafts & Local Cache */}
        <SettingsGroup
          title={t('mobile.settingsSectionStorage')}
          footer={syncMessage ?? t('mobile.settingsSecurityFooter')}
        >
          <SettingsRow
            icon="tray.full"
            title={t('mobile.settingsOfflineDraftsLabel')}
            subtitle={
              offlineCount > 0 && isConnected
                ? t('mobile.settingsOfflinePendingCount', { count: offlineCount })
                : undefined
            }
            value={
              offlineCount > 0 && isConnected
                ? undefined
                : offlineCount > 0
                  ? t('mobile.settingsOfflinePendingCount', { count: offlineCount })
                  : t('mobile.settingsOfflineNone')
            }
            disabled={syncingDrafts}
            onPress={
              offlineCount > 0 && isConnected
                ? () => {
                    void handleSyncAllOffline();
                  }
                : undefined
            }
            right={
              offlineCount > 0 && isConnected ? (
                syncingDrafts ? (
                  <ActivityIndicator size="small" color={colors.ink} />
                ) : (
                  <Text style={[styles.actionValue, { color: colors.ink }]} numberOfLines={1}>
                    {t('mobile.settingsSyncAllNow')}
                  </Text>
                )
              ) : undefined
            }
          />
          <SettingsRow
            icon="trash"
            title={t('mobile.settingsClearImageCache')}
            disabled={clearingCache}
            isLast
            onPress={() => {
              void handleClearImageCache();
            }}
            right={
              clearingCache ? (
                <ActivityIndicator size="small" color={colors.ink3} />
              ) : cacheMessage !== null ? (
                <Text style={[styles.statusValue, { color: okTint }]} numberOfLines={1}>
                  {cacheMessage}
                </Text>
              ) : undefined
            }
          />
        </SettingsGroup>

        {/* Group 5: About */}
        <SettingsGroup title={t('mobile.settingsSectionAbout')}>
          <SettingsRow
            icon="info.circle"
            title={t('mobile.settingsAppVersion')}
            value={appVersionLabel}
          />
          <SettingsRow
            icon="server.rack"
            title={t('mobile.settingsServerVersion')}
            value={serverVersionLabel}
          />
          <SettingsRow
            icon="bolt.horizontal"
            title={t('mobile.settingsSyncChannel')}
            value={syncChannelText}
          />
          <SettingsRow
            icon="doc.on.doc"
            title={t('mobile.settingsDiagnostics')}
            onPress={() => {
              const summary = [
                appVersionLabel,
                'Mac ' + serverVersionLabel,
                isConnected ? routeShortLabel : t('mobile.pillOffline'),
              ].join(' · ');
              void setStringAsync(summary)
                .then((ok) => {
                  Alert.alert(ok ? t('common.copied') : t('mobile.settingsDiagnostics'), summary);
                })
                .catch(() => {
                  Alert.alert(t('mobile.settingsDiagnostics'), summary);
                });
            }}
            isLast
          />
        </SettingsGroup>
      </ScrollView>

      <OptionPickerSheet
        visible={themeSheetOpen}
        title={t('mobile.settingsThemeLabel')}
        options={themeOptions}
        value={themePref}
        onSelect={(next) => {
          setThemePref(next);
        }}
        onClose={() => {
          setThemeSheetOpen(false);
        }}
      />

      <OptionPickerSheet
        visible={langSheetOpen}
        title={t('mobile.settingsLanguageLabel')}
        options={languageOptions}
        value={langPref}
        onSelect={handleLanguageChange}
        onClose={() => {
          setLangSheetOpen(false);
        }}
      />

      {memoryOpen && (
        <MemorySettings
          onClose={() => {
            setMemoryOpen(false);
          }}
        />
      )}
      {briefOpen && (
        <BriefSchedulesSettings
          onClose={() => {
            setBriefOpen(false);
          }}
          onUpdated={(nextBrief, nextSchedules) => {
            setBriefSettings(nextBrief);
            setSchedulesCount(nextSchedules.length);
          }}
        />
      )}
      <AiModelPickerSheet
        visible={modelSheetOpen}
        onClose={() => {
          setModelSheetOpen(false);
        }}
        models={models}
        modelsLoading={modelsLoading}
        modelErrors={modelErrors}
        selectedModel={selectedModel}
        outputLanguage={outputLanguage}
        saving={savingPref}
        onSelectModel={(choice) => {
          void handleSelectModel(choice);
        }}
        onSelectLanguage={(lang) => {
          void handleSelectOutputLanguage(lang);
        }}
        onRefreshModels={() => {
          void loadMacSettings();
        }}
      />
    </View>
  );
}

function SettingsGroup({
  title,
  footer,
  children,
}: React.PropsWithChildren<{ title: string; footer?: string }>): React.JSX.Element {
  const {
    theme: { colors, isDark, v2 },
  } = useTheme();
  return (
    <View>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.ink2 }]}>
        {title}
      </Text>
      <InsetSection
        cardStyle={[styles.group, { backgroundColor: isDark ? colors.surface : v2.bgPanel }]}
        footer={footer}
      >
        {children}
      </InsetSection>
    </View>
  );
}

function SettingsRow(props: React.ComponentProps<typeof InsetRow>): React.JSX.Element {
  const {
    theme: { colors },
  } = useTheme();
  return <InsetRow iconColor={colors.ink} iconSize={18} {...props} />;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 24,
    gap: 24,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  padTitle: {
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.35,
    marginBottom: 2,
  },
  group: {
    borderRadius: 16,
    borderCurve: 'continuous',
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '600',
    paddingLeft: 16,
    paddingBottom: 8,
  },
  statusValue: {
    fontSize: 15,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flexShrink: 1,
  },
  actionValue: {
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'right',
  },
});
