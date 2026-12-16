import RNCMaskedView from '@react-native-masked-view/masked-view';
import { BlurView, type BlurTint } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { progressiveVeil } from '../lib/progressiveVeil';
import { useTheme } from '../theme/theme';
import { useReduceTransparency } from './LiquidGlassView';

// The package's typings bind to another copy of @types/react under pnpm, so TS does not
// take its class as a component; its props are these.
const MaskedView = RNCMaskedView as unknown as React.ComponentType<
  ViewProps & { maskElement: React.ReactElement }
>;

/** At least two entries, as LinearGradient's colours and locations need. */
type Stops<T> = readonly [T, T, ...T[]];
function stops<T>(items: readonly T[]): Stops<T> {
  const [a, b, ...rest] = items;
  if (a === undefined || b === undefined) throw new Error('A gradient needs two stops');
  return [a, b, ...rest];
}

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
   * Canvas hex color to dissolve into (e.g. `'#FFFFFF'`, `'#000000'`).
   * Defaults to `'#000000'` in dark mode and `'#FFFFFF'` in light mode.
   */
  canvasColor?: string;
  /**
   * Total veil height in points.
   * Defaults to `insets.top + 68` for `edge="top"` and `insets.bottom + 84` for `edge="bottom"`.
   */
  height?: number;
  /**
   * Fraction of the veil (from its edge) that stays fully blurred and veiled before it fades:
   * a header puts the bottom of whatever floats in it here, so no sharp text shows around it.
   */
  hold?: number;
  /** With `hold`: where the page-colour haze is gone (fraction); the blur fades to the end. */
  hazeEnd?: number;
  /** Under the tab bar alone: the content's colours stay visible through the blur. */
  dock?: boolean;
  /** With `hold`: pictures scroll under the status bar, so its backing is denser. */
  pictures?: boolean;
  /** Optional container positioning style. */
  style?: StyleProp<ViewStyle>;
  /** Optional testID. */
  testID?: string;
}

/**
 * A progressive blur at the top or bottom edge: content under it blurs more and fades into
 * the page colour the closer it gets to the edge. Gradient-masked blur layers (no hard band),
 * then a gradient of the page colour. With Reduce Transparency it is the colour fade alone.
 */
export function ProgressiveBlurOverlay({
  edge = 'top',
  canvasColor,
  height,
  hold,
  hazeEnd,
  dock,
  pictures,
  style,
  testID,
}: ProgressiveBlurOverlayProps): React.JSX.Element {
  const {
    theme: { isDark },
  } = useTheme();
  const insets = useSafeAreaInsets();
  const reduceTransparency = useReduceTransparency();

  const canvas = canvasColor ?? (isDark ? '#000000' : '#FFFFFF');
  const resolvedHeight =
    height ?? (edge === 'top' ? insets.top + 68 : Math.max(insets.bottom, 16) + 76);
  const { showBlur, layers, fade } = progressiveVeil({
    edge,
    hold,
    hazeEnd,
    dock,
    pictures,
    reduceTransparency,
    ios: Platform.OS === 'ios',
  });
  // Under a header the thinnest material: it keeps a bubble's own grey or blue in the fog, where
  // the plain dark tint blacked it out and made the edge of the blur read as a cut.
  // Every material carries a little tint, and a cascade stacks it: over plain black or white it
  // shows as a grey block. These two add none to an empty page (measured on a device: black
  // stays 0, white 255), so where there is nothing to blur the page keeps its own colour.
  const tint: BlurTint =
    hold === undefined && dock !== true
      ? isDark
        ? 'dark'
        : 'light'
      : isDark
        ? 'systemChromeMaterialDark'
        : 'light';
  // Gradients run from the edge (0) inwards (1).
  const start = edge === 'top' ? { x: 0, y: 0 } : { x: 0, y: 1 };
  const end = edge === 'top' ? { x: 0, y: 1 } : { x: 0, y: 0 };

  return (
    <View
      pointerEvents="none"
      testID={testID}
      style={[
        styles.container,
        edge === 'top' ? styles.top : styles.bottom,
        { height: resolvedHeight },
        style,
      ]}
    >
      {showBlur &&
        layers.map((layer) => (
          <MaskedView
            key={String(layer.solid)}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            maskElement={
              <LinearGradient
                colors={stops(layer.mask.map(([, alpha]) => `rgba(0, 0, 0, ${alpha})`))}
                locations={stops(layer.mask.map(([at]) => at))}
                start={start}
                end={end}
                style={StyleSheet.absoluteFill}
              />
            }
          >
            <BlurView
              pointerEvents="none"
              tint={tint}
              intensity={layer.intensity}
              style={StyleSheet.absoluteFill}
            />
          </MaskedView>
        ))}
      <LinearGradient
        pointerEvents="none"
        colors={stops(fade.map(([, alpha]) => hexToRgba(canvas, alpha)))}
        locations={stops(fade.map(([at]) => at))}
        start={start}
        end={end}
        style={StyleSheet.absoluteFill}
      />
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
});
