export type BotLookDirection = 'center' | 'left' | 'right' | 'upLeft' | 'upRight' | 'down';

export interface BotMascotPose {
  direction: BotLookDirection;
  eyeX: number;
  eyeY: number;
  headTiltDeg: number;
  headShiftX: number;
  headShiftY: number;
}

export interface BotBlinkPlan {
  delayMs: number;
  doubleBlink: boolean;
  closeDurationMs: number;
  openDurationMs: number;
  doubleGapMs: number;
  closedScaleY: number;
}

export interface BotGlancePlan {
  delayMs: number;
  pose: BotMascotPose;
  durationMs: number;
}

export type BotPlayfulAction = 'hop' | 'bob';

export interface BotPlayfulPlan {
  delayMs: number;
  action: BotPlayfulAction;
  hopOffsetY: number;
  squishScaleX: number;
  squishScaleY: number;
}

export interface BotMascotMetrics {
  size: number;
  radius: number;
  eyeWidth: number;
  eyeHeight: number;
  eyeRadius: number;
  eyeGap: number;
  scale: number;
}

export const BOT_MASCOT_DEFAULT_SIZE = 24;
export const BOT_MASCOT_DEFAULT_COLOR = '#039CFE';
export const BOT_MASCOT_DEFAULT_EYE_COLOR = '#FFFFFF';

/*
 * Idle tempo (mobile-bot-parity feedback, 2026-12-14): a calm Bot. It blinks every 5–9 s and
 * double-blinks rarely, glances around every 15–25 s, breathes barely visibly (about 1%), and
 * does no playful hops unless someone plays with it. Busy, it is quicker, but never more than
 * twice as quick.
 */
export const BLINK_INTERVAL_RANGE_MS = { min: 5000, max: 9000 } as const;
export const BUSY_BLINK_INTERVAL_RANGE_MS = { min: 2500, max: 4500 } as const;
export const DOUBLE_BLINK_PROBABILITY = 0.08;
/** Breathing: the body grows by this share at the top of a breath (about 1%). */
export const BREATH_SCALE_AMPLITUDE = 0.01;
/** Breathing: how far the body floats up, in 24pt face units. */
export const BREATH_FLOAT_UNITS = 0.25;
/** No idle hops or bobs: the Bot only plays when someone plays with it. */
export const IDLE_PLAYFUL_ENABLED = false;
export const BLINK_CLOSED_SCALE_Y = 0.12;
export const BLINK_CLOSE_DURATION_MS = 65;
export const BLINK_OPEN_DURATION_MS = 75;
export const BLINK_DOUBLE_GAP_MS = 105;

export const GLANCE_INTERVAL_RANGE_MS = { min: 15000, max: 25000 } as const;
export const BUSY_GLANCE_INTERVAL_RANGE_MS = { min: 7500, max: 12500 } as const;

export const PLAYFUL_INTERVAL_RANGE_MS = { min: 6000, max: 11000 } as const;
export const BUSY_PLAYFUL_INTERVAL_RANGE_MS = { min: 4200, max: 7800 } as const;

export const MAX_EYE_OFFSET_X = 2.2;
export const MAX_EYE_OFFSET_Y = 1.5;
export const MAX_HEAD_TILT_DEG = 6;
export const MAX_HEAD_SHIFT_X = 1.0;
export const MAX_HEAD_SHIFT_Y = 0.8;

export const NEUTRAL_BOT_POSE: Readonly<BotMascotPose> = Object.freeze({
  direction: 'center',
  eyeX: 0,
  eyeY: 0,
  headTiltDeg: 0,
  headShiftX: 0,
  headShiftY: 0,
});

interface BasePoseTemplate {
  direction: BotLookDirection;
  eyeX: number;
  eyeY: number;
  headTiltDeg: number;
  headShiftX: number;
  headShiftY: number;
  weight: number;
}

const CENTER_POSE_TEMPLATE: BasePoseTemplate = {
  direction: 'center',
  eyeX: 0,
  eyeY: 0,
  headTiltDeg: 0,
  headShiftX: 0,
  headShiftY: 0,
  weight: 0.28,
};

