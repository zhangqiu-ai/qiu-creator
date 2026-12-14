/*
 * The layers of a progressive blur veil (ProgressiveBlurOverlay): masked blur layers that grow
 * towards the edge, and a page-colour gradient over them. Pure, so tests can check that the
 * blur is what hides the content and the colour wash never covers it.
 */

export type VeilEdge = 'top' | 'bottom';

/** [fraction of the veil's height from its edge, alpha]. */
export type VeilStop = readonly [number, number];

export interface VeilBlurLayer {
  intensity: number;
  /** Fully blurred from the edge to here (fraction of the veil's height)… */
  solid: number;
  /** …then fading out by here. */
  clear: number;
  /** The layer's mask from the edge inwards: 1 is full blur, 0 none. */
  mask: readonly VeilStop[];
}

export interface VeilPlan {
  showBlur: boolean;
  layers: readonly VeilBlurLayer[];
  fade: readonly VeilStop[];
}

/**
 * Blur layers from the edge inwards: each is opaque up to `solid` and fades out by `clear`.
 * Stacked, the blur grows continuously towards the edge, so text turns to fog without a band.
 */
const BLUR_LAYERS = [
  { intensity: 10, solid: 0.55, clear: 1, holdClear: 1 },
  { intensity: 22, solid: 0.35, clear: 0.8, holdClear: 0.9 },
  { intensity: 40, solid: 0.15, clear: 0.55, holdClear: 0.8 },
] as const;

/** Samples of a layer's fade below a header; enough that the gradient reads as a curve. */
const EASE_SAMPLES = 8;

/**
 * How far into the veil the blur reaches. At the bottom only the band below the composer is
 * blurred: the composer is glass and refracts what is behind it itself, and blurring a blue
 * bubble there smeared it into a glow.
 */
const BLUR_REACH: Readonly<Record<VeilEdge, number>> = { top: 1, bottom: 0.5 };

const FADE_STOPS: Readonly<Record<VeilEdge, readonly VeilStop[]>> = {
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
 * Under a header (`hold`): the blur does the hiding. The page colour is only a haze, densest
 * behind the status bar so the clock stays legible, light through the header so blurred text
 * and bubble colour read as fog (a dense wash here turned dark mode into a black band). It is
 * gone by `hazeEnd`, while the blur keeps fading below it.
 */
function heldFade(hold: number, hazeEnd: number): readonly VeilStop[] {
  const stops: VeilStop[] = [
    [0, 0.6],
    [hold * 0.5, 0.36],
    [hold, 0.22],
    [hold + (hazeEnd - hold) * 0.5, 0.08],
    [hazeEnd, 0],
  ];
  if (hazeEnd < 1) stops.push([1, 0]);
  return stops;
}

/**
 * Every layer stays at full blur through the hold, then eases out over the rest of the veil
 * (≥ 28pt) along a smoothstep. It must leave the hold with no slope: wherever the blur starts
 * dropping abruptly, sharp text switches on and reads as a line cutting the glyphs in half.
 */
function heldLayers(hold: number): VeilBlurLayer[] {
  return BLUR_LAYERS.map((layer) => {
    const clear = hold + (1 - hold) * layer.holdClear;
    const mask: VeilStop[] = [
      [0, 1],
      [hold, 1],
    ];
    for (let i = 1; i <= EASE_SAMPLES; i++) {
      const t = i / EASE_SAMPLES;
      mask.push([hold + (clear - hold) * t, 1 - t * t * (3 - 2 * t)]);
    }
    if (clear < 1) mask.push([1, 0]);
    return { intensity: layer.intensity, solid: hold, clear, mask };
  });
}

export function progressiveVeil({
  edge,
  hold,
  hazeEnd = 1,
  reduceTransparency,
  ios,
}: {
  edge: VeilEdge;
  hold?: number;
  /** Where the page-colour haze is gone (fraction), when it should end before the blur does. */
  hazeEnd?: number;
  reduceTransparency: boolean;
  ios: boolean;
}): VeilPlan {
  const base = hold === undefined ? FADE_STOPS[edge] : heldFade(hold, hazeEnd);
  // Without blur the colour has to hide the content alone (the clear end stays clear).
  const boost = hold === undefined ? 0.08 : 0.4;
  const fade = reduceTransparency
    ? base.map(([at, alpha]): VeilStop => [
        at,
        hold !== undefined && alpha === 0 ? 0 : Math.min(1, alpha + boost),
      ])
    : base;
  const layers =
    hold === undefined
      ? BLUR_LAYERS.map((layer) => {
          const solid = layer.solid * BLUR_REACH[edge];
          const clear = layer.clear * BLUR_REACH[edge];
          const mask: VeilStop[] = [
            [0, 1],
            [solid, 1],
            [clear, 0],
          ];
          return { intensity: layer.intensity, solid, clear, mask };
        })
      : heldLayers(hold);
  return { showBlur: !reduceTransparency && ios, layers, fade };
}
