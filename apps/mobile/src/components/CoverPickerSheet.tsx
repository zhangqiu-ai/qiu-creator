import type { AssetRecord, Platform as CreatorPlatform } from '@qiu-creator/contracts';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale, t } from '../i18n';
import { formatApiError } from '../lib/client';
import {
  coverAspectRatioLabel,
  defaultAspectRatioForPlatform,
  isWechatCoverSafeArea,
} from '../lib/coverHelpers';
import { platformLabel } from '../lib/format';
import { hapticError, hapticLight, hapticSelection, hapticSuccess } from '../lib/haptics';
import type { ResolvedWorkAsset, WorkMediaBundle } from '../lib/workMedia';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { AiImageStudioModal } from './AiImageStudioModal';
import { SymbolIcon } from './SymbolIcon';

export type CoverSourceTab = 'work' | 'ai' | 'photos' | 'library';

export interface CoverPickerSheetProps {
  visible: boolean;
  onClose: () => void;
  workId: string;
  baseRevision: string;
  /** Work title used to pre-fill AI cover prompts. */
  workTitle?: string;
  /** Work summary/excerpt used to pre-fill AI cover prompts. */
  workSummary?: string;
  /** Active platform when setting a variant cover; omit for work-level cover. */
  platform?: CreatorPlatform;
  /** Currently active cover asset ID, highlighted in grids. */
  currentCoverAssetId?: string | null;
  /** Work's resolved media bundle for the Work Images tab. */
  mediaBundle: WorkMediaBundle;
  /** Initial active tab (defaults to `work`). */
  initialTab?: CoverSourceTab;
  /** Called immediately when the user selects or generates a cover image. */
  onSelectCover: (assetId: string) => void | Promise<void>;
  /** Optional: allow inserting an AI-generated image into body from the AI studio. */
  onInsertAsset?: (asset: AssetRecord) => void | Promise<void>;
}

interface TabOption {
  value: CoverSourceTab;
  label: string;
  isAi?: boolean;
}

