import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  BLINK_CLOSED_SCALE_Y,
  BLINK_INTERVAL_RANGE_MS,
  BOT_MASCOT_DEFAULT_SIZE,
  BUSY_BLINK_INTERVAL_RANGE_MS,
  BUSY_GLANCE_INTERVAL_RANGE_MS,
  DOUBLE_BLINK_PROBABILITY,
  GLANCE_INTERVAL_RANGE_MS,
  MAX_EYE_OFFSET_X,
  MAX_EYE_OFFSET_Y,
  MAX_HEAD_SHIFT_X,
  MAX_HEAD_SHIFT_Y,
  MAX_HEAD_TILT_DEG,
  NEUTRAL_BOT_POSE,
  PLAYFUL_INTERVAL_RANGE_MS,
  createPoseForDirection,
  getScaledMascotMetrics,
  pickNextBlinkPlan,
  pickNextGlancePlan,
  pickNextPlayfulPlan,
  shouldAnimateBotMascot,
  type BotLookDirection,
} from '../src/lib/botMascotMotion.ts';

const MOBILE_ROOT = path.resolve(import.meta.dirname, '..');
const AVATAR_PATH = path.join(MOBILE_ROOT, 'src', 'components', 'BotMascotAvatar.tsx');
const TAB_ICONS_PATH = path.join(MOBILE_ROOT, 'src', 'components', 'TabBarIcons.tsx');
const MOTION_LIB_PATH = path.join(MOBILE_ROOT, 'src', 'lib', 'botMascotMotion.ts');
const REDUCED_MOTION_HOOK_PATH = path.join(MOBILE_ROOT, 'src', 'lib', 'useReducedMotion.ts');

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

