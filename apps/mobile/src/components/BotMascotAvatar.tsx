import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  View,
  type ColorValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  BLINK_CLOSED_SCALE_Y,
  BLINK_CLOSE_DURATION_MS,
  BLINK_DOUBLE_GAP_MS,
  BLINK_OPEN_DURATION_MS,
  BOT_MASCOT_DEFAULT_COLOR,
  BOT_MASCOT_DEFAULT_EYE_COLOR,
  BOT_MASCOT_DEFAULT_SIZE,
  NEUTRAL_BOT_POSE,
  getScaledMascotMetrics,
  pickNextBlinkPlan,
  pickNextGlancePlan,
  pickNextPlayfulPlan,
  shouldAnimateBotMascot,
  type BotBlinkPlan,
  type BotLookDirection,
} from '../lib/botMascotMotion';
import { hapticLight } from '../lib/haptics';
import { useReducedMotion } from '../lib/useReducedMotion';

export interface BotMascotAvatarProps {
  /** Outer circle diameter in pt. Defaults to 24 (matches the header Bot pill). */
  size?: number;
  /** Head badge fill color. Defaults to `#039CFE`. */
  color?: ColorValue;
  /** Eye fill color. Defaults to `#FFFFFF`. */
  eyeColor?: ColorValue;
  /** Enable organic living idle animations. Defaults to `true`. */
  animated?: boolean;
  /** Faster inquisitive glances and a soft rhythmic nod while Bot is busy/thinking. */
  busy?: boolean;
  /** Alias for `busy`. */
  thinking?: boolean;
  /** Render soft 3D sheen, top-rim highlight, and ambient shadow. Defaults to `true` when `size >= 36`. */
  dimensional?: boolean;
  /** Allow tapping the mascot for a playful squish + happy double-blink reaction. Defaults to `true`. */
  interactive?: boolean;
  /** Optional tap handler (also triggers the playful reaction when animation is active). */
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

const EASE_IN_QUAD = Easing.bezier(0.55, 0.085, 0.68, 0.53);
const EASE_OUT_QUAD = Easing.bezier(0.25, 0.46, 0.45, 0.94);
const EASE_OUT_CUBIC = Easing.bezier(0.215, 0.61, 0.355, 1);
const EASE_IN_OUT_SINE = Easing.bezier(0.445, 0.05, 0.55, 0.95);

/**
 * Pure React Native (`Animated` + `useNativeDriver: true`, zero Reanimated)
 * lively blue Bot mascot avatar with organic blinking, curious eye glances,
 * gentle head-tilt, subtle breathing, playful micro-hops, and tap reactions.
 */
export function BotMascotAvatar({
  size = BOT_MASCOT_DEFAULT_SIZE,
  color = BOT_MASCOT_DEFAULT_COLOR,
  eyeColor = BOT_MASCOT_DEFAULT_EYE_COLOR,
  animated = true,
  busy = false,
  thinking = false,
  dimensional,
  interactive = true,
  onPress,
  accessibilityLabel,
  testID,
  style,
}: BotMascotAvatarProps): React.JSX.Element {
  const reducedMotion = useReducedMotion();
  const isBusy = busy || thinking;
  const showDimensional = dimensional ?? size >= 36;
  const canAnimate = shouldAnimateBotMascot({ animated, reducedMotion });
  const metrics = useMemo(() => getScaledMascotMetrics(size), [size]);

  const breatheScale = useRef(new Animated.Value(1)).current;
  const breatheY = useRef(new Animated.Value(0)).current;
  const headShiftX = useRef(new Animated.Value(0)).current;
  const headShiftY = useRef(new Animated.Value(0)).current;
  const headTiltDeg = useRef(new Animated.Value(0)).current;
  const hopY = useRef(new Animated.Value(0)).current;
  const squishX = useRef(new Animated.Value(1)).current;
  const squishY = useRef(new Animated.Value(1)).current;
  const eyeX = useRef(new Animated.Value(0)).current;
  const eyeY = useRef(new Animated.Value(0)).current;
  const blinkScaleY = useRef(new Animated.Value(1)).current;

  const directionRef = useRef<BotLookDirection>(NEUTRAL_BOT_POSE.direction);
  const blinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const glanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playfulTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const breatheAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const blinkAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const glanceAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const playfulAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const tapAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const resetAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const clearTimers = useCallback(() => {
    if (blinkTimerRef.current !== null) {
      clearTimeout(blinkTimerRef.current);
      blinkTimerRef.current = null;
    }
    if (glanceTimerRef.current !== null) {
      clearTimeout(glanceTimerRef.current);
      glanceTimerRef.current = null;
    }
    if (playfulTimerRef.current !== null) {
      clearTimeout(playfulTimerRef.current);
      playfulTimerRef.current = null;
    }
  }, []);

  const stopAnimations = useCallback(() => {
    breatheAnimRef.current?.stop();
    breatheAnimRef.current = null;
    blinkAnimRef.current?.stop();
    blinkAnimRef.current = null;
    glanceAnimRef.current?.stop();
    glanceAnimRef.current = null;
    playfulAnimRef.current?.stop();
    playfulAnimRef.current = null;
    tapAnimRef.current?.stop();
    tapAnimRef.current = null;
    resetAnimRef.current?.stop();
    resetAnimRef.current = null;
  }, []);

  const buildBlinkSequence = useCallback(
    (plan: BotBlinkPlan): Animated.CompositeAnimation => {
      const singleBlink = Animated.sequence([
        Animated.timing(blinkScaleY, {
          toValue: plan.closedScaleY,
          duration: plan.closeDurationMs,
          easing: EASE_IN_QUAD,
          useNativeDriver: true,
        }),
        Animated.timing(blinkScaleY, {
          toValue: 1,
          duration: plan.openDurationMs,
          easing: EASE_OUT_QUAD,
          useNativeDriver: true,
        }),
      ]);

      if (!plan.doubleBlink) {
        return singleBlink;
      }

      const secondBlink = Animated.sequence([
        Animated.delay(plan.doubleGapMs),
        Animated.timing(blinkScaleY, {
          toValue: plan.closedScaleY,
          duration: Math.max(50, plan.closeDurationMs - 8),
          easing: EASE_IN_QUAD,
          useNativeDriver: true,
        }),
        Animated.timing(blinkScaleY, {
          toValue: 1,
          duration: plan.openDurationMs,
          easing: EASE_OUT_QUAD,
          useNativeDriver: true,
        }),
      ]);

      return Animated.sequence([singleBlink, secondBlink]);
    },
    [blinkScaleY],
  );

  useEffect(() => {
    if (!canAnimate) {
      clearTimers();
      stopAnimations();
      directionRef.current = NEUTRAL_BOT_POSE.direction;

      const resetAnim = Animated.parallel([
        Animated.timing(breatheScale, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(breatheY, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(headShiftX, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(headShiftY, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(headTiltDeg, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(hopY, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(squishX, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(squishY, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(eyeX, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(eyeY, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(blinkScaleY, {
          toValue: 1,
          duration: 140,
          useNativeDriver: true,
        }),
      ]);
      resetAnimRef.current = resetAnim;
      resetAnim.start();

      return () => {
        resetAnim.stop();
      };
    }

    let active = true;
    const floatOffset = -0.6 * metrics.scale;

    // 1. Gentle idle breathing loop
    const breatheLoop = Animated.loop(
      Animated.sequence([
        Animated.parallel([
          Animated.timing(breatheScale, {
            toValue: 1.028,
            duration: 1900,
            easing: EASE_IN_OUT_SINE,
            useNativeDriver: true,
          }),
          Animated.timing(breatheY, {
            toValue: floatOffset,
            duration: 1900,
            easing: EASE_IN_OUT_SINE,
            useNativeDriver: true,
          }),
        ]),
        Animated.parallel([
          Animated.timing(breatheScale, {
            toValue: 1,
            duration: 1900,
            easing: EASE_IN_OUT_SINE,
            useNativeDriver: true,
          }),
          Animated.timing(breatheY, {
            toValue: 0,
            duration: 1900,
            easing: EASE_IN_OUT_SINE,
            useNativeDriver: true,
          }),
        ]),
      ]),
    );
    breatheAnimRef.current = breatheLoop;
    breatheLoop.start();

    // 2. Organic blinking loop (with ~22% double-blink chance)
    const scheduleBlink = (initialDelayMs?: number) => {
      if (!active) return;
      const plan = pickNextBlinkPlan(isBusy);
      const delay = initialDelayMs ?? plan.delayMs;
      blinkTimerRef.current = setTimeout(() => {
        if (!active) return;
        const anim = buildBlinkSequence(plan);
        blinkAnimRef.current = anim;
        anim.start(({ finished }) => {
          if (active && finished) {
            scheduleBlink();
          }
        });
      }, delay);
    };
    scheduleBlink(Math.min(1800, pickNextBlinkPlan(isBusy).delayMs));

    // 3. Curious eye glances paired with subtle head-tilt and micro-shift
    const scheduleGlance = (initialDelayMs?: number) => {
      if (!active) return;
      const plan = pickNextGlancePlan(directionRef.current, metrics.size, isBusy);
      const delay = initialDelayMs ?? plan.delayMs;
      glanceTimerRef.current = setTimeout(() => {
        if (!active) return;
        directionRef.current = plan.pose.direction;
        const anim = Animated.parallel([
          Animated.timing(eyeX, {
            toValue: plan.pose.eyeX,
            duration: plan.durationMs,
            easing: EASE_OUT_CUBIC,
            useNativeDriver: true,
          }),
          Animated.timing(eyeY, {
            toValue: plan.pose.eyeY,
            duration: plan.durationMs,
            easing: EASE_OUT_CUBIC,
            useNativeDriver: true,
          }),
          Animated.timing(headTiltDeg, {
            toValue: plan.pose.headTiltDeg,
            duration: plan.durationMs + 70,
            easing: EASE_OUT_CUBIC,
            useNativeDriver: true,
          }),
          Animated.timing(headShiftX, {
            toValue: plan.pose.headShiftX,
            duration: plan.durationMs + 70,
            easing: EASE_OUT_CUBIC,
            useNativeDriver: true,
          }),
          Animated.timing(headShiftY, {
            toValue: plan.pose.headShiftY,
            duration: plan.durationMs + 70,
            easing: EASE_OUT_CUBIC,
            useNativeDriver: true,
          }),
        ]);
        glanceAnimRef.current = anim;
        anim.start(({ finished }) => {
          if (active && finished) {
            scheduleGlance();
          }
        });
      }, delay);
    };
    scheduleGlance(isBusy ? 650 : 1200);

    // 4. Playful micro-hop / head-bob (or soft rhythmic nod while thinking)
    if (isBusy) {
      const nodLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(hopY, {
            toValue: -1.1 * metrics.scale,
            duration: 620,
            easing: EASE_IN_OUT_SINE,
            useNativeDriver: true,
          }),
          Animated.timing(hopY, {
            toValue: 0.45 * metrics.scale,
            duration: 620,
            easing: EASE_IN_OUT_SINE,
            useNativeDriver: true,
          }),
          Animated.timing(hopY, {
            toValue: 0,
            duration: 380,
            easing: EASE_OUT_QUAD,
            useNativeDriver: true,
          }),
        ]),
      );
      playfulAnimRef.current = nodLoop;
      nodLoop.start();
    } else {
      const schedulePlayful = () => {
        if (!active) return;
        const plan = pickNextPlayfulPlan(metrics.size, false);
        playfulTimerRef.current = setTimeout(() => {
          if (!active) return;
          const anim =
            plan.action === 'hop'
              ? Animated.sequence([
                  Animated.parallel([
                    Animated.timing(squishX, {
                      toValue: plan.squishScaleX,
                      duration: 85,
                      easing: EASE_OUT_QUAD,
                      useNativeDriver: true,
                    }),
                    Animated.timing(squishY, {
                      toValue: plan.squishScaleY,
                      duration: 85,
                      easing: EASE_OUT_QUAD,
                      useNativeDriver: true,
                    }),
                  ]),
                  Animated.parallel([
                    Animated.timing(hopY, {
                      toValue: plan.hopOffsetY,
                      duration: 150,
                      easing: EASE_OUT_QUAD,
                      useNativeDriver: true,
                    }),
                    Animated.timing(squishX, {
                      toValue: 0.97,
                      duration: 150,
                      useNativeDriver: true,
                    }),
                    Animated.timing(squishY, {
                      toValue: 1.03,
                      duration: 150,
                      useNativeDriver: true,
                    }),
                  ]),
                  Animated.parallel([
                    Animated.spring(hopY, {
                      toValue: 0,
                      speed: 18,
                      bounciness: 10,
                      useNativeDriver: true,
                    }),
                    Animated.spring(squishX, {
                      toValue: 1,
                      speed: 18,
                      bounciness: 8,
                      useNativeDriver: true,
                    }),
                    Animated.spring(squishY, {
                      toValue: 1,
                      speed: 18,
                      bounciness: 8,
                      useNativeDriver: true,
                    }),
                  ]),
                ])
              : Animated.sequence([
                  Animated.parallel([
                    Animated.timing(squishX, {
                      toValue: plan.squishScaleX,
                      duration: 120,
                      easing: EASE_OUT_QUAD,
                      useNativeDriver: true,
                    }),
                    Animated.timing(squishY, {
                      toValue: plan.squishScaleY,
                      duration: 120,
                      easing: EASE_OUT_QUAD,
                      useNativeDriver: true,
                    }),
                  ]),
                  Animated.parallel([
                    Animated.spring(squishX, {
                      toValue: 1,
                      speed: 16,
                      bounciness: 9,
                      useNativeDriver: true,
                    }),
                    Animated.spring(squishY, {
                      toValue: 1,
                      speed: 16,
                      bounciness: 9,
                      useNativeDriver: true,
                    }),
                  ]),
                ]);
          playfulAnimRef.current = anim;
          anim.start(({ finished }) => {
            if (active && finished) {
              schedulePlayful();
            }
          });
        }, plan.delayMs);
      };
      schedulePlayful();
    }

    return () => {
      active = false;
      clearTimers();
      stopAnimations();
    };
  }, [
    blinkScaleY,
    breatheScale,
    breatheY,
    buildBlinkSequence,
    canAnimate,
    clearTimers,
    eyeX,
    eyeY,
    headShiftX,
    headShiftY,
    headTiltDeg,
    hopY,
    isBusy,
    metrics.scale,
    metrics.size,
    squishX,
    squishY,
    stopAnimations,
  ]);

  const handlePress = useCallback(() => {
    if (canAnimate) {
      hapticLight();
      tapAnimRef.current?.stop();
      const tapAnim = Animated.parallel([
        Animated.sequence([
          Animated.parallel([
            Animated.timing(squishX, {
              toValue: 1.09,
              duration: 75,
              easing: EASE_OUT_QUAD,
              useNativeDriver: true,
            }),
            Animated.timing(squishY, {
              toValue: 0.91,
              duration: 75,
              easing: EASE_OUT_QUAD,
              useNativeDriver: true,
            }),
          ]),
          Animated.parallel([
            Animated.timing(hopY, {
              toValue: -2.8 * metrics.scale,
              duration: 130,
              easing: EASE_OUT_QUAD,
              useNativeDriver: true,
            }),
            Animated.timing(squishX, {
              toValue: 0.96,
              duration: 130,
              useNativeDriver: true,
            }),
            Animated.timing(squishY, {
              toValue: 1.05,
              duration: 130,
              useNativeDriver: true,
            }),
          ]),
          Animated.parallel([
            Animated.spring(hopY, {
              toValue: 0,
              speed: 18,
              bounciness: 11,
              useNativeDriver: true,
            }),
            Animated.spring(squishX, {
              toValue: 1,
              speed: 18,
              bounciness: 10,
              useNativeDriver: true,
            }),
            Animated.spring(squishY, {
              toValue: 1,
              speed: 18,
              bounciness: 10,
              useNativeDriver: true,
            }),
          ]),
        ]),
        buildBlinkSequence({
          delayMs: 0,
          doubleBlink: true,
          closeDurationMs: BLINK_CLOSE_DURATION_MS,
          openDurationMs: BLINK_OPEN_DURATION_MS,
          doubleGapMs: BLINK_DOUBLE_GAP_MS,
          closedScaleY: BLINK_CLOSED_SCALE_Y,
        }),
      ]);
      tapAnimRef.current = tapAnim;
      tapAnim.start();
    }
    onPress?.();
  }, [buildBlinkSequence, canAnimate, hopY, metrics.scale, onPress, squishX, squishY]);

  const headRotate = headTiltDeg.interpolate({
    inputRange: [-15, 15],
    outputRange: ['-15deg', '15deg'],
  });

  const mascotBody = (
    <Animated.View
      style={[
        styles.outerSlot,
        {
          width: metrics.size,
          height: metrics.size,
          transform: [{ translateY: breatheY }, { scale: breatheScale }],
        },
        style,
      ]}
    >
      <Animated.View
        style={[
          styles.motionLayer,
          {
            width: metrics.size,
            height: metrics.size,
            transform: [{ translateY: hopY }, { scaleX: squishX }, { scaleY: squishY }],
          },
        ]}
      >
        <Animated.View
          style={[
            styles.badgeShadow,
            showDimensional && styles.badgeDimensionalShadow,
            {
              width: metrics.size,
              height: metrics.size,
              borderRadius: metrics.radius,
              transform: [
                { translateX: headShiftX },
                { translateY: headShiftY },
                { rotate: headRotate },
              ],
            },
          ]}
        >
          <View
            style={[
              styles.badge,
              {
                width: metrics.size,
                height: metrics.size,
                borderRadius: metrics.radius,
                backgroundColor: color,
              },
              showDimensional && styles.badgeDimensionalRim,
            ]}
          >
            {showDimensional && (
              <>
                <View
                  pointerEvents="none"
                  style={[
                    styles.topSheen,
                    {
                      width: metrics.size * 0.68,
                      height: metrics.size * 0.34,
                      borderRadius: metrics.size * 0.22,
                      top: Math.max(2, metrics.size * 0.06),
                    },
                  ]}
                />
                <View
                  pointerEvents="none"
                  style={[
                    styles.bottomShade,
                    {
                      width: metrics.size * 0.92,
                      height: metrics.size * 0.34,
                      borderRadius: metrics.size * 0.25,
                      bottom: -metrics.size * 0.12,
                    },
                  ]}
                />
              </>
            )}
            <Animated.View
              style={[
                styles.eyesRow,
                {
                  gap: metrics.eyeGap,
                  transform: [{ translateX: eyeX }, { translateY: eyeY }],
                },
              ]}
            >
              <Animated.View
                style={{
                  width: metrics.eyeWidth,
                  height: metrics.eyeHeight,
                  borderRadius: metrics.eyeRadius,
                  backgroundColor: eyeColor,
                  transform: [{ scaleY: blinkScaleY }],
                }}
              />
              <Animated.View
                style={{
                  width: metrics.eyeWidth,
                  height: metrics.eyeHeight,
                  borderRadius: metrics.eyeRadius,
                  backgroundColor: eyeColor,
                  transform: [{ scaleY: blinkScaleY }],
                }}
              />
            </Animated.View>
          </View>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );

  if (!interactive && onPress === undefined) {
    return (
      <View testID={testID} accessibilityLabel={accessibilityLabel}>
        {mascotBody}
      </View>
    );
  }

  return (
    <Pressable
      testID={testID}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel}
      hitSlop={6}
      onPress={handlePress}
    >
      {mascotBody}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  outerSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  motionLayer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeShadow: {
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  badgeDimensionalShadow: {
    shadowColor: '#0259B8',
    shadowOpacity: 0.32,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
  },
  badge: {
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  badgeDimensionalRim: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.34)',
  },
  topSheen: {
    position: 'absolute',
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
  },
  bottomShade: {
    position: 'absolute',
    backgroundColor: 'rgba(0, 32, 84, 0.16)',
  },
  eyesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
