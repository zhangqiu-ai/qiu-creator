import {
  isVerifiedMemoryModel,
  type AiModelChoice,
  type AiModelsResponse,
  type AiOutputLanguage,
  type AiProvider,
} from '@qiu-creator/contracts';
import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocale, t, type MessageKey } from '../i18n';
import { mt } from '../i18n/memory';
import { hapticLight, hapticSelection } from '../lib/haptics';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export type AiModelItem = AiModelsResponse['items'][number];
export type AiModelError = AiModelsResponse['errors'][number];

export interface OutputLanguageOption {
  value: AiOutputLanguage;
  label: string;
  shortLabel: string;
}

function makeOutputLanguageOption(
  value: AiOutputLanguage,
  labelKey: MessageKey,
  shortKey: MessageKey,
): OutputLanguageOption {
  return {
    value,
    get label() {
      return t(labelKey);
    },
    get shortLabel() {
      return t(shortKey);
    },
  };
}

export const OUTPUT_LANGUAGE_OPTIONS: readonly OutputLanguageOption[] = [
  makeOutputLanguageOption('follow', 'mobile.modelLangFollow', 'mobile.modelLangFollowShort'),
  makeOutputLanguageOption('zh-Hans', 'mobile.modelLangZhHans', 'mobile.modelLangZhHansShort'),
  makeOutputLanguageOption('zh-Hant', 'mobile.modelLangZhHant', 'mobile.modelLangZhHantShort'),
  makeOutputLanguageOption('en', 'mobile.modelLangEn', 'mobile.modelLangEnShort'),
];

export function outputLanguageLabel(lang: AiOutputLanguage, compact = false): string {
  const found = OUTPUT_LANGUAGE_OPTIONS.find((opt) => opt.value === lang);
  if (found === undefined) return t('mobile.modelLangFollow');
  return compact ? found.shortLabel : found.label;
}

export type ModelBrandId =
  'gemini' | 'deepseek' | 'claude' | 'openai' | 'qwen' | 'kimi' | 'glm' | 'new-api';

export interface ModelBrandMeta {
  id: ModelBrandId;
  label: string;
  badgeText: string;
  color: string;
  darkColor: string;
  softBg: string;
  darkSoftBg: string;
}

const BRAND_CATALOG: Readonly<Record<ModelBrandId, ModelBrandMeta>> = {
  gemini: {
    id: 'gemini',
    label: 'Gemini',
    badgeText: 'G',
    color: '#1A73E8',
    darkColor: '#669DF6',
    softBg: 'rgba(26, 115, 232, 0.12)',
    darkSoftBg: 'rgba(102, 157, 246, 0.18)',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    badgeText: 'DS',
    color: '#4D6BFE',
    darkColor: '#7E96FF',
    softBg: 'rgba(77, 107, 254, 0.12)',
    darkSoftBg: 'rgba(126, 150, 255, 0.18)',
  },
  claude: {
    id: 'claude',
    label: 'Claude',
    badgeText: 'C',
    color: '#C86442',
    darkColor: '#E58A6A',
    softBg: 'rgba(200, 100, 66, 0.13)',
    darkSoftBg: 'rgba(229, 138, 106, 0.18)',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    badgeText: 'OA',
    color: '#0F9D7A',
    darkColor: '#34D399',
    softBg: 'rgba(15, 157, 122, 0.12)',
    darkSoftBg: 'rgba(52, 211, 153, 0.18)',
  },
  qwen: {
    id: 'qwen',
    label: 'Qwen',
    badgeText: 'Q',
    color: '#615CED',
    darkColor: '#9894FF',
    softBg: 'rgba(97, 92, 237, 0.12)',
    darkSoftBg: 'rgba(152, 148, 255, 0.18)',
  },
  kimi: {
    id: 'kimi',
    label: 'Kimi',
    badgeText: 'K',
    color: '#1E293B',
    darkColor: '#CBD5E1',
    softBg: 'rgba(30, 41, 59, 0.11)',
    darkSoftBg: 'rgba(203, 213, 225, 0.16)',
  },
  glm: {
    id: 'glm',
    label: 'GLM',
    badgeText: 'Z',
    color: '#2563EB',
    darkColor: '#60A5FA',
    softBg: 'rgba(37, 99, 235, 0.12)',
    darkSoftBg: 'rgba(96, 165, 250, 0.18)',
  },
  'new-api': {
    id: 'new-api',
    label: 'New API',
    badgeText: 'API',
    color: '#7C3AED',
    darkColor: '#A78BFA',
    softBg: 'rgba(124, 58, 237, 0.12)',
    darkSoftBg: 'rgba(167, 139, 250, 0.18)',
  },
};