void describe('BotMascotAvatar motion choreography', () => {
  void it('keeps scaled metrics pixel-accurate at default 24pt and scales proportionally', () => {
    const base = getScaledMascotMetrics(BOT_MASCOT_DEFAULT_SIZE);
    assert.deepEqual(base, {
      size: 24,
      radius: 12,
      eyeWidth: 3.5,
      eyeHeight: 5.5,
      eyeRadius: 2,
      eyeGap: 4,
      scale: 1,
    });

    const large = getScaledMascotMetrics(48);
    assert.equal(large.scale, 2);
    assert.equal(large.radius, 24);
    assert.equal(large.eyeWidth, 7);
    assert.equal(large.eyeHeight, 11);
    assert.equal(large.eyeGap, 8);
  });

  void it('respects reduce-motion and animated flags strictly', () => {
    assert.equal(shouldAnimateBotMascot({ animated: true, reducedMotion: false }), true);
    assert.equal(shouldAnimateBotMascot({ animated: true, reducedMotion: true }), false);
    assert.equal(shouldAnimateBotMascot({ animated: false, reducedMotion: false }), false);
    assert.equal(shouldAnimateBotMascot({ animated: false, reducedMotion: true }), false);
    assert.deepEqual(NEUTRAL_BOT_POSE, {
      direction: 'center',
      eyeX: 0,
      eyeY: 0,
      headTiltDeg: 0,
      headShiftX: 0,
      headShiftY: 0,
    });
  });

  void it('generates blink intervals within organic bounds and supports double-blinks', () => {
    const rng = createSeededRng(42);
    let doubleCount = 0;
    const samples = 200;

    for (let i = 0; i < samples; i += 1) {
      const idlePlan = pickNextBlinkPlan(false, rng);
      assert.ok(idlePlan.delayMs >= BLINK_INTERVAL_RANGE_MS.min);
      assert.ok(idlePlan.delayMs <= BLINK_INTERVAL_RANGE_MS.max);
      assert.equal(idlePlan.closedScaleY, BLINK_CLOSED_SCALE_Y);
      assert.equal(idlePlan.closeDurationMs + idlePlan.openDurationMs, 140);
      if (idlePlan.doubleBlink) doubleCount += 1;

      const busyPlan = pickNextBlinkPlan(true, rng);
      assert.ok(busyPlan.delayMs >= BUSY_BLINK_INTERVAL_RANGE_MS.min);
      assert.ok(busyPlan.delayMs <= BUSY_BLINK_INTERVAL_RANGE_MS.max);
    }

    // Deterministic threshold verification for double-blink probability
    assert.equal(pickNextBlinkPlan(false, () => DOUBLE_BLINK_PROBABILITY - 0.01).doubleBlink, true);
    assert.equal(
      pickNextBlinkPlan(false, () => DOUBLE_BLINK_PROBABILITY + 0.01).doubleBlink,
      false,
    );
    // Around samples × probability (a seeded RNG, so stable), and rare: well under a quarter.
    const expected = samples * DOUBLE_BLINK_PROBABILITY;
    assert.ok(doubleCount > expected * 0.4 && doubleCount < expected * 2);
  });

  void it('keeps all randomized eye glances and head tilts within strict scaled bounds', () => {
    const directions: readonly BotLookDirection[] = [
      'center',
      'left',
      'right',
      'upLeft',
      'upRight',
      'down',
    ];
    const sizes = [24, 36, 48];
    const rng = createSeededRng(1337);

    for (const size of sizes) {
      const scale = size / BOT_MASCOT_DEFAULT_SIZE;
      for (const direction of directions) {
        for (let i = 0; i < 20; i += 1) {
          const pose = createPoseForDirection(direction, size, rng);
          assert.equal(pose.direction, direction);
          assert.ok(Math.abs(pose.eyeX) <= MAX_EYE_OFFSET_X * scale + 0.01);
          assert.ok(Math.abs(pose.eyeY) <= MAX_EYE_OFFSET_Y * scale + 0.01);
          assert.ok(Math.abs(pose.headTiltDeg) <= MAX_HEAD_TILT_DEG);
          assert.ok(Math.abs(pose.headShiftX) <= MAX_HEAD_SHIFT_X * scale + 0.01);
          assert.ok(Math.abs(pose.headShiftY) <= MAX_HEAD_SHIFT_Y * scale + 0.01);
        }
      }
    }
  });

  void it('avoids repeating off-center glances and speeds up inquisitively when busy', () => {
    const rng = createSeededRng(99);
    let prev: BotLookDirection = 'left';

    for (let i = 0; i < 80; i += 1) {
      const idleGlance = pickNextGlancePlan(prev, 24, false, rng);
      assert.ok(idleGlance.delayMs >= GLANCE_INTERVAL_RANGE_MS.min);
      assert.ok(idleGlance.delayMs <= GLANCE_INTERVAL_RANGE_MS.max);
      if (prev !== 'center') {
        assert.notEqual(idleGlance.pose.direction, prev);
      }
      prev = idleGlance.pose.direction;

      const busyGlance = pickNextGlancePlan(prev, 24, true, rng);
      assert.ok(busyGlance.delayMs >= BUSY_GLANCE_INTERVAL_RANGE_MS.min);
      assert.ok(busyGlance.delayMs <= BUSY_GLANCE_INTERVAL_RANGE_MS.max);
      assert.notEqual(busyGlance.pose.direction, 'down');
    }
  });

  void it('schedules playful micro-hops and head-bobs within 6-11s idle window', () => {
    const rng = createSeededRng(2026);
    const seenActions = new Set<string>();

    for (let i = 0; i < 60; i += 1) {
      const plan = pickNextPlayfulPlan(24, false, rng);
      assert.ok(plan.delayMs >= PLAYFUL_INTERVAL_RANGE_MS.min);
      assert.ok(plan.delayMs <= PLAYFUL_INTERVAL_RANGE_MS.max);
      assert.equal(plan.hopOffsetY, -2.5);
      assert.equal(plan.squishScaleX, 1.04);
      assert.equal(plan.squishScaleY, 0.96);
      seenActions.add(plan.action);
    }

    assert.deepEqual([...seenActions].sort(), ['bob', 'hop']);
  });

  void it('uses pure RN Animated with useNativeDriver, zero Reanimated, reduce-motion guard, and cleanup', () => {
    const avatarSource = fs.readFileSync(AVATAR_PATH, 'utf8');
    const tabIconsSource = fs.readFileSync(TAB_ICONS_PATH, 'utf8');
    const motionLibSource = fs.readFileSync(MOTION_LIB_PATH, 'utf8');
    const reducedMotionSource = fs.readFileSync(REDUCED_MOTION_HOOK_PATH, 'utf8');

    for (const [label, src] of [
      ['BotMascotAvatar.tsx', avatarSource],
      ['TabBarIcons.tsx', tabIconsSource],
      ['botMascotMotion.ts', motionLibSource],
    ] as const) {
      assert.equal(
        src.includes('react-native-reanimated'),
        false,
        `${label} must not import react-native-reanimated`,
      );
    }

    assert.equal(avatarSource.includes('useNativeDriver: true'), true);
    assert.equal(avatarSource.includes('useReducedMotion'), true);
    assert.equal(avatarSource.includes('clearTimeout'), true);
    assert.equal(avatarSource.includes('.stop()'), true);

    // The Bot tab icon never moves (mobile-bot-parity feedback): no motion code at all.
    assert.equal(tabIconsSource.includes('Animated'), false);
    assert.equal(tabIconsSource.includes('setTimeout'), false);

    assert.equal(reducedMotionSource.includes('isReduceMotionEnabled'), true);
    assert.equal(reducedMotionSource.includes('reduceMotionChanged'), true);
  });
});