const POSE_TEMPLATES: readonly BasePoseTemplate[] = [
  CENTER_POSE_TEMPLATE,
  {
    direction: 'left',
    eyeX: -2.0,
    eyeY: -0.1,
    headTiltDeg: -4.2,
    headShiftX: -0.75,
    headShiftY: 0,
    weight: 0.18,
  },
  {
    direction: 'right',
    eyeX: 2.0,
    eyeY: -0.1,
    headTiltDeg: 4.2,
    headShiftX: 0.75,
    headShiftY: 0,
    weight: 0.18,
  },
  {
    direction: 'upLeft',
    eyeX: -1.65,
    eyeY: -1.2,
    headTiltDeg: -5.2,
    headShiftX: -0.55,
    headShiftY: -0.45,
    weight: 0.14,
  },
  {
    direction: 'upRight',
    eyeX: 1.65,
    eyeY: -1.2,
    headTiltDeg: 5.2,
    headShiftX: 0.55,
    headShiftY: -0.45,
    weight: 0.14,
  },
  {
    direction: 'down',
    eyeX: 0,
    eyeY: 1.15,
    headTiltDeg: 1.8,
    headShiftX: 0,
    headShiftY: 0.45,
    weight: 0.08,
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function randomBetween(min: number, max: number, rng: () => number = Math.random): number {
  const t = clamp(rng(), 0, 1);
  return min + (max - min) * t;
}

export function shouldAnimateBotMascot(options: {
  animated: boolean;
  reducedMotion: boolean;
}): boolean {
  return options.animated && !options.reducedMotion;
}

/**
 * What the Bot does (mobile-bot-parity): idle motion (breathing, blinking, glances), faster
 * when busy; a tap squashes and springs back with a haptic. With Reduce Motion it holds still:
 * no idle motion and no bounce, but a tap still answers with the haptic (it is not motion).
 */
export function botMascotBehaviour(options: {
  animated: boolean;
  reducedMotion: boolean;
  busy: boolean;
}): { idle: boolean; busyTempo: boolean; tapBounce: boolean; tapHaptic: boolean } {
  const moving = shouldAnimateBotMascot(options);
  return { idle: moving, busyTempo: moving && options.busy, tapBounce: moving, tapHaptic: true };
}

/*
 * Petting (mobile-bot-parity feedback): stroking the Bot's head with a finger squints its eyes
 * into happy arcs and tilts the head after the finger; a light haptic ticks as the finger
 * travels. The pose is computed from the finger's offset each time, never accumulated, so a
 * long stroke cannot build up a deformation, and letting go returns the idle pose.
 */
export const PET_MAX_TILT_DEG = 7;
/** Finger travel (points) between two haptic ticks while petting. */
export const PET_HAPTIC_STEP = 48;

export function petPose(input: {
  active: boolean;
  dx: number;
  size: number;
  reducedMotion: boolean;
}): { tiltDeg: number; happy: number } {
  if (!input.active) return { tiltDeg: 0, happy: 0 };
  if (input.reducedMotion) return { tiltDeg: 0, happy: 1 };
  const reach = Math.max(1, input.size * 0.6);
  const t = Math.max(-1, Math.min(1, input.dx / reach));
  return { tiltDeg: roundTo2(t * PET_MAX_TILT_DEG), happy: 1 };
}

/** How many haptic ticks a stroke of `travel` points has earned. */
export function petHapticTicks(travel: number): number {
  return Math.max(0, Math.floor(travel / PET_HAPTIC_STEP));
}

/** Below this size the body uses the smooth outline (fine fuzz turns jagged at a few pixels). */
export const BOT_MASCOT_SMOOTH_BELOW = 40;

/** Which body texture a size draws: the short-velvet one, or the smooth small one. */
export function botMascotTexture(size: number): 'velvet' | 'smooth' {
  return size >= BOT_MASCOT_SMOOTH_BELOW ? 'velvet' : 'smooth';
}

export function getScaledMascotMetrics(size: number = BOT_MASCOT_DEFAULT_SIZE): BotMascotMetrics {
  const safeSize = Math.max(12, size);
  const scale = safeSize / BOT_MASCOT_DEFAULT_SIZE;
  return {
    size: safeSize,
    radius: roundTo2(safeSize / 2),
    eyeWidth: roundTo2(3.5 * scale),
    eyeHeight: roundTo2(5.5 * scale),
    eyeRadius: roundTo2(2 * scale),
    eyeGap: roundTo2(4 * scale),
    scale,
  };
}

export function pickNextBlinkPlan(
  busy: boolean = false,
  rng: () => number = Math.random,
): BotBlinkPlan {
  const range = busy ? BUSY_BLINK_INTERVAL_RANGE_MS : BLINK_INTERVAL_RANGE_MS;
  const delayMs = Math.round(randomBetween(range.min, range.max, rng));
  const doubleBlink = rng() < DOUBLE_BLINK_PROBABILITY;
  return {
    delayMs,
    doubleBlink,
    closeDurationMs: BLINK_CLOSE_DURATION_MS,
    openDurationMs: BLINK_OPEN_DURATION_MS,
    doubleGapMs: BLINK_DOUBLE_GAP_MS,
    closedScaleY: BLINK_CLOSED_SCALE_Y,
  };
}

export function createPoseForDirection(
  direction: BotLookDirection,
  size: number = BOT_MASCOT_DEFAULT_SIZE,
  rng: () => number = Math.random,
): BotMascotPose {
  const template =
    POSE_TEMPLATES.find((entry) => entry.direction === direction) ?? CENTER_POSE_TEMPLATE;
  const scale = Math.max(12, size) / BOT_MASCOT_DEFAULT_SIZE;

  if (template.direction === 'center') {
    const subtleTilt = roundTo2(randomBetween(-1.2, 1.2, rng));
    return {
      direction: 'center',
      eyeX: 0,
      eyeY: 0,
      headTiltDeg: subtleTilt,
      headShiftX: 0,
      headShiftY: 0,
    };
  }

  const jitterX = randomBetween(-0.2, 0.2, rng);
  const jitterY = randomBetween(-0.2, 0.2, rng);
  const tiltJitter = randomBetween(-0.8, 0.8, rng);
  const shiftJitterX = randomBetween(-0.15, 0.15, rng);
  const shiftJitterY = randomBetween(-0.15, 0.15, rng);

  const clampedEyeX = clamp(template.eyeX + jitterX, -MAX_EYE_OFFSET_X, MAX_EYE_OFFSET_X);
  const clampedEyeY = clamp(template.eyeY + jitterY, -MAX_EYE_OFFSET_Y, MAX_EYE_OFFSET_Y);
  const clampedTilt = clamp(
    template.headTiltDeg + tiltJitter,
    -MAX_HEAD_TILT_DEG,
    MAX_HEAD_TILT_DEG,
  );
  const clampedShiftX = clamp(
    template.headShiftX + shiftJitterX,
    -MAX_HEAD_SHIFT_X,
    MAX_HEAD_SHIFT_X,
  );
  const clampedShiftY = clamp(
    template.headShiftY + shiftJitterY,
    -MAX_HEAD_SHIFT_Y,
    MAX_HEAD_SHIFT_Y,
  );

  return {
    direction: template.direction,
    eyeX: roundTo2(clampedEyeX * scale),
    eyeY: roundTo2(clampedEyeY * scale),
    headTiltDeg: roundTo2(clampedTilt),
    headShiftX: roundTo2(clampedShiftX * scale),
    headShiftY: roundTo2(clampedShiftY * scale),
  };
}

export function pickNextGlancePlan(
  previousDirection: BotLookDirection,
  size: number = BOT_MASCOT_DEFAULT_SIZE,
  busy: boolean = false,
  rng: () => number = Math.random,
): BotGlancePlan {
  const range = busy ? BUSY_GLANCE_INTERVAL_RANGE_MS : GLANCE_INTERVAL_RANGE_MS;
  const delayMs = Math.round(randomBetween(range.min, range.max, rng));

  const candidates = POSE_TEMPLATES.filter((entry) => {
    if (busy && entry.direction === 'down') return false;
    return previousDirection === 'center' || entry.direction !== previousDirection;
  });

  const totalWeight = candidates.reduce((sum, entry) => sum + entry.weight, 0);
  let pick = clamp(rng(), 0, 0.999999) * totalWeight;
  let chosen: BasePoseTemplate = candidates[0] ?? CENTER_POSE_TEMPLATE;
  for (const entry of candidates) {
    pick -= entry.weight;
    if (pick <= 0) {
      chosen = entry;
      break;
    }
  }

  const durationMs = Math.round(randomBetween(busy ? 200 : 250, busy ? 310 : 380, rng));
  return {
    delayMs,
    pose: createPoseForDirection(chosen.direction, size, rng),
    durationMs,
  };
}

export function pickNextPlayfulPlan(
  size: number = BOT_MASCOT_DEFAULT_SIZE,
  busy: boolean = false,
  rng: () => number = Math.random,
): BotPlayfulPlan {
  const range = busy ? BUSY_PLAYFUL_INTERVAL_RANGE_MS : PLAYFUL_INTERVAL_RANGE_MS;
  const delayMs = Math.round(randomBetween(range.min, range.max, rng));
  const scale = Math.max(12, size) / BOT_MASCOT_DEFAULT_SIZE;
  const action: BotPlayfulAction = rng() < 0.55 ? 'hop' : 'bob';

  return {
    delayMs,
    action,
    hopOffsetY: roundTo2(-2.5 * scale),
    squishScaleX: 1.04,
    squishScaleY: 0.96,
  };
}