const BRAND_ORDER: readonly ModelBrandId[] = [
  'gemini',
  'deepseek',
  'claude',
  'openai',
  'qwen',
  'kimi',
  'glm',
  'new-api',
];

/** Resolve display brand from model ID first (handles New API relays), falling back to provider. */
export function resolveModelBrand(provider: AiProvider, model: string): ModelBrandMeta {
  const lower = model.trim().toLowerCase();
  const bare = lower.slice(lower.lastIndexOf('/') + 1);

  if (bare.startsWith('gemini') || bare.startsWith('gemma')) return BRAND_CATALOG.gemini;
  if (bare.startsWith('deepseek')) return BRAND_CATALOG.deepseek;
  if (bare.startsWith('claude')) return BRAND_CATALOG.claude;
  if (bare.startsWith('gpt-') || bare.startsWith('chatgpt') || /^o[1-9](-|$)/.test(bare)) {
    return BRAND_CATALOG.openai;
  }
  if (bare.startsWith('qwen') || bare.startsWith('qwq')) return BRAND_CATALOG.qwen;
  if (bare.startsWith('kimi') || bare.startsWith('moonshot')) return BRAND_CATALOG.kimi;
  if (bare.startsWith('glm') || bare.startsWith('chatglm')) return BRAND_CATALOG.glm;

  switch (provider) {
    case 'gemini':
      return BRAND_CATALOG.gemini;
    case 'anthropic':
      return BRAND_CATALOG.claude;
    case 'openai':
      return BRAND_CATALOG.openai;
    case 'new-api':
      return BRAND_CATALOG['new-api'];
  }
}

export function providerDisplayName(provider: AiProvider): string {
  switch (provider) {
    case 'gemini':
      return t('mobile.modelProviderGemini');
    case 'anthropic':
      return t('mobile.modelProviderAnthropic');
    case 'openai':
      return t('mobile.modelProviderOpenai');
    case 'new-api':
      return t('mobile.modelProviderNewapi');
  }
}

export interface AiModelPickerSheetProps {
  children?: React.ReactNode;
  visible: boolean;
  onClose: () => void;
  models: readonly AiModelItem[];
  modelsLoading: boolean;
  modelErrors: readonly AiModelError[];
  selectedModel: AiModelChoice | null;
  outputLanguage: AiOutputLanguage;
  saving: boolean;
  onSelectModel: (choice: AiModelChoice) => void;
  onSelectLanguage: (lang: AiOutputLanguage) => void;
  onRefreshModels: () => void;
}

interface BrandGroup {
  brand: ModelBrandMeta;
  items: AiModelItem[];
}

