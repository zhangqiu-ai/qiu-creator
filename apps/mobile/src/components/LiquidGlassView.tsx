import { BlurView, type BlurTint } from 'expo-blur';
import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useTheme } from '../theme/theme';

export type LiquidGlassVariant = 'regular' | 'clear';

/**
 * Subscribe to the system "Reduce Transparency" accessibility setting.
 * When enabled, Liquid Glass surfaces fall back to 100% opaque high-contrast
 * surfaces with zero BlurView overhead.
 */
export function useReduceTransparency(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((enabled) => {
        if (active) setReduced(enabled);
      })
      .catch(() => undefined);

    const sub = AccessibilityInfo.addEventListener('reduceTransparencyChanged', (enabled) => {
      if (active) setReduced(enabled);
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  return reduced;
}

export interface LiquidGlassViewProps {
  /**
   * - `regular`: default adaptive glass for floating chrome (tab bar, composer, sidebar, pills).
   * - `clear`: high-refraction translucent glass for media overlays & dark stages.
   */
  variant?: LiquidGlassVariant;
  /** Continuous corner radius (`borderCurve: 'continuous'`). Defaults to `20`. */
  radius?: number;
  /**
   * - `true`: deeper floating shadow (`glass.shadowFloating`, for composer bar / sidebar).
   * - `false`: tighter pill shadow (`glass.shadowPill`, for header pills / icon buttons).
   */
  elevated?: boolean;
  /** Optional semantic tint overlay (e.g. subtle error tint on offline ConnectionPill). */
  tintColor?: string;
  /** Style applied to the outer shadow-bearing container (never put `overflow: 'hidden'` here). */
  style?: StyleProp<ViewStyle>;
  /** Style applied to the inner clipped content container. */
  contentStyle?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

/**
 * Shadow-safe double-layer Liquid Glass surface for iOS/iPadOS (`docs/design/mobile-liquid-glass.md`).
 * - Outer `View`: positioning + floating elevation shadow (NO `overflow: 'hidden'`).
 * - Inner `View`: `borderRadius` + `borderCurve: 'continuous'` + `overflow: 'hidden'` +
 *   native `<BlurView>` + adaptive tint overlay + `0.5pt` top-lit specular rim highlight.
 * - Automatically degrades to opaque `#FFFFFF` / `#242429` + `1pt borderControl` under Reduce Transparency.
 */
export function LiquidGlassView({
  variant = 'regular',
  radius = 20,
  elevated = true,
  tintColor,
  style,
  contentStyle,
  children,
}: LiquidGlassViewProps): React.JSX.Element {
  const { theme } = useTheme();
  const { isDark, v2 } = theme;
  const reduceTransparency = useReduceTransparency();

  const blurTint: BlurTint =
    variant === 'regular'
      ? isDark
        ? 'systemChromeMaterialDark'
        : 'systemChromeMaterialLight'
      : isDark
        ? 'systemUltraThinMaterialDark'
        : 'systemUltraThinMaterialLight';

  const blurIntensity = variant === 'regular' ? (isDark ? 64 : 72) : isDark ? 44 : 48;

  const solidFallbackBg =
    variant === 'regular' ? (isDark ? '#242429' : '#FFFFFF') : isDark ? '#202024' : '#F5F5F6';

  const translucentFill =
    tintColor ??
    (variant === 'regular'
      ? isDark
        ? 'rgba(32, 32, 38, 0.68)'
        : 'rgba(255, 255, 255, 0.72)'
      : isDark
        ? 'rgba(16, 16, 20, 0.34)'
        : 'rgba(255, 255, 255, 0.36)');

  const rimBorderColor = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(36, 36, 41, 0.09)';
  const topSheenColor = isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.90)';

  const shadowStyle: ViewStyle = reduceTransparency
    ? elevated
      ? {
          shadowColor: isDark ? '#000000' : '#1C1C20',
          shadowOpacity: isDark ? 0.24 : 0.05,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
        }
      : {}
    : elevated
      ? {
          shadowColor: isDark ? '#000000' : '#1C1C20',
          shadowOpacity: isDark ? 0.38 : 0.08,
          shadowRadius: isDark ? 24 : 20,
          shadowOffset: { width: 0, height: isDark ? 10 : 8 },
        }
      : {
          shadowColor: isDark ? '#000000' : '#1C1C20',
          shadowOpacity: isDark ? 0.28 : 0.06,
          shadowRadius: isDark ? 12 : 10,
          shadowOffset: { width: 0, height: isDark ? 4 : 3 },
        };

  const sheenInset = radius >= 999 ? 14 : Math.max(8, Math.round(radius * 0.35));

  return (
    <View
      style={[
        {
          borderRadius: radius,
          borderCurve: 'continuous',
        },
        shadowStyle,
        style,
      ]}
    >
      <View
        style={[
          styles.inner,
          {
            borderRadius: radius,
            borderCurve: 'continuous',
            backgroundColor: reduceTransparency ? solidFallbackBg : translucentFill,
            borderWidth: reduceTransparency ? 1 : StyleSheet.hairlineWidth,
            borderColor: reduceTransparency ? v2.borderControl : rimBorderColor,
          },
          contentStyle,
        ]}
      >
        {!reduceTransparency && Platform.OS === 'ios' && (
          <BlurView tint={blurTint} intensity={blurIntensity} style={StyleSheet.absoluteFill} />
        )}
        {!reduceTransparency && (
          <View
            pointerEvents="none"
            style={[
              styles.topSheen,
              {
                left: sheenInset,
                right: sheenInset,
                backgroundColor: topSheenColor,
              },
            ]}
          />
        )}
        {children}
      </View>
    </View>
  );
}

export interface LiquidGlassGroupProps {
  /** Spacing between sibling glass controls (`8` in compact headers, `10` in floating overlays). */
  spacing?: number;
  direction?: 'row' | 'column';
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

/**
 * Optical grouping container for 2+ adjacent floating Liquid Glass controls
 * (`docs/design/mobile-liquid-glass.md` §5.3).
 */
export function LiquidGlassGroup({
  spacing = 10,
  direction = 'row',
  style,
  children,
}: LiquidGlassGroupProps): React.JSX.Element {
  return (
    <View
      style={[
        styles.group,
        {
          flexDirection: direction,
          gap: spacing,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  inner: {
    overflow: 'hidden',
  },
  topSheen: {
    position: 'absolute',
    top: 0,
    height: StyleSheet.hairlineWidth,
  },
  group: {
    alignItems: 'center',
  },
});
