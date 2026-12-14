/*
 * The Bot cleaning up a message by itself (mobile-bot-cleanup): it jumps from the header to the
 * message, blows an author message away or burns a Bot reply, then hops back.
 *
 * Everything here is a pure function of time, so a frame is the same whenever it is drawn: the
 * UI thread computes each frame from the clock, a tap can skip to the end, and the evidence's
 * slow-motion runs the same code with a smaller time scale.
 */

export type CleanupKind = 'blow' | 'burn';

export interface CleanupRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CleanupPoint {
  x: number;
  y: number;
}

/** Slows the whole performance down (1 = real time). The 0.25x evidence sets this to 0.25. */
export const CLEANUP_TIME_SCALE = 1;

/** Phase boundaries, in ms from the start of one cleanup. */
export interface CleanupTimeline {
  /** Header → beside the message, a ballistic arc. */
  jumpOut: readonly [number, number];
  /** Landing squash and rebound. */
  land: readonly [number, number];
  /** Blow: breathing in (the body swells, the fur puffs). Burn: charging up. */
  windUp: readonly [number, number];
  /** Blow: breathing out. Burn: the flame. */
  act: readonly [number, number];
  /** When the message is gone and the rows below start springing up. */
  reflowAt: number;
  /** Blow: a happy shake. Burn: a little hiccup with smoke. */
  flourish: readonly [number, number];
  /** Back to the header. */
  jumpBack: readonly [number, number];
  total: number;
}

const BLOW: CleanupTimeline = {
  jumpOut: [0, 360],
  land: [360, 470],
  windUp: [470, 760],
  act: [760, 1080],
  reflowAt: 1040,
  flourish: [1120, 1360],
  jumpBack: [1380, 1740],
  total: 1760,
};

const BURN: CleanupTimeline = {
  jumpOut: [0, 360],
  land: [360, 470],
  windUp: [470, 720],
  act: [720, 1320],
  reflowAt: 1340,
  flourish: [1380, 1620],
  jumpBack: [1640, 2000],
  total: 2000,
};

export function cleanupTimeline(kind: CleanupKind): CleanupTimeline {
  return kind === 'blow' ? BLOW : BURN;
}

/** 0 before `range`, 1 after, linear inside. */
export function phase(t: number, range: readonly [number, number]): number {
  'worklet';
  const [start, end] = range;
  if (t <= start) return 0;
  if (t >= end) return 1;
  return (t - start) / (end - start);
}

export function easeOutCubic(x: number): number {
  'worklet';
  const k = 1 - x;
  return 1 - k * k * k;
}

export function easeInOutSine(x: number): number {
  'worklet';
  return -(Math.cos(Math.PI * x) - 1) / 2;
}

/**
 * A ballistic jump: constant horizontal speed, a parabola vertically (gravity), peaking `apex`
 * points above the higher end.
 */
export function jumpArc(
  from: CleanupPoint,
  to: CleanupPoint,
  t: number,
  apex: number,
): CleanupPoint {
  'worklet';
  const top = Math.min(from.y, to.y) - apex;
  // y(t) = a t² + b t + c through (0, from.y), (1, to.y), with its minimum at `top`.
  // y(0) = from.y, y(1) = to.y and the vertex at `top`: with h = from.y - top and
  // d = to.y - from.y, a + b = d and b² = 4ah give b = -2h - 2√(h(h + d)) (vertex in 0..1).
  const c = from.y;
  const d = to.y - from.y;
  const h = c - top;
  const b = -2 * h - 2 * Math.sqrt(h * (h + d));
  const a = d - b;
  return { x: from.x + (to.x - from.x) * t, y: a * t * t + b * t + c };
}

/** Stretch along the flight, squash on landing: [scaleX, scaleY]. */
export function flightStretch(t: number): readonly [number, number] {
  'worklet';
  const s = Math.sin(Math.PI * t) * 0.1;
  return [1 - s * 0.6, 1 + s];
}

/** A damped spring settling from a squash: 0 → 1 → settled. Returns scaleY (scaleX mirrors). */
export function landingSquash(t: number): number {
  'worklet';
  if (t <= 0 || t >= 1) return 1;
  const time = t * 0.11;
  return 1 - 0.22 * Math.exp(-time * 38) * Math.cos(time * 75);
}

/**
 * Where the Bot lands: beside the message on its open side (left of an author message, right of
 * a reply), or just above its near corner when there is no room. Then nudged up or down, up to
 * 64pt, to keep clear of the other messages, and kept inside the list's visible area.
 */
