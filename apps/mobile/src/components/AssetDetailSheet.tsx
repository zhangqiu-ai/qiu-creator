import type { AssetKind, AssetRecord } from '@qiu-creator/contracts';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale, t, type MessageKey } from '../i18n';
import { ApiError, formatApiError } from '../lib/client';
import { formatBytes, formatDuration, formatRelativeTime } from '../lib/format';
import { hapticError, hapticLight, hapticSuccess, hapticWarning } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';
import { useMediaDownloadAction } from './useMediaDownloadAction';

export interface AssetDetailSheetProps {
  visible: boolean;
  asset: AssetRecord | null;
  thumbnailUri?: string;
  onClose: () => void;
  onPreview: (asset: AssetRecord) => void;
  onTrashed: (assetId: string) => void;
}

const KIND_LABEL_KEYS: Readonly<Record<AssetKind, MessageKey>> = {
  image: 'mobile.assetKindImage',
  video: 'mobile.assetKindVideo',
  audio: 'mobile.assetKindAudio',
  markdown: 'mobile.assetKindMarkdown',
  other: 'mobile.assetKindOther',
};

interface MetaRow {
  label: string;
  value: string;
  tabular?: boolean;
}

export function AssetDetailSheet({
  visible,
  asset,
  thumbnailUri,
  onClose,
  onPreview,
  onTrashed,
}: AssetDetailSheetProps): React.JSX.Element {
  useLocale();
  const insets = useSafeAreaInsets();
  const { client } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;

  const [trashing, setTrashing] = useState(false);
  const {
    status: downloadState,
    progressPercent,
    doneTarget,
    trigger: triggerDownload,
    reset: resetDownload,
  } = useMediaDownloadAction();

  useEffect(() => {
    resetDownload();
  }, [visible, asset?.id, resetDownload]);

  const handleDownloadAsset = useCallback(() => {
    if (asset === null || downloadState === 'downloading') return;
    if (asset.kind !== 'image' && asset.kind !== 'video') return;
    const kind = asset.kind;
    triggerDownload({
      resolveUrl: async () => {
        const signed = await client.media.signedAssetUrls({
          asset_ids: [asset.id],
          variant: 'stream',
        });
        const first = signed.items[0];
        return first !== undefined ? client.media.absoluteUrl(first.url) : null;
      },
      kind,
      title: asset.original_name ?? asset.display_name ?? undefined,
      contentType: asset.mime_type,
    });
  }, [asset, client, downloadState, triggerDownload]);

  if (asset === null) {
    return (
      <Modal
        visible={false}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={onClose}
      />
    );
  }

  const title = asset.display_name ?? asset.original_name ?? t('mobile.untitledAsset');
  const isVideo = asset.kind === 'video';
  const isImage = asset.kind === 'image';
  const canPreview = isImage || isVideo;
  const duration = formatDuration(asset.duration);
  const createdLabel = formatRelativeTime(asset.created_at);
  const kindLabel = t(KIND_LABEL_KEYS[asset.kind]);

  const metaRows: MetaRow[] = [
    { label: t('mobile.assetDetailFormat'), value: asset.mime_type },
    { label: t('mobile.assetDetailSize'), value: formatBytes(asset.bytes), tabular: true },
  ];
  if (asset.width !== null && asset.height !== null) {
    metaRows.push({
      label: t('mobile.assetDetailResolution'),
      value: `${asset.width} × ${asset.height}`,
      tabular: true,
    });
  }
  if (duration !== '') {
    metaRows.push({ label: t('mobile.assetDetailDuration'), value: duration, tabular: true });
  }
  if (asset.codec !== null && asset.codec !== '') {
    metaRows.push({ label: t('mobile.assetDetailCodec'), value: asset.codec });
  }
  if (createdLabel !== '') {
    metaRows.push({ label: t('mobile.assetDetailAddedAt'), value: createdLabel, tabular: true });
  }
  if (asset.camera !== null && asset.camera !== undefined && asset.camera !== '') {
    metaRows.push({ label: t('mobile.assetDetailCamera'), value: asset.camera });
  }
  if (asset.tags !== undefined && asset.tags.length > 0) {
    metaRows.push({
      label: t('mobile.assetDetailTags'),
      value: asset.tags.join(t('common.listSeparator')),
    });
  }

  const executeTrash = async (confirm: boolean) => {
    setTrashing(true);
    try {
      await client.assets.trash(asset.id, confirm ? { confirm: true } : undefined);
      hapticSuccess();
      onTrashed(asset.id);
      onClose();
    } catch (err) {
      if (
        !confirm &&
        err instanceof ApiError &&
        err.status === 409 &&
        err.code === 'asset_in_use'
      ) {
        hapticWarning();
        setTrashing(false);
        Alert.alert(t('mobile.assetDetailInUseTitle'), t('mobile.assetDetailInUseDesc'), [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('mobile.assetDetailTrashAnyway'),
            style: 'destructive',
            onPress: () => {
              void executeTrash(true);
            },
          },
        ]);
        return;
      }
      hapticError();
      Alert.alert(t('mobile.assetDetailTrashFailed'), formatApiError(err));
    } finally {
      setTrashing(false);
    }
  };

  const confirmTrash = () => {
    if (trashing) return;
    hapticWarning();
    Alert.alert(t('mobile.workMetaMoveToTrash'), t('mobile.assetDetailTrashDesc', { title }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('mobile.workMetaMoveToTrash'),
        style: 'destructive',
        onPress: () => {
          void executeTrash(false);
        },
      },
    ]);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.root, { backgroundColor: colors.bg }]}>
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
          <View style={styles.headerSpacer} />
          <Text style={[styles.headerTitle, { color: colors.ink }]}>
            {t('mobile.assetDetailTitle')}
          </Text>
          <Pressable
            onPress={() => {
              hapticLight();
              onClose();
            }}
            hitSlop={8}
            accessibilityLabel={t('mobile.assetDetailCloseA11y')}
            style={({ pressed }) => [
              styles.closeBtn,
              { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <SymbolIcon name="xmark" size={14} color={colors.ink2} weight="semibold" />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingBottom: Math.max(28, insets.bottom + 16) },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* Preview Hero */}
          <Pressable
            disabled={!canPreview}
            onPress={() => {
              if (!canPreview) return;
              hapticLight();
              onPreview(asset);
            }}
            style={({ pressed }) => [
              styles.previewCard,
              {
                backgroundColor: colors.sunken,
                borderColor: colors.line,
                borderWidth: theme.hairline,
                opacity: canPreview && pressed ? 0.88 : 1,
              },
            ]}
          >
            {thumbnailUri !== undefined ? (
              <Image
                source={{ uri: thumbnailUri }}
                style={styles.previewImg}
                contentFit="contain"
                transition={150}
              />
            ) : (
              <View style={styles.previewPlaceholder}>
                <SymbolIcon
                  name={isVideo ? 'video.fill' : 'photo.on.rectangle.angled'}
                  size={40}
                  color={colors.ink3}
                />
                <Text style={[styles.previewPlaceholderText, { color: colors.ink3 }]}>
                  {isVideo ? t('mobile.assetDetailTapToPlay') : kindLabel}
                </Text>
              </View>
            )}
            {isVideo && (
              <View style={styles.playOverlay}>
                <View style={styles.playCircle}>
                  <SymbolIcon name="play.fill" size={20} color="#ffffff" weight="semibold" />
                </View>
              </View>
            )}
          </Pressable>

          {/* Title & Pills */}
          <View style={styles.titleBlock}>
            <Text style={[styles.assetTitle, { color: colors.ink }]} selectable>
              {title}
            </Text>
            <View style={styles.pillsRow}>
              <View style={[styles.pill, { backgroundColor: colors.accentSoft }]}>
                <SymbolIcon
                  name={isVideo ? 'video.fill' : 'photo.on.rectangle.angled'}
                  size={11}
                  color={colors.accent}
                  weight="semibold"
                />
                <Text style={[styles.pillText, { color: colors.accent }]}>{kindLabel}</Text>
              </View>
              {duration !== '' && (
                <View style={[styles.pill, { backgroundColor: colors.sunken }]}>
                  <Text
                    style={[styles.pillText, { color: colors.ink2, fontVariant: ['tabular-nums'] }]}
                  >
                    {duration}
                  </Text>
                </View>
              )}
              {asset.ai_source !== null && asset.ai_source !== undefined && (
                <View style={[styles.pill, { backgroundColor: colors.sunken }]}>
                  <SymbolIcon name="sparkles" size={11} color={colors.ink2} />
                  <Text style={[styles.pillText, { color: colors.ink2 }]}>
                    {t('mobile.assetDetailAiGenerated')}
                  </Text>
                </View>
              )}
            </View>
          </View>

          {/* Metadata Card */}
          <View
            style={[
              styles.metaCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.line,
                borderWidth: theme.hairline,
              },
            ]}
          >
            {metaRows.map((row, idx) => (
              <View
                key={row.label}
                style={[
                  styles.metaRow,
                  idx > 0 && {
                    borderTopColor: colors.line,
                    borderTopWidth: theme.hairline,
                  },
                ]}
              >
                <Text style={[styles.metaLabel, { color: colors.ink3 }]}>{row.label}</Text>
                <Text
                  style={[
                    styles.metaValue,
                    { color: colors.ink },
                    row.tabular === true && { fontVariant: ['tabular-nums'] },
                  ]}
                  numberOfLines={2}
                >
                  {row.value}
                </Text>
              </View>
            ))}
          </View>

          {/* Actions */}
          <View style={styles.actionsGroup}>
            {canPreview && (
              <Pressable
                onPress={() => {
                  hapticLight();
                  onPreview(asset);
                }}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  {
                    backgroundColor: colors.accent,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <SymbolIcon
                  name={isVideo ? 'play.fill' : 'photo.on.rectangle.angled'}
                  size={16}
                  color={colors.onAccent}
                  weight="semibold"
                />
                <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>
                  {isVideo ? t('mobile.assetDetailPlayVideo') : t('mobile.assetDetailViewImage')}
                </Text>
              </Pressable>
            )}

            {canPreview && (
              <Pressable
                onPress={handleDownloadAsset}
                disabled={downloadState === 'downloading'}
                accessibilityRole="button"
                accessibilityLabel={
                  isVideo ? t('mobile.mediaDownloadA11y') : t('mobile.mediaSaveImageA11y')
                }
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  {
                    backgroundColor: downloadState === 'done' ? colors.okSoft : colors.surface,
                    borderColor: downloadState === 'done' ? colors.ok : colors.line,
                    borderWidth: theme.hairline,
                    opacity: downloadState === 'downloading' ? 0.72 : pressed ? 0.82 : 1,
                  },
                ]}
              >
                {downloadState === 'downloading' ? (
                  <ActivityIndicator size="small" color={colors.ink} />
                ) : downloadState === 'done' ? (
                  <SymbolIcon
                    name="checkmark.circle.fill"
                    size={16}
                    color={colors.ok}
                    weight="semibold"
                  />
                ) : (
                  <SymbolIcon
                    name="square.and.arrow.down"
                    size={16}
                    color={colors.ink}
                    weight="semibold"
                  />
                )}
                <Text
                  style={[
                    styles.secondaryBtnText,
                    { color: downloadState === 'done' ? colors.ok : colors.ink },
                    downloadState === 'downloading' && { fontVariant: ['tabular-nums'] },
                  ]}
                >
                  {downloadState === 'downloading'
                    ? progressPercent !== null
                      ? t('mobile.mediaDownloadingProgress', { percent: progressPercent })
                      : t('mobile.mediaDownloading')
                    : downloadState === 'done'
                      ? doneTarget === 'photos'
                        ? t('mobile.mediaSavedToPhotos')
                        : t('mobile.mediaDownloadDone')
                      : t('mobile.mediaSaveToPhone')}
                </Text>
              </Pressable>
            )}

            <Pressable
              onPress={confirmTrash}
              disabled={trashing}
              style={({ pressed }) => [
                styles.destructiveBtn,
                {
                  backgroundColor: colors.badSoft,
                  borderColor: colors.bad,
                  borderWidth: theme.hairline,
                  opacity: trashing ? 0.55 : pressed ? 0.8 : 1,
                },
              ]}
            >
              {trashing ? (
                <ActivityIndicator size="small" color={colors.bad} />
              ) : (
                <SymbolIcon name="trash" size={16} color={colors.bad} weight="semibold" />
              )}
              <Text style={[styles.destructiveBtnText, { color: colors.bad }]}>
                {trashing ? t('mobile.assetDetailTrashing') : t('mobile.workMetaMoveToTrash')}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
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
    minHeight: 54,
  },
  headerSpacer: {
    width: 28,
  },
  headerTitle: {
    fontSize: 16.5,
    fontWeight: '600',
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    padding: 16,
    gap: 16,
  },
  previewCard: {
    height: 220,
    borderRadius: 16,
    borderCurve: 'continuous',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewImg: {
    width: '100%',
    height: '100%',
  },
  previewPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 16,
  },
  previewPlaceholderText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  playOverlay: {
    position: 'absolute',
    inset: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 3,
  },
  titleBlock: {
    gap: 8,
  },
  assetTitle: {
    fontSize: 18,
    fontWeight: '700',
    lineHeight: 24,
  },
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  pillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  metaCard: {
    borderRadius: 16,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
  },
  metaLabel: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  metaValue: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '500',
    textAlign: 'right',
  },
  actionsGroup: {
    gap: 10,
    marginTop: 4,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  primaryBtnText: {
    fontSize: 15.5,
    fontWeight: '600',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  secondaryBtnText: {
    fontSize: 15.5,
    fontWeight: '600',
  },
  destructiveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  destructiveBtnText: {
    fontSize: 15.5,
    fontWeight: '600',
  },
});
