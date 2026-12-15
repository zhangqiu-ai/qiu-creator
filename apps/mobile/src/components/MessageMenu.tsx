import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import {
  layoutMessageMenu,
  menuBubbleFrame,
  menuOriginalHeld,
  type MenuHoldEvent,
  type MenuRect,
} from '../lib/messageMenuLayout';
import { useReducedMotion } from '../lib/useReducedMotion';
import { chatPalette } from '../theme/chatPalette';
import { useTheme } from '../theme/theme';
import { LiquidGlassView, canUseNativeLiquidGlass, useReduceTransparency } from './LiquidGlassView';
import { SymbolIcon } from './SymbolIcon';

export interface MessageMenuEntry {
  key: string;
  label: string;
  icon: React.ComponentProps<typeof SymbolIcon>['name'];
  destructive?: boolean;
  onPress: () => void;
}

export const MENU_CARD_WIDTH = 236;
export const MENU_ROW_HEIGHT = 48;
const CARD_PADDING = 6;
const OPEN_SPRING = { damping: 20, stiffness: 280, mass: 0.85 } as const;
/** How far the dimming goes, per theme (the page stays visible behind it). */
const DIM = { dark: 0.55, light: 0.32 } as const;
/** The lifted bubble grows by this much. */
const LIFT = 0.03;
const FADE_FOOT = 56;
/** A drag down this far closes the menu; a touch that barely moves is a tap. */
const DRAG_CLOSE = 36;
const TAP_SLOP = 8;

export function menuCardHeight(count: number): number {
  return count * MENU_ROW_HEIGHT + CARD_PADDING * 2;
}

/**
 * The menu over a message (mobile-message-menu): the screen dims (header, composer and tabs
 * too), the pressed bubble stays where it is at full brightness, lifted a little, and a glass
 * card with the actions grows out from its side. A tap outside, a drag down or VoiceOver's
 * escape closes it; an action runs once the card has folded away and the bubble is back.
 */
