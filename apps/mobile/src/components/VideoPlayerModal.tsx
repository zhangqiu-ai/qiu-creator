import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale, t } from '../i18n';
import { formatDuration } from '../lib/format';
import { hapticLight } from '../lib/haptics';
import { SymbolIcon } from './SymbolIcon';
import { useMediaDownloadAction } from './useMediaDownloadAction';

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
  const {
    status: downloadState,
    progressPercent,
    doneTarget,
    trigger,
    reset,
  } = useMediaDownloadAction();

  useEffect(() => {
    reset();
  }, [visible, uri, reset]);

  const handleDownloadVideo = useCallback(() => {
    if (uri === null || downloadState === 'downloading') return;
    trigger({
      resolveUrl: () => Promise.resolve(uri),
      kind: 'video',
      title,
    });
  }, [uri, title, downloadState, trigger]);

  const canDownload = uri !== null && !loading && error === null;
  const downloadLabel =
    downloadState === 'downloading'
      ? progressPercent !== null
        ? t('mobile.mediaDownloadingProgress', { percent: progressPercent })
        : t('mobile.mediaDownloading')
      : downloadState === 'done'
        ? doneTarget === 'photos'
          ? t('mobile.mediaSavedToPhotos')
          : t('mobile.mediaDownloadDone')
        : t('mobile.mediaDownloadVideo');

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
          <View style={styles.topBarActions}>
            {canDownload && (
              <Pressable
                onPress={handleDownloadVideo}
                disabled={downloadState === 'downloading'}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.mediaDownloadA11y')}
                style={({ pressed }) => [
                  styles.downloadBtn,
                  downloadState === 'done' && styles.downloadBtnDone,
                  { opacity: pressed ? 0.72 : 1 },
                ]}
              >
                {downloadState === 'downloading' ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : downloadState === 'done' ? (
                  <SymbolIcon
                    name="checkmark.circle.fill"
                    size={15}
                    color="#4CDB90"
                    weight="semibold"
                  />
                ) : (
                  <SymbolIcon
                    name="square.and.arrow.down"
                    size={15}
                    color="#ffffff"
                    weight="medium"
                  />
                )}
                <Text
                  style={[
                    styles.downloadBtnText,
                    downloadState === 'downloading' && { fontVariant: ['tabular-nums'] },
                    downloadState === 'done' && styles.downloadBtnTextDone,
                  ]}
                  numberOfLines={1}
                >
                  {downloadLabel}
                </Text>
              </Pressable>
            )}
            <Pressable
              onPress={() => {
                hapticLight();
                onClose();
              }}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel={t('mobile.mediaCloseVideoA11y')}
              style={({ pressed }) => [styles.closeBtn, { opacity: pressed ? 0.72 : 1 }]}
            >
              <SymbolIcon name="xmark" size={16} color="#ffffff" weight="semibold" />
            </Pressable>
          </View>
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
    gap: 10,
    backgroundColor: 'rgba(10, 10, 12, 0.76)',
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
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
  topBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  downloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderCurve: 'continuous',
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
  downloadBtnDone: {
    backgroundColor: 'rgba(46, 219, 122, 0.24)',
  },
  downloadBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  downloadBtnTextDone: {
    color: '#4CDB90',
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