export function landingSpot(
  target: CleanupRect,
  side: 'left' | 'right',
  size: number,
  bounds: CleanupRect,
  avoid: readonly CleanupRect[],
): CleanupPoint {
  const gap = 10;
  let x = side === 'left' ? target.x - gap - size : target.x + target.w + gap;
  let y = target.y + Math.min(target.h, 120) / 2 - size / 2;
  const fits = side === 'left' ? x >= bounds.x + 6 : x + size <= bounds.x + bounds.w - 6;
  if (!fits) {
    // Perch on the message's near top corner instead.
    x = side === 'left' ? target.x + 4 : target.x + target.w - size - 4;
    y = target.y - size * 0.82;
  }
  const clampY = (value: number) =>
    Math.min(Math.max(value, bounds.y + 4), bounds.y + bounds.h - size - 4);
  const hits = (cy: number) =>
    avoid.some((r) => x < r.x + r.w && x + size > r.x && cy < r.y + r.h && cy + size > r.y);
  y = clampY(y);
  if (hits(y)) {
    for (let step = 8; step <= 64; step += 8) {
      if (!hits(clampY(y - step))) {
        y = clampY(y - step);
        break;
      }
      if (!hits(clampY(y + step))) {
        y = clampY(y + step);
        break;
      }
    }
  }
  return { x, y };
}

/** A small deterministic random sequence (mulberry32). */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** One paper scrap of the blown-away message. */
export interface Scrap {
  /** Its piece of the message, in message points. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Its torn outline: four corners in message points, shared with its neighbours. */
  quad: readonly [number, number, number, number, number, number, number, number];
  /** When the gust reaches it, in ms after the blow starts (nearer the Bot = sooner). */
  delay: number;
  /** Launch velocity, pt/s, and spin, rad/s. */
  vx: number;
  vy: number;
  spin: number;
  /** Turbulence phase and strength. */
  phase: number;
  wobble: number;
}

/**
 * Cuts the message into irregular paper scraps (about 18 × 15pt) and gives each a launch away
 * from the Bot, delayed by its distance so the gust sweeps across the message.
 */
export function makeScraps(
  width: number,
  height: number,
  side: 'left' | 'right',
  seed: number,
): Scrap[] {
  const random = seeded(seed);
  const cols = Math.max(4, Math.round(width / 18));
  const rows = Math.max(2, Math.round(height / 15));
  const cw = width / cols;
  const rh = height / rows;
  const away = side === 'left' ? 1 : -1;
  // One jittered grid, so neighbouring scraps share their torn edges and fit back together.
  const vertex: [number, number][] = [];
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++) {
      const inner = row > 0 && row < rows && col > 0 && col < cols;
      const jx = inner ? (random() - 0.5) * cw * 0.45 : 0;
      const jy = inner ? (random() - 0.5) * rh * 0.45 : 0;
      vertex.push([col * cw + jx, row * rh + jy]);
    }
  }
  const at = (row: number, col: number) => vertex[row * (cols + 1) + col] ?? [0, 0];
  const scraps: Scrap[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cx = (col + 0.5) / cols;
      const nearness = side === 'left' ? cx : 1 - cx;
      const [ax, ay] = at(row, col);
      const [bx, by] = at(row, col + 1);
      const [qx, qy] = at(row + 1, col + 1);
      const [dx, dy] = at(row + 1, col);
      scraps.push({
        sx: col * cw,
        sy: row * rh,
        sw: cw,
        sh: rh,
        quad: [ax, ay, bx, by, qx, qy, dx, dy],
        delay: nearness * 150 + random() * 60,
        vx: away * (420 + random() * 380),
        vy: -60 - random() * 220 + (row / rows - 0.5) * 160,
        spin: (random() - 0.5) * 14,
        phase: random() * Math.PI * 2,
        wobble: 18 + random() * 30,
      });
    }
  }
  return scraps;
}

/** The whole message before the gust: pulled a little toward the Bot and trembling. */
export function messageHold(ms: number, inhale: number, away: number): { dx: number; dy: number } {
  'worklet';
  const tremble = ms < 0 ? Math.sin(ms * 0.09) * inhale * 0.8 : 0;
  return { dx: -away * inhale * 5 + tremble, dy: tremble * 0.5 };
}

/** Air drag on a scrap, per second. */
const SCRAP_DRAG = 2.6;
/** How long a scrap stays visible after the gust reaches it, in ms. */
export const SCRAP_LIFE = 620;

/**
 * A scrap's pose `ms` after the blow starts: offset from its place in pt, rotation, scale and
 * opacity. Before the gust reaches it, it only trembles with the Bot's breath.
 */
