import { Image } from 'expo-image';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocale, t } from '../i18n';
import { hapticLight } from '../lib/haptics';
import { stripThumbnailUri, type ResolvedWorkAsset } from '../lib/workMedia';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface WorkAssetsStripProps {
  workId: string;
  assets: readonly ResolvedWorkAsset[];
  loading?: boolean;
  onPressAsset: (asset: ResolvedWorkAsset, index: number) => void;
  onPressInsert: () => void;
}

const expandedWorks = new Set<string>();

export function WorkAssetsStrip({
  workId,
  assets,
  loading = false,
  onPressAsset,
  onPressInsert,
}: WorkAssetsStripProps): React.JSX.Element {
  useLocale();
  const [expanded, setExpanded] = useState(() => expandedWorks.has(workId));
  const [failedThumbs, setFailedThumbs] = useState<ReadonlySet<string>>(() => new Set());
  const { theme } = useTheme();
  const { colors } = theme;

  const markThumbFailed = useCallback((assetKey: string) => {
    setFailedThumbs((prev) => {
      if (prev.has(assetKey)) return prev;
      const next = new Set(prev);
      next.add(assetKey);
      return next;
    });
  }, []);

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: colors.line,
          borderWidth: theme.hairline,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          disabled={!assets.length}
          hitSlop={8}
          style={styles.titleRow}
          onPress={() => {
            if (expanded) expandedWorks.delete(workId);
            else expandedWorks.add(workId);
            setExpanded(!expanded);
          }}
        >
          <SymbolIcon name="photo.on.rectangle.angled" size={14} color={colors.ink2} />
          <Text style={[styles.title, { color: colors.ink2, fontVariant: ['tabular-nums'] }]}>
            {t('mobile.stripTitle', { count: assets.length })}
          </Text>
          {loading && <ActivityIndicator size="small" color={colors.ink3} style={styles.spinner} />}
          {assets.length > 0 && (
            <SymbolIcon
              name={expanded ? 'chevron.up' : 'chevron.down'}
              size={12}
              color={colors.ink2}
            />
          )}
        </Pressable>

        <Pressable
          onPress={() => {
            hapticLight();
            onPressInsert();
          }}
          hitSlop={8}
          accessibilityLabel={t('mobile.stripInsertBtn')}
          style={({ pressed }) => [
            styles.insertBtn,
            {
              backgroundColor: colors.accentSoft,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <SymbolIcon name="plus" size={12} color={colors.accent} weight="bold" />
          <Text style={[styles.insertBtnText, { color: colors.accent }]}>
            {t('mobile.stripInsertBtn')}
          </Text>
        </Pressable>
      </View>

      {expanded && assets.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.strip}
        >
          {assets.map((asset, index) => {
            const rawUri = stripThumbnailUri(asset);
            const showImage = rawUri !== null && !asset.missing && !failedThumbs.has(asset.key);
            const isVideo = asset.kind === 'video';
            return (
              <Pressable
                key={asset.key}
                onPress={() => {
                  hapticLight();
                  onPressAsset(asset, index);
                }}
                accessibilityRole="button"
                accessibilityLabel={
                  isVideo
                    ? t('mobile.stripPlayVideoA11y', { label: asset.label })
                    : t('mobile.stripViewAssetA11y', { label: asset.label })
                }
                style={({ pressed }) => [
                  styles.thumbCard,
                  {
                    backgroundColor:
                      isVideo && !asset.missing
                        ? theme.isDark
                          ? '#18181C'
                          : '#26262C'
                        : colors.sunken,
                    borderColor: colors.line,
                    borderWidth: theme.hairline,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                {showImage ? (
                  <Image
                    source={{ uri: rawUri }}
                    style={styles.thumbImg}
                    contentFit="cover"
                    transition={150}
                    onError={() => {
                      markThumbFailed(asset.key);
                    }}
                  />
                ) : isVideo && !asset.missing ? (
                  <View style={styles.videoPlaceholder}>
                    <Text style={styles.videoPlaceholderLabel} numberOfLines={1}>
                      {asset.label}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.placeholder}>
                    <SymbolIcon
                      name={
                        asset.missing
                          ? 'exclamationmark.triangle.fill'
                          : 'photo.on.rectangle.angled'
                      }
                      size={20}
                      color={asset.missing ? colors.warn : colors.ink3}
                    />
                    <Text
                      style={[styles.placeholderLabel, { color: colors.ink3 }]}
                      numberOfLines={1}
                    >
                      {asset.missing ? t('mobile.stripMissing') : asset.label}
                    </Text>
                  </View>
                )}

                {asset.isCover && (
                  <View style={[styles.badge, { backgroundColor: colors.accent }]}>
                    <Text style={[styles.badgeText, { color: colors.onAccent }]}>
                      {t('mobile.stripCoverBadge')}
                    </Text>
                  </View>
                )}

                {isVideo && !asset.missing && (
                  <View style={styles.playOverlay} pointerEvents="none">
                    <View style={styles.playCircle}>
                      <SymbolIcon name="play.fill" size={13} color="#ffffff" weight="semibold" />
                    </View>
                  </View>
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
  },
  spinner: {
    transform: [{ scale: 0.75 }],
  },
  insertBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    minHeight: 28,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  insertBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  strip: {
    gap: 8,
    paddingRight: 4,
  },
  thumbCard: {
    width: 78,
    height: 78,
    borderRadius: 10,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  thumbImg: {
    width: '100%',
    height: '100%',
  },
  placeholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
    gap: 4,
  },
  placeholderLabel: {
    fontSize: 10,
    textAlign: 'center',
  },
  videoPlaceholder: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: 5,
    paddingBottom: 5,
  },
  videoPlaceholderLabel: {
    fontSize: 9.5,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.78)',
    textAlign: 'center',
  },
  badge: {
    position: 'absolute',
    left: 5,
    top: 5,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 6,
    borderCurve: 'continuous',
  },
  badgeText: {
    fontSize: 9.5,
    fontWeight: '700',
  },
  playOverlay: {
    position: 'absolute',
    inset: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(12, 12, 16, 0.62)',
    borderColor: 'rgba(255, 255, 255, 0.32)',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 2,
  },
});
