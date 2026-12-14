import RNCMaskedView from '@react-native-masked-view/masked-view';
import { BlurView } from 'expo-blur';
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

/**
 * Blur layers from the edge inwards: each is opaque up to `solid` and fades out by `clear`
 * (fractions of the veil's height from its edge). Stacked, the blur grows continuously
 * towards the edge, so text turns to fog without a band or a line.
 */
const BLUR_LAYERS = [
  { intensity: 10, solid: 0.55, clear: 1, holdClear: 1 },
  { intensity: 22, solid: 0.35, clear: 0.8, holdClear: 1 },
  { intensity: 40, solid: 0.15, clear: 0.55, holdClear: 0.8 },
] as const;

/**
 * How far into the veil the blur reaches. At the bottom only the band below the composer is
 * blurred: the composer is glass and refracts what is behind it itself, and blurring a blue
 * bubble there smeared it into a glow.
 */
const BLUR_REACH: Readonly<Record<'top' | 'bottom', number>> = { top: 1, bottom: 0.5 };

/** The page colour over the blur, as [fraction from the edge, alpha]. */
const FADE_STOPS: Readonly<Record<'top' | 'bottom', readonly (readonly [number, number])[]>> = {
  // Under the status bar and header the content stays faintly visible, as fog.
  top: [
    [0, 0.92],
    [0.25, 0.78],
    [0.5, 0.48],
    [0.75, 0.18],
    [1, 0],
  ],
  // Below the composer the page is clear (the tab bar sits on plain page colour); behind the
  // composer only a light veil, so the messages still refract through its glass.
  bottom: [
    [0, 1],
    [0.47, 0.99],
    [0.54, 0.45],
    [0.8, 0.14],
    [1, 0],
  ],
};

/**
 * With a hold: every layer stays solid through the hold and fades after it (a header puts the
 * bottom of its name pill there), and the page colour stays high through the hold.
 */
function heldLayers(hold: number) {
  return BLUR_LAYERS.map((layer) => ({
    intensity: layer.intensity,
    solid: hold,
    clear: hold + (1 - hold) * layer.holdClear,
  }));
}
function heldFade(hold: number): readonly (readonly [number, number])[] {
  // Dense enough that a blue bubble under the header reads as a faint tint, not a halo.
  return [
    [0, 0.99],
    [hold * 0.85, 0.97],
    [hold, 0.92],
    [hold + (1 - hold) * 0.5, 0.62],
    [1, 0],
  ];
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
  const showBlur = !reduceTransparency && Platform.OS === 'ios';
  // Gradients run from the edge (0) inwards (1).
  const start = edge === 'top' ? { x: 0, y: 0 } : { x: 0, y: 1 };
  const end = edge === 'top' ? { x: 0, y: 1 } : { x: 0, y: 0 };
  const baseStops = hold === undefined ? FADE_STOPS[edge] : heldFade(hold);
  const fadeStops = reduceTransparency
    ? baseStops.map(([at, alpha]) => [at, Math.min(1, alpha + 0.08)] as const)
    : baseStops;
  const layers =
    hold === undefined
      ? BLUR_LAYERS.map((layer) => ({
          ...layer,
          solid: layer.solid * BLUR_REACH[edge],
          clear: layer.clear * BLUR_REACH[edge],
        }))
      : heldLayers(hold);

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
            key={layer.intensity}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            maskElement={
              <LinearGradient
                colors={['#000000', '#000000', 'transparent']}
                locations={[0, layer.solid, layer.clear]}
                start={start}
                end={end}
                style={StyleSheet.absoluteFill}
              />
            }
          >
            <BlurView
              pointerEvents="none"
              tint={isDark ? 'dark' : 'light'}
              intensity={layer.intensity}
              style={StyleSheet.absoluteFill}
            />
          </MaskedView>
        ))}
      <LinearGradient
        pointerEvents="none"
        colors={stops(fadeStops.map(([, alpha]) => hexToRgba(canvas, alpha)))}
        locations={stops(fadeStops.map(([at]) => at))}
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
