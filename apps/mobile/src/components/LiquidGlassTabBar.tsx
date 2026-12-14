import type { Tabs } from 'expo-router';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { hapticSelection } from '../lib/haptics';
import { useReducedMotion } from '../lib/useReducedMotion';
import { useTheme } from '../theme/theme';
import { useReduceTransparency } from './LiquidGlassView';

export type LiquidGlassTabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>
>[0];

export const TAB_BAR_CLEARANCE = 76;
export const tabClearance = (bottom: number) => 48 + Math.max(bottom - 10, 6);
const PILL_HORIZONTAL_INSET = 6;
const TAB_FADE_STEPS = [0, 0.14, 0.34, 0.56, 0.76, 0.9, 0.96] as const;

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
  const [hidden, setHidden] = useState(Keyboard.isVisible());
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const track = useRef<React.ComponentRef<typeof View>>(null);
  const left = useRef(0);
  const previous = useRef(-1);
  const position = useRef(new Animated.Value(0)).current;
  const visibility = useRef(new Animated.Value(Keyboard.isVisible() ? 0 : 1)).current;
  const step = width / state.routes.length;
  const active = hover ?? state.index;

  useEffect(() => {
    const animateTo = (nextHidden: boolean) => {
      setHidden(nextHidden);
      Animated.timing(visibility, {
        toValue: nextHidden ? 0 : 1,
        duration: reduced ? 0 : nextHidden ? 180 : 220,
        useNativeDriver: true,
      }).start();
    };
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, () => {
      animateTo(true);
    });
    const hide = Keyboard.addListener(hideEvent, () => {
      animateTo(false);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [reduced, visibility]);

  // Anchor the resting position in layout. Native transforms can reset on
  // screen reattachment after the keyboard or a pushed route disappears.
  const last = useRef({ step, active });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { step, active };
    position.setValue(0);
    if (hidden || reduced || before.step !== step || before.active === active) return;
    position.setValue((before.active - active) * step);
    const spring = Animated.spring(position, {
      toValue: 0,
      stiffness: 435,
      damping: 35,
      mass: 0.82,
      useNativeDriver: true,
    });
    spring.start();
    return () => {
      spring.stop();
    };
  }, [step, active, position, reduced, hidden]);

  const select = (index: number) => {
    const target = state.routes[index];
    if (!target) return;
    const event = emitter.emit({ type: 'tabPress', target: target.key, canPreventDefault: true });
    if (!event.defaultPrevented && state.index !== index) {
      if (previous.current !== index) hapticSelection();
      navigateToTab(target.key);
    }
  };

  function preview(x: number) {
    if (!step) return;
    const next = Math.max(
      0,
      Math.min(state.routes.length - 1, Math.floor((x - left.current) / step)),
    );
    if (next !== previous.current) {
      hapticSelection();
      setHover(next);
      previous.current = next;
    }
  }

  function release() {
    previous.current = -1;
    setHover(null);
  }

  const controls = useRef({ select, preview });
  useEffect(() => {
    controls.current = { select, preview };
  });

  const responder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) =>
        Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: (e) => {
        const pageX = e.nativeEvent.pageX;
        track.current?.measureInWindow((x) => {
          left.current = x;
          controls.current.preview(pageX);
        });
        controls.current.preview(pageX);
      },
      onPanResponderMove: (_, g) => {
        controls.current.preview(g.moveX);
      },
      onPanResponderRelease: () => {
        if (previous.current >= 0) {
          controls.current.select(previous.current);
        }
        release();
      },
      onPanResponderTerminate: release,
    }),
  ).current;

  const fadeRgb = isDark ? '0, 0, 0' : '247, 247, 248';
  const solidBg = isDark ? '#000000' : '#F7F7F8';
  const pillColor = isDark
    ? reduceTransparency
      ? '#242428'
      : 'rgba(255, 255, 255, 0.12)'
    : reduceTransparency
      ? '#E5E5EA'
      : 'rgba(36, 36, 41, 0.08)';
  const inactiveIconColor = isDark ? 'rgba(255, 255, 255, 0.56)' : 'rgba(36, 36, 41, 0.48)';
  const activeIconColor = isDark ? '#FFFFFF' : colors.ink;
  const dockTranslateY = visibility.interpolate({
    inputRange: [0, 1],
    outputRange: [28, 0],
  });

  return (
    <Animated.View
      pointerEvents={hidden ? 'none' : 'auto'}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      style={[
        styles.dock,
        {
          height: tabClearance(insets.bottom),
          backgroundColor: reduceTransparency ? solidBg : 'transparent',
          opacity: visibility,
          transform: [{ translateY: dockTranslateY }],
        },
      ]}
    >
      {!reduceTransparency && (
        <View pointerEvents="none" style={styles.fadeBackdrop}>
          {TAB_FADE_STEPS.map((alpha, idx) => (
            <View
              key={idx}
              style={[styles.fadeBand, { backgroundColor: `rgba(${fadeRgb}, ${alpha})` }]}
            />
          ))}
        </View>
      )}
      <View
        accessibilityRole="tablist"
        ref={track}
        collapsable={false}
        onLayout={(e) => {
          setWidth(e.nativeEvent.layout.width);
          track.current?.measureInWindow((x) => {
            left.current = x;
          });
        }}
        style={styles.track}
        {...responder.panHandlers}
      >
        {step > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.pill,
              {
                left: active * step + PILL_HORIZONTAL_INSET,
                width: step - PILL_HORIZONTAL_INSET * 2,
                backgroundColor: pillColor,
                transform: [{ translateX: position }],
              },
            ]}
          />
        )}
        {state.routes.map((route, index) => {
          const options = descriptors[route.key]?.options;
          const chosen = active === index;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={options?.tabBarAccessibilityLabel ?? options?.title ?? route.name}
              accessibilityState={{ selected: state.index === index }}
              testID={options?.tabBarButtonTestID}
              onPress={() => {
                select(index);
              }}
              onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
              style={({ pressed }) => [styles.button, { opacity: pressed ? 0.64 : 1 }]}
            >
              {options?.tabBarIcon?.({
                focused: chosen,
                color: chosen ? activeIconColor : inactiveIconColor,
                size: 23,
              })}
            </Pressable>
          );
        })}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingTop: 4,
    overflow: 'hidden',
  },
  fadeBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'column',
  },
  fadeBand: {
    flex: 1,
  },
  track: {
    width: '90%',
    maxWidth: 352,
    height: 44,
    flexDirection: 'row',
  },
  pill: {
    position: 'absolute',
    top: 2,
    height: 40,
    borderRadius: 21,
    borderCurve: 'continuous',
  },
  button: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
