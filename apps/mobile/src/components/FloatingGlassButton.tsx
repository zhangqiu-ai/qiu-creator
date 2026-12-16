import React from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { chatPalette } from '../theme/chatPalette';
import { useTheme } from '../theme/theme';
import { canUseNativeLiquidGlass, LiquidGlassView, useReduceTransparency } from './LiquidGlassView';

/** Standard top offset below safe-area inset so all floating headers align at y ≈ 62pt on Pro Max. */
export const FLOATING_HEADER_TOP_OFFSET = 8;

/** Standard circular floating glass button diameter (44×44pt). */
export const FLOATING_BUTTON_SIZE = 44;

/** Combined header row height (offset + button size). */
export const FLOATING_HEADER_HEIGHT = FLOATING_HEADER_TOP_OFFSET + FLOATING_BUTTON_SIZE;

/**
 * Over pictures, system glass turns light on a white one and dark on a black one, whatever the
 * theme, and swallows the icon on it. A tint of the theme's own glass keeps its side.
 */
const overPicturesTint = (isDark: boolean) =>
  isDark ? 'rgba(40, 40, 40, 0.6)' : 'rgba(255, 255, 255, 0.6)';

export interface FloatingGlassButtonProps {
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
  testID?: string;
  disabled?: boolean;
  size?: number;
  /** Pictures scroll under the button. */
  overPictures?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * 44×44pt circular ChatGPT-style floating glass button with hairline rim
 * and soft ambient shadow.
 */
export function FloatingGlassButton({
  onPress,
  onLongPress,
  accessibilityLabel,
  accessibilityHint,
  testID,
  disabled = false,
  size = FLOATING_BUTTON_SIZE,
  overPictures = false,
  style,
  contentStyle,
  children,
}: FloatingGlassButtonProps): React.JSX.Element {
  const {
    theme: { isDark },
  } = useTheme();
  const reduceTransparency = useReduceTransparency();

  const chat = chatPalette(isDark);
  const surfaceBg = reduceTransparency ? (isDark ? '#282828' : '#FFFFFF') : chat.glass;
  const borderColor = chat.glassBorder;
  const radius = size / 2;
  // System glass (as the composer): refraction and its own rim, nothing painted over it.
  const realGlass = !reduceTransparency && canUseNativeLiquidGlass();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled }}
      testID={testID}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.shadowShell,
        {
          borderRadius: radius,
          shadowOpacity: chat.glassShadowOpacity,
          opacity: disabled ? 0.45 : pressed ? 0.72 : 1,
          transform: [{ scale: pressed ? 0.96 : 1 }],
        },
        style,
      ]}
    >
      <LiquidGlassView
        radius={radius}
        elevated={false}
        isInteractive
        tintColor={realGlass ? (overPictures ? overPicturesTint(isDark) : undefined) : surfaceBg}
        contentStyle={[
          styles.buttonContent,
          { width: size, height: size, borderRadius: radius },
          realGlass ? null : { backgroundColor: surfaceBg, borderWidth: 0.5, borderColor },
          contentStyle,
        ]}
      >
        {children}
      </LiquidGlassView>
    </Pressable>
  );
}

/**
 * A glass capsule that holds several controls, of the same height and material as the round
 * button, for pages whose content is pictures.
 */
export function FloatingGlassCapsule({
  style,
  contentStyle,
  children,
  ...a11y
}: {
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
} & Pick<ViewProps, 'accessibilityRole' | 'accessibilityLabel' | 'testID'>): React.JSX.Element {
  const {
    theme: { isDark },
  } = useTheme();
  const reduceTransparency = useReduceTransparency();
  const chat = chatPalette(isDark);
  const surfaceBg = reduceTransparency ? (isDark ? '#282828' : '#FFFFFF') : chat.glass;
  const radius = FLOATING_BUTTON_SIZE / 2;
  const realGlass = !reduceTransparency && canUseNativeLiquidGlass();
  return (
    <View
      {...a11y}
      style={[
        styles.shadowShell,
        { borderRadius: radius, shadowOpacity: chat.glassShadowOpacity },
        style,
      ]}
    >
      <LiquidGlassView
        radius={radius}
        elevated={false}
        isInteractive
        tintColor={realGlass ? overPicturesTint(isDark) : surfaceBg}
        contentStyle={[
          styles.capsuleContent,
          realGlass
            ? null
            : { backgroundColor: surfaceBg, borderWidth: 0.5, borderColor: chat.glassBorder },
          contentStyle,
        ]}
      >
        {children}
      </LiquidGlassView>
    </View>
  );
}

/** One icon button inside a `FloatingGlassCapsule`, pressed like the round button. */
export function FloatingGlassCapsuleButton({
  accessibilityLabel,
  testID,
  onPress,
  children,
}: {
  accessibilityLabel: string;
  testID?: string;
  onPress: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [
        styles.buttonContent,
        styles.capsuleButton,
        { opacity: pressed ? 0.72 : 1, transform: [{ scale: pressed ? 0.96 : 1 }] },
      ]}
    >
      {children}
    </Pressable>
  );
}

export interface FloatingGlassPillProps {
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  minHeight?: number;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Centered floating glass capsule for header identity (avatar + title) or model/context pills.
 */
export function FloatingGlassPill({
  onPress,
  accessibilityLabel,
  accessibilityHint,
  testID,
  minHeight = 38,
  style,
  contentStyle,
  children,
}: FloatingGlassPillProps): React.JSX.Element {
  const {
    theme: { isDark },
  } = useTheme();
  const reduceTransparency = useReduceTransparency();

  const chat = chatPalette(isDark);
  const surfaceBg = reduceTransparency ? (isDark ? '#282828' : '#FFFFFF') : chat.glass;
  const borderColor = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.08)';
  const radius = minHeight / 2;

  const pillContent = (
    <LiquidGlassView
      radius={radius}
      elevated={false}
      isInteractive={onPress !== undefined}
      tintColor={surfaceBg}
      contentStyle={[
        styles.pillContent,
        {
          minHeight,
          borderRadius: radius,
          backgroundColor: surfaceBg,
          borderWidth: 0.5,
          borderColor,
        },
        contentStyle,
      ]}
    >
      {children}
    </LiquidGlassView>
  );

  if (onPress !== undefined) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        testID={testID}
        hitSlop={4}
        onPress={onPress}
        style={({ pressed }) => [
          styles.shadowShell,
          {
            borderRadius: radius,
            shadowOpacity: chat.glassShadowOpacity,
            opacity: pressed ? 0.72 : 1,
            transform: [{ scale: pressed ? 0.97 : 1 }],
          },
          style,
        ]}
      >
        {pillContent}
      </Pressable>
    );
  }

  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.shadowShell,
        {
          borderRadius: radius,
          shadowOpacity: chat.glassShadowOpacity,
        },
        style,
      ]}
    >
      {pillContent}
    </View>
  );
}

const styles = StyleSheet.create({
  shadowShell: {
    borderCurve: 'continuous',
    shadowColor: '#000000',
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  buttonContent: {
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  capsuleContent: {
    flexDirection: 'row',
    alignItems: 'center',
    height: FLOATING_BUTTON_SIZE,
    borderCurve: 'continuous',
  },
  capsuleButton: {
    width: FLOATING_BUTTON_SIZE,
    height: FLOATING_BUTTON_SIZE,
  },
  pillContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderCurve: 'continuous',
  },
});
