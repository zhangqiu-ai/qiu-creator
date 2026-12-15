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
  { intensity: 10, solid: 0.55, clear: 1 },
  { intensity: 22, solid: 0.35, clear: 0.8 },
  { intensity: 40, solid: 0.15, clear: 0.55 },
] as const;

/** Samples of a layer's fade below a header; enough that the gradient reads as a curve. */
const EASE_SAMPLES = 12;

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
 * Under a header (`hold`): the blur does the hiding, so the page colour only backs the status
 * bar (densest at the edge, gone by `hazeEnd`): the clock stays legible and nothing below it
 * is tinted grey or black.
 */
function heldFade(hazeEnd: number): readonly VeilStop[] {
  const stops: VeilStop[] = [
    [0, 0.55],
    [hazeEnd * 0.6, 0.28],
    [hazeEnd, 0],
  ];
  if (hazeEnd < 1) stops.push([1, 0]);
  return stops;
}

/** Reduce Transparency under a header: page colour alone, densest at the edge. */
const HELD_COVER: readonly VeilStop[] = [
  [0, 0.96],
  [0.9, 0.9],
  [1, 0],
];

/**
 * Where each layer stops being fully blurred, as a share of `hold`: the strongest layer lets
 * go first, so the blur weakens continuously from the edge.
 */
const HELD_SOLID = [1, 0.6, 0.25] as const;

/**
 * Every layer eases out along a smoothstep and is gone exactly at the end of the veil. It
 * leaves its solid part with no slope: wherever the blur starts dropping abruptly, sharp text
 * switches on and reads as a line cutting the glyphs in half.
 */
function heldLayers(hold: number): VeilBlurLayer[] {
  return BLUR_LAYERS.map((layer, index) => {
    const solid = hold * (HELD_SOLID[index] ?? 1);
    const mask: VeilStop[] = [
      [0, 1],
      [solid, 1],
    ];
    for (let i = 1; i <= EASE_SAMPLES; i++) {
      const t = i / EASE_SAMPLES;
      mask.push([solid + (1 - solid) * t, 1 - t * t * (3 - 2 * t)]);
    }
    return { intensity: layer.intensity, solid, clear: 1, mask };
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
  const base = hold === undefined ? FADE_STOPS[edge] : heldFade(hazeEnd);
  // Without blur the colour has to hide the content alone. Under a header it then covers it
  // right down to the end of the veil and eases out there (the clear end stays clear).
  const boost = 0.08;
  const fade = !reduceTransparency
    ? base
    : hold === undefined
      ? base.map(([at, alpha]): VeilStop => [at, Math.min(1, alpha + boost)])
      : HELD_COVER;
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
