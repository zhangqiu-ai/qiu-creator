import { BlurView } from 'expo-blur';
import React from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/theme';
import { useReduceTransparency } from './LiquidGlassView';

const TOP_ALPHA_STEPS = [
  1, 0.99, 0.96, 0.91, 0.84, 0.74, 0.62, 0.5, 0.38, 0.27, 0.17, 0.09, 0.04, 0.01,
] as const;

const BOTTOM_ALPHA_STEPS = [...TOP_ALPHA_STEPS].reverse();

function hexToRgba(color: string, alpha: number): string {
  const trimmed = color.trim();
  if (trimmed.startsWith('#')) {
    const raw = trimmed.slice(1);
    const full =
      raw.length === 3
        ? raw
            .split('')
            .map((ch) => ch + ch)
            .join('')
        : raw;
    if (full.length === 6) {
      const r = Number.parseInt(full.slice(0, 2), 16);
      const g = Number.parseInt(full.slice(2, 4), 16);
      const b = Number.parseInt(full.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
    }
  }
  return trimmed;
}

export interface ProgressiveBlurOverlayProps {
  /** Edge to anchor the progressive blur veil. Defaults to `'top'`. */
  edge?: 'top' | 'bottom';
  /**
   * Canvas hex color to dissolve into (e.g. `'#FCFCFC'`, `'#F3F3F3'`, `'#000000'`).
   * Defaults to `'#000000'` in dark mode and `'#FCFCFC'` in light mode.
   */
  canvasColor?: string;
  /**
   * Total veil height in points.
   * Defaults to `insets.top + 68` for `edge="top"` and `insets.bottom + 84` for `edge="bottom"`.
   */
  height?: number;
  /** Optional container positioning style. */
  style?: StyleProp<ViewStyle>;
  /** Optional testID. */
  testID?: string;
}

/**
 * Reusable top & bottom progressive blur veil overlay.
 * Combines subtle layered native `BlurView` (when Reduce Transparency is off) with
 * a smooth multi-step canvas-color fade so scrolling content dissolves softly behind
 * floating buttons, composers, and tab bars with zero hard cut line.
 */
export function ProgressiveBlurOverlay({
  edge = 'top',
  canvasColor,
  height,
  style,
  testID,
}: ProgressiveBlurOverlayProps): React.JSX.Element {
  const {
    theme: { isDark },
  } = useTheme();
  const insets = useSafeAreaInsets();
  const reduceTransparency = useReduceTransparency();

  const resolvedCanvas = canvasColor ?? (isDark ? '#000000' : '#FCFCFC');
  const resolvedHeight =
    height ?? (edge === 'top' ? insets.top + 68 : Math.max(insets.bottom, 16) + 76);
  const steps = edge === 'top' ? TOP_ALPHA_STEPS : BOTTOM_ALPHA_STEPS;
  const edgeAnchor = edge === 'top' ? styles.top : styles.bottom;
  const blurTint = isDark ? 'dark' : 'light';
  const showBlur = !reduceTransparency && Platform.OS === 'ios';

  return (
    <View
      pointerEvents="none"
      testID={testID}
      style={[styles.container, edgeAnchor, { height: resolvedHeight }, style]}
    >
      {showBlur && (
        <>
          <BlurView
            pointerEvents="none"
            tint={blurTint}
            intensity={10}
            style={[styles.blurBand, edgeAnchor, styles.blurOuter]}
          />
          <BlurView
            pointerEvents="none"
            tint={blurTint}
            intensity={18}
            style={[styles.blurBand, edgeAnchor, styles.blurInner]}
          />
        </>
      )}
      <View pointerEvents="none" style={styles.gradientColumn}>
        {steps.map((alpha, idx) => (
          <View
            key={idx}
            style={[styles.strip, { backgroundColor: hexToRgba(resolvedCanvas, alpha) }]}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  top: {
    top: 0,
  },
  bottom: {
    bottom: 0,
  },
  blurBand: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  blurOuter: {
    height: '58%',
  },
  blurInner: {
    height: '36%',
  },
  gradientColumn: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'column',
  },
  strip: {
    flex: 1,
  },
});
