import type { AssetKind, AssetRecord } from '@qiu-creator/contracts';
import { Image } from 'expo-image';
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
import { AssetDetailSheet } from '../components/AssetDetailSheet';
import { EmptyState } from '../components/EmptyState';
import { ImageLightboxModal, type LightboxItem } from '../components/ImageLightboxModal';
import { ImportUrlModal } from '../components/ImportUrlModal';
import { SegmentedControl } from '../components/SegmentedControl';
import { SymbolIcon } from '../components/SymbolIcon';
import { VideoPlayerModal } from '../components/VideoPlayerModal';
import { formatApiError } from '../lib/client';
import { rewriteMediaOrigin } from '../lib/endpointRouter';
import { formatDuration } from '../lib/format';
import { hapticError, hapticLight, hapticMedium, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type AssetFilter = 'all' | 'image' | 'video';

const FILTER_OPTIONS: readonly { value: AssetFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'image', label: '圖片' },
  { value: 'video', label: '視頻' },
];

const SEARCH_DEBOUNCE_MS = 280;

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
}

export function AssetsScreen({
  onOpenConnect,
  showTitle = false,
}: AssetsScreenProps): React.JSX.Element {
  const { width } = useWindowDimensions();
  const isPad = width >= 768;
  const numColumns = isPad ? 5 : 3;

  const { client, status, changeEpoch, activeServerUrl } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;

  const [filter, setFilter] = useState<AssetFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [semanticCount, setSemanticCount] = useState(0);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [streamUrls, setStreamUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Modals & sheets
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const [videoState, setVideoState] = useState<VideoModalState>(INITIAL_VIDEO_STATE);
  const [inspectedAsset, setInspectedAsset] = useState<AssetRecord | null>(null);
  const [importUrlOpen, setImportUrlOpen] = useState(false);
  const [fallbackSheetOpen, setFallbackSheetOpen] = useState(false);

  const requestSeqRef = useRef(0);
  const videoReqSeqRef = useRef(0);

  // Debounce search input
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === '') {
      setDebouncedQuery('');
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [searchInput]);

  const loadAssets = useCallback(
    async (isRefresh = false) => {
      if (status === 'unconfigured') {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      const seq = ++requestSeqRef.current;
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const kind: AssetKind | undefined = filter === 'all' ? undefined : filter;
        const q = debouncedQuery === '' ? undefined : debouncedQuery;
        const res = await client.assets.list({ kind, q, limit: 120 });
        if (seq !== requestSeqRef.current) return;

        // Merge keyword matches with Mac semantic search hits (deduplicated)
        const seen = new Set<string>();
        const merged: AssetRecord[] = [];
        for (const item of res.items) {
          seen.add(item.id);
          merged.push(item);
        }
        let addedSemantic = 0;
        for (const hit of res.semantic?.items ?? []) {
          if (!seen.has(hit.asset.id)) {
            seen.add(hit.asset.id);
            merged.push(hit.asset);
            addedSemantic += 1;
          }
        }

        setAssets(merged);
        setSemanticCount(addedSemantic);
        setError(null);

        const imageIds = merged
          .filter((a) => a.kind === 'image')
          .map((a) => a.id)
          .slice(0, 200);
        if (imageIds.length > 0) {
          try {
            const signed = await client.media.signedAssetUrls({
              asset_ids: imageIds,
              variant: 'thumbnail',
            });
            if (seq !== requestSeqRef.current) return;
            const map: Record<string, string> = {};
            for (const item of signed.items) {
              map[item.asset_id] = client.media.absoluteUrl(item.url);
            }
            setThumbUrls(map);
          } catch {
            // Non-fatal: grid falls back to crisp placeholder tile
          }
        } else {
          setThumbUrls({});
        }
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setError(formatApiError(err));
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [client, debouncedQuery, filter, status],
  );

  useEffect(() => {
    void loadAssets(false);
  }, [loadAssets, changeEpoch]);

  const visibleImages = useMemo(() => assets.filter((item) => item.kind === 'image'), [assets]);

  const lightboxItems = useMemo<LightboxItem[]>(() => {
    const items: LightboxItem[] = [];
    for (const img of visibleImages) {
      const rawUri = streamUrls[img.id] ?? thumbUrls[img.id];
      if (rawUri !== undefined) {
        items.push({
          uri: rewriteMediaOrigin(rawUri, activeServerUrl),
          caption: img.display_name ?? img.original_name ?? undefined,
        });
      }
    }
    return items;
  }, [visibleImages, streamUrls, thumbUrls, activeServerUrl]);

  const openImageLightbox = useCallback(
    async (asset: AssetRecord) => {
      const targetIndex = visibleImages.findIndex((a) => a.id === asset.id);
      if (targetIndex < 0) return;

      // Upgrade visible images to signed full-resolution stream URLs
      const missingIds = visibleImages
        .map((a) => a.id)
        .filter((id) => streamUrls[id] === undefined)
        .slice(0, 200);

      if (thumbUrls[asset.id] !== undefined || streamUrls[asset.id] !== undefined) {
        setLightboxIndex(targetIndex);
        setLightboxOpen(true);
      }

      if (missingIds.length > 0) {
        try {
          const signed = await client.media.signedAssetUrls({
            asset_ids: missingIds,
            variant: 'stream',
          });
          setStreamUrls((prev) => {
            const next = { ...prev };
            for (const item of signed.items) {
              next[item.asset_id] = client.media.absoluteUrl(item.url);
            }
            return next;
          });
          setLightboxIndex(targetIndex);
          setLightboxOpen(true);
        } catch (err) {
          if (thumbUrls[asset.id] === undefined) {
            hapticError();
            Alert.alert('無法載入圖片', formatApiError(err));
          }
        }
      }
    },
    [client, streamUrls, thumbUrls, visibleImages],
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
            error: 'Mac 服務未回傳串流網址，請稍後再試。',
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
          uploaded.deduplicated ? '素材已存在' : '上傳成功',
          uploaded.deduplicated
            ? 'Mac 素材庫已有相同檔案，已自動去重。'
            : `已上傳「${uploaded.asset.original_name ?? filename}」至 Mac 素材庫。`,
        );
        void loadAssets(true);
      } catch (err) {
        hapticError();
        Alert.alert('上傳失敗', formatApiError(err));
      } finally {
        setUploading(false);
      }
    },
    [client, loadAssets],
  );

  const handlePickFromLibrary = useCallback(async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('需要相簿權限', '請在系統設定中允許「秋哥創作台」存取照片。');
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
      Alert.alert('需要相機權限', '請在系統設定中允許「秋哥創作台」使用相機拍攝素材。');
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
          title: '新增素材至 Mac 素材庫',
          options: ['取消', '從相簿選擇照片／影片', '用相機拍攝', '貼上網址匯入'],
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

  const renderTile = ({ item }: { item: AssetRecord }) => {
    const rawUri = thumbUrls[item.id];
    const uri = rawUri !== undefined ? rewriteMediaOrigin(rawUri, activeServerUrl) : undefined;
    const isVideo = item.kind === 'video';
    const duration = formatDuration(item.duration);

    return (
      <Pressable
        onPress={() => {
          handleOpenAsset(item);
        }}
        onLongPress={() => {
          hapticMedium();
          setInspectedAsset(item);
        }}
        delayLongPress={320}
        style={({ pressed }) => [
          styles.tile,
          {
            backgroundColor: colors.sunken,
            borderColor: colors.line,
            borderWidth: theme.hairline,
            opacity: pressed ? 0.78 : 1,
          },
        ]}
      >
        {uri !== undefined ? (
          <Image source={{ uri }} style={styles.tileImg} contentFit="cover" transition={150} />
        ) : (
          <View style={styles.tilePlaceholder}>
            <SymbolIcon
              name={isVideo ? 'video.fill' : 'photo.on.rectangle.angled'}
              size={24}
              color={colors.ink3}
            />
            <Text style={[styles.placeholderName, { color: colors.ink3 }]} numberOfLines={1}>
              {item.display_name ?? item.original_name ?? item.kind}
            </Text>
          </View>
        )}

        {/* Info button for quick access to AssetDetailSheet */}
        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            hapticLight();
            setInspectedAsset(item);
          }}
          hitSlop={6}
          accessibilityLabel="檢視素材詳情"
          style={({ pressed }) => [styles.infoBtn, { opacity: pressed ? 0.65 : 0.9 }]}
        >
          <SymbolIcon name="ellipsis" size={11} color="#ffffff" weight="bold" />
        </Pressable>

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

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <View style={styles.topBar}>
        {showTitle && <Text style={[styles.padTitle, { color: colors.ink }]}>素材庫</Text>}

        {/* Apple HIG Search Bar */}
        {status !== 'unconfigured' && (
          <View
            style={[
              styles.searchBar,
              {
                backgroundColor: colors.sunken,
                borderColor: colors.line,
                borderWidth: theme.hairline,
              },
            ]}
          >
            <SymbolIcon name="magnifyingglass" size={15} color={colors.ink3} weight="medium" />
            <TextInput
              value={searchInput}
              onChangeText={setSearchInput}
              placeholder="搜尋檔名、標籤、圖中文字或畫面內容…"
              placeholderTextColor={colors.ink3}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              clearButtonMode="never"
              style={[styles.searchInput, { color: colors.ink }]}
            />
            {loading && isSearching && <ActivityIndicator size="small" color={colors.ink3} />}
            {searchInput !== '' && (
              <Pressable
                onPress={() => {
                  hapticLight();
                  setSearchInput('');
                  setDebouncedQuery('');
                }}
                hitSlop={8}
                accessibilityLabel="清除搜尋"
                style={[styles.searchClearBtn, { backgroundColor: colors.line }]}
              >
                <SymbolIcon name="xmark" size={10} color={colors.ink2} weight="bold" />
              </Pressable>
            )}
          </View>
        )}

        <View style={styles.controlsRow}>
          <View style={styles.segmentWrap}>
            <SegmentedControl options={FILTER_OPTIONS} value={filter} onChange={setFilter} />
          </View>
          <Pressable
            onPress={handleOpenAddMenu}
            disabled={uploading || status === 'unconfigured'}
            accessibilityLabel="新增素材"
            style={({ pressed }) => [
              styles.uploadBtn,
              {
                backgroundColor: colors.accent,
                opacity: uploading || status === 'unconfigured' ? 0.45 : pressed ? 0.8 : 1,
              },
            ]}
          >
            {uploading ? (
              <ActivityIndicator size="small" color={colors.onAccent} />
            ) : (
              <>
                <SymbolIcon name="plus" size={15} color={colors.onAccent} weight="semibold" />
                <Text style={[styles.uploadText, { color: colors.onAccent }]}>新增素材</Text>
              </>
            )}
          </Pressable>
        </View>

        {isSearching && !loading && (
          <Text style={[styles.searchMeta, { color: colors.ink3 }]}>
            找到 {assets.length} 個素材
            {semanticCount > 0 ? `（含 ${semanticCount} 筆語意相近）` : ''}
          </Text>
        )}
      </View>

      {status === 'unconfigured' ? (
        <EmptyState
          icon="photo.on.rectangle.angled"
          title="尚未連線至 Mac 創作台"
          description="連線後即可瀏覽 Mac 素材庫，並從相簿、相機或網址匯入照片與影片。"
          actionLabel="前往連線設定"
          onAction={onOpenConnect}
        />
      ) : loading && assets.length === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : error !== null && assets.length === 0 ? (
        <EmptyState
          icon="exclamationmark.triangle.fill"
          title="無法載入素材庫"
          description={error}
          actionLabel="重試"
          onAction={() => void loadAssets(true)}
        />
      ) : (
        <FlatList
          key={`assets-cols-${numColumns}`}
          data={assets}
          numColumns={numColumns}
          keyExtractor={(item) => item.id}
          renderItem={renderTile}
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.gridContent}
          columnWrapperStyle={styles.gridRow}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                hapticLight();
                void loadAssets(true);
              }}
              tintColor={colors.accent}
            />
          }
          ListEmptyComponent={
            isSearching ? (
              <EmptyState
                icon="magnifyingglass"
                title="找不到符合的素材"
                description={`沒有與「${debouncedQuery}」相符的結果，試試其他關鍵字或切換類型篩選。`}
                actionLabel="清除搜尋"
                onAction={() => {
                  setSearchInput('');
                  setDebouncedQuery('');
                }}
              />
            ) : (
              <EmptyState
                icon="photo.on.rectangle.angled"
                title="素材庫目前是空的"
                description="點右上角「新增素材」，從相簿選取、相機拍攝或貼上網址匯入至 Mac。"
                actionLabel="新增素材"
                onAction={handleOpenAddMenu}
              />
            )
          }
        />
      )}

      {/* Image Lightbox Modal */}
      <ImageLightboxModal
        visible={lightboxOpen}
        items={lightboxItems}
        initialIndex={lightboxIndex}
        onClose={() => {
          setLightboxOpen(false);
        }}
      />

      {/* Native Video Streaming Player Modal */}
      <VideoPlayerModal
        visible={videoState.visible}
        uri={videoState.uri !== null ? rewriteMediaOrigin(videoState.uri, activeServerUrl) : null}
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
            ? rewriteMediaOrigin(thumbUrls[inspectedAsset.id] ?? '', activeServerUrl)
            : undefined
        }
        onClose={() => {
          setInspectedAsset(null);
        }}
        onPreview={(asset) => {
          setInspectedAsset(null);
          handleOpenAsset(asset);
        }}
        onTrashed={(assetId) => {
          setAssets((prev) => prev.filter((item) => item.id !== assetId));
          void loadAssets(true);
        }}
      />

      {/* URL Import Modal */}
      <ImportUrlModal
        visible={importUrlOpen}
        onClose={() => {
          setImportUrlOpen(false);
        }}
        onImported={() => {
          void loadAssets(true);
        }}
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
            <Text style={[styles.sheetTitle, { color: colors.ink3 }]}>新增素材至 Mac 素材庫</Text>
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
                從相簿選擇照片／影片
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
              <Text style={[styles.sheetOptionText, { color: colors.ink }]}>用相機拍攝</Text>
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
              <Text style={[styles.sheetOptionText, { color: colors.ink }]}>貼上網址匯入</Text>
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
                取消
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
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 10,
  },
  padTitle: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 11,
    minHeight: 38,
    borderRadius: 11,
  },
  searchInput: {
    flex: 1,
    fontSize: 14.5,
    paddingVertical: 7,
  },
  searchClearBtn: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchMeta: {
    fontSize: 12,
    fontWeight: '500',
    paddingHorizontal: 2,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  segmentWrap: {
    flex: 1,
  },
  uploadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: 999,
  },
  uploadText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridContent: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    gap: 8,
  },
  gridRow: {
    gap: 8,
  },
  tile: {
    flex: 1,
    aspectRatio: 1,
    borderRadius: 10,
    overflow: 'hidden',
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
    gap: 6,
  },
  placeholderName: {
    fontSize: 11,
    textAlign: 'center',
  },
  infoBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.48)',
    alignItems: 'center',
    justifyContent: 'center',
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
    borderRadius: 6,
  },
  videoBadgeText: {
    color: '#ffffff',
    fontSize: 10.5,
    fontWeight: '600',
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: 16,
    paddingBottom: 32,
  },
  sheetCard: {
    borderRadius: 16,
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
