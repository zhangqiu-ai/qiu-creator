import type { AssetRecord } from '@qiu-creator/contracts';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatApiError } from '../lib/client';
import { hapticError, hapticLight, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface InsertAssetModalProps {
  visible: boolean;
  onClose: () => void;
  onSelectAsset: (asset: AssetRecord) => Promise<void>;
}

export function InsertAssetModal({
  visible,
  onClose,
  onSelectAsset,
}: InsertAssetModalProps): React.JSX.Element {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const numColumns = width >= 768 ? 5 : 3;

  const { client } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;

  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await client.assets.list({ kind: 'image', limit: 60 });
      setAssets(res.items);
      const ids = res.items.map((a) => a.id).slice(0, 200);
      if (ids.length > 0) {
        const signed = await client.media
          .signedAssetUrls({ asset_ids: ids, variant: 'thumbnail' })
          .catch(() => null);
        const map: Record<string, string> = {};
        for (const item of signed?.items ?? []) {
          map[item.asset_id] = client.media.absoluteUrl(item.url);
        }
        setThumbUrls(map);
      } else {
        setThumbUrls({});
      }
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    if (visible) {
      void loadLibrary();
    }
  }, [visible, loadLibrary]);

  const handlePickFromPhotos = async () => {
    if (busy) return;
    hapticLight();
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('需要相簿權限', '請在系統設定中允許「秋哥創作台」存取照片。');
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
      const filename = item.fileName ?? `ios-insert-${Date.now().toString(36)}.jpg`;
      const uploaded = await client.assets.upload({ data, filename });
      await onSelectAsset(uploaded.asset);
      hapticSuccess();
      onClose();
    } catch (err) {
      hapticError();
      Alert.alert('插入失敗', formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTapLibraryAsset = async (asset: AssetRecord) => {
    if (busy) return;
    hapticLight();
    setBusy(true);
    try {
      await onSelectAsset(asset);
      hapticSuccess();
      onClose();
    } catch (err) {
      hapticError();
      Alert.alert('插入失敗', formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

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
          <Text style={[styles.headerTitle, { color: colors.ink }]}>插入素材</Text>
          <Pressable
            onPress={() => {
              hapticLight();
              onClose();
            }}
            disabled={busy}
            accessibilityLabel="關閉"
            style={({ pressed }) => [
              styles.closeBtn,
              { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <SymbolIcon name="xmark" size={14} color={colors.ink2} weight="semibold" />
          </Pressable>
        </View>

        {/* Upload from Phone Photo Album */}
        <View style={styles.uploadRow}>
          <Pressable
            onPress={() => void handlePickFromPhotos()}
            disabled={busy}
            style={({ pressed }) => [
              styles.uploadBtn,
              {
                backgroundColor: colors.accent,
                opacity: busy ? 0.6 : pressed ? 0.85 : 1,
              },
            ]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.onAccent} />
            ) : (
              <>
                <SymbolIcon
                  name="square.and.arrow.up"
                  size={15}
                  color={colors.onAccent}
                  weight="semibold"
                />
                <Text style={[styles.uploadBtnText, { color: colors.onAccent }]}>
                  從手機相簿上傳並插入
                </Text>
              </>
            )}
          </Pressable>
        </View>

        <Text style={[styles.sectionTitle, { color: colors.ink2 }]}>從 Mac 素材庫選擇</Text>

        {loading && assets.length === 0 ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : error !== null && assets.length === 0 ? (
          <View style={styles.center}>
            <Text style={[styles.emptyText, { color: colors.ink3 }]}>{error}</Text>
          </View>
        ) : (
          <FlatList
            key={`insert-cols-${numColumns}`}
            data={assets}
            numColumns={numColumns}
            keyExtractor={(item) => item.id}
            contentContainerStyle={[
              styles.gridContent,
              { paddingBottom: Math.max(24, insets.bottom + 12) },
            ]}
            columnWrapperStyle={styles.gridRow}
            renderItem={({ item }) => {
              const uri = thumbUrls[item.id];
              return (
                <Pressable
                  onPress={() => void handleTapLibraryAsset(item)}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.tile,
                    {
                      backgroundColor: colors.sunken,
                      borderColor: colors.line,
                      borderWidth: theme.hairline,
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
                      <SymbolIcon name="photo.on.rectangle.angled" size={22} color={colors.ink3} />
                      <Text style={[styles.tileLabel, { color: colors.ink3 }]} numberOfLines={1}>
                        {item.display_name ?? item.original_name ?? '圖片'}
                      </Text>
                    </View>
                  )}
                </Pressable>
              );
            }}
            ListEmptyComponent={
              <View style={styles.center}>
                <Text style={[styles.emptyText, { color: colors.ink3 }]}>
                  Mac 素材庫尚無圖片，可先從手機相簿上傳。
                </Text>
              </View>
            }
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadRow: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
  },
  uploadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 46,
    borderRadius: 12,
  },
  uploadBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '600',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
  },
  gridContent: {
    paddingHorizontal: 16,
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
    gap: 4,
  },
  tileLabel: {
    fontSize: 10.5,
    textAlign: 'center',
  },
});
