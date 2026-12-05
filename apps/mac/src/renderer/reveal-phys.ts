/*
 * QC-210 頁間 reveal: every knob of the pen and eraser, as the approved prototype
 * has them (PT-20261205-001 `PHYS`, YjTiming). Springs are stiffness `k` and
 * damping `c` per second²; times are ms; lengths are CSS px.
 */
export const PHYS = {
  pen: {
    k: 420,
    c: 34,
    zk: 1600,
    zc: 64,
    tilt: 30,
    lean: 0.02,
    leanMax: 9,
    lift: 5,
    press: 1,
    micro: 0.5,
  },
  draft: { strokeMs: 260, gapMs: 90, breatheEveryMs: 2400, breatheMs: 420 },
  glyphMs: 44,
  punctMs: 24,
  /** Fresh ink, settling to the text colour. */
  ink: { rgb: [14, 12, 20] as const, ms: 380, wet: 0.55 },
  eraser: {
    w: 24,
    amp: 30,
    periodMs: 84,
    hold: 0.18,
    k: 1300,
    c: 62,
    strokesToClear: 1.9,
    msPerPx: 2.5,
    minMs: 420,
    maxMs: 820,
    tailMs: 110,
    residual: 0.08,
    residualMs: 260,
    blurMax: 1.5,
    crumbs: 10,
  },
  /** A short sentence never plays longer than this; what is left settles at once. */
  budgetMs: 1200,
  liftMs: 170,
  /** The drafting nib shows only when the rewrite takes longer than this. */
  draftAfterMs: 300,
  /** The fallback's single fade, and how long its block mark stays. */
  blockFadeMs: 240,
  blockMarkMs: 1200,
  /** Reduced motion and lite: the static range line stays this long. */
  staticMs: 1200,
} as const;
