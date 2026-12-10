import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale, t } from '../i18n';
import { formatDuration } from '../lib/format';
import { hapticLight } from '../lib/haptics';
import { SymbolIcon } from './SymbolIcon';

export interface VideoPlayerModalProps {
  visible: boolean;
  uri: string | null;
  title?: string;
  duration?: number | null;
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
}

interface VideoPlayerCanvasProps {
  uri: string;
}

function VideoPlayerCanvas({ uri }: VideoPlayerCanvasProps): React.JSX.Element {
  useLocale();
  const [firstFrameReady, setFirstFrameReady] = useState(false);

  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.play();
  });

  return (
    <View style={styles.playerWrap}>
      <VideoView
        player={player}
        style={styles.videoView}
        nativeControls
        contentFit="contain"
        fullscreenOptions={{ enable: true }}
        allowsPictureInPicture
        onFirstFrameRender={() => {
          setFirstFrameReady(true);
        }}
      />
      {!firstFrameReady && (
        <View style={styles.bufferingOverlay} pointerEvents="none">
          <ActivityIndicator size="large" color="#ffffff" />
          <Text style={styles.bufferingText}>{t('mobile.mediaBuffering')}</Text>
        </View>
      )}
    </View>
  );
}

export function VideoPlayerModal({
  visible,
  uri,
  title,
  duration,
  loading = false,
  error = null,
  onClose,
}: VideoPlayerModalProps): React.JSX.Element {
  useLocale();
  const insets = useSafeAreaInsets();
  const durationLabel = formatDuration(duration);

  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        {/* Translucent top bar */}
        <View style={[styles.topBar, { paddingTop: Math.max(16, insets.top + 8) }]}>
          <View style={styles.titleWrap}>
            <Text style={styles.title} numberOfLines={1}>
              {title !== undefined && title !== '' ? title : t('mobile.mediaVideoDefaultTitle')}
            </Text>
            {durationLabel !== '' && (
              <View style={styles.durationBadge}>
                <SymbolIcon name="video.fill" size={10} color="#ffffff" />
                <Text style={[styles.durationText, { fontVariant: ['tabular-nums'] }]}>
                  {durationLabel}
                </Text>
              </View>
            )}
          </View>
          <Pressable
            onPress={() => {
              hapticLight();
              onClose();
            }}
            hitSlop={4}
            accessibilityLabel={t('mobile.mediaCloseVideoA11y')}
            style={({ pressed }) => [styles.closeBtn, { opacity: pressed ? 0.72 : 1 }]}
          >
            <SymbolIcon name="xmark" size={16} color="#ffffff" weight="semibold" />
          </Pressable>
        </View>

        {/* Video stage */}
        <View style={[styles.stage, { paddingBottom: Math.max(16, insets.bottom) }]}>
          {error !== null ? (
            <View style={styles.centerState}>
              <SymbolIcon name="exclamationmark.triangle.fill" size={32} color="#ff8b7e" />
              <Text style={styles.errorTitle}>{t('mobile.mediaCannotPlay')}</Text>
              <Text style={styles.errorDesc}>{error}</Text>
            </View>
          ) : loading || uri === null ? (
            <View style={styles.centerState}>
              <ActivityIndicator size="large" color="#ffffff" />
              <Text style={styles.bufferingText}>{t('mobile.mediaConnectingStream')}</Text>
            </View>
          ) : (
            visible && <VideoPlayerCanvas uri={uri} />
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: '#09090b',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 12,
    backgroundColor: 'rgba(10, 10, 12, 0.76)',
  },
  titleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    flexShrink: 1,
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  durationBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderCurve: 'continuous',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  durationText: {
    color: '#ffffff',
    fontSize: 11.5,
    fontWeight: '600',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stage: {
    flex: 1,
    justifyContent: 'center',
  },
  playerWrap: {
    flex: 1,
    position: 'relative',
  },
  videoView: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  bufferingOverlay: {
    position: 'absolute',
    inset: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: 'rgba(9, 9, 11, 0.45)',
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 10,
  },
  bufferingText: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontSize: 13.5,
    fontWeight: '500',
  },
  errorTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
  errorDesc: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 13.5,
    textAlign: 'center',
    lineHeight: 20,
  },
});
