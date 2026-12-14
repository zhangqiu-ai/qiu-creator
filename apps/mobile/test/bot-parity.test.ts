import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BLINK_INTERVAL_RANGE_MS,
  BREATH_SCALE_AMPLITUDE,
  BUSY_BLINK_INTERVAL_RANGE_MS,
  BUSY_GLANCE_INTERVAL_RANGE_MS,
  DOUBLE_BLINK_PROBABILITY,
  GLANCE_INTERVAL_RANGE_MS,
  IDLE_PLAYFUL_ENABLED,
  pickNextBlinkPlan,
  pickNextGlancePlan,
  BOT_MASCOT_SMOOTH_BELOW,
  botMascotBehaviour,
  botMascotTexture,
  PET_HAPTIC_STEP,
  PET_MAX_TILT_DEG,
  petHapticTicks,
  petPose,
} from '../src/lib/botMascotMotion.ts';
import {
  lensCentre,
  lensMagnification,
  TAB_LENS_SCALE,
  TAB_LENS_SPRING,
  tabIndexAt,
} from '../src/lib/tabLens.ts';

void describe('Bot mascot behaviour (mobile-bot-parity)', () => {
  void it('idles and bounces on tap when motion is allowed, faster while busy', () => {
    assert.deepEqual(botMascotBehaviour({ animated: true, reducedMotion: false, busy: false }), {
      idle: true,
      busyTempo: false,
      tapBounce: true,
      tapHaptic: true,
    });
    assert.equal(
      botMascotBehaviour({ animated: true, reducedMotion: false, busy: true }).busyTempo,
      true,
    );
  });

  void it('holds still with Reduce Motion: no idle, no busy tempo, no bounce, but the tap haptic stays', () => {
    for (const busy of [false, true]) {
      assert.deepEqual(botMascotBehaviour({ animated: true, reducedMotion: true, busy }), {
        idle: false,
        busyTempo: false,
        tapBounce: false,
        tapHaptic: true,
      });
    }
  });

  void it('a still mascot (animated off) never moves either', () => {
    const b = botMascotBehaviour({ animated: false, reducedMotion: false, busy: true });
    assert.equal(b.idle, false);
    assert.equal(b.tapBounce, false);
  });

  void it('draws the short velvet at the header size and the smooth outline at 24 and 32pt', () => {
    assert.equal(botMascotTexture(72), 'velvet');
    assert.equal(botMascotTexture(32), 'smooth');
    assert.equal(botMascotTexture(24), 'smooth');
    assert.equal(botMascotTexture(BOT_MASCOT_SMOOTH_BELOW), 'velvet');
  });
});

void describe('tab bar lens (mobile-bot-parity)', () => {
  const step = 88;
  const count = 4;

  void it('springs like the spec: damping 18, stiffness 220, lifted to 1.15', () => {
    assert.equal(TAB_LENS_SPRING.damping, 18);
    assert.equal(TAB_LENS_SPRING.stiffness, 220);
    assert.equal(TAB_LENS_SCALE, 1.15);
  });

  void it('snaps to the tab under the finger, clamped to the bar', () => {
    assert.equal(tabIndexAt(10, step, count), 0);
    assert.equal(tabIndexAt(step * 1.6, step, count), 1);
    assert.equal(tabIndexAt(step * 3.99, step, count), 3);
    assert.equal(tabIndexAt(-40, step, count), 0);
    assert.equal(tabIndexAt(step * 9, step, count), 3);
    assert.equal(tabIndexAt(50, 0, count), 0);
  });

  void it('keeps the lens between the first and last tab centres while dragging', () => {
    assert.equal(lensCentre(0, step, count), step / 2);
    assert.equal(lensCentre(step * 10, step, count), step * 3.5);
    assert.equal(lensCentre(150, step, count), 150);
  });

  void it('magnifies the icon under the lens most, and none a whole tab away', () => {
    assert.equal(lensMagnification(1, step * 1.5, step), 1);
    assert.equal(lensMagnification(0, step * 1.5, step), 0);
    assert.ok(lensMagnification(1, step * 1.25, step) > 0.7);
  });
});

