import type {
  AiModelChoice,
  AiOutputLanguage,
  TextScript,
  WechatLayoutTheme,
} from '@qiu-creator/contracts';
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  AiModelPickerSheet,
  type AiModelError,
  type AiModelItem,
} from '../components/AiModelPickerSheet';
import { SegmentedControl } from '../components/SegmentedControl';
import { SymbolIcon } from '../components/SymbolIcon';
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
import { hapticError, hapticLight, hapticSelection, hapticSuccess } from '../lib/haptics';
import { flushOfflineDrafts, listOfflineDrafts } from '../lib/offlineDrafts';
import type { ThemePreference } from '../lib/storage';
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

export function SettingsScreen({
  showTitle = false,
  onOpenConnection,
}: SettingsScreenProps): React.JSX.Element {
  const router = useRouter();
  const locale = useLocale();
  const langPref = useLanguagePreference();
  const { theme, preference: themePref, setPreference: setThemePref } = useTheme();
  const { colors, v2, hairline, isDark } = theme;
  const {
    client,
    status,
    activeRoute,
    latencyMs,
    lanLatencyMs,
    remoteLatencyMs,
    sessionName,
    serverVersion,
    syncMode,
    changeEpoch,
  } = useSession();

  const isConnected = status === 'online';

  // AI & creation preferences (loaded from Mac when online)
  const [models, setModels] = useState<AiModelItem[]>([]);
  const [modelErrors, setModelErrors] = useState<AiModelError[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [selectedModel, setSelectedModel] = useState<AiModelChoice | null>(null);
  const [outputLanguage, setOutputLanguage] = useState<AiOutputLanguage>('follow');
  const [savingPref, setSavingPref] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);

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

  const themeOptions = useMemo<readonly { value: ThemePreference; label: string }[]>(
    () => [
      { value: 'system', label: t('mobile.settingsThemeSystem') },
      { value: 'light', label: t('mobile.settingsThemeLight') },
      { value: 'dark', label: t('mobile.settingsThemeDark') },
    ],
    [locale],
  );

  const refreshOfflineCount = useCallback(async () => {
    const drafts = await listOfflineDrafts();
    setOfflineCount(drafts.length);
  }, []);

  const loadMacSettings = useCallback(async () => {
    if (!isConnected) return;
    setModelsLoading(true);
    try {
      const [modelsRes, prefsRes, providersRes, usageRes, scriptRes, wechatRes] =
        await Promise.allSettled([
          client.ai.models('chat'),
          client.ai.preferences(),
          client.ai.providers(),
          client.ai.usage(),
          client.settings.textScript(),
          client.settings.wechatLayoutTheme(),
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

  const effectiveLatency = (activeRoute === 'lan' ? lanLatencyMs : remoteLatencyMs) ?? latencyMs;

  const connectionStatusDotColor =
    status === 'online'
      ? isDark
        ? '#4CDB90'
        : colors.ok
      : status === 'reconnecting'
        ? isDark
          ? '#FABE52'
          : colors.warn
        : status === 'unconfigured'
          ? colors.ink3
          : isDark
            ? '#FF7A75'
            : colors.bad;

  const connectionSubtitle =
    status === 'online'
      ? effectiveLatency !== null
        ? `${
            activeRoute === 'lan'
              ? t('mobile.connStatusOnlineLan')
              : t('mobile.connStatusOnlineRemote')
          } · ${String(effectiveLatency)}ms`
        : activeRoute === 'lan'
          ? t('mobile.connStatusOnlineLan')
          : t('mobile.connStatusOnlineRemote')
      : status === 'reconnecting'
        ? t('mobile.connStatusChecking')
        : status === 'offline'
          ? t('mobile.connStatusOffline')
          : t('mobile.connStatusUnpaired');

  const systemResolvedLocale = getSystemLocale();
  const appVersion = Constants.expoConfig?.version ?? '0.2.0';
  const syncChannelText = syncMode === 'sse' ? 'SSE' : syncMode === 'polling' ? 'Polling' : '—';

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {showTitle && (
          <Text style={[styles.padTitle, { color: colors.ink }]}>{t('mobile.headerSettings')}</Text>
        )}

        {/* Section 1: Mac Connection & Pairing */}
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>
            {t('mobile.settingsSectionMac')}
          </Text>
          <Pressable
            onPress={handleOpenConnection}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.settingsMacRowTitle')}
            style={({ pressed }) => [
              styles.groupedCard,
              styles.heroRow,
              {
                backgroundColor: colors.surface,
                borderColor: colors.line,
                borderWidth: hairline,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            <View style={[styles.macIconWrap, { backgroundColor: colors.sunken }]}>
              <SymbolIcon name="laptopcomputer" size={20} color={colors.ink} />
            </View>
            <View style={styles.heroTextCol}>
              <View style={styles.heroTitleRow}>
                <Text style={[styles.rowTitle, { color: colors.ink }]} numberOfLines={1}>
                  {sessionName ?? t('mobile.settingsMacRowTitle')}
                </Text>
                <View style={[styles.statusDot, { backgroundColor: connectionStatusDotColor }]} />
              </View>
              <Text
                style={[styles.rowSubtitle, { color: colors.ink2, fontVariant: ['tabular-nums'] }]}
                numberOfLines={1}
              >
                {connectionSubtitle}
              </Text>
            </View>
            <SymbolIcon name="chevron.right" size={14} color={colors.ink3} />
          </Pressable>
        </View>

        {/* Section 2: Appearance & Language */}
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>
            {t('mobile.settingsSectionAppearance')}
          </Text>
          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.line,
                borderWidth: hairline,
              },
            ]}
          >
            <View style={styles.blockRow}>
              <Text style={[styles.rowTitle, { color: colors.ink }]}>
                {t('mobile.settingsThemeLabel')}
              </Text>
              <SegmentedControl options={themeOptions} value={themePref} onChange={setThemePref} />
            </View>

            <View
              style={[styles.dividerInset, { backgroundColor: colors.line, height: hairline }]}
            />

            <View style={styles.blockRow}>
              <View style={styles.langHeaderRow}>
                <Text style={[styles.rowTitle, { color: colors.ink }]}>
                  {t('mobile.settingsLanguageLabel')}
                </Text>
                {langPref === 'system' && (
                  <Text style={[styles.langHint, { color: colors.ink3 }]} numberOfLines={1}>
                    {t('mobile.settingsLanguageSystemHint', {
                      name: LOCALE_NAMES[systemResolvedLocale],
                    })}
                  </Text>
                )}
              </View>
              <View style={styles.langGrid}>
                {LANGUAGE_PREFERENCES.map((pref) => {
                  const selected = langPref === pref;
                  const label =
                    pref === 'system' ? t('mobile.settingsLanguageSystem') : LOCALE_NAMES[pref];
                  return (
                    <Pressable
                      key={pref}
                      onPress={() => {
                        handleLanguageChange(pref);
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      style={({ pressed }) => [
                        styles.langOption,
                        {
                          backgroundColor: selected ? v2.actionPrimary : colors.sunken,
                          opacity: pressed ? 0.78 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.langOptionText,
                          {
                            color: selected ? v2.onActionPrimary : colors.ink,
                            fontWeight: selected ? '600' : '500',
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        </View>

        {/* Section 3: AI & Creation Preferences (when connected to Mac) */}
        {isConnected && (
          <View style={styles.section}>
            <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>
              {t('mobile.settingsSectionAi')}
            </Text>
            <View
              style={[
                styles.groupedCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                },
              ]}
            >
              <Pressable
                onPress={() => {
                  hapticLight();
                  setModelSheetOpen(true);
                }}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.settingsDefaultModel')}
                style={({ pressed }) => [styles.listRow, { opacity: pressed ? 0.72 : 1 }]}
              >
                <Text style={[styles.rowTitle, { color: colors.ink }]}>
                  {t('mobile.settingsDefaultModel')}
                </Text>
                <View style={styles.rowValueGroup}>
                  <Text style={[styles.rowValue, { color: colors.ink2 }]} numberOfLines={1}>
                    {selectedModel?.model ?? t('mobile.botDefaultModel')}
                  </Text>
                  <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
                </View>
              </Pressable>

              <View
                style={[styles.dividerInset, { backgroundColor: colors.line, height: hairline }]}
              />

              <Pressable
                onPress={() => {
                  hapticLight();
                  setModelSheetOpen(true);
                }}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.settingsOutputLanguage')}
                style={({ pressed }) => [styles.listRow, { opacity: pressed ? 0.72 : 1 }]}
              >
                <Text style={[styles.rowTitle, { color: colors.ink }]}>
                  {t('mobile.settingsOutputLanguage')}
                </Text>
                <View style={styles.rowValueGroup}>
                  <Text style={[styles.rowValue, { color: colors.ink2 }]} numberOfLines={1}>
                    {localizedOutputLanguage(outputLanguage)}
                  </Text>
                  <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
                </View>
              </Pressable>

              <View
                style={[styles.dividerInset, { backgroundColor: colors.line, height: hairline }]}
              />

              <View style={styles.listRow}>
                <Text style={[styles.rowTitle, { color: colors.ink }]}>
                  {t('mobile.settingsAiProvidersStatus')}
                </Text>
                <Text
                  style={[
                    styles.rowValue,
                    {
                      color:
                        readyProviderCount !== null && readyProviderCount > 0
                          ? colors.ok
                          : colors.ink3,
                      fontVariant: ['tabular-nums'],
                    },
                  ]}
                  numberOfLines={1}
                >
                  {readyProviderCount === null
                    ? '—'
                    : readyProviderCount > 0
                      ? t('mobile.settingsAiProvidersReady', { count: readyProviderCount })
                      : t('mobile.settingsAiProvidersNone')}
                </Text>
              </View>

              <View
                style={[styles.dividerInset, { backgroundColor: colors.line, height: hairline }]}
              />

              <View style={styles.listRow}>
                <Text style={[styles.rowTitle, { color: colors.ink }]}>
                  {t('mobile.settingsMonthlyUsage')}
                </Text>
                <Text
                  style={[styles.rowValue, { color: colors.ink2, fontVariant: ['tabular-nums'] }]}
                  numberOfLines={1}
                >
                  {usageSummary === null
                    ? '—'
                    : usageSummary.costUsd > 0
                      ? `${t('mobile.settingsUsageCalls', { calls: usageSummary.calls })} · $${usageSummary.costUsd.toFixed(2)}`
                      : t('mobile.settingsUsageCalls', { calls: usageSummary.calls })}
                </Text>
              </View>

              {textScript !== null && (
                <>
                  <View
                    style={[
                      styles.dividerInset,
                      { backgroundColor: colors.line, height: hairline },
                    ]}
                  />
                  <View style={styles.listRow}>
                    <Text style={[styles.rowTitle, { color: colors.ink }]}>
                      {t('mobile.settingsEditorFont')}
                    </Text>
                    <Text style={[styles.rowValue, { color: colors.ink2 }]} numberOfLines={1}>
                      {LOCALE_NAMES[textScript]}
                    </Text>
                  </View>
                </>
              )}

              {wechatPreset !== null && (
                <>
                  <View
                    style={[
                      styles.dividerInset,
                      { backgroundColor: colors.line, height: hairline },
                    ]}
                  />
                  <View style={styles.listRow}>
                    <Text style={[styles.rowTitle, { color: colors.ink }]}>
                      {t('mobile.settingsWechatPreset')}
                    </Text>
                    <Text style={[styles.rowValue, { color: colors.ink2 }]} numberOfLines={1}>
                      {localizedWechatPreset(wechatPreset)}
                    </Text>
                  </View>
                </>
              )}
            </View>
          </View>
        )}

        {/* Section 4: Offline Drafts & Local Cache */}
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>
            {t('mobile.settingsSectionStorage')}
          </Text>
          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.line,
                borderWidth: hairline,
              },
            ]}
          >
            <View style={styles.listRow}>
              <View style={styles.rowTitleStack}>
                <Text style={[styles.rowTitle, { color: colors.ink }]}>
                  {t('mobile.settingsOfflineDraftsLabel')}
                </Text>
                <Text
                  style={[
                    styles.rowSubtitle,
                    {
                      color: offlineCount > 0 ? colors.warn : colors.ink3,
                      fontVariant: ['tabular-nums'],
                    },
                  ]}
                >
                  {offlineCount > 0
                    ? t('mobile.settingsOfflinePendingCount', { count: offlineCount })
                    : t('mobile.settingsOfflineNone')}
                </Text>
              </View>
              {offlineCount > 0 && isConnected && (
                <Pressable
                  onPress={() => {
                    void handleSyncAllOffline();
                  }}
                  disabled={syncingDrafts}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.compactPillBtn,
                    {
                      backgroundColor: v2.actionPrimary,
                      opacity: pressed || syncingDrafts ? 0.72 : 1,
                    },
                  ]}
                >
                  {syncingDrafts ? (
                    <ActivityIndicator size="small" color={v2.onActionPrimary} />
                  ) : (
                    <Text style={[styles.compactPillText, { color: v2.onActionPrimary }]}>
                      {t('mobile.settingsSyncAllNow')}
                    </Text>
                  )}
                </Pressable>
              )}
            </View>

            {syncMessage !== null && (
              <View style={[styles.feedbackStrip, { backgroundColor: colors.sunken }]}>
                <Text style={[styles.feedbackText, { color: colors.ink2 }]}>{syncMessage}</Text>
              </View>
            )}

            <View
              style={[styles.dividerInset, { backgroundColor: colors.line, height: hairline }]}
            />

            <Pressable
              onPress={() => {
                void handleClearImageCache();
              }}
              disabled={clearingCache}
              accessibilityRole="button"
              accessibilityLabel={t('mobile.settingsClearImageCache')}
              style={({ pressed }) => [styles.listRow, { opacity: pressed ? 0.72 : 1 }]}
            >
              <Text style={[styles.rowTitle, { color: colors.ink }]}>
                {t('mobile.settingsClearImageCache')}
              </Text>
              {clearingCache ? (
                <ActivityIndicator size="small" color={colors.ink3} />
              ) : cacheMessage !== null ? (
                <Text style={[styles.rowValue, { color: colors.ok }]}>{cacheMessage}</Text>
              ) : (
                <SymbolIcon name="trash" size={15} color={colors.ink3} />
              )}
            </Pressable>
          </View>
        </View>

        {/* Section 5: About & Security */}
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: colors.ink3 }]}>
            {t('mobile.settingsSectionAbout')}
          </Text>
          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.line,
                borderWidth: hairline,
              },
            ]}
          >
            <View style={styles.listRow}>
              <Text style={[styles.rowTitle, { color: colors.ink }]}>
                {t('mobile.settingsAppVersion')}
              </Text>
              <Text
                style={[styles.rowValue, { color: colors.ink2, fontVariant: ['tabular-nums'] }]}
              >
                v{appVersion}
              </Text>
            </View>

            <View
              style={[styles.dividerInset, { backgroundColor: colors.line, height: hairline }]}
            />

            <View style={styles.listRow}>
              <Text style={[styles.rowTitle, { color: colors.ink }]}>
                {t('mobile.settingsServerVersion')}
              </Text>
              <Text
                style={[styles.rowValue, { color: colors.ink2, fontVariant: ['tabular-nums'] }]}
              >
                {serverVersion ?? t('mobile.settingsServerNotConnected')}
              </Text>
            </View>

            <View
              style={[styles.dividerInset, { backgroundColor: colors.line, height: hairline }]}
            />

            <View style={styles.listRow}>
              <Text style={[styles.rowTitle, { color: colors.ink }]}>
                {t('mobile.settingsSyncChannel')}
              </Text>
              <Text style={[styles.rowValue, { color: colors.ink2 }]}>{syncChannelText}</Text>
            </View>
          </View>
        </View>

        <Text style={[styles.footerText, { color: colors.ink3 }]}>
          {t('mobile.settingsSecurityFooter')}
        </Text>
      </ScrollView>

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

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 112,
    gap: 20,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  padTitle: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.35,
    marginBottom: 2,
  },
  section: {
    gap: 8,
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
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  macIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTextCol: {
    flex: 1,
    gap: 3,
  },
  heroTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  blockRow: {
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 10,
  },
  langHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  langHint: {
    fontSize: 12,
    flexShrink: 1,
  },
  langGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  langOption: {
    flexGrow: 1,
    minWidth: '45%',
    minHeight: 38,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  langOptionText: {
    fontSize: 13.5,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  rowTitleStack: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '500',
  },
  rowSubtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  rowValueGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '55%',
  },
  rowValue: {
    fontSize: 14,
    textAlign: 'right',
    flexShrink: 1,
  },
  dividerInset: {
    marginLeft: 16,
  },
  compactPillBtn: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 9999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactPillText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  feedbackStrip: {
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderCurve: 'continuous',
  },
  feedbackText: {
    fontSize: 12.5,
  },
  footerText: {
    fontSize: 12,
    textAlign: 'center',
    marginTop: 2,
    paddingHorizontal: 16,
  },
});
