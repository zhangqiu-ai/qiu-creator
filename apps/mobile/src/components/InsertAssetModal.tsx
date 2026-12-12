import type { AssetRecord } from '@qiu-creator/contracts';
import * as ImagePicker from 'expo-image-picker';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale, t } from '../i18n';
import { pickCopy } from '../lib/assetLibrary';
import { selectImage } from '../lib/assetSelection';
import { formatApiError } from '../lib/client';
import { hapticError, hapticLight, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { AssetPicture, useAssetGrid } from './AssetGrid';
import { LiquidGlassGroup, LiquidGlassView } from './LiquidGlassView';
import { SegmentedControl } from './SegmentedControl';
import { SymbolIcon } from './SymbolIcon';

export interface InsertAssetModalProps {
  visible: boolean;
  onClose: () => void;
  onSelectAsset: (asset: AssetRecord) => Promise<void>;
  workTitle?: string;
  workId?: string;
  appendToEnd?: boolean;
  onReload?: () => Promise<void>;
}

export function InsertAssetModal(props: InsertAssetModalProps): React.JSX.Element {
  return props.visible ? <InsertSheet key={props.workId} {...props} /> : <></>;
}

function InsertSheet({
  onClose,
  onSelectAsset,
  workTitle,
  workId,
  appendToEnd,
  onReload,
}: InsertAssetModalProps) {
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const { client, status, reprobeEndpoints } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;
  const [width, setWidth] = useState(0);
  const columns = width >= 768 ? 5 : 3;
  const size = Math.max(0, Math.floor((width - 32 - (columns - 1) * 8) / columns));
  const [scope, setScope] = useState<'all' | 'work'>('all');
  const [query, setQuery] = useState('');
  const grid = useAssetGrid({
    kind: 'image',
    query,
    workId: scope === 'work' ? workId : undefined,
    limit: 60,
  });
  const [selection, setSelection] = useState<ReturnType<typeof selectImage> | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offline = status === 'offline' || status === 'unconfigured';

  const cancel = () => {
    if (busy) return;
    hapticLight();
    selection?.cancel();
    onClose();
  };

  const pickFromPhotos = async () => {
    if (busy) return;
    hapticLight();
    Keyboard.dismiss();
    setBusy(true);
    try {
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
      const item = picked.assets?.[0];
      if (picked.canceled || !item) return;
      setSelection(
        selectImage({
          uri: item.uri,
          filename: item.fileName ?? `ios-insert-${Date.now().toString(36)}.jpg`,
        }),
      );
    } catch (err) {
      hapticError();
      Alert.alert(t('mobile.assetsLoadImageFailed'), formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (busy || !selection) return;
    setBusy(true);
    setError(null);
    try {
      if (offline) {
        await reprobeEndpoints();
        return;
      }
      if (selection.conflict) {
        if (onReload) await selection.reload(onReload);
        return;
      }
      if (!ready) return;
      const inserted = await selection.confirm(async (uri, filename) => {
        const response = await fetch(uri);
        const data = new Uint8Array(await response.arrayBuffer());
        return (await client.assets.upload({ data, filename })).asset;
      }, onSelectAsset);
      if (inserted) {
        hapticSuccess();
        onClose();
      }
    } catch (err) {
      hapticError();
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const label = (a: AssetRecord) =>
    a.display_name ?? a.original_name ?? t('mobile.defaultImageLabel');
  const source = selection?.source;
  const name = source && ('asset' in source ? label(source.asset) : source.filename);
  const action = offline
    ? t('common.retry')
    : selection?.conflict
      ? t('mobile.conflictReloadLatest')
      : selection?.uploaded
        ? pickCopy(locale, { zhHant: '確認插入', zhHans: '确认插入', en: 'Insert' })
        : pickCopy(locale, { zhHant: '上傳並插入', zhHans: '上传并插入', en: 'Upload & Insert' });
  const disabled = busy || (!offline && (selection?.conflict ? !onReload : !ready));
  const placeholder =
    scope === 'work'
      ? pickCopy(locale, {
          zhHant: '搜尋本篇圖片名稱、標籤或備註',
          zhHans: '搜索本篇图片名称、标签或备注',
          en: 'Search names, tags or notes',
        })
      : t('mobile.assetsSearchPlaceholder');
  const empty = grid.debouncedQuery
    ? t('mobile.assetsNoMatchTitle')
    : scope === 'work'
      ? pickCopy(locale, {
          zhHant: '本篇尚無圖片',
          zhHans: '本篇尚无图片',
          en: 'No images in this work',
        })
      : t('mobile.insertAssetEmptyLibrary');

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={cancel}>
      <View
        style={[
          styles.root,
          { backgroundColor: colors.bg, paddingBottom: Math.max(12, insets.bottom) },
        ]}
        onLayout={(event) => {
          setWidth(event.nativeEvent.layout.width);
        }}
      >
        <View style={[styles.handle, { backgroundColor: colors.line }]} />
        <View style={styles.header}>
          <View style={styles.flex}>
            <Text style={[styles.title, { color: colors.ink }]}>
              {t('mobile.insertAssetTitle')}
            </Text>
            {workTitle ? (
              <Text style={[styles.caption, { color: colors.ink2 }]} numberOfLines={1}>
                {workTitle}
              </Text>
            ) : null}
          </View>
          <LiquidGlassView radius={9999} elevated={false}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              onPress={cancel}
              disabled={busy}
              hitSlop={8}
              style={styles.close}
            >
              <SymbolIcon name="xmark" size={14} color={colors.ink2} weight="semibold" />
            </Pressable>
          </LiquidGlassView>
        </View>

        <View style={[styles.flex, selection && styles.hidden]}>
          <View style={styles.tools}>
            <Pressable
              accessibilityRole="button"
              onPress={() => void pickFromPhotos()}
              disabled={busy}
              style={[styles.photos, { backgroundColor: colors.surface }]}
            >
              <SymbolIcon name="photo.on.rectangle.angled" size={18} color={colors.accent} />
              <Text style={[styles.buttonText, { color: colors.accent }]}>
                {pickCopy(locale, {
                  zhHant: '從相簿選擇',
                  zhHans: '从相册选择',
                  en: 'Choose from Photos',
                })}
              </Text>
            </Pressable>
            <View style={[styles.search, { backgroundColor: colors.fill }]}>
              <SymbolIcon name="magnifyingglass" size={15} color={colors.ink3} />
              <TextInput
                style={[styles.flex, { color: colors.ink, minHeight: 44 }]}
                accessibilityLabel={placeholder}
                value={query}
                onChangeText={setQuery}
                placeholder={placeholder}
                placeholderTextColor={colors.ink3}
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
                maxLength={200}
                clearButtonMode="while-editing"
              />
            </View>
            {workId && (
              <SegmentedControl<'all' | 'work'>
                value={scope}
                onChange={setScope}
                options={[
                  { value: 'all', label: t('mobile.assetKindAll') },
                  {
                    value: 'work',
                    label: pickCopy(locale, { zhHant: '本篇', zhHans: '本篇', en: 'This work' }),
                  },
                ]}
              />
            )}
          </View>
          <FlatList
            key={`${columns}:${scope}:${grid.debouncedQuery}`}
            data={grid.assets}
            numColumns={columns}
            keyExtractor={(a) => a.id}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            automaticallyAdjustKeyboardInsets
            onEndReached={selection ? undefined : grid.onEndReached}
            onEndReachedThreshold={0.5}
            refreshing={grid.refreshing}
            onRefresh={grid.refresh}
            ListFooterComponent={grid.footer}
            columnWrapperStyle={styles.row}
            contentContainerStyle={styles.grid}
            renderItem={({ item }) => (
              <AssetPicture
                size={size}
                assetId={item.id}
                label={label(item)}
                url={grid.thumbUrls[item.id]}
                disabled={busy}
                onPress={() => {
                  Keyboard.dismiss();
                  hapticLight();
                  setSelection(selectImage({ asset: item }));
                }}
              />
            )}
            ListEmptyComponent={
              <View style={styles.center}>
                {grid.loading || grid.refreshing ? (
                  <ActivityIndicator color={colors.accent} />
                ) : (
                  <>
                    <Text style={[styles.message, { color: colors.ink2 }]}>
                      {grid.error ?? empty}
                    </Text>
                    {grid.error && (
                      <Pressable
                        accessibilityRole="button"
                        onPress={grid.refresh}
                        style={styles.button}
                      >
                        <Text style={{ color: colors.accent }}>{t('common.retry')}</Text>
                      </Pressable>
                    )}
                  </>
                )}
              </View>
            }
          />
        </View>

        {selection && source && (
          <View style={styles.preview}>
            <AssetPicture
              preview
              label={name ?? t('mobile.defaultImageLabel')}
              onReady={setReady}
              assetId={'asset' in source ? source.asset.id : undefined}
              url={'uri' in source ? source.uri : undefined}
            />
            <Text numberOfLines={2} style={[styles.message, { color: colors.ink }]}>
              {name}
            </Text>
            {appendToEnd && (
              <Text style={[styles.message, { color: colors.ink2 }]}>
                {pickCopy(locale, {
                  zhHant: '插入正文末尾',
                  zhHans: '插入正文末尾',
                  en: 'Insert at the end of the draft',
                })}
              </Text>
            )}
            {selection.conflict && onReload && (
              <Text accessibilityRole="alert" style={[styles.message, { color: colors.ink }]}>
                {pickCopy(locale, {
                  zhHant: '已保留選取，重新載入後請再次確認插入。',
                  zhHans: '已保留选择，重新加载后请再次确认插入。',
                  en: 'Selection kept. Reload, then confirm insertion again.',
                })}
              </Text>
            )}
            {(offline || error) && (
              <Text accessibilityRole="alert" style={[styles.message, { color: colors.ink2 }]}>
                {offline ? t('mobile.connStatusOffline') : error}
              </Text>
            )}
            <LiquidGlassGroup spacing={10}>
              <LiquidGlassView radius={14} elevated={false} style={styles.flex}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={styles.button}
                  onPress={() => {
                    selection.cancel();
                    setSelection(null);
                    setReady(false);
                    setError(null);
                  }}
                >
                  <Text style={[styles.buttonText, { color: colors.ink }]}>
                    {t('common.cancel')}
                  </Text>
                </Pressable>
              </LiquidGlassView>
              <LiquidGlassView radius={14} elevated={false} style={styles.flex}>
                <Pressable
                  accessibilityRole="button"
                  disabled={disabled}
                  accessibilityLabel={action}
                  style={[
                    styles.button,
                    { backgroundColor: colors.accent, opacity: disabled ? 0.55 : 1 },
                  ]}
                  onPress={() => void confirm()}
                >
                  {busy ? (
                    <ActivityIndicator color={colors.onAccent} />
                  ) : (
                    <Text style={[styles.buttonText, { color: colors.onAccent }]}>{action}</Text>
                  )}
                </Pressable>
              </LiquidGlassView>
            </LiquidGlassGroup>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingTop: 8 },
  flex: { flex: 1 },
  hidden: { display: 'none' },
  handle: {
    width: 36,
    height: 5,
    borderRadius: 9999,
    borderCurve: 'continuous',
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  title: { fontSize: 17, fontWeight: '700' },
  caption: { fontSize: 13, marginTop: 4 },
  close: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  tools: { paddingHorizontal: 16, gap: 12, paddingBottom: 12 },
  photos: {
    minHeight: 44,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  grid: { paddingHorizontal: 16, gap: 8, paddingBottom: 16, flexGrow: 1 },
  row: { gap: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16, gap: 8 },
  message: { fontSize: 14, textAlign: 'center' },
  preview: { flex: 1, paddingHorizontal: 16, gap: 12 },
  button: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
});
