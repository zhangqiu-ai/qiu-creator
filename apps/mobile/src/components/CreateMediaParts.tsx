import { Image } from 'expo-image';
import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { af } from '../i18n/aiFill';
import { stripThumbnailUri, type ResolvedWorkAsset } from '../lib/workMedia';
import { useTheme } from '../theme/theme';
import { PlatformMark } from './PlatformMark';
import { SymbolIcon } from './SymbolIcon';

/** One platform's count against its limit, as the small 「3/18」 chips of a card. */
export interface PlatformCount {
  platform: string;
  count: number;
  /** Null: the platform sets no limit. */
  limit: number | null;
}

/** A card of the create page of a picture or video work: its label, the platforms' counts, content. */
export function MediaCard(props: {
  label: string;
  counts?: readonly PlatformCount[];
  children: React.ReactNode;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: theme.hairline },
      ]}
    >
      <View style={styles.head}>
        <Text style={[styles.label, { color: colors.ink2 }]}>{props.label}</Text>
        <View style={styles.counts}>
          {props.counts?.map((c) => {
            const over = c.limit !== null && c.count > c.limit;
            return (
              <View key={c.platform} style={styles.count}>
                <PlatformMark platform={c.platform} size={14} />
                <Text
                  style={[
                    styles.countText,
                    { color: over ? colors.bad : colors.ink3, fontVariant: ['tabular-nums'] },
                  ]}
                >
                  {c.limit === null ? String(c.count) : `${String(c.count)}/${String(c.limit)}`}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
      {props.children}
    </View>
  );
}

/** The pictures of an image work, with a dashed 「+」 tile after them. */
export function ImageGrid(props: {
  assets: readonly ResolvedWorkAsset[];
  onPressAsset: (asset: ResolvedWorkAsset, index: number) => void;
  onAdd: () => void;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  return (
    <View style={styles.grid}>
      {props.assets.map((asset, index) => {
        const uri = stripThumbnailUri(asset);
        return (
          <Pressable
            key={asset.key}
            onPress={() => {
              props.onPressAsset(asset, index);
            }}
            accessibilityRole="button"
            accessibilityLabel={asset.label}
            style={[styles.thumb, { backgroundColor: colors.sunken }]}
          >
            {uri !== null ? (
              <Image source={{ uri }} style={styles.thumbImg} contentFit="cover" />
            ) : (
              <View style={styles.thumbEmpty}>
                <SymbolIcon name="photo" size={20} color={colors.ink3} />
              </View>
            )}
          </Pressable>
        );
      })}
      <Pressable
        onPress={props.onAdd}
        accessibilityRole="button"
        accessibilityLabel={af('addPictures')}
        style={[styles.thumb, styles.add, { borderColor: colors.ink3 }]}
      >
        <SymbolIcon name="plus" size={22} color={colors.ink3} />
      </Pressable>
    </View>
  );
}

/** The video of a video work: its frame (when it has one) with a play button, black around it. */
export function VideoCard(props: {
  asset: ResolvedWorkAsset | null;
  onPlay: () => void;
  /** The work's own cover (a picture or a grabbed frame): used while the file has no thumbnail. */
  cover?: React.ReactNode;
}): React.JSX.Element | null {
  if (props.asset === null) return null;
  const uri = stripThumbnailUri(props.asset);
  return (
    <Pressable
      onPress={props.onPlay}
      accessibilityRole="button"
      accessibilityLabel={props.asset.label}
      style={styles.video}
    >
      {uri !== null ? (
        <Image source={{ uri }} style={styles.videoImg} contentFit="contain" />
      ) : (
        <View style={styles.videoCover} pointerEvents="none">
          {props.cover}
        </View>
      )}
      <View style={styles.playCircle}>
        <SymbolIcon name="play.fill" size={22} color="#ffffff" weight="semibold" />
      </View>
    </Pressable>
  );
}

const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  anthropic: 'Anthropic',
};

function sizeText(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1
    ? `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`
    : `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

/** The yes to uploading a video for analysis: what goes, how big, what it costs. Asked every time. */
export function VideoAskSheet(props: {
  visible: boolean;
  sizeBytes: number;
  seconds: number;
  costUsd: number | null;
  provider: string;
  onGo: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  const cost = props.costUsd === null ? af('costUnknown') : `US$${props.costUsd.toFixed(4)}`;
  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      transparent
      onRequestClose={props.onCancel}
    >
      <View style={styles.modalRoot}>
        <Pressable
          style={styles.scrim}
          onPress={props.onCancel}
          accessibilityRole="button"
          accessibilityLabel={af('close')}
        />
        <View style={[styles.panel, { backgroundColor: colors.bg }]}>
          <View style={[styles.grabber, { backgroundColor: colors.line }]} />
          <Text style={[styles.panelTitle, { color: colors.ink }]}>{af('askTitle')}</Text>
          <Text style={[styles.panelBody, { color: colors.ink2 }]}>
            {af('askBody', {
              size: sizeText(props.sizeBytes),
              secs: props.seconds,
              provider: PROVIDER_NAMES[props.provider] ?? props.provider,
              cost,
            })}
          </Text>
          <Pressable
            onPress={props.onGo}
            accessibilityRole="button"
            style={[styles.go, { backgroundColor: v2.accentAi }]}
          >
            <Text style={styles.goText}>{af('askGo')}</Text>
          </Pressable>
          <Pressable onPress={props.onCancel} accessibilityRole="button" style={styles.no}>
            <Text style={[styles.noText, { color: colors.ink2 }]}>{af('askNo')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, borderCurve: 'continuous', padding: 14, gap: 10, marginBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  label: { fontSize: 13, fontWeight: '600' },
  counts: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1, flexWrap: 'wrap' },
  count: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  countText: { fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: {
    width: 66,
    height: 82,
    borderRadius: 10,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  thumbImg: { width: '100%', height: '100%' },
  thumbEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  add: {
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  video: {
    height: 190,
    borderRadius: 16,
    borderCurve: 'continuous',
    backgroundColor: '#111114',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  videoCover: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  videoImg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  playCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(12, 12, 16, 0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 3,
  },
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  panel: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 34,
    gap: 12,
  },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginBottom: 6 },
  panelTitle: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  panelBody: { fontSize: 14.5, lineHeight: 21 },
  go: { minHeight: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center' },
  goText: { color: '#ffffff', fontSize: 16, fontWeight: '600' },
  no: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  noText: { fontSize: 15 },
});
