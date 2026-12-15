import type { AssetRecord } from '@qiu-creator/contracts';
import * as ImagePicker from 'expo-image-picker';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { AssetPicture, useAssetGrid } from '../components/AssetGrid';
import { AssetDetailSheet } from '../components/AssetDetailSheet';
import { EmptyState } from '../components/EmptyState';
import { ImageLightboxModal, type LightboxItem } from '../components/ImageLightboxModal';
import { ImportUrlModal } from '../components/ImportUrlModal';
import { SymbolIcon } from '../components/SymbolIcon';
import { useAwayMedia } from '../components/useAwayMedia';
import { VideoPlayerModal } from '../components/VideoPlayerModal';
import { useLocale, t } from '../i18n';
import { formatApiError } from '../lib/client';
import { assetUri, signImages } from '../lib/assetLibrary';
import { awayPictures } from '../lib/awayMedia';
import { formatDuration } from '../lib/format';
import {
  hapticError,
  hapticLight,
  hapticMedium,
  hapticSelection,
  hapticSuccess,
} from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type AssetFilter = 'all' | 'image' | 'video';

const GRID_PADDING_X = 20;
const GRID_GAP = 8;

interface VideoModalState {
  visible: boolean;
  asset: AssetRecord | null;
  uri: string | null;
  loading: boolean;
  error: string | null;
}

const INITIAL_VIDEO_STATE: VideoModalState = {
  visible: false,
  asset: null,
  uri: null,
  loading: false,
  error: null,
};

export interface AssetsScreenProps {
  onOpenConnect?: () => void;
  showTitle?: boolean;
  /** Monotonic counter incremented by the navigation bar `+` button to open the add-asset sheet. */
  addAssetTrigger?: number;
  /** Monotonic counter incremented by the navigation bar search button to open & focus search. */
  searchTrigger?: number;
}

