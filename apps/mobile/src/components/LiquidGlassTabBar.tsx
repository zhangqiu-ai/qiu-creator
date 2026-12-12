import type { Tabs } from 'expo-router';
import React, { useLayoutEffect, useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, PanResponder, Pressable, StyleSheet, View } from 'react-native';
import { useReducedMotion } from '../lib/useReducedMotion';
import { hapticSelection } from '../lib/haptics';
import { useTheme } from '../theme/theme';

export type LiquidGlassTabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>
>[0];

export const TAB_BAR_CLEARANCE = 86;
export const tabClearance = (bottom: number) => 54 + Math.max(bottom, 8);
const gap = 8;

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
  const [hidden, setHidden] = useState(Keyboard.isVisible());
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const track = useRef<React.ComponentRef<typeof View>>(null);
  const left = useRef(0);
  const previous = useRef(-1);
  const position = useRef(new Animated.Value(0)).current;
  const step = width / state.routes.length;
  const active = hover ?? state.index;
  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', () => {
      setHidden(true);
    });
    const hide = Keyboard.addListener('keyboardWillHide', () => {
      setHidden(false);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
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
        Math.abs(g.dx) > 7 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: (e) => {
        controls.current.preview(e.nativeEvent.pageX);
      },
      onPanResponderMove: (_, g) => {
        controls.current.preview(g.moveX);
      },
      onPanResponderRelease: () => {
        controls.current.select(previous.current);
        release();
      },
      onPanResponderTerminate: release,
    }),
  ).current;
  return (
    <View
      style={[
        styles.dock,
        {
          height: tabClearance(insets.bottom),
          backgroundColor: isDark ? '#000' : '#fff',
          display: hidden ? 'none' : 'flex',
        },
      ]}
    >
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
                left: active * step + gap,
                width: step - gap * 2,
                backgroundColor: isDark ? '#282828' : '#ededed',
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
                color: chosen ? colors.ink : isDark ? '#aaa' : '#656569',
                size: 21,
              })}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  dock: { position: 'absolute', bottom: 0, left: 0, right: 0, alignItems: 'center', paddingTop: 5 },
  track: { width: '90%', maxWidth: 352, height: 48, flexDirection: 'row' },
  pill: { position: 'absolute', top: 4, height: 40, borderRadius: 22, borderCurve: 'continuous' },
  button: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