void describe('petting the Bot (mobile-bot-parity feedback)', () => {
  void it('squints happily and tilts after the finger, within the limit', () => {
    const pose = petPose({ active: true, dx: 20, size: 72, reducedMotion: false });
    assert.equal(pose.happy, 1);
    assert.ok(pose.tiltDeg > 0 && pose.tiltDeg <= PET_MAX_TILT_DEG);
    const far = petPose({ active: true, dx: 5000, size: 72, reducedMotion: false });
    assert.equal(far.tiltDeg, PET_MAX_TILT_DEG);
    const left = petPose({ active: true, dx: -5000, size: 72, reducedMotion: false });
    assert.equal(left.tiltDeg, -PET_MAX_TILT_DEG);
  });

  void it('returns to the idle pose when the stroke ends, however long it was', () => {
    // A long back-and-forth stroke: the pose follows the current offset only, never a sum.
    for (let i = 0; i < 500; i++) {
      const pose = petPose({
        active: true,
        dx: (i % 2 ? 1 : -1) * 60,
        size: 72,
        reducedMotion: false,
      });
      assert.ok(Math.abs(pose.tiltDeg) <= PET_MAX_TILT_DEG);
    }
    assert.deepEqual(petPose({ active: false, dx: 60, size: 72, reducedMotion: false }), {
      tiltDeg: 0,
      happy: 0,
    });
  });

  void it('with Reduce Motion only switches to the happy face: no tilt', () => {
    assert.deepEqual(petPose({ active: true, dx: 40, size: 72, reducedMotion: true }), {
      tiltDeg: 0,
      happy: 1,
    });
  });

  void it('ticks a light haptic every PET_HAPTIC_STEP points of finger travel', () => {
    assert.equal(petHapticTicks(0), 0);
    assert.equal(petHapticTicks(PET_HAPTIC_STEP - 1), 0);
    assert.equal(petHapticTicks(PET_HAPTIC_STEP * 3 + 2), 3);
  });
});

// Through a function, so a constant's literal type does not make the check look always true.
const atMost = (value: number, limit: number): boolean => value <= limit;

void describe('calm idle tempo (mobile-bot-parity feedback)', () => {
  void it('blinks every 5–9 s, double-blinks rarely, glances every 15–25 s', () => {
    assert.deepEqual(BLINK_INTERVAL_RANGE_MS, { min: 5000, max: 9000 });
    assert.ok(atMost(DOUBLE_BLINK_PROBABILITY, 0.1));
    assert.deepEqual(GLANCE_INTERVAL_RANGE_MS, { min: 15000, max: 25000 });
    for (let i = 0; i < 200; i++) {
      const blink = pickNextBlinkPlan(false);
      assert.ok(blink.delayMs >= 5000 && blink.delayMs <= 9000);
      const glance = pickNextGlancePlan('center', 72, false);
      assert.ok(glance.delayMs >= 15000 && glance.delayMs <= 25000);
    }
  });

  void it('busy is quicker but never more than twice as quick', () => {
    assert.ok(BUSY_BLINK_INTERVAL_RANGE_MS.min >= BLINK_INTERVAL_RANGE_MS.min / 2);
    assert.ok(BUSY_BLINK_INTERVAL_RANGE_MS.max >= BLINK_INTERVAL_RANGE_MS.max / 2);
    assert.ok(BUSY_GLANCE_INTERVAL_RANGE_MS.min >= GLANCE_INTERVAL_RANGE_MS.min / 2);
    assert.ok(BUSY_GLANCE_INTERVAL_RANGE_MS.max >= GLANCE_INTERVAL_RANGE_MS.max / 2);
    for (let i = 0; i < 200; i++) {
      const blink = pickNextBlinkPlan(true);
      assert.ok(blink.delayMs >= BLINK_INTERVAL_RANGE_MS.min / 2);
      assert.ok(atMost(blink.delayMs, BLINK_INTERVAL_RANGE_MS.max - 1));
    }
  });

  void it('breathes barely visibly and does no playful idle moves', () => {
    assert.ok(atMost(BREATH_SCALE_AMPLITUDE, 0.01));
    assert.equal(IDLE_PLAYFUL_ENABLED, false);
  });
});
