import type { Tabs } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { hapticSelection } from '../lib/haptics';
import {
  lensCentre,
  lensMagnification,
  TAB_LENS_MAGNIFY,
  TAB_LENS_SCALE,
  TAB_LENS_SPRING,
  tabIndexAt,
} from '../lib/tabLens';
import { useReducedMotion } from '../lib/useReducedMotion';
import { CHAT_METRICS, chatPalette } from '../theme/chatPalette';
import { useTheme } from '../theme/theme';
import { useReduceTransparency } from './LiquidGlassView';

export type LiquidGlassTabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>
>[0];

export const TAB_BAR_CLEARANCE = 76;
export const tabClearance = (bottom: number) => 48 + Math.max(bottom - 10, 6);

const TRACK_HEIGHT = CHAT_METRICS.tabPillHeight + 4;
const LENS_HEAD_START_MS = 120;

/**
 * The floating tab bar: icons only, the selected one on a grey pill. Pressing or dragging
 * lifts the pill into a clear glass lens with a chromatic rim that magnifies the icons under
 * it and follows the finger; letting go springs it to the nearest tab (a selection haptic
 * on every tab it crosses). All of it runs on the UI thread (Reanimated, Gesture Handler).
 *
 * Not the system tab bar: NativeTabs crashed TestFlight builds at launch (9029ac68), and the
 * conversation pages need to hide the bar under the keyboard.
 */
export function LiquidGlassTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
}: LiquidGlassTabBarProps): React.JSX.Element {
  const {
    theme: { isDark, colors },
  } = useTheme();
  const reduced = useReducedMotion();
  const reduceTransparency = useReduceTransparency();
  const chat = chatPalette(isDark);
  const count = state.routes.length;
  const [width, setWidth] = useState(0);
  const [hidden, setHidden] = useState(Keyboard.isVisible());
  const step = width > 0 ? width / count : 0;

  // Lens centre (points from the track's left edge) and how far the lens is lifted (0..1).
  const centre = useSharedValue(0);
  const lift = useSharedValue(0);
  const dragging = useSharedValue(false);
  const hovered = useSharedValue(state.index);
  const visible = useSharedValue(Keyboard.isVisible() ? 0 : 1);

  // At rest the lens sits on the selected tab; a change of tab from elsewhere springs it there.
  const placed = useRef(false);
  useEffect(() => {
    if (step <= 0) return;
    const target = step * (state.index + 0.5);
    hovered.value = state.index;
    if (!placed.current || reduced) {
      centre.value = target;
      placed.current = true;
      return;
    }
    if (!dragging.value) centre.value = withSpring(target, TAB_LENS_SPRING);
  }, [state.index, step, reduced, centre, dragging, hovered]);

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => {
        setHidden(true);
        visible.value = reduced ? 0 : withTiming(0, { duration: 180 });
      },
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => {
        setHidden(false);
        visible.value = reduced ? 1 : withTiming(1, { duration: 220 });
      },
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, [reduced, visible]);

  const select = (index: number) => {
    const target = state.routes[index];
    if (!target) return;
    const event = emitter.emit({ type: 'tabPress', target: target.key, canPreventDefault: true });
    if (!event.defaultPrevented && state.index !== index) navigateToTab(target.key);
  };
  const crossed = () => {
    hapticSelection();
  };
  // Switching pages costs the UI thread a few frames (the conversation pages are heavy), so the
  // lens gets a head start: it springs most of the way first, then the page changes.
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (pending.current !== null) clearTimeout(pending.current);
    },
    [],
  );
  const settle = (index: number) => {
    if (pending.current !== null) clearTimeout(pending.current);
    if (index === state.index || reduced) {
      select(index);
      return;
    }
    pending.current = setTimeout(() => {
      pending.current = null;
      select(index);
    }, LENS_HEAD_START_MS);
  };

  const gesture = usePanGesture({
    enabled: step > 0 && !hidden,
    minDistance: 0,
    onBegin: (event) => {
      'worklet';
      dragging.value = true;
      const at = lensCentre(event.x, step, count);
      centre.value = reduced ? at : withSpring(at, TAB_LENS_SPRING);
      lift.value = reduced ? 1 : withSpring(1, TAB_LENS_SPRING);
      const index = tabIndexAt(event.x, step, count);
      if (index !== hovered.value) {
        hovered.value = index;
        scheduleOnRN(crossed);
      }
    },
    onUpdate: (event) => {
      'worklet';
      centre.value = lensCentre(event.x, step, count);
      const index = tabIndexAt(event.x, step, count);
      if (index !== hovered.value) {
        hovered.value = index;
        scheduleOnRN(crossed);
      }
    },
    onFinalize: () => {
      'worklet';
      dragging.value = false;
      // The tab last under the finger (a tap's end event carries no usable position).
      const index = hovered.value;
      const target = step * (index + 0.5);
      centre.value = reduced ? target : withSpring(target, TAB_LENS_SPRING);
      lift.value = reduced ? 0 : withSpring(0, TAB_LENS_SPRING);
      // A tap that never moved ends as a failed pan, so every release selects.
      scheduleOnRN(settle, index);
    },
  });

  const pillWidth = Math.min(CHAT_METRICS.tabPillWidth, step - 8);
  const restingPill = reduceTransparency
    ? isDark
      ? '#2A2A2A'
      : '#E8E8E8'
    : isDark
      ? 'rgba(255, 255, 255, 0.14)'
      : 'rgba(0, 0, 0, 0.07)';

  const lensStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: centre.value - pillWidth / 2 },
      { scale: interpolate(lift.value, [0, 1], [1, TAB_LENS_SCALE]) },
    ],
  }));
  const pillFill = useAnimatedStyle(() => ({ opacity: 1 - lift.value }));
  const lensGlass = useAnimatedStyle(() => ({ opacity: lift.value }));
  const dockStyle = useAnimatedStyle(() => ({
    opacity: visible.value,
    transform: [{ translateY: interpolate(visible.value, [0, 1], [28, 0]) }],
  }));

  const inactive = isDark ? 'rgba(255, 255, 255, 0.56)' : 'rgba(13, 13, 13, 0.5)';
  const activeColor = isDark ? '#FFFFFF' : colors.ink;

  return (
    <Animated.View
      pointerEvents={hidden ? 'none' : 'box-none'}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      style={[styles.dock, { height: tabClearance(insets.bottom) }, dockStyle]}
    >
      <LinearGradient
        pointerEvents="none"
        colors={[`${chat.canvas}00`, `${chat.canvas}D9`, chat.canvas]}
        locations={[0, 0.45, 1]}
        style={StyleSheet.absoluteFill}
      />
      <GestureDetector gesture={gesture}>
        <View
          accessibilityRole="tablist"
          collapsable={false}
          onLayout={(e) => {
            setWidth(e.nativeEvent.layout.width);
          }}
          style={styles.track}
        >
          {step > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.lens,
                { width: pillWidth, height: CHAT_METRICS.tabPillHeight },
                lensStyle,
              ]}
            >
              <Animated.View
                style={[
                  StyleSheet.absoluteFill,
                  styles.round,
                  { backgroundColor: restingPill },
                  pillFill,
                ]}
              />
              <Animated.View style={[StyleSheet.absoluteFill, lensGlass]}>
                <LensGlass isDark={isDark} />
              </Animated.View>
            </Animated.View>
          )}
          {state.routes.map((route, index) => {
            const options = descriptors[route.key]?.options;
            const chosen = state.index === index;
            return (
              <View
                key={route.key}
                accessible
                accessibilityRole="tab"
                accessibilityLabel={
                  options?.tabBarAccessibilityLabel ?? options?.title ?? route.name
                }
                accessibilityState={{ selected: chosen }}
                accessibilityActions={[{ name: 'activate' }, { name: 'longpress' }]}
                onAccessibilityAction={(e) => {
                  if (e.nativeEvent.actionName === 'activate') select(index);
                  else emitter.emit({ type: 'tabLongPress', target: route.key });
                }}
                testID={options?.tabBarButtonTestID}
                style={styles.button}
              >
                <TabIcon index={index} centre={centre} lift={lift} step={step}>
                  {options?.tabBarIcon?.({
                    focused: chosen,
                    color: chosen ? activeColor : inactive,
                    size: 23,
                  })}
                </TabIcon>
              </View>
            );
          })}
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