export function CoverPickerSheet({
  visible,
  onClose,
  workId,
  baseRevision,
  workTitle,
  workSummary,
  platform,
  currentCoverAssetId,
  mediaBundle,
  initialTab = 'work',
  onSelectCover,
  onInsertAsset,
}: CoverPickerSheetProps): React.JSX.Element {
  useLocale();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const numColumns = width >= 768 ? 5 : 3;

  const { client } = useSession();
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  const aiBtnFg = theme.isDark ? colors.bg : '#ffffff';

  const coverTabs: readonly TabOption[] = [
    { value: 'work', label: t('mobile.coverPickerTabWork') },
    { value: 'ai', label: t('mobile.coverPickerTabAi'), isAi: true },
    { value: 'photos', label: t('mobile.coverPickerTabPhotos') },
    { value: 'library', label: t('mobile.coverPickerTabLibrary') },
  ];

  const [activeTab, setActiveTab] = useState<CoverSourceTab>(initialTab);
  const [studioOpen, setStudioOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Mac Asset Library state
  const [libraryAssets, setLibraryAssets] = useState<AssetRecord[]>([]);
  const [libraryThumbUrls, setLibraryThumbUrls] = useState<Record<string, string>>({});
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [libraryLoaded, setLibraryLoaded] = useState(false);

  // Previously generated AI images for this work
  const [generatedAssets, setGeneratedAssets] = useState<AssetRecord[]>([]);
  const [generatedThumbUrls, setGeneratedThumbUrls] = useState<Record<string, string>>({});
  const [generatedLoading, setGeneratedLoading] = useState(false);

  const targetRatio = defaultAspectRatioForPlatform(platform);
  const ratioLabel = coverAspectRatioLabel(targetRatio);
  const wechatSafeArea = isWechatCoverSafeArea(targetRatio, platform);

  const workImages = useMemo<ResolvedWorkAsset[]>(
    () =>
      mediaBundle.assets.filter(
        (item) => item.kind === 'image' && item.assetId !== null && !item.missing,
      ),
    [mediaBundle.assets],
  );

  // Reset tab when sheet opens
  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab);
      setBusy(false);
    } else {
      setStudioOpen(false);
      setLibraryLoaded(false);
    }
  }, [visible, initialTab]);

  const loadLibrary = useCallback(async () => {
    setLibraryLoading(true);
    setLibraryError(null);
    try {
      const res = await client.assets.list({ kind: 'image', limit: 60 });
      setLibraryAssets(res.items);
      const ids = res.items.map((a) => a.id).slice(0, 200);
      if (ids.length > 0) {
        const signed = await client.media
          .signedAssetUrls({ asset_ids: ids, variant: 'thumbnail' })
          .catch(() => null);
        const map: Record<string, string> = {};
        for (const item of signed?.items ?? []) {
          map[item.asset_id] = client.media.absoluteUrl(item.url);
        }
        setLibraryThumbUrls(map);
      } else {
        setLibraryThumbUrls({});
      }
      setLibraryLoaded(true);
    } catch (err) {
      setLibraryError(formatApiError(err));
    } finally {
      setLibraryLoading(false);
    }
  }, [client]);

  const loadGenerated = useCallback(async () => {
    setGeneratedLoading(true);
    try {
      const res = await client.works.generatedImages(workId, { scope: 'active', limit: 24 });
      setGeneratedAssets(res.items);
      const ids = res.items.map((a) => a.id).slice(0, 100);
      if (ids.length > 0) {
        const signed = await client.media
          .signedAssetUrls({ asset_ids: ids, variant: 'thumbnail' })
          .catch(() => null);
        const map: Record<string, string> = {};
        for (const item of signed?.items ?? []) {
          map[item.asset_id] = client.media.absoluteUrl(item.url);
        }
        setGeneratedThumbUrls(map);
      } else {
        setGeneratedThumbUrls({});
      }
    } catch {
      // Non-blocking: the user can still launch AI Studio to generate new covers
    } finally {
      setGeneratedLoading(false);
    }
  }, [client, workId]);

  useEffect(() => {
    if (!visible) return;
    if (activeTab === 'library' && !libraryLoaded) {
      void loadLibrary();
    } else if (activeTab === 'ai') {
      void loadGenerated();
    }
  }, [visible, activeTab, libraryLoaded, loadLibrary, loadGenerated]);

  const commitCover = useCallback(
    async (assetId: string) => {
      if (busy) return;
      setBusy(true);
      try {
        await onSelectCover(assetId);
        hapticSuccess();
        onClose();
      } catch (err) {
        hapticError();
        Alert.alert(t('mobile.coverPickerSetFailed'), formatApiError(err));
      } finally {
        setBusy(false);
      }
    },
    [busy, onSelectCover, onClose],
  );

  const handlePickFromPhotos = async () => {
    if (busy) return;
    hapticLight();
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(t('mobile.permPhotosTitle'), t('mobile.permPhotosDesc'));
      return;
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: false,
      quality: 0.92,
    });
    if (picked.canceled || picked.assets.length === 0) return;

    const item = picked.assets[0];
    if (item === undefined) return;

    setBusy(true);
    try {
      const response = await fetch(item.uri);
      const buffer = await response.arrayBuffer();
      const data = new Uint8Array(buffer);
      const filename = item.fileName ?? `ios-cover-${Date.now().toString(36)}.jpg`;
      const uploaded = await client.assets.upload({ data, filename });
      await onSelectCover(uploaded.asset.id);
      hapticSuccess();
      onClose();
    } catch (err) {
      hapticError();
      Alert.alert(t('mobile.coverPickerUploadFailed'), formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStudioPickCover = async (assetId: string) => {
    await onSelectCover(assetId);
    setStudioOpen(false);
    onClose();
  };

  const headerTitle =
    platform !== undefined
      ? t('mobile.coverPickerSetPlatformTitle', { platform: platformLabel(platform) })
      : t('mobile.coverPickerSetWorkTitle');

  const renderTileCheck = (isSelected: boolean) =>
    isSelected ? (
      <View style={[styles.selectedBadge, { backgroundColor: colors.accent }]}>
        <SymbolIcon name="checkmark.circle.fill" size={16} color={colors.onAccent} weight="bold" />
      </View>
    ) : null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.root, { backgroundColor: colors.bg }]}>
        {/* Sheet Header */}
        <View
          style={[
            styles.header,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.line,
              borderBottomWidth: theme.hairline,
            },
          ]}
        >
          <View>
            <Text style={[styles.headerTitle, { color: colors.ink }]}>{headerTitle}</Text>
            <Text style={[styles.headerSubtitle, { color: colors.ink3 }]}>
              {t('mobile.coverPickerRecommendedRatio', { ratio: ratioLabel })}
            </Text>
          </View>
          <Pressable
            onPress={() => {
              hapticLight();
              onClose();
            }}
            disabled={busy}
            hitSlop={8}
            accessibilityLabel={t('common.close')}
            style={({ pressed }) => [
              styles.closeBtn,
              { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <SymbolIcon name="xmark" size={14} color={colors.ink2} weight="semibold" />
          </Pressable>
        </View>

        {/* 4-Way Segmented Switcher */}
        <View style={styles.segmentWrap}>
          <View
            style={[
              styles.segmentTrack,
              {
                backgroundColor: colors.sunken,
                borderColor: colors.line,
                borderWidth: theme.hairline,
              },
            ]}
            accessibilityRole="tablist"
          >
            {coverTabs.map((tab) => {
              const selected = activeTab === tab.value;
              const activeTextColor = tab.isAi === true ? v2.accentAi : colors.ink;
              return (
                <Pressable
                  key={tab.value}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    if (!selected) {
                      hapticSelection();
                      setActiveTab(tab.value);
                    }
                  }}
                  style={({ pressed }) => [
                    styles.segmentItem,
                    selected && [
                      styles.segmentItemSelected,
                      {
                        backgroundColor: colors.surface,
                        shadowColor: '#000000',
                        shadowOpacity: theme.isDark ? 0.35 : 0.08,
                      },
                    ],
                    !selected && pressed && { opacity: 0.65 },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentLabel,
                      {
                        color: selected ? activeTextColor : colors.ink2,
                        fontWeight: selected ? '600' : '500',
                      },
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Tab 1: Work Images */}
        {activeTab === 'work' ? (
          workImages.length === 0 ? (
            <View style={styles.center}>
              <View style={[styles.emptyIconCircle, { backgroundColor: colors.sunken }]}>
                <SymbolIcon name="photo.on.rectangle.angled" size={26} color={colors.ink3} />
              </View>
              <Text style={[styles.emptyTitle, { color: colors.ink }]}>
                {t('mobile.coverPickerWorkEmptyTitle')}
              </Text>
              <Text style={[styles.emptyDesc, { color: colors.ink3 }]}>
                {t('mobile.coverPickerWorkEmptyDesc', { ratio: ratioLabel })}
              </Text>
              <View style={styles.emptyActionRow}>
                <Pressable
                  onPress={() => {
                    hapticLight();
                    setActiveTab('ai');
                  }}
                  style={({ pressed }) => [
                    styles.emptyPrimaryBtn,
                    { backgroundColor: v2.accentAi, opacity: pressed ? 0.85 : 1 },
                  ]}
                >
                  <SymbolIcon name="sparkles" size={14} color={aiBtnFg} weight="semibold" />
                  <Text style={[styles.emptyPrimaryBtnText, { color: aiBtnFg }]}>
                    {t('mobile.coverPickerAiBtn')}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    hapticLight();
                    setActiveTab('photos');
                  }}
                  style={({ pressed }) => [
                    styles.emptySecondaryBtn,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.line,
                      borderWidth: theme.hairline,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.emptySecondaryBtnText, { color: colors.ink }]}>
                    {t('mobile.coverPickerTabPhotos')}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <FlatList
              key={`work-cols-${numColumns}`}
              data={workImages}
              numColumns={numColumns}
              keyExtractor={(item) => item.key}
              contentContainerStyle={[
                styles.gridContent,
                { paddingBottom: Math.max(24, insets.bottom + 12) },
              ]}
              columnWrapperStyle={styles.gridRow}
              renderItem={({ item }) => {
                const uri = item.thumbUrl ?? item.fullUrl;
                const isSelected =
                  currentCoverAssetId !== null &&
                  currentCoverAssetId !== undefined &&
                  item.assetId === currentCoverAssetId;

                return (
                  <Pressable
                    onPress={() => {
                      if (item.assetId !== null) {
                        hapticLight();
                        void commitCover(item.assetId);
                      }
                    }}
                    disabled={busy || item.assetId === null}
                    style={({ pressed }) => [
                      styles.tile,
                      {
                        backgroundColor: colors.sunken,
                        borderColor: isSelected ? colors.accent : colors.line,
                        borderWidth: isSelected ? 2 : theme.hairline,
                        opacity: pressed ? 0.75 : 1,
                      },
                    ]}
                  >
                    {uri !== null ? (
                      <Image
                        source={{ uri }}
                        style={styles.tileImg}
                        contentFit="cover"
                        transition={150}
                      />
                    ) : (
                      <View style={styles.tilePlaceholder}>
                        <SymbolIcon
                          name="photo.on.rectangle.angled"
                          size={22}
                          color={colors.ink3}
                        />
                        <Text style={[styles.tileLabel, { color: colors.ink3 }]} numberOfLines={1}>
                          {item.label}
                        </Text>
                      </View>
                    )}
                    {item.isCover ? (
                      <View style={styles.workCoverTag}>
                        <Text style={styles.workCoverTagText}>
                          {t('mobile.coverPickerDraftCoverBadge')}
                        </Text>
                      </View>
                    ) : null}
                    {renderTileCheck(isSelected)}
                  </Pressable>
                );
              }}
            />
          )
        ) : null}

        {/* Tab 2: AI Generate */}
        {activeTab === 'ai' ? (
          <ScrollView
            style={styles.flex}
            contentContainerStyle={[
              styles.aiTabContent,
              { paddingBottom: Math.max(28, insets.bottom + 16) },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={[
                styles.aiHeroCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: `${v2.accentAi}45`,
                  borderWidth: 1,
                },
              ]}
            >
              <View style={styles.aiHeroTop}>
                <View style={[styles.aiHeroIcon, { backgroundColor: `${v2.accentAi}1E` }]}>
                  <SymbolIcon name="sparkles" size={20} color={v2.accentAi} weight="semibold" />
                </View>
                <View style={styles.aiHeroTextWrap}>
                  <Text style={[styles.aiHeroTitle, { color: colors.ink }]}>
                    {t('mobile.coverPickerAiHeroTitle')}
                  </Text>
                  <Text style={[styles.aiHeroSub, { color: colors.ink2 }]}>
                    {t('mobile.coverPickerAiPreselected', { ratio: ratioLabel })}
                  </Text>
                </View>
              </View>

              {wechatSafeArea ? (
                <View
                  style={[
                    styles.safeAreaPill,
                    { backgroundColor: colors.okSoft, borderColor: `${colors.ok}33` },
                  ]}
                >
                  <SymbolIcon
                    name="checkmark.circle.fill"
                    size={13}
                    color={colors.ok}
                    weight="semibold"
                  />
                  <Text style={[styles.safeAreaPillText, { color: colors.ok }]}>
                    {t('mobile.coverPickerSafeAreaBadge')}
                  </Text>
                </View>
              ) : null}

              <Pressable
                onPress={() => {
                  hapticLight();
                  setStudioOpen(true);
                }}
                disabled={busy}
                style={({ pressed }) => [
                  styles.aiLaunchBtn,
                  {
                    backgroundColor: v2.accentAi,
                    opacity: busy ? 0.6 : pressed ? 0.86 : 1,
                  },
                ]}
              >
                <SymbolIcon name="sparkles" size={16} color={aiBtnFg} weight="semibold" />
                <Text style={[styles.aiLaunchBtnText, { color: aiBtnFg }]}>
                  {t('mobile.coverPickerOpenAiBtn')}
                </Text>
              </Pressable>
            </View>

            {/* Previously AI-generated images for this work */}
            <View style={styles.recentSection}>
              <Text style={[styles.sectionTitle, { color: colors.ink2 }]}>
                {t('mobile.coverPickerGeneratedSection')}
              </Text>
              {generatedLoading && generatedAssets.length === 0 ? (
                <View style={styles.inlineLoading}>
                  <ActivityIndicator size="small" color={colors.ink3} />
                </View>
              ) : generatedAssets.length === 0 ? (
                <Text style={[styles.recentEmpty, { color: colors.ink3 }]}>
                  {t('mobile.coverPickerGeneratedEmpty')}
                </Text>
              ) : (
                <View style={styles.recentGrid}>
                  {generatedAssets.map((asset) => {
                    const uri = generatedThumbUrls[asset.id];
                    const isSelected =
                      currentCoverAssetId !== null &&
                      currentCoverAssetId !== undefined &&
                      asset.id === currentCoverAssetId;

                    return (
                      <Pressable
                        key={asset.id}
                        onPress={() => {
                          hapticLight();
                          void commitCover(asset.id);
                        }}
                        disabled={busy}
                        style={({ pressed }) => [
                          styles.recentTile,
                          {
                            backgroundColor: colors.sunken,
                            borderColor: isSelected ? colors.accent : colors.line,
                            borderWidth: isSelected ? 2 : theme.hairline,
                            opacity: pressed ? 0.76 : 1,
                          },
                        ]}
                      >
                        {uri !== undefined ? (
                          <Image
                            source={{ uri }}
                            style={styles.tileImg}
                            contentFit="cover"
                            transition={150}
                          />
                        ) : (
                          <View style={styles.tilePlaceholder}>
                            <SymbolIcon name="sparkles" size={20} color={colors.ink3} />
                          </View>
                        )}
                        {asset.ai_source?.aspect_ratio !== undefined ? (
                          <View style={styles.workCoverTag}>
                            <Text style={styles.workCoverTagText}>
                              {asset.ai_source.aspect_ratio}
                            </Text>
                          </View>
                        ) : null}
                        {renderTileCheck(isSelected)}
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          </ScrollView>
        ) : null}

        {/* Tab 3: Photos */}
        {activeTab === 'photos' ? (
          <View style={styles.center}>
            <View style={[styles.emptyIconCircle, { backgroundColor: colors.accentSoft }]}>
              <SymbolIcon
                name="square.and.arrow.up"
                size={26}
                color={colors.accent}
                weight="semibold"
              />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.ink }]}>
              {t('mobile.coverPickerPhotosTitle')}
            </Text>
            <Text style={[styles.emptyDesc, { color: colors.ink3 }]}>
              {t('mobile.coverPickerPhotosDesc', { ratio: ratioLabel })}
            </Text>
            <Pressable
              onPress={() => void handlePickFromPhotos()}
              disabled={busy}
              style={({ pressed }) => [
                styles.uploadPrimaryBtn,
                {
                  backgroundColor: colors.accent,
                  opacity: busy ? 0.6 : pressed ? 0.86 : 1,
                },
              ]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={colors.onAccent} />
              ) : (
                <>
                  <SymbolIcon
                    name="photo.on.rectangle.angled"
                    size={16}
                    color={colors.onAccent}
                    weight="semibold"
                  />
                  <Text style={[styles.uploadPrimaryBtnText, { color: colors.onAccent }]}>
                    {t('mobile.coverPickerOpenPhotosBtn')}
                  </Text>
                </>
              )}
            </Pressable>
          </View>
        ) : null}

        {/* Tab 4: Library */}
        {activeTab === 'library' ? (
          libraryLoading && libraryAssets.length === 0 ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.accent} />
            </View>
          ) : libraryError !== null && libraryAssets.length === 0 ? (
            <View style={styles.center}>
              <Text style={[styles.emptyDesc, { color: colors.ink3 }]}>{libraryError}</Text>
              <Pressable
                onPress={() => void loadLibrary()}
                style={({ pressed }) => [
                  styles.emptySecondaryBtn,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.line,
                    borderWidth: theme.hairline,
                    marginTop: 12,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <Text style={[styles.emptySecondaryBtnText, { color: colors.ink }]}>
                  {t('mobile.reload')}
                </Text>
              </Pressable>
            </View>
          ) : (
            <FlatList
              key={`library-cols-${numColumns}`}
              data={libraryAssets}
              numColumns={numColumns}
              keyExtractor={(item) => item.id}
              contentContainerStyle={[
                styles.gridContent,
                { paddingBottom: Math.max(24, insets.bottom + 12) },
              ]}
              columnWrapperStyle={styles.gridRow}
              renderItem={({ item }) => {
                const uri = libraryThumbUrls[item.id];
                const isSelected =
                  currentCoverAssetId !== null &&
                  currentCoverAssetId !== undefined &&
                  item.id === currentCoverAssetId;

                return (
                  <Pressable
                    onPress={() => {
                      hapticLight();
                      void commitCover(item.id);
                    }}
                    disabled={busy}
                    style={({ pressed }) => [
                      styles.tile,
                      {
                        backgroundColor: colors.sunken,
                        borderColor: isSelected ? colors.accent : colors.line,
                        borderWidth: isSelected ? 2 : theme.hairline,
                        opacity: pressed ? 0.75 : 1,
                      },
                    ]}
                  >
                    {uri !== undefined ? (
                      <Image
                        source={{ uri }}
                        style={styles.tileImg}
                        contentFit="cover"
                        transition={150}
                      />
                    ) : (
                      <View style={styles.tilePlaceholder}>
                        <SymbolIcon
                          name="photo.on.rectangle.angled"
                          size={22}
                          color={colors.ink3}
                        />
                        <Text style={[styles.tileLabel, { color: colors.ink3 }]} numberOfLines={1}>
                          {item.display_name ?? item.original_name ?? t('mobile.defaultImageLabel')}
                        </Text>
                      </View>
                    )}
                    {renderTileCheck(isSelected)}
                  </Pressable>
                );
              }}
              ListEmptyComponent={
                <View style={styles.center}>
                  <Text style={[styles.emptyDesc, { color: colors.ink3 }]}>
                    {t('mobile.coverPickerLibraryEmpty')}
                  </Text>
                </View>
              }
            />
          )
        ) : null}

        {/* Busy overlay when saving cover */}
        {busy ? (
          <View
            style={[StyleSheet.absoluteFill, styles.busyOverlay, { backgroundColor: colors.scrim }]}
          >
            <View style={[styles.busyPill, { backgroundColor: colors.surface }]}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={[styles.busyText, { color: colors.ink }]}>
                {t('mobile.coverPickerApplying')}
              </Text>
            </View>
          </View>
        ) : null}

        {/* Embedded AI Image Studio Modal pre-configured for platform cover */}
        <AiImageStudioModal
          visible={studioOpen}
          onClose={() => {
            setStudioOpen(false);
            void loadGenerated();
          }}
          workId={workId}
          baseRevision={baseRevision}
          workTitle={workTitle}
          workSummary={workSummary}
          initialPurpose="cover"
          platform={platform}
          initialAspectRatio={targetRatio}
          onPickCover={handleStudioPickCover}
          onInsertAsset={onInsertAsset}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  headerSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentWrap: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
  },
  segmentTrack: {
    flexDirection: 'row',
    borderRadius: 12,
    borderCurve: 'continuous',
    padding: 3,
    minHeight: 38,
  },
  segmentItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    borderCurve: 'continuous',
    minHeight: 32,
    paddingHorizontal: 4,
  },
  segmentItemSelected: {
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    elevation: 1,
  },
  segmentLabel: {
    fontSize: 12.5,
    letterSpacing: -0.1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 10,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyDesc: {
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 320,
  },
  emptyActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
  },
  emptyPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    minHeight: 44,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  emptyPrimaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  emptySecondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    minHeight: 44,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  emptySecondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  uploadPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
    marginTop: 8,
    minWidth: 220,
  },
  uploadPrimaryBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
  gridContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
    gap: 8,
  },
  gridRow: {
    gap: 8,
  },
  tile: {
    flex: 1,
    aspectRatio: 1,
    borderRadius: 10,
    borderCurve: 'continuous',
    overflow: 'hidden',
    position: 'relative',
  },
  tileImg: {
    width: '100%',
    height: '100%',
  },
  tilePlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    gap: 4,
  },
  tileLabel: {
    fontSize: 10.5,
    textAlign: 'center',
  },
  workCoverTag: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderCurve: 'continuous',
  },
  workCoverTagText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '600',
  },
  selectedBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiTabContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    gap: 20,
  },
  aiHeroCard: {
    borderRadius: 16,
    borderCurve: 'continuous',
    padding: 16,
    gap: 12,
  },
  aiHeroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  aiHeroIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiHeroTextWrap: {
    flex: 1,
    gap: 2,
  },
  aiHeroTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  aiHeroSub: {
    fontSize: 13,
  },
  safeAreaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 10,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  safeAreaPillText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  aiLaunchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  aiLaunchBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  recentSection: {
    gap: 10,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  inlineLoading: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  recentEmpty: {
    fontSize: 13,
    lineHeight: 19,
  },
  recentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  recentTile: {
    width: '31.5%',
    aspectRatio: 1,
    borderRadius: 10,
    borderCurve: 'continuous',
    overflow: 'hidden',
    position: 'relative',
  },
  busyOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  busyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  busyText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
