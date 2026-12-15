import { Image } from 'expo-image';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatBytes, useLocale, t } from '../i18n';
import { rt, waitTime } from '../i18n/relay';
import { awayPictures, awaySeconds } from '../lib/awayMedia';
import { hapticLight, hapticSelection } from '../lib/haptics';
import { SymbolIcon } from './SymbolIcon';
import { useAwayMedia } from './useAwayMedia';
import { useMediaDownloadAction } from './useMediaDownloadAction';

export interface LightboxItem {
  uri: string;
  caption?: string;
}

export interface ImageLightboxModalProps {
  visible: boolean;
  items: readonly LightboxItem[];
  initialIndex?: number;
  onClose: () => void;
}

export function ImageLightboxModal({
  visible,
  items,
  initialIndex = 0,
  onClose,
}: ImageLightboxModalProps): React.JSX.Element {
  useLocale();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [index, setIndex] = useState(initialIndex);
  const {
    status: downloadState,
    progressPercent,
    doneTarget,
    trigger,
    reset,
  } = useMediaDownloadAction();

  useEffect(() => {
    if (visible) {
      const clamped = Math.max(0, Math.min(initialIndex, Math.max(0, items.length - 1)));
      setIndex(clamped);
    }
  }, [visible, initialIndex, items.length]);

  const current = items[index] ?? null;
  const { show } = useAwayMedia();
  const shown = current === null ? null : show(current.uri);
  const original = shown === null ? null : awayPictures.original(shown);
  const [originals, setOriginals] = useState<
    Readonly<Record<string, 'idle' | 'loading' | 'shown' | 'failed'>>
  >({});
  const [loadedBytes, setLoadedBytes] = useState(0);
  const originalState = original === null ? undefined : originals[original.url];
  const useOriginal = originalState === 'loading' || originalState === 'shown';
  const setOriginal = (state: 'idle' | 'loading' | 'shown' | 'failed') => {
    if (original !== null) setOriginals((prev) => ({ ...prev, [original.url]: state }));
  };
  const hasMultiple = items.length > 1;

  useEffect(() => {
    reset();
  }, [visible, current?.uri, reset]);

  const handleDownloadImage = useCallback(() => {
    if (current === null || downloadState === 'downloading') return;
    trigger({
      resolveUrl: () => Promise.resolve(show(original?.url ?? current.uri)),
      kind: 'image',
      title: current.caption,
    });
  }, [current, downloadState, original?.url, show, trigger]);

  const downloadLabel =
    downloadState === 'downloading'
      ? progressPercent !== null
        ? t('mobile.mediaDownloadingProgress', { percent: progressPercent })
        : t('mobile.mediaDownloading')
      : downloadState === 'done'
        ? doneTarget === 'photos'
          ? t('mobile.mediaSavedToPhotos')
          : t('mobile.mediaDownloadDone')
        : t('mobile.mediaSaveImage');

  const goPrev = () => {
    if (index <= 0) return;
    hapticSelection();
    setIndex((prev) => Math.max(0, prev - 1));
  };

  const goNext = () => {
    if (index >= items.length - 1) return;
    hapticSelection();
    setIndex((prev) => Math.min(items.length - 1, prev + 1));
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={[styles.backdrop, original !== null && styles.opaque]}>
        {/* Top bar */}
        <View style={[styles.topBar, { paddingTop: Math.max(16, insets.top + 8) }]}>
          <View style={styles.captionWrap}>
            {hasMultiple && (
              <Text style={[styles.counter, { fontVariant: ['tabular-nums'] }]}>
                {index + 1} / {items.length}
              </Text>
            )}
            {current?.caption !== undefined && current.caption !== '' && (
              <Text style={styles.caption} numberOfLines={1}>
                {current.caption}
              </Text>
            )}
            {original !== null && (
              <Text style={styles.counter}>
                {rt(originalState === 'shown' ? 'original' : 'compressed')}
              </Text>
            )}
          </View>
          <View style={styles.topBarActions}>
            {current !== null && (
              <Pressable
                onPress={handleDownloadImage}
                disabled={downloadState === 'downloading'}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.mediaSaveImageA11y')}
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
              accessibilityLabel={t('mobile.mediaClosePreviewA11y')}
              style={({ pressed }) => [styles.closeBtn, { opacity: pressed ? 0.72 : 1 }]}
            >
              <SymbolIcon name="xmark" size={16} color="#ffffff" weight="semibold" />
            </Pressable>
          </View>
        </View>

        {/* Image canvas */}
        <Pressable style={styles.canvas} onPress={onClose}>
          {shown !== null && (
            <Image
              source={
                useOriginal && original !== null
                  ? { uri: original.url }
                  : awayPictures.source(shown)
              }
              placeholder={useOriginal ? awayPictures.source(shown) : undefined}
              placeholderContentFit="contain"
              onProgress={({ loaded }) => {
                if (originalState === 'loading') setLoadedBytes(loaded);
              }}
              onLoad={() => {
                if (originalState === 'loading') setOriginal('shown');
              }}
              onError={() => {
                if (originalState === 'loading') setOriginal('failed');
              }}
              style={{ width: width - 16, height: height * 0.72 }}
              contentFit="contain"
              transition={150}
            />
          )}
        </Pressable>

        {original !== null && (
          <View
            style={[
              styles.originalBar,
              { marginBottom: hasMultiple ? 12 : Math.max(20, insets.bottom + 10) },
            ]}
          >
            {originalState === 'loading' ? (
              <>
                <Text style={styles.originalHint}>
                  {original.bytes === null
                    ? rt('loadingOriginal')
                    : rt('progress', {
                        loaded: formatBytes(Math.min(loadedBytes, original.bytes)),
                        total: formatBytes(original.bytes),
                        time: waitTime(awaySeconds(Math.max(0, original.bytes - loadedBytes))),
                      })}
                </Text>
                {original.bytes !== null && (
                  <View style={styles.track}>
                    <View
                      style={[
                        styles.trackFill,
                        {
                          width: `${String(Math.min(100, (loadedBytes / original.bytes) * 100))}%`,
                        },
                      ]}
                    />
                  </View>
                )}
                <Pressable
                  onPress={() => {
                    hapticLight();
                    setOriginal('idle');
                  }}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.originalBtn, { opacity: pressed ? 0.72 : 1 }]}
                >
                  <Text style={styles.originalBtnText}>{rt('cancel')}</Text>
                </Pressable>
              </>
            ) : originalState === 'shown' ? (
              <Text style={styles.originalHint}>
                {[rt('original'), original.bytes === null ? null : formatBytes(original.bytes)]
                  .filter((part) => part !== null)
                  .join(' · ')}
              </Text>
            ) : (
              <>
                <Pressable
                  onPress={() => {
                    hapticLight();
                    setLoadedBytes(0);
                    setOriginal('loading');
                  }}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.originalBtn, { opacity: pressed ? 0.72 : 1 }]}
                >
                  <Text style={styles.originalBtnText}>
                    {original.bytes === null
                      ? rt('loadOriginal')
                      : rt('loadOriginalSize', { size: formatBytes(original.bytes) })}
                  </Text>
                </Pressable>
                {(originalState === 'failed' || original.bytes !== null) && (
                  <Text style={styles.originalHint}>
                    {originalState === 'failed' || original.bytes === null
                      ? rt('originalFailed')
                      : rt('about', { time: waitTime(awaySeconds(original.bytes)) })}
                  </Text>
                )}
              </>
            )}
          </View>
        )}

        {/* Bottom navigation bar when viewing multiple images */}
        {hasMultiple && (
          <View style={[styles.bottomBar, { paddingBottom: Math.max(20, insets.bottom + 10) }]}>
            <Pressable
              onPress={goPrev}
              disabled={index <= 0}
              hitSlop={4}
              accessibilityLabel={t('mobile.mediaPrevImage')}
              style={({ pressed }) => [
                styles.navBtn,
                { opacity: index <= 0 ? 0.3 : pressed ? 0.72 : 1 },
              ]}
            >
              <SymbolIcon name="chevron.left" size={18} color="#ffffff" weight="semibold" />
              <Text style={styles.navBtnText}>{t('mobile.mediaPrevImage')}</Text>
            </Pressable>
            <Pressable
              onPress={goNext}
              disabled={index >= items.length - 1}
              hitSlop={4}
              accessibilityLabel={t('mobile.mediaNextImage')}
              style={({ pressed }) => [
                styles.navBtn,
                { opacity: index >= items.length - 1 ? 0.3 : pressed ? 0.72 : 1 },
              ]}
            >
              <Text style={styles.navBtnText}>{t('mobile.mediaNextImage')}</Text>
              <SymbolIcon name="chevron.right" size={18} color="#ffffff" weight="semibold" />
            </Pressable>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 10, 12, 0.94)',
  },
  opaque: {
    backgroundColor: '#0a0a0c',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 10,
  },
  originalBar: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 24,
    // One height for all its states, so the picture above stays where it is.
    height: 92,
  },
  track: {
    alignSelf: 'stretch',
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
  },
  trackFill: {
    height: 3,
    borderRadius: 2,
    backgroundColor: '#ffffff',
  },
  originalBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 22,
    borderRadius: 999,
    borderCurve: 'continuous',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  originalBtnText: {
    color: '#ffffff',
    fontSize: 15.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  originalHint: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  captionWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  counter: {
    color: 'rgba(255, 255, 255, 0.7)',
    fontSize: 12,
    fontWeight: '600',
  },
  caption: {
    color: '#ffffff',
    fontSize: 14.5,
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
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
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
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  canvas: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 12,
  },
  navBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: 999,
    borderCurve: 'continuous',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  navBtnText: {
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '600',
  },
});