/** An icon that the lens magnifies as it passes over. */
function TabIcon({
  index,
  centre,
  lift,
  step,
  children,
}: {
  index: number;
  centre: SharedValue<number>;
  lift: SharedValue<number>;
  step: number;
  children: React.ReactNode;
}) {
  const style = useAnimatedStyle(() => ({
    transform: [
      { scale: 1 + TAB_LENS_MAGNIFY * lift.value * lensMagnification(index, centre.value, step) },
    ],
  }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/**
 * The lifted lens: almost clear glass with a bright inner rim and a thin chromatic fringe
 * (red outside, blue inside), the way a real lens splits light at its edge.
 */
function LensGlass({ isDark }: { isDark: boolean }) {
  return (
    <View style={[StyleSheet.absoluteFill, styles.round, styles.lensShadow]}>
      <View
        style={[
          StyleSheet.absoluteFill,
          styles.round,
          {
            backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.4)',
            borderWidth: 1,
            borderColor: isDark ? 'rgba(255, 255, 255, 0.3)' : 'rgba(0, 0, 0, 0.06)',
          },
        ]}
      />
      {/* Dispersion: the warm edge a point to the left, the cool one a point to the right. */}
      <View
        style={[
          styles.fringe,
          styles.round,
          { borderColor: 'rgba(255, 90, 60, 0.28)', transform: [{ translateX: -1 }] },
        ]}
      />
      <View
        style={[
          styles.fringe,
          styles.round,
          { borderColor: 'rgba(60, 140, 255, 0.28)', transform: [{ translateX: 1 }] },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingTop: 2,
  },
  track: {
    width: '90%',
    maxWidth: 352,
    height: TRACK_HEIGHT,
    flexDirection: 'row',
  },
  lens: {
    position: 'absolute',
    top: (TRACK_HEIGHT - CHAT_METRICS.tabPillHeight) / 2,
    left: 0,
  },
  round: {
    borderRadius: CHAT_METRICS.tabPillHeight / 2,
    borderCurve: 'continuous',
  },
  lensShadow: {
    shadowColor: '#000000',
    shadowOpacity: 0.16,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  fringe: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderWidth: 1,
  },
  button: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
