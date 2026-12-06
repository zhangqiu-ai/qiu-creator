import type { AssetKind, AssetRecord } from '@qiu-creator/contracts';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { EmptyState } from '../components/EmptyState';
import { SegmentedControl } from '../components/SegmentedControl';
import { SymbolIcon } from '../components/SymbolIcon';
import { formatApiError } from '../lib/client';
import { formatBytes, formatDuration } from '../lib/format';
import { hapticError, hapticLight, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type AssetFilter = 'all' | 'image' | 'video';

const FILTER_OPTIONS: readonly { value: AssetFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'image', label: '圖片' },
  { value: 'video', label: '視頻' },
];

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

  const { client, status, changeEpoch } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;

  const [filter, setFilter] = useState<AssetFilter>('all');
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAssets = useCallback(
    async (isRefresh = false) => {
      if (status === 'unconfigured') {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const kind: AssetKind | undefined = filter === 'all' ? undefined : filter;
        const res = await client.assets.list({ kind, limit: 120 });
        setAssets(res.items);
        setError(null);

        const imageIds = res.items
          .filter((a) => a.kind === 'image')
          .map((a) => a.id)
          .slice(0, 200);
        if (imageIds.length > 0) {
          try {
            const signed = await client.media.signedAssetUrls({
              asset_ids: imageIds,
              variant: 'thumbnail',
            });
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
        setError(formatApiError(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client, filter, status],
  );

  useEffect(() => {
    void loadAssets(false);
  }, [loadAssets, changeEpoch]);

  const handleUploadPhoto = async () => {
    hapticLight();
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
  };

  const renderTile = ({ item }: { item: AssetRecord }) => {
    const uri = thumbUrls[item.id];
    const isVideo = item.kind === 'video';
    const duration = formatDuration(item.duration);

    return (
      <Pressable
        onPress={() => {
          hapticLight();
          Alert.alert(
            item.display_name ?? item.original_name ?? '素材資訊',
            [
              `類型：${item.mime_type}`,
              `大小：${formatBytes(item.bytes)}`,
              item.width !== null && item.height !== null
                ? `尺寸：${item.width} × ${item.height}`
                : null,
              duration !== '' ? `時長：${duration}` : null,
            ]
              .filter((line): line is string => line !== null)
              .join('\n'),
          );
        }}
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

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <View style={styles.topBar}>
        {showTitle && <Text style={[styles.padTitle, { color: colors.ink }]}>素材庫</Text>}
        <View style={styles.controlsRow}>
          <View style={styles.segmentWrap}>
            <SegmentedControl options={FILTER_OPTIONS} value={filter} onChange={setFilter} />
          </View>
          <Pressable
            onPress={() => void handleUploadPhoto()}
            disabled={uploading || status === 'unconfigured'}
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
                <Text style={[styles.uploadText, { color: colors.onAccent }]}>上傳照片</Text>
              </>
            )}
          </Pressable>
        </View>
      </View>

      {status === 'unconfigured' ? (
        <EmptyState
          icon="photo.on.rectangle.angled"
          title="尚未連線至 Mac 創作台"
          description="連線後即可瀏覽 Mac 素材庫，並直接從手機相簿上傳照片或影片。"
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
            <EmptyState
              icon="photo.on.rectangle.angled"
              title="素材庫目前是空的"
              description="點右上角「上傳照片」，從相簿將照片或影片存入 Mac。"
              actionLabel="上傳照片"
              onAction={() => void handleUploadPhoto()}
            />
          }
        />
      )}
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
});