export function AiModelPickerSheet({
  children,
  visible,
  onClose,
  models,
  modelsLoading,
  modelErrors,
  selectedModel,
  outputLanguage,
  saving,
  onSelectModel,
  onSelectLanguage,
  onRefreshModels,
}: AiModelPickerSheetProps): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors, isDark, hairline } = theme;
  const [query, setQuery] = useState('');

  const grouped = useMemo<BrandGroup[]>(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<ModelBrandId, AiModelItem[]>();
    for (const item of models) {
      if (q !== '') {
        const brand = resolveModelBrand(item.provider, item.model);
        const matches =
          item.model.toLowerCase().includes(q) ||
          brand.label.toLowerCase().includes(q) ||
          item.provider.toLowerCase().includes(q);
        if (!matches) continue;
      }
      const brand = resolveModelBrand(item.provider, item.model);
      const list = map.get(brand.id);
      if (list !== undefined) {
        list.push(item);
      } else {
        map.set(brand.id, [item]);
      }
    }
    const groups: BrandGroup[] = [];
    for (const id of BRAND_ORDER) {
      const items = map.get(id);
      if (items !== undefined && items.length > 0) {
        groups.push({ brand: BRAND_CATALOG[id], items });
      }
    }
    return groups;
  }, [models, query]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.container, { backgroundColor: colors.bg }]}>
        {/* Header */}
        <View
          style={[
            styles.header,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.line,
              borderBottomWidth: hairline,
            },
          ]}
        >
          <View style={styles.headerText}>
            <Text style={[styles.headerTitle, { color: colors.ink }]}>
              {t('mobile.modelSheetTitle')}
            </Text>
            <Text style={[styles.headerSub, { color: colors.ink3 }]}>
              {t('mobile.modelSheetSubtitle')}
            </Text>
          </View>
          <View style={styles.headerActions}>
            {saving && <ActivityIndicator size="small" color={colors.accent} />}
            <Pressable
              onPress={() => {
                hapticLight();
                onRefreshModels();
              }}
              disabled={modelsLoading}
              hitSlop={6}
              accessibilityLabel={t('mobile.modelReloadA11y')}
              style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]}
            >
              {modelsLoading ? (
                <ActivityIndicator size="small" color={colors.ink2} />
              ) : (
                <SymbolIcon name="arrow.clockwise" size={16} color={colors.ink2} />
              )}
            </Pressable>
            <Pressable
              onPress={onClose}
              hitSlop={6}
              accessibilityLabel={t('mobile.modelCloseA11y')}
              style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]}
            >
              <SymbolIcon name="xmark" size={16} color={colors.ink2} />
            </Pressable>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {visible && children}
          {/* Output Language Section */}
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.ink2 }]}>
              {t('mobile.modelOutputLangSection')}
            </Text>
            <View style={styles.langGrid}>
              {OUTPUT_LANGUAGE_OPTIONS.map((opt) => {
                const active = outputLanguage === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => {
                      hapticSelection();
                      onSelectLanguage(opt.value);
                    }}
                    style={({ pressed }) => [
                      styles.langPill,
                      {
                        backgroundColor: active ? colors.accentSoft : colors.surface,
                        borderColor: active ? colors.accent : colors.line,
                        borderWidth: active ? 1.5 : hairline,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.langLabel,
                        {
                          color: active ? colors.accent : colors.ink,
                          fontWeight: active ? '600' : '500',
                        },
                      ]}
                    >
                      {opt.label}
                    </Text>
                    {active && (
                      <SymbolIcon name="checkmark.circle.fill" size={14} color={colors.accent} />
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Fallback Warning */}
          {modelErrors.length > 0 && (
            <View
              style={[
                styles.warningBox,
                {
                  backgroundColor: colors.warnSoft,
                  borderColor: colors.warn,
                  borderWidth: hairline,
                },
              ]}
            >
              <SymbolIcon name="exclamationmark.triangle.fill" size={14} color={colors.warn} />
              <Text style={[styles.warningText, { color: colors.warn }]}>
                {t('mobile.modelPartialError')}
              </Text>
            </View>
          )}

          {/* Models Section */}
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.ink2 }]}>
                {t('mobile.modelListSection')}
              </Text>
              <Text
                style={[styles.countHint, { color: colors.ink3, fontVariant: ['tabular-nums'] }]}
              >
                {t('mobile.modelAvailableCount', { count: models.length })}
              </Text>
            </View>

            {models.length > 6 && (
              <View
                style={[
                  styles.searchWrap,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.line,
                    borderWidth: hairline,
                  },
                ]}
              >
                <SymbolIcon name="magnifyingglass" size={14} color={colors.ink3} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t('mobile.modelSearchPlaceholder')}
                  placeholderTextColor={colors.ink3}
                  style={[styles.searchInput, { color: colors.ink }]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  clearButtonMode="while-editing"
                />
              </View>
            )}

            {modelsLoading && models.length === 0 ? (
              <View style={styles.loadingWrap}>
                <ActivityIndicator color={colors.accent} />
                <Text style={[styles.emptySub, { color: colors.ink3 }]}>
                  {t('mobile.modelLoading')}
                </Text>
              </View>
            ) : grouped.length === 0 ? (
              <View
                style={[
                  styles.emptyCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.line,
                    borderWidth: hairline,
                  },
                ]}
              >
                <SymbolIcon name="sparkles" size={20} color={colors.ink3} />
                <Text style={[styles.emptyTitle, { color: colors.ink }]}>
                  {models.length === 0 ? t('mobile.modelEmptyNone') : t('mobile.modelEmptyNoMatch')}
                </Text>
                <Text style={[styles.emptySub, { color: colors.ink3 }]}>
                  {models.length === 0
                    ? t('mobile.modelEmptyNoneDesc')
                    : t('mobile.modelEmptyNoMatchDesc')}
                </Text>
              </View>
            ) : (
              grouped.map((group) => {
                const brandColor = isDark ? group.brand.darkColor : group.brand.color;
                const brandSoft = isDark ? group.brand.darkSoftBg : group.brand.softBg;
                return (
                  <View key={group.brand.id} style={styles.groupBlock}>
                    <View style={styles.groupHeader}>
                      <View style={[styles.brandBadge, { backgroundColor: brandSoft }]}>
                        <Text style={[styles.brandBadgeText, { color: brandColor }]}>
                          {group.brand.badgeText}
                        </Text>
                      </View>
                      <Text style={[styles.groupTitle, { color: colors.ink }]}>
                        {group.brand.label}
                      </Text>
                      <Text
                        style={[
                          styles.groupCount,
                          { color: colors.ink3, fontVariant: ['tabular-nums'] },
                        ]}
                      >
                        {group.items.length}
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.groupCard,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.line,
                          borderWidth: hairline,
                        },
                      ]}
                    >
                      {group.items.map((item, idx) => {
                        const isSelected =
                          selectedModel !== null &&
                          selectedModel.provider === item.provider &&
                          selectedModel.model === item.model;
                        const isLast = idx === group.items.length - 1;
                        return (
                          <Pressable
                            key={`${item.provider}:${item.model}`}
                            onPress={() => {
                              hapticSelection();
                              onSelectModel({ provider: item.provider, model: item.model });
                            }}
                            style={({ pressed }) => [
                              styles.modelRow,
                              !isLast && {
                                borderBottomColor: colors.line,
                                borderBottomWidth: hairline,
                              },
                              isSelected && { backgroundColor: brandSoft },
                              pressed && { opacity: 0.72 },
                            ]}
                          >
                            <View style={styles.modelInfo}>
                              <View style={styles.modelNameRow}>
                                <Text
                                  style={[
                                    styles.modelName,
                                    {
                                      color: isSelected ? brandColor : colors.ink,
                                      fontWeight: isSelected ? '600' : '500',
                                    },
                                  ]}
                                  numberOfLines={1}
                                >
                                  {item.model}
                                </Text>
                                {item.default && (
                                  <View
                                    style={[styles.defaultPill, { backgroundColor: colors.sunken }]}
                                  >
                                    <Text style={[styles.defaultPillText, { color: colors.ink2 }]}>
                                      {t('mobile.modelDefaultBadge')}
                                    </Text>
                                  </View>
                                )}
                              </View>
                              <Text style={[styles.providerSub, { color: colors.ink3 }]}>
                                {providerDisplayName(item.provider)}
                                {item.source === 'cache'
                                  ? t('mobile.modelCachedSuffix')
                                  : item.source === 'configured'
                                    ? t('mobile.modelSavedSuffix')
                                    : ''}
                                {!isVerifiedMemoryModel(item.provider, item.model)
                                  ? ` · ${mt('modelUntested')}`
                                  : ''}
                              </Text>
                            </View>
                            {isSelected && (
                              <SymbolIcon
                                name="checkmark.circle.fill"
                                size={18}
                                color={brandColor}
                              />
                            )}
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  headerText: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 16.5,
    fontWeight: '600',
  },
  headerSub: {
    fontSize: 12,
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    padding: 16,
    gap: 20,
    paddingBottom: 36,
  },
  section: {
    gap: 10,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  countHint: {
    fontSize: 12,
  },
  langGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  langPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 12,
    borderCurve: 'continuous',
    minWidth: '47%',
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  langLabel: {
    fontSize: 14,
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  warningText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    padding: 0,
  },
  loadingWrap: {
    alignItems: 'center',
    paddingVertical: 32,
    gap: 10,
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: 28,
    paddingHorizontal: 20,
    borderRadius: 16,
    borderCurve: 'continuous',
    gap: 6,
  },
  emptyTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    marginTop: 4,
  },
  emptySub: {
    fontSize: 12.5,
    lineHeight: 18,
    textAlign: 'center',
  },
  groupBlock: {
    gap: 8,
    marginTop: 4,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 2,
  },
  brandBadge: {
    minWidth: 24,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  groupTitle: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  groupCount: {
    fontSize: 12,
  },
  groupCard: {
    borderRadius: 16,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  modelInfo: {
    flex: 1,
    gap: 2,
  },
  modelNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modelName: {
    fontSize: 14,
    flexShrink: 1,
  },
  defaultPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  defaultPillText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  providerSub: {
    fontSize: 11.5,
  },
});
