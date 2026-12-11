import { BlurView, type BlurTint } from 'expo-blur';
import {
  GlassContainer,
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from 'expo-glass-effect';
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
 * Runtime check for Apple's native iOS 26/27 `UIGlassEffect` API via `expo-glass-effect`.
 * Guards both `isLiquidGlassAvailable()` and `isGlassEffectAPIAvailable()` so older iOS
 * releases and early beta runtimes cleanly fall back to `BlurView`.
 */
export function canUseNativeLiquidGlass(): boolean {
  if (Platform.OS !== 'ios') return false;
  try {
    return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
  } catch {
    return false;
  }
}

/**
 * Subscribe to the system "Reduce Transparency" accessibility setting.
 * When enabled, Liquid Glass surfaces fall back to 100% opaque high-contrast
 * surfaces with zero glass/blur overhead.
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
   * - `true`: deeper floating shadow (`glass.shadowFloating`, for tab bar / composer / sidebar).
   * - `false`: tighter pill shadow (`glass.shadowPill`, for header pills / icon buttons).
   */
  elevated?: boolean;
  /**
   * Enables Apple's native interactive `UIGlassEffect` specular response on touch (iOS 26+).
   * Defaults to `false`.
   */
  isInteractive?: boolean;
  /** Optional semantic tint overlay (e.g. subtle error tint on offline ConnectionPill). */
  tintColor?: string;
  /** Style applied to the outer shadow-bearing container (never put `overflow: 'hidden'` here). */
  style?: StyleProp<ViewStyle>;
  /** Style applied to the inner clipped content container. */
  contentStyle?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

/**
 * Shadow-safe Liquid Glass surface for iOS/iPadOS (`docs/design/mobile-liquid-glass.md`).
 * - On iOS 26+ (when Reduce Transparency is off): renders Apple's genuine `UIGlassEffect`
 *   via `expo-glass-effect` `<GlassView>` with real-time optical refraction, specular rim,
 *   interactive highlight, and explicit `colorScheme` sync.
 * - On older iOS or non-iOS: falls back cleanly to `<BlurView>` (`systemChromeMaterial*`)
 *   with adaptive translucent tint and hairline top specular sheen.
 * - Under Reduce Transparency: degrades to opaque `#FFFFFF` / `#1C1C1E` + `1pt borderControl`.
 */
export function LiquidGlassView({
  variant = 'regular',
  radius = 20,
  elevated = true,
  isInteractive = false,
  tintColor,
  style,
  contentStyle,
  children,
}: LiquidGlassViewProps): React.JSX.Element {
  const { theme } = useTheme();
  const { isDark, scheme, v2 } = theme;
  const reduceTransparency = useReduceTransparency();
  const useRealGlass = !reduceTransparency && canUseNativeLiquidGlass();

  const shadowStyle: ViewStyle = reduceTransparency
    ? elevated
      ? {
          shadowColor: '#000000',
          shadowOpacity: isDark ? 0.28 : 0.06,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
        }
      : {}
    : elevated
      ? {
          shadowColor: '#000000',
          shadowOpacity: isDark ? 0.42 : 0.09,
          shadowRadius: isDark ? 24 : 20,
          shadowOffset: { width: 0, height: isDark ? 10 : 8 },
        }
      : {
          shadowColor: '#000000',
          shadowOpacity: isDark ? 0.28 : 0.06,
          shadowRadius: isDark ? 12 : 10,
          shadowOffset: { width: 0, height: isDark ? 4 : 3 },
        };

  if (useRealGlass) {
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
        <GlassView
          glassEffectStyle={variant}
          isInteractive={isInteractive}
          tintColor={tintColor}
          colorScheme={scheme}
          style={[
            styles.inner,
            {
              borderRadius: radius,
              borderCurve: 'continuous',
            },
            contentStyle,
          ]}
        >
          {children}
        </GlassView>
      </View>
    );
  }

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
    variant === 'regular' ? (isDark ? '#1C1C1E' : '#FFFFFF') : isDark ? '#1C1C1E' : '#F2F2F7';

  const translucentFill =
    tintColor ??
    (variant === 'regular'
      ? isDark
        ? 'rgba(28, 28, 30, 0.72)'
        : 'rgba(255, 255, 255, 0.76)'
      : isDark
        ? 'rgba(16, 16, 20, 0.36)'
        : 'rgba(255, 255, 255, 0.38)');

  const rimBorderColor = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(60, 60, 67, 0.10)';
  const topSheenColor = isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.90)';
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
 * (`docs/design/mobile-liquid-glass.md` §5.3). Uses native `GlassContainer` on iOS 26+
 * so sibling glass elements merge optically when close.
 */
export function LiquidGlassGroup({
  spacing = 10,
  direction = 'row',
  style,
  children,
}: LiquidGlassGroupProps): React.JSX.Element {
  const reduceTransparency = useReduceTransparency();
  const useRealGlass = !reduceTransparency && canUseNativeLiquidGlass();

  if (useRealGlass) {
    return (
      <GlassContainer
        spacing={spacing}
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
      </GlassContainer>
    );
  }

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