export function MessageMenu({
  open,
  bubble,
  side,
  entries,
  bubbleStyle,
  bubbleColor,
  title,
  onDismiss,
  onClosed,
  onHold,
  children,
}: {
  open: boolean;
  bubble: MenuRect;
  side: 'left' | 'right';
  entries: readonly MessageMenuEntry[];
  /** The bubble's own look (background, padding, radius); the menu sizes it. */
  bubbleStyle: StyleProp<ViewStyle>;
  bubbleColor: string;
  title: string;
  onDismiss: () => void;
  /** After the closing animation, once the overlay is gone. */
  onClosed: () => void;
  /**
   * Whether the message in the list should be hidden behind the menu: true only once the
   * overlay is really on screen (Modal's onShow), false again before the overlay leaves, so
   * no frame has neither. Never true if the menu is dismissed before it showed.
   */
  onHold: (held: boolean) => void;
  children: React.ReactNode;
}): React.JSX.Element | null {
  const {
    theme: { isDark, colors },
  } = useTheme();
  const reduced = useReducedMotion();
  const reduceTransparency = useReduceTransparency();
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const chat = chatPalette(isDark);
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(open);
  const shown = useRef(open);
  const closed = useRef(onClosed);
  closed.current = onClosed;
  const hold = useRef(onHold);
  hold.current = onHold;
  // The Modal's content is on screen (onShow); until then the message is still in the list.
  const [ready, setReady] = useState(false);
  // The keyboard's height when the menu opens: the card must stay above it.
  const [keyboard] = useState(() => Keyboard.metrics()?.height ?? 0);

  useEffect(() => {
    const note = (event: MenuHoldEvent) => {
      const held = menuOriginalHeld(event, reduced);
      if (held !== null) hold.current(held);
    };
    const finish = () => {
      shown.current = false;
      // The message comes back first; the overlay leaves two frames later, over an identical
      // picture (the bubble is at its own place, unlifted, the dim at zero).
      note('finished');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setMounted(false);
          closed.current();
        });
      });
    };
    if (open) {
      shown.current = true;
      setMounted(true);
      if (!ready) return;
      note('shown');
      progress.value = reduced
        ? withTiming(1, { duration: 140 }, (done) => {
            if (done) scheduleOnRN(note, 'opened');
          })
        : withSpring(1, OPEN_SPRING);
    } else if (shown.current) {
      if (!ready) {
        // Dismissed before it showed: nothing was hidden and there is nothing to fold.
        finish();
        return;
      }
      note('closing');
      progress.value = withTiming(
        0,
        { duration: reduced ? 120 : 170, easing: Easing.out(Easing.cubic) },
        (done) => {
          if (done) scheduleOnRN(finish);
        },
      );
    }
  }, [open, ready, reduced, progress]);

  const layout = useMemo(
    () =>
      layoutMessageMenu({
        bubble,
        side,
        screen: { w: screen.width, h: screen.height },
        insets,
        keyboard,
        card: { w: MENU_CARD_WIDTH, h: menuCardHeight(entries.length) },
      }),
    [bubble, entries.length, insets, keyboard, screen.height, screen.width, side],
  );

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderRelease: (_event, gesture) => {
          if (
            gesture.dy > DRAG_CLOSE ||
            (Math.abs(gesture.dx) < TAP_SLOP && Math.abs(gesture.dy) < TAP_SLOP)
          )
            onDismiss();
        },
      }),
    [onDismiss],
  );

  const dimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 1], [0, isDark ? DIM.dark : DIM.light], 'clamp'),
  }));
  const bubbleAnim = useAnimatedStyle(() => {
    const frame = menuBubbleFrame(bubble, layout, progress.value, reduced);
    return {
      top: frame.top,
      height: frame.height,
      opacity: frame.opacity,
      transform: [{ scale: 1 + (reduced ? 0 : LIFT) * Math.min(1, progress.value) }],
    };
  });
  const fadeAnim = useAnimatedStyle(() => ({ opacity: Math.min(1, progress.value) }));
  const cardAnim = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.3, 1], [0, 1, 1], 'clamp'),
    transform: reduced
      ? []
      : [
          { scaleX: interpolate(progress.value, [0, 1], [0.4, 1]) },
          { scaleY: interpolate(progress.value, [0, 1], [0.2, 1]) },
        ],
  }));

  if (!mounted) return null;
  const realGlass = !reduceTransparency && canUseNativeLiquidGlass();
  const fadeColor = /^#[0-9a-f]{6}$/iu.test(bubbleColor) ? `${bubbleColor}00` : 'transparent';

  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      onRequestClose={onDismiss}
      onShow={() => {
        setReady(true);
      }}
    >
      <View style={StyleSheet.absoluteFill} {...pan.panHandlers} testID="message-menu-backdrop">
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.dim, dimStyle]}
        />
      </View>
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          styles.bubble,
          {
            left: bubble.x,
            width: bubble.w,
          },
          bubbleAnim,
        ]}
      >
        <View style={[bubbleStyle, styles.bubbleBody, { width: bubble.w }]}>{children}</View>
        {layout.clipped && (
          <Animated.View pointerEvents="none" style={[styles.fade, fadeAnim]}>
            <LinearGradient colors={[fadeColor, bubbleColor]} style={StyleSheet.absoluteFill} />
          </Animated.View>
        )}
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        onAccessibilityEscape={onDismiss}
        style={[
          styles.cardShadow,
          {
            left: layout.cardLeft,
            top: layout.cardTop,
            width: MENU_CARD_WIDTH,
            transformOrigin: `${layout.origin.x}px ${layout.origin.y}px`,
            shadowOpacity: isDark ? 0.4 : 0.16,
          },
          cardAnim,
        ]}
      >
        <LiquidGlassView
          radius={27}
          elevated={false}
          tintColor={realGlass ? undefined : chat.glass}
          contentStyle={styles.card}
        >
          <View accessibilityRole="menu" accessibilityLabel={title}>
            {entries.map((entry) => (
              <Pressable
                key={entry.key}
                accessibilityRole="menuitem"
                accessibilityLabel={entry.label}
                testID={`message-menu-${entry.key}`}
                onPress={entry.onPress}
                style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.fill }]}
              >
                <View style={styles.icon}>
                  <SymbolIcon
                    name={entry.icon}
                    size={19}
                    color={entry.destructive === true ? colors.bad : chat.icon}
                  />
                </View>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.label,
                    { color: entry.destructive === true ? colors.bad : chat.assistantText },
                  ]}
                >
                  {entry.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </LiquidGlassView>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  dim: { backgroundColor: '#000000' },
  bubble: { position: 'absolute', overflow: 'hidden', borderRadius: 24, borderCurve: 'continuous' },
  bubbleBody: { position: 'absolute', top: 0, left: 0, alignSelf: 'auto', maxWidth: undefined },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: FADE_FOOT },
  cardShadow: {
    position: 'absolute',
    borderRadius: 27,
    borderCurve: 'continuous',
    shadowColor: '#000000',
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
  },
  card: { padding: CARD_PADDING },
  row: {
    minHeight: MENU_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingLeft: 18,
    paddingRight: 16,
    borderRadius: 21,
    borderCurve: 'continuous',
  },
  icon: { width: 22, alignItems: 'center' },
  label: { flex: 1, fontSize: 17 },
});
