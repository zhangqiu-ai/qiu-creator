import { Image } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale, t } from '../i18n';
import { hapticLight, hapticSelection } from '../lib/haptics';
import { SymbolIcon } from './SymbolIcon';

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

  useEffect(() => {
    if (visible) {
      const clamped = Math.max(0, Math.min(initialIndex, Math.max(0, items.length - 1)));
      setIndex(clamped);
    }
  }, [visible, initialIndex, items.length]);

  const current = items[index] ?? null;
  const hasMultiple = items.length > 1;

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
      <View style={styles.backdrop}>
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
          </View>
          <Pressable
            onPress={() => {
              hapticLight();
              onClose();
            }}
            hitSlop={4}
            accessibilityLabel={t('mobile.mediaClosePreviewA11y')}
            style={({ pressed }) => [styles.closeBtn, { opacity: pressed ? 0.72 : 1 }]}
          >
            <SymbolIcon name="xmark" size={16} color="#ffffff" weight="semibold" />
          </Pressable>
        </View>

        {/* Image canvas */}
        <Pressable style={styles.canvas} onPress={onClose}>
          {current !== null && (
            <Image
              source={{ uri: current.uri }}
              style={{ width: width - 16, height: height * 0.72 }}
              contentFit="contain"
              transition={150}
            />
          )}
        </Pressable>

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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 12,
  },
  captionWrap: {
    flex: 1,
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
