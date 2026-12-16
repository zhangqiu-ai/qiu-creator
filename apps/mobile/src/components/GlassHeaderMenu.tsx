import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useReducedMotion } from '../lib/useReducedMotion';
import { chatPalette } from '../theme/chatPalette';
import { useTheme } from '../theme/theme';
import { LiquidGlassView, canUseNativeLiquidGlass, useReduceTransparency } from './LiquidGlassView';
import { SymbolIcon } from './SymbolIcon';

export interface GlassMenuAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GlassMenuEntry {
  key: string;
  label: string;
  icon?: React.ComponentProps<typeof SymbolIcon>['name'];
  /** One of a set of choices: ticked when it is the current one. */
  selected?: boolean;
  /** Starts a new group of items. */
  group?: boolean;
  onPress: () => void;
}

const MENU_WIDTH = 250;
const OPEN_SPRING = { damping: 20, stiffness: 260, mass: 0.9 } as const;

/**
 * A liquid glass menu that grows out of its anchor (the header's Bot): system glass
 * (UIGlassEffect) on iOS 26, a blur otherwise, solid with Reduce Transparency. It opens
 * from a squashed blob at the anchor into the full panel and folds back into it on close.
 * A tap outside, VoiceOver's escape, or choosing an item closes it; the item runs after.
 */
export function GlassHeaderMenu({
  open,
  anchor,
  title,
  items,
  onDismiss,
}: {
  open: boolean;
  anchor: GlassMenuAnchor | null;
  title: string;
  items: GlassMenuEntry[];
  onDismiss: () => void;
}): React.JSX.Element | null {
  const {
    theme: { isDark, colors },
  } = useTheme();
  const reduced = useReducedMotion();
  const reduceTransparency = useReduceTransparency();
  const { width: screenWidth } = useWindowDimensions();
  const chat = chatPalette(isDark);
  const progress = useSharedValue(0);
  // Stays mounted through the closing animation.
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    const unmount = () => {
      setMounted(false);
    };
    if (open) {
      setMounted(true);
      progress.value = reduced ? 1 : withSpring(1, OPEN_SPRING);
    } else if (reduced) {
      progress.value = 0;
      setMounted(false);
    } else {
      progress.value = withTiming(0, { duration: 160 }, (finished) => {
        if (finished) scheduleOnRN(unmount);
      });
    }
  }, [open, reduced, progress]);

  const panelStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.35, 1], [0, 1, 1]),
    transform: [
      { scaleX: interpolate(progress.value, [0, 1], [0.32, 1]) },
      { scaleY: interpolate(progress.value, [0, 1], [0.12, 1]) },
    ],
  }));

  if (!mounted || anchor === null) return null;
  const centreX = anchor.x + anchor.width / 2;
  const left = Math.max(12, Math.min(screenWidth - MENU_WIDTH - 12, centreX - MENU_WIDTH / 2));
  const top = anchor.y + anchor.height + 12;
  // The panel grows out of the anchor: its origin is the anchor's centre on its top edge.
  const originX = centreX - left;
  const realGlass = !reduceTransparency && canUseNativeLiquidGlass();

  return (
    <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={onDismiss}>
      <Pressable
        accessible={false}
        style={StyleSheet.absoluteFill}
        onPress={onDismiss}
        testID="header-menu-backdrop"
      />
      <Animated.View
        accessibilityViewIsModal
        onAccessibilityEscape={onDismiss}
        style={[
          styles.panelShadow,
          {
            left,
            top,
            width: MENU_WIDTH,
            transformOrigin: `${originX}px 0px`,
            shadowOpacity: isDark ? 0.4 : 0.14,
          },
          panelStyle,
        ]}
      >
        <LiquidGlassView
          radius={26}
          elevated={false}
          tintColor={realGlass ? undefined : chat.glass}
          contentStyle={styles.panel}
        >
          <View accessibilityRole="menu" accessibilityLabel={title}>
            {items.map((item, index) => (
              <Pressable
                key={item.key}
                accessibilityRole="menuitem"
                accessibilityLabel={item.label}
                accessibilityState={
                  item.selected === undefined ? undefined : { selected: item.selected }
                }
                testID={`header-menu-${item.key}`}
                onPress={item.onPress}
                style={({ pressed }) => [
                  styles.row,
                  index > 0 && [
                    item.group === true ? styles.group : styles.divider,
                    { borderTopColor: item.group === true ? colors.fill : colors.line },
                  ],
                  pressed && { backgroundColor: colors.fill },
                ]}
              >
                <Text numberOfLines={1} style={[styles.label, { color: chat.assistantText }]}>
                  {item.label}
                </Text>
                {item.icon !== undefined && (
                  <SymbolIcon name={item.icon} size={19} color={chat.icon} />
                )}
                {item.selected === true && (
                  <SymbolIcon name="checkmark" size={17} color={chat.icon} weight="semibold" />
                )}
              </Pressable>
            ))}
          </View>
        </LiquidGlassView>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  panelShadow: {
    position: 'absolute',
    borderRadius: 26,
    borderCurve: 'continuous',
    shadowColor: '#000000',
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
  },
  panel: {
    paddingVertical: 6,
  },
  row: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  group: {
    borderTopWidth: 6,
  },
  label: {
    flex: 1,
    fontSize: 17,
  },
});