export function scrapPose(
  scrap: Scrap,
  ms: number,
  inhale: number,
  away: number,
): { dx: number; dy: number; angle: number; scale: number; alpha: number; flip: number } {
  'worklet';
  const local = ms - scrap.delay;
  if (local <= 0) {
    // Still in place: drawn whole by the message itself until the gust starts (alpha 0), then
    // held where the in-breath left it until the gust reaches this scrap.
    return { ...messageHold(ms, inhale, away), angle: 0, scale: 1, alpha: ms < 0 ? 0 : 1, flip: 1 };
  }
  const s = local / 1000;
  const k = (1 - Math.exp(-SCRAP_DRAG * s)) / SCRAP_DRAG;
  const turbulence = scrap.wobble * s;
  const dx = scrap.vx * k + Math.sin(s * 9 + scrap.phase) * turbulence;
  // Lift from the gust, then a slow sink as the scrap loses speed.
  const dy = scrap.vy * k + 40 * s * s + Math.cos(s * 7 + scrap.phase) * turbulence * 0.8;
  const angle = scrap.spin * k + Math.sin(s * 11 + scrap.phase) * 0.6 * Math.min(1, s * 4);
  const life = local / SCRAP_LIFE;
  const alpha = life < 0.35 ? 1 : Math.max(0, 1 - (life - 0.35) / 0.65);
  // Paper flutters: it turns edge-on and back as it tumbles.
  const flip = 0.25 + 0.75 * Math.abs(Math.cos(s * 9 + scrap.phase));
  return { dx, dy, angle, scale: 1 - Math.min(0.35, s * 0.5), alpha, flip };
}

/** One particle of the burn: an ember, a flake of ash or a puff of smoke. */
export interface BurnParticle {
  /** Where it starts, in message points, and when the burn front reaches it (0..1 of the burn). */
  x: number;
  y: number;
  at: number;
  /** Rise speed pt/s, sideways sway, size and life in ms. */
  rise: number;
  sway: number;
  size: number;
  life: number;
  phase: number;
}

/** The burn front's reach for a point (0 = where the flame hits, 1 = farthest corner). */
export function burnReach(
  x: number,
  y: number,
  origin: CleanupPoint,
  w: number,
  h: number,
): number {
  'worklet';
  const far = Math.hypot(Math.max(origin.x, w - origin.x), Math.max(origin.y, h - origin.y));
  return Math.hypot(x - origin.x, y - origin.y) / Math.max(1, far);
}

export function makeBurnParticles(
  width: number,
  height: number,
  origin: CleanupPoint,
  count: number,
  seed: number,
  kind: 'ember' | 'ash' | 'smoke',
): BurnParticle[] {
  const random = seeded(seed);
  const particles: BurnParticle[] = [];
  for (let i = 0; i < count; i++) {
    const x = random() * width;
    const y = random() * height;
    const reach = burnReach(x, y, origin, width, height);
    particles.push({
      x,
      y,
      at: Math.min(1, reach * 0.92 + random() * 0.08),
      rise:
        kind === 'ember'
          ? 70 + random() * 90
          : kind === 'ash'
            ? 30 + random() * 40
            : 22 + random() * 18,
      sway: kind === 'smoke' ? 10 + random() * 10 : 6 + random() * 14,
      size:
        kind === 'ember'
          ? 1.8 + random() * 2
          : kind === 'ash'
            ? 2.4 + random() * 2.6
            : 12 + random() * 12,
      life:
        kind === 'ember'
          ? 380 + random() * 380
          : kind === 'ash'
            ? 700 + random() * 500
            : 700 + random() * 400,
      phase: random() * Math.PI * 2,
    });
  }
  return particles;
}

/**
 * A burn particle `ms` after the front reached it, or null when it is not alive. `rise` grows
 * into buoyancy; the sway is a slow sideways drift.
 */
export function burnParticlePose(
  particle: BurnParticle,
  ms: number,
): { x: number; y: number; size: number; life: number } | null {
  'worklet';
  if (ms < 0 || ms > particle.life) return null;
  const s = ms / 1000;
  const life = ms / particle.life;
  return {
    x: particle.x + Math.sin(s * 5 + particle.phase) * particle.sway * Math.min(1, s * 3),
    y: particle.y - particle.rise * s - 30 * s * s,
    size: particle.size * (1 - life * 0.4),
    life,
  };
}

/**
 * All live particles of `list` whose life is in [from, to), as one path of circles in overlay
 * points. The burn runs from `start` to `end` ms; the front reaches each particle on the way.
 */
export function burnParticleCircles(
  list: readonly BurnParticle[],
  t: number,
  start: number,
  end: number,
  from: number,
  to: number,
): { x: number; y: number; r: number }[] {
  'worklet';
  const out: { x: number; y: number; r: number }[] = [];
  for (const particle of list) {
    const reached = start + ((particle.at + 0.12) / 1.3) * (end - start);
    const pose = burnParticlePose(particle, t - reached);
    if (pose === null || pose.life < from || pose.life >= to) continue;
    out.push({ x: pose.x, y: pose.y, r: pose.size });
  }
  return out;
}