export function AssetsScreen({
  onOpenConnect,
  showTitle = false,
  addAssetTrigger = 0,
  searchTrigger = 0,
}: AssetsScreenProps): React.JSX.Element {
  const { width } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState(width);
  const effectiveWidth = containerWidth > 0 ? containerWidth : width;
  const numColumns = effectiveWidth >= 768 ? 5 : effectiveWidth >= 540 ? 4 : 3;
  const gridWidth = Math.max(0, effectiveWidth - GRID_PADDING_X * 2);
  const tileSize = Math.floor((gridWidth - GRID_GAP * (numColumns - 1)) / numColumns);

  useLocale();
  const { client, status, activeServerUrl } = useSession();
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  const canvas = theme.isDark ? colors.bg : colors.surface;

  const [filter, setFilter] = useState<AssetFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const {
    assets,
    thumbUrls,
    semanticCount,
    loading,
    refreshing,
    error,
    refresh,
    removeTrashed,
    debouncedQuery,
    onEndReached,
    footer,
  } = useAssetGrid({
    kind: filter === 'all' ? undefined : filter,
    query: searchInput,
    limit: 120,
  });
  const { enrolled, show } = useAwayMedia();
  const [streamUrls, setStreamUrls] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);

  // Modals & sheets
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const [videoState, setVideoState] = useState<VideoModalState>(INITIAL_VIDEO_STATE);
  const [inspectedAsset, setInspectedAsset] = useState<AssetRecord | null>(null);
  const [importUrlOpen, setImportUrlOpen] = useState(false);
  const [fallbackSheetOpen, setFallbackSheetOpen] = useState(false);

  const imageReqSeqRef = useRef(0);
  const videoReqSeqRef = useRef(0);
  const searchInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const focusSearchBar = useCallback(() => {
    if (status === 'unconfigured') return;
    setSearchOpen(true);
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);
  }, [status]);

  const handleCancelSearch = useCallback(() => {
    hapticLight();
    setSearchInput('');
    setSearchOpen(false);
    searchInputRef.current?.blur();
  }, []);

  const filterOptions: readonly { value: AssetFilter; label: string }[] = [
    { value: 'all', label: t('mobile.assetKindAll') },
    { value: 'image', label: t('mobile.assetKindImage') },
    { value: 'video', label: t('mobile.assetKindVideo') },
  ];

  const visibleImages = useMemo(() => assets.filter((item) => item.kind === 'image'), [assets]);
  const lightboxImages = useMemo(
    () => visibleImages.filter((item) => streamUrls[item.id] || thumbUrls[item.id]),
    [visibleImages, streamUrls, thumbUrls],
  );
  const lightboxItems = useMemo<LightboxItem[]>(
    () =>
      lightboxImages.map((img) => ({
        uri: show(assetUri(streamUrls[img.id] ?? thumbUrls[img.id] ?? '', activeServerUrl)),
        caption: img.display_name ?? img.original_name ?? undefined,
      })),
    [lightboxImages, streamUrls, thumbUrls, activeServerUrl, show],
  );

  const openImageLightbox = useCallback(
    async (asset: AssetRecord) => {
      const seq = ++imageReqSeqRef.current;
      const index = visibleImages.findIndex((a) => a.id === asset.id);
      if (index < 0) return;
      const availableIndex = lightboxImages.findIndex((a) => a.id === asset.id);
      if (availableIndex >= 0) {
        setLightboxIndex(availableIndex);
        setLightboxOpen(true);
      }

      // Always include the tapped image, including on pages beyond the signing limit.
      const start = Math.max(0, Math.min(index - 100, visibleImages.length - 200));
      try {
        const shown = visibleImages.slice(start, start + 200);
        const ids = shown.map((a) => a.id);
        const [urls, previews] = await Promise.all([
          signImages(client.media, ids, 'stream'),
          enrolled
            ? signImages(client.media, ids, 'preview').catch((): Record<string, string> => ({}))
            : null,
        ]);
        if (previews !== null) {
          for (const { id, bytes } of shown) {
            awayPictures.add({ original: urls[id], preview: previews[id], bytes });
          }
        }
        if (seq !== imageReqSeqRef.current) return;
        const target = visibleImages
          .filter((a) => urls[a.id] || streamUrls[a.id] || thumbUrls[a.id])
          .findIndex((a) => a.id === asset.id);
        if (target < 0) {
          Alert.alert(t('mobile.assetsLoadImageFailed'));
          return;
        }
        setStreamUrls((prev) => ({ ...prev, ...urls }));
        setLightboxIndex(target);
        setLightboxOpen(true);
      } catch (err) {
        if (seq === imageReqSeqRef.current && availableIndex < 0) {
          hapticError();
          Alert.alert(t('mobile.assetsLoadImageFailed'), formatApiError(err));
        }
      }
    },
    [client, enrolled, streamUrls, thumbUrls, lightboxImages, visibleImages],
  );

  const openVideoPlayer = useCallback(
    async (asset: AssetRecord) => {
      const seq = ++videoReqSeqRef.current;
      setVideoState({
        visible: true,
        asset,
        uri: null,
        loading: true,
        error: null,
      });

      try {
        const signed = await client.media.signedAssetUrls({
          asset_ids: [asset.id],
          variant: 'stream',
        });
        if (seq !== videoReqSeqRef.current) return;
        const first = signed.items[0];
        if (first === undefined) {
          setVideoState({
            visible: true,
            asset,
            uri: null,
            loading: false,
            error: t('mobile.assetsNoStreamUrl'),
          });
          return;
        }
        setVideoState({
          visible: true,
          asset,
          uri: client.media.absoluteUrl(first.url),
          loading: false,
          error: null,
        });
      } catch (err) {
        if (seq !== videoReqSeqRef.current) return;
        hapticError();
        setVideoState({
          visible: true,
          asset,
          uri: null,
          loading: false,
          error: formatApiError(err),
        });
      }
    },
    [client],
  );

  const handleOpenAsset = useCallback(
    (asset: AssetRecord) => {
      hapticLight();
      if (asset.kind === 'image') {
        void openImageLightbox(asset);
      } else if (asset.kind === 'video') {
        void openVideoPlayer(asset);
      } else {
        setInspectedAsset(asset);
      }
    },
    [openImageLightbox, openVideoPlayer],
  );

  const uploadPickedAsset = useCallback(
    async (item: ImagePicker.ImagePickerAsset) => {
      setUploading(true);
      try {
        const response = await fetch(item.uri);
        const buffer = await response.arrayBuffer();
        const data = new Uint8Array(buffer);
        const fallbackExt = item.type === 'video' ? 'mov' : 'jpg';
        const filename = item.fileName ?? `ios-upload-${Date.now().toString(36)}.${fallbackExt}`;
        const uploaded = await client.assets.upload({ data, filename });
        hapticSuccess();
        Alert.alert(
          uploaded.deduplicated
            ? t('mobile.assetsUploadedDeduplicatedTitle')
            : t('mobile.assetsUploadedSuccessTitle'),
          uploaded.deduplicated
            ? t('mobile.assetsUploadedDeduplicatedDesc')
            : t('mobile.assetsUploadedSuccessDesc', {
                name: uploaded.asset.original_name ?? filename,
              }),
        );
        refresh();
      } catch (err) {
        hapticError();
        Alert.alert(t('mobile.assetsUploadFailed'), formatApiError(err));
      } finally {
        setUploading(false);
      }
    },
    [client, refresh],
  );

  const handlePickFromLibrary = useCallback(async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(t('mobile.permPhotosTitle'), t('mobile.permPhotosDesc'));
      return;
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsMultipleSelection: false,
      quality: 0.92,
    });
    if (picked.canceled || picked.assets.length === 0) return;

    const item = picked.assets[0];
    if (item === undefined) return;
    await uploadPickedAsset(item);
  }, [uploadPickedAsset]);

  const handleCaptureCamera = useCallback(async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(t('mobile.permCameraTitle'), t('mobile.permCameraDesc'));
      return;
    }

    const captured = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images', 'videos'],
      quality: 0.92,
    });
    if (captured.canceled || captured.assets.length === 0) return;

    const item = captured.assets[0];
    if (item === undefined) return;
    await uploadPickedAsset(item);
  }, [uploadPickedAsset]);

  const handleOpenAddMenu = useCallback(() => {
    if (uploading || status === 'unconfigured') return;
    hapticLight();

    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: t('mobile.assetsSheetTitle'),
          options: [
            t('common.cancel'),
            t('mobile.assetsPickPhotos'),
            t('mobile.assetsTakeCamera'),
            t('mobile.assetsImportUrl'),
          ],
          cancelButtonIndex: 0,
        },
        (buttonIndex) => {
          if (buttonIndex === 1) {
            void handlePickFromLibrary();
          } else if (buttonIndex === 2) {
            void handleCaptureCamera();
          } else if (buttonIndex === 3) {
            setImportUrlOpen(true);
          }
        },
      );
    } else {
      setFallbackSheetOpen(true);
    }
  }, [handleCaptureCamera, handlePickFromLibrary, status, uploading]);

  const lastAddTriggerRef = useRef(0);
  useEffect(() => {
    if (addAssetTrigger > lastAddTriggerRef.current && status !== 'unconfigured' && !uploading) {
      lastAddTriggerRef.current = addAssetTrigger;
      handleOpenAddMenu();
    }
  }, [addAssetTrigger, handleOpenAddMenu, status, uploading]);

  const lastSearchTriggerRef = useRef(searchTrigger);
  useEffect(() => {
    if (searchTrigger > lastSearchTriggerRef.current) {
      lastSearchTriggerRef.current = searchTrigger;
      focusSearchBar();
    }
  }, [searchTrigger, focusSearchBar]);

  const renderTile = ({ item }: { item: AssetRecord }) => {
    const label = item.display_name ?? item.original_name ?? item.kind;
    const isVideo = item.kind === 'video';
    const duration = formatDuration(item.duration);

    const actions = {
      onPress: () => {
        handleOpenAsset(item);
      },
      onLongPress: () => {
        hapticMedium();
        setInspectedAsset(item);
      },
    };
    if (item.kind === 'image') {
      return (
        <AssetPicture
          {...actions}
          size={tileSize}
          assetId={item.id}
          url={thumbUrls[item.id]}
          label={label}
        />
      );
    }
    return (
      <Pressable
        {...actions}
        accessibilityRole="button"
        accessibilityLabel={label}
        delayLongPress={320}
        style={({ pressed }) => [
          styles.tile,
          {
            width: tileSize,
            height: tileSize,
            backgroundColor: v2.bgPanel,
            opacity: pressed ? 0.75 : 1,
          },
        ]}
      >
        <View style={styles.tilePlaceholder}>
          <SymbolIcon name={isVideo ? 'video.fill' : 'photo'} size={22} color={colors.ink3} />
          <Text
            style={[styles.placeholderName, { color: colors.ink2 }]}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {item.display_name ?? item.original_name ?? item.kind}
          </Text>
        </View>

        {isVideo && (
          <View style={styles.videoBadge}>
            <SymbolIcon name="video.fill" size={10} color="#ffffff" />
            {duration !== '' && (
              <Text style={[styles.videoBadgeText, { fontVariant: ['tabular-nums'] }]}>
                {duration}
              </Text>
            )}
          </View>
        )}
      </Pressable>
    );
  };

  const isSearching = debouncedQuery !== '';
  const showEmptyOrState =
    status === 'unconfigured' ||
    (loading && assets.length === 0) ||
    (error !== null && assets.length === 0);
  const gridData = showEmptyOrState ? [] : assets;

  const showStickySearch = status !== 'unconfigured' && (searchOpen || searchInput !== '');

  const listHeader = (
    <View style={styles.topBar}>
      {showTitle && (
        <View style={styles.padHeaderRow}>
          <Text accessibilityRole="header" style={[styles.padTitle, { color: colors.ink }]}>
            {t('mobile.headerAssets')}
          </Text>
          <View style={styles.padHeaderActions}>
            {status !== 'unconfigured' && (
              <Pressable
                onPress={() => {
                  hapticLight();
                  focusSearchBar();
                }}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={t('common.search')}
                style={({ pressed }) => [
                  styles.padAddBtn,
                  { backgroundColor: pressed ? colors.fill : colors.surface },
                ]}
              >
                <SymbolIcon name="magnifyingglass" size={16} color={colors.ink} weight="medium" />
              </Pressable>
            )}
            <Pressable
              onPress={handleOpenAddMenu}
              disabled={uploading || status === 'unconfigured'}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityState={{
                disabled: uploading || status === 'unconfigured',
                busy: uploading,
              }}
              accessibilityLabel={t('mobile.assetsAddBtn')}
              style={({ pressed }) => [
                styles.padAddBtn,
                {
                  backgroundColor: v2.actionPrimary,
                  opacity: uploading || status === 'unconfigured' ? 0.45 : pressed ? 0.75 : 1,
                },
              ]}
            >
              {uploading ? (
                <ActivityIndicator size="small" color={v2.onActionPrimary} />
              ) : (
                <SymbolIcon name="plus" size={16} color={v2.onActionPrimary} weight="semibold" />
              )}
            </Pressable>
          </View>
        </View>
      )}

      <View style={styles.filters} accessibilityRole="tablist">
        {filterOptions.map(({ value, label }) => {
          const selected = filter === value;
          return (
            <Pressable
              key={value}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => {
                if (!selected) {
                  hapticSelection();
                  setFilter(value);
                }
              }}
              hitSlop={{ top: 4, bottom: 4 }}
              style={({ pressed }) => [
                styles.filterPill,
                {
                  backgroundColor: selected
                    ? v2.actionPrimary
                    : pressed
                      ? v2.bgSelected
                      : v2.bgPanel,
                },
              ]}
            >
              <Text
                style={[styles.filterLabel, { color: selected ? v2.onActionPrimary : colors.ink }]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
        {uploading && !showTitle && !showStickySearch && (
          <ActivityIndicator accessibilityRole="progressbar" color={colors.ink2} />
        )}
      </View>

      {isSearching && !loading && (
        <Text style={[styles.searchMeta, { color: colors.ink3, fontVariant: ['tabular-nums'] }]}>
          {t('mobile.assetsCountSummary', { count: assets.length })}
          {semanticCount > 0 ? t('mobile.assetsSemanticSuffix', { count: semanticCount }) : ''}
        </Text>
      )}
    </View>
  );

  const listEmpty =
    status === 'unconfigured' ? (
      <EmptyState
        icon="photo.on.rectangle.angled"
        title={t('mobile.worksEmptyDisconnectedTitle')}
        description={t('mobile.assetsDisconnectedDesc')}
        actionLabel={t('mobile.worksGoConnect')}
        onAction={onOpenConnect}
      />
    ) : loading && assets.length === 0 ? (
      <View style={styles.center}>
        <ActivityIndicator color={colors.ink} />
      </View>
    ) : error !== null && assets.length === 0 ? (
      <EmptyState
        icon="exclamationmark.triangle.fill"
        title={t('mobile.assetsLoadFailedTitle')}
        description={error}
        actionLabel={t('common.retry')}
        onAction={refresh}
      />
    ) : isSearching ? (
      <EmptyState
        icon="magnifyingglass"
        title={t('mobile.assetsNoMatchTitle')}
        description={t('mobile.assetsNoMatchDesc', { query: debouncedQuery })}
        actionLabel={t('mobile.assetsClearSearchA11y')}
        onAction={() => {
          setSearchInput('');
        }}
      />
    ) : (
      <EmptyState
        icon="photo.on.rectangle.angled"
        title={t('mobile.assetsEmptyTitle')}
        description={t('mobile.assetsEmptyDesc')}
        actionLabel={t('mobile.assetsAddBtn')}
        onAction={handleOpenAddMenu}
      />
    );

  return (
    <View
      style={[styles.root, { backgroundColor: canvas }]}
      onLayout={(event) => {
        const nextWidth = event.nativeEvent.layout.width;
        if (nextWidth > 0 && Math.abs(nextWidth - containerWidth) > 0.5) {
          setContainerWidth(nextWidth);
        }
      }}
    >
      {showStickySearch && (
        <View style={styles.stickySearchBar}>
          <View style={[styles.searchBar, { backgroundColor: v2.bgPanel }]}>
            <SymbolIcon name="magnifyingglass" size={15} color={colors.ink3} weight="medium" />
            <TextInput
              ref={searchInputRef}
              value={searchInput}
              onChangeText={setSearchInput}
              placeholder={t('mobile.assetsSearchPlaceholder')}
              placeholderTextColor={colors.ink3}
              maxLength={200}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              clearButtonMode="never"
              style={[styles.searchInput, { color: colors.ink }]}
            />
            {((loading && isSearching) || uploading) && (
              <ActivityIndicator size="small" color={colors.ink} />
            )}
            {searchInput !== '' && (
              <Pressable
                onPress={() => {
                  hapticLight();
                  setSearchInput('');
                }}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.assetsClearSearchA11y')}
                style={[styles.searchClearBtn, { backgroundColor: colors.line }]}
              >
                <SymbolIcon name="xmark" size={10} color={colors.ink2} weight="bold" />
              </Pressable>
            )}
          </View>
          <Pressable
            onPress={handleCancelSearch}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('common.cancel')}
            style={({ pressed }) => [styles.cancelSearchBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Text style={[styles.cancelSearchText, { color: colors.ink }]}>
              {t('common.cancel')}
            </Text>
          </Pressable>
        </View>
      )}

      <FlatList
        key={`assets-cols-${numColumns}`}
        data={gridData}
        numColumns={numColumns}
        keyExtractor={(item) => item.id}
        renderItem={renderTile}
        ListHeaderComponent={listHeader}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.5}
        ListFooterComponent={footer}
        ListEmptyComponent={listEmpty}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustsScrollIndicatorInsets
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.gridContent, gridData.length === 0 && styles.gridEmpty]}
        columnWrapperStyle={styles.gridRow}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              hapticLight();
              refresh();
            }}
            tintColor={colors.ink}
          />
        }
      />

      {/* Image Lightbox Modal */}
      <ImageLightboxModal
        visible={lightboxOpen}
        items={lightboxItems}
        initialIndex={lightboxIndex}
        onClose={() => {
          imageReqSeqRef.current += 1;
          setLightboxOpen(false);
        }}
      />

      {/* Native Video Streaming Player Modal */}
      <VideoPlayerModal
        visible={videoState.visible}
        uri={videoState.uri !== null ? assetUri(videoState.uri, activeServerUrl) : null}
        title={videoState.asset?.display_name ?? videoState.asset?.original_name ?? undefined}
        duration={videoState.asset?.duration}
        loading={videoState.loading}
        error={videoState.error}
        onClose={() => {
          videoReqSeqRef.current += 1;
          setVideoState(INITIAL_VIDEO_STATE);
        }}
      />

      {/* Asset Inspector Sheet */}
      <AssetDetailSheet
        visible={inspectedAsset !== null}
        asset={inspectedAsset}
        thumbnailUri={
          inspectedAsset !== null && thumbUrls[inspectedAsset.id] !== undefined
            ? assetUri(thumbUrls[inspectedAsset.id] ?? '', activeServerUrl)
            : undefined
        }
        onClose={() => {
          setInspectedAsset(null);
        }}
        onPreview={(asset) => {
          setInspectedAsset(null);
          handleOpenAsset(asset);
        }}
        onTrashed={removeTrashed}
      />

      {/* URL Import Modal */}
      <ImportUrlModal
        visible={importUrlOpen}
        onClose={() => {
          setImportUrlOpen(false);
        }}
        onImported={refresh}
      />

      {/* Non-iOS Fallback Action Sheet Modal */}
      <Modal
        visible={fallbackSheetOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setFallbackSheetOpen(false);
        }}
      >
        <Pressable
          style={[styles.sheetBackdrop, { backgroundColor: colors.scrim }]}
          onPress={() => {
            setFallbackSheetOpen(false);
          }}
        >
          <View
            style={[
              styles.sheetCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.line,
                borderWidth: theme.hairline,
              },
            ]}
          >
            <Text style={[styles.sheetTitle, { color: colors.ink3 }]}>
              {t('mobile.assetsSheetTitle')}
            </Text>
            <Pressable
              onPress={() => {
                setFallbackSheetOpen(false);
                void handlePickFromLibrary();
              }}
              style={[
                styles.sheetOption,
                { borderTopColor: colors.line, borderTopWidth: theme.hairline },
              ]}
            >
              <Text style={[styles.sheetOptionText, { color: colors.ink }]}>
                {t('mobile.assetsPickPhotos')}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setFallbackSheetOpen(false);
                void handleCaptureCamera();
              }}
              style={[
                styles.sheetOption,
                { borderTopColor: colors.line, borderTopWidth: theme.hairline },
              ]}
            >
              <Text style={[styles.sheetOptionText, { color: colors.ink }]}>
                {t('mobile.assetsTakeCamera')}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setFallbackSheetOpen(false);
                setImportUrlOpen(true);
              }}
              style={[
                styles.sheetOption,
                { borderTopColor: colors.line, borderTopWidth: theme.hairline },
              ]}
            >
              <Text style={[styles.sheetOptionText, { color: colors.ink }]}>
                {t('mobile.assetsImportUrl')}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setFallbackSheetOpen(false);
              }}
              style={[
                styles.sheetOption,
                { borderTopColor: colors.line, borderTopWidth: theme.hairline },
              ]}
            >
              <Text style={[styles.sheetOptionText, { color: colors.ink3, fontWeight: '600' }]}>
                {t('common.cancel')}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topBar: {
    paddingTop: 8,
    paddingBottom: 8,
    gap: 12,
  },
  filters: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    flexWrap: 'wrap',
    gap: 8,
  },
  filterPill: {
    minHeight: 36,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 9999,
    borderCurve: 'continuous',
  },
  filterLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  padHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  padHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  padTitle: {
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  padAddBtn: {
    width: 36,
    height: 36,
    borderRadius: 9999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stickySearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: GRID_PADDING_X,
    paddingVertical: 8,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: 22,
    borderCurve: 'continuous',
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    paddingVertical: 8,
  },
  searchClearBtn: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelSearchBtn: {
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  cancelSearchText: {
    fontSize: 15.5,
    fontWeight: '500',
  },
  searchMeta: {
    fontSize: 12,
    fontWeight: '500',
    paddingHorizontal: 2,
  },
  center: {
    flex: 1,
    minHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridContent: {
    paddingHorizontal: GRID_PADDING_X,
    paddingBottom: 24,
    gap: GRID_GAP,
  },
  gridEmpty: {
    flexGrow: 1,
  },
  gridRow: {
    gap: GRID_GAP,
    justifyContent: 'flex-start',
  },
  tile: {
    borderRadius: 10,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  tilePlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    gap: 6,
  },
  placeholderName: {
    fontSize: 12,
    textAlign: 'center',
  },
  videoBadge: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 8,
    borderCurve: 'continuous',
  },
  videoBadgeText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '600',
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: 16,
    paddingBottom: 32,
  },
  sheetCard: {
    borderRadius: 24,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  sheetTitle: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  sheetOption: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  sheetOptionText: {
    fontSize: 16,
    fontWeight: '500',
  },
});
