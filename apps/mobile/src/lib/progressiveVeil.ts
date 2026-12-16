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

/**
 * The same haze on a page of pictures: it stays dense behind the whole clock and battery, which
 * a bright cover (a dark one in light mode) would swallow, and still ends where `heldFade` does.
 */
function picturesFade(hazeEnd: number): readonly VeilStop[] {
  return [
    [0, 0.62],
    [hazeEnd * 0.68, 0.56],
    [hazeEnd, 0],
    [1, 0],
  ];
}

/**
 * Under the floating tab bar alone (`dock`): what scrolls there stays visible as blurred colour,
 * with just enough page colour for the icons to read on a white or a black picture.
 */
const DOCK_FADE: readonly VeilStop[] = [
  [0, 0.56],
  [0.55, 0.5],
  [0.8, 0.18],
  [1, 0],
];

/** The dock without blur: page colour alone under the icons, easing out above them. */
const DOCK_COVER: readonly VeilStop[] = [
  [0, 1],
  [0.6, 0.96],
  [1, 0],
];

/**
 * The header veil of every page that scrolls under the status bar, as the Bot page has it: it
 * ends just under the status bar's inset plus a row of floating controls.
 */
export function headerVeil(topInset: number): { height: number; hold: number; hazeEnd: number } {
  const height = topInset + HEADER_VEIL_BELOW_INSET;
  return { height, hold: (topInset * 0.5) / height, hazeEnd: topInset / height };
}
const HEADER_VEIL_BELOW_INSET = 52;

/** Reduce Transparency under a header: page colour alone, densest at the edge. */
const HELD_COVER: readonly VeilStop[] = [
  [0, 0.96],
  [0.9, 0.9],
  [1, 0],
];

/**
 * Under a header the blur is a cascade of thin layers, each a small blur of what is under it
 * (so n layers on top of each other blur like one big radius). The layer `k` of `HELD_LAYERS`
 * is fully on from the edge down to its own depth and fades out over a short stretch, so
 * wherever the veil is, at most two neighbouring levels of blur mix, and a sharp glyph is
 * never blended with a large-radius blur (that read as a crisp stroke in a halo). The
 * deepest layer reaches `hold`; the shallowest is gone at the veil's end.
 */
export const HELD_LAYERS = 8;
/** Each layer's blur: small, so its radius and its material tint stay small. */
export const HELD_INTENSITY = 3;
/** A layer fades over this many layer spacings. */
const HELD_RAMP_SPACINGS = 2;
/** Samples of one layer's short fade-in (a smoothstep). */
const HELD_RAMP_SAMPLES = 5;

function heldLayers(hold: number): VeilBlurLayer[] {
  // Layer k (0 = widest) is on down to `solid` and gone `ramp` later; its fade is twice the
  // spacing between layers, so only neighbouring levels of blur ever overlap.
  const spacing = (1 - hold) / (HELD_LAYERS + 1);
  const ramp = spacing * HELD_RAMP_SPACINGS;
  return Array.from({ length: HELD_LAYERS }, (_, index) => {
    const solid = 1 - ramp - index * spacing;
    const mask: VeilStop[] = [
      [0, 1],
      [solid, 1],
    ];
    for (let i = 1; i <= HELD_RAMP_SAMPLES; i++) {
      const t = i / HELD_RAMP_SAMPLES;
      mask.push([Math.min(1, solid + ramp * t), 1 - t * t * (3 - 2 * t)]);
    }
    return { intensity: HELD_INTENSITY, solid, clear: Math.min(1, solid + ramp), mask };
  });
}

function blurLayers(reach: number): VeilBlurLayer[] {
  return BLUR_LAYERS.map((layer) => {
    const solid = layer.solid * reach;
    const clear = layer.clear * reach;
    return {
      intensity: layer.intensity,
      solid,
      clear,
      mask: [
        [0, 1],
        [solid, 1],
        [clear, 0],
      ],
    };
  });
}

export function progressiveVeil({
  edge,
  hold,
  hazeEnd = 1,
  dock = false,
  pictures = false,
  reduceTransparency,
  ios,
}: {
  edge: VeilEdge;
  hold?: number;
  /** Where the page-colour haze is gone (fraction), when it should end before the blur does. */
  hazeEnd?: number;
  /** Under the tab bar with nothing else floating above it. */
  dock?: boolean;
  /** With `hold`: pictures scroll under the status bar, not bubbles. */
  pictures?: boolean;
  reduceTransparency: boolean;
  ios: boolean;
}): VeilPlan {
  const showBlur = !reduceTransparency && ios;
  if (dock) {
    return { showBlur, layers: blurLayers(1), fade: showBlur ? DOCK_FADE : DOCK_COVER };
  }
  const base =
    hold === undefined ? FADE_STOPS[edge] : pictures ? picturesFade(hazeEnd) : heldFade(hazeEnd);
  // Without blur the colour has to hide the content alone. Under a header it then covers it
  // right down to the end of the veil and eases out there (the clear end stays clear).
  const boost = 0.08;
  const fade = !reduceTransparency
    ? base
    : hold === undefined
      ? base.map(([at, alpha]): VeilStop => [at, Math.min(1, alpha + boost)])
      : HELD_COVER;
  const layers = hold === undefined ? blurLayers(BLUR_REACH[edge]) : heldLayers(hold);
  return { showBlur, layers, fade };
}
