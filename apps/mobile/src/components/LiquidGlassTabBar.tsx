import { useRouter, type Tabs } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type PanResponderGestureState,
} from 'react-native';
import { t, useLocale } from '../i18n';
import { hapticMedium, hapticSelection } from '../lib/haptics';
import { useTheme } from '../theme/theme';
import { canUseNativeLiquidGlass, LiquidGlassGroup, LiquidGlassView } from './LiquidGlassView';
import { SymbolIcon } from './SymbolIcon';

export type LiquidGlassTabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>
>[0];

/**
 * Exact bottom clearance (pt) screens should reserve above the floating Shadowrocket-style
 * Liquid Glass tab bar so bottom content and composers never collide with the bar.
 */
export const TAB_BAR_CLEARANCE = 86;

const BAR_HEIGHT = 60;
const BAR_INNER_PADDING = 5;
const CAPSULE_ELEVATED_SCALE = 1.045;

const CAPSULE_SETTLE_SPRING = {
  damping: 30,
  stiffness: 380,
  mass: 0.85,
  useNativeDriver: true,
} as const;

const CAPSULE_SCRUB_SPRING = {
  damping: 26,
  stiffness: 520,
  mass: 0.55,
  useNativeDriver: true,
} as const;

const LENS_SCALE_SPRING = {
  damping: 22,
  stiffness: 420,
  mass: 0.7,
  useNativeDriver: true,
} as const;

const ORB_PRESS_SPRING = {
  damping: 20,
  stiffness: 460,
  mass: 0.6,
  useNativeDriver: true,
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Rubber-band resistance when scrubbing slightly past the left/right edges of the bar. */
function rubberBand(value: number, min: number, max: number): number {
  if (value < min) {
    return min - (min - value) * 0.18;
  }
  if (value > max) {
    return max + (value - max) * 0.18;
  }
  return value;
}

interface TabIconPopProps {
  highlighted: boolean;
  children: React.ReactNode;
}

/** Plays a crisp iOS 26 icon scale pop (`1.0 -> 1.08 -> 1.0`) when a tab becomes active. */
function TabIconPop({ highlighted, children }: TabIconPopProps): React.JSX.Element {
  const scale = useRef(new Animated.Value(1)).current;
  const prevHighlightedRef = useRef(highlighted);

  useEffect(() => {
    const wasHighlighted = prevHighlightedRef.current;
    prevHighlightedRef.current = highlighted;
    if (highlighted && !wasHighlighted) {
      scale.stopAnimation();
      const seq = Animated.sequence([
        Animated.spring(scale, {
          toValue: 1.08,
          damping: 18,
          stiffness: 460,
          mass: 0.55,
          useNativeDriver: true,
        }),
        Animated.spring(scale, {
          toValue: 1,
          damping: 20,
          stiffness: 340,
          mass: 0.7,
          useNativeDriver: true,
        }),
      ]);
      seq.start();
      return () => {
        seq.stop();
      };
    }
    return undefined;
  }, [highlighted, scale]);

  return (
    <Animated.View style={[styles.iconSlot, { transform: [{ scale }] }]}>{children}</Animated.View>
  );
}

/**
 * Floating iOS 26/27 Shadowrocket-grade Liquid Glass capsule tab bar built on JS `<Tabs>` +
 * `expo-glass-effect` (`GlassContainer` / `GlassView` via `LiquidGlassView`) + RN native-driver
 * `Animated` & `PanResponder` finger scrubbing. Avoids both `RNSTabBarController` and startup
 * Reanimated worklet JSI initialization hazards.
 */
export function LiquidGlassTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
}: LiquidGlassTabBarProps): React.JSX.Element | null {
  useLocale();
  const router = useRouter();
  const { theme } = useTheme();
  const { colors, isDark } = theme;
  const [innerWidth, setInnerWidth] = useState(0);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const orbScale = useRef(new Animated.Value(1)).current;

  const visibleRoutes = state.routes.filter((route) => {
    const options = descriptors[route.key]?.options;
    const flatStyle = StyleSheet.flatten(options?.tabBarItemStyle);
    return flatStyle?.display !== 'none';
  });

  const activeRouteKey = state.routes[state.index]?.key;
  const activeVisibleIndex = Math.max(
    0,
    visibleRoutes.findIndex((route) => route.key === activeRouteKey),
  );
  const tabCount = Math.max(1, visibleRoutes.length);
  const slotWidth = innerWidth > 0 ? (innerWidth - BAR_INNER_PADDING * 2) / tabCount : 0;

  const translateX = useRef(new Animated.Value(0)).current;
  const capsuleScale = useRef(new Animated.Value(1)).current;
  const hasMeasuredRef = useRef(false);
  const isInteractingRef = useRef(false);
  const startTrackXRef = useRef(0);
  const lastCrossedIndexRef = useRef(activeVisibleIndex);
  const hapticFiredOnGestureRef = useRef(false);

  const latestRef = useRef({
    visibleRoutes,
    activeRouteKey,
    activeVisibleIndex,
    tabCount,
    slotWidth,
    innerWidth,
    emitter,
    navigateToTab,
  });

  useEffect(() => {
    latestRef.current = {
      visibleRoutes,
      activeRouteKey,
      activeVisibleIndex,
      tabCount,
      slotWidth,
      innerWidth,
      emitter,
      navigateToTab,
    };
  });

  useEffect(() => {
    if (slotWidth <= 0 || isInteractingRef.current) return;
    const targetX = activeVisibleIndex * slotWidth;
    if (!hasMeasuredRef.current) {
      hasMeasuredRef.current = true;
      translateX.setValue(targetX);
      return;
    }
    const animation = Animated.spring(translateX, {
      toValue: targetX,
      ...CAPSULE_SETTLE_SPRING,
    });
    animation.start();
    return () => {
      animation.stop();
    };
  }, [activeVisibleIndex, slotWidth, translateX]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt: GestureResponderEvent) => {
        const { slotWidth: sw, tabCount: tc, activeVisibleIndex: activeIdx } = latestRef.current;
        if (sw <= 0 || tc <= 0) return;

        isInteractingRef.current = true;
        hapticFiredOnGestureRef.current = false;

        const trackWidth = sw * tc;
        const trackX = clamp(evt.nativeEvent.locationX - BAR_INNER_PADDING, 0, trackWidth);
        startTrackXRef.current = trackX;

        const touchedIndex = clamp(Math.floor(trackX / sw), 0, tc - 1);
        lastCrossedIndexRef.current = touchedIndex;
        setScrubIndex(touchedIndex);

        Animated.spring(capsuleScale, {
          toValue: CAPSULE_ELEVATED_SCALE,
          ...LENS_SCALE_SPRING,
        }).start();

        if (touchedIndex !== activeIdx) {
          hapticSelection();
          hapticFiredOnGestureRef.current = true;
          Animated.spring(translateX, {
            toValue: touchedIndex * sw,
            ...CAPSULE_SCRUB_SPRING,
          }).start();
        }
      },
      onPanResponderMove: (_evt: GestureResponderEvent, gestureState: PanResponderGestureState) => {
        const { slotWidth: sw, tabCount: tc } = latestRef.current;
        if (sw <= 0 || tc <= 0) return;

        const maxTranslate = (tc - 1) * sw;
        const rawTrackX = startTrackXRef.current + gestureState.dx;
        const desiredTranslate = rubberBand(rawTrackX - sw / 2, 0, maxTranslate);

        Animated.spring(translateX, {
          toValue: desiredTranslate,
          ...CAPSULE_SCRUB_SPRING,
        }).start();

        const hoveredIndex = clamp(Math.floor(rawTrackX / sw), 0, tc - 1);
        if (hoveredIndex !== lastCrossedIndexRef.current) {
          lastCrossedIndexRef.current = hoveredIndex;
          setScrubIndex(hoveredIndex);
          hapticSelection();
          hapticFiredOnGestureRef.current = true;
        }
      },
      onPanResponderRelease: () => {
        const {
          visibleRoutes: routes,
          activeRouteKey: currentKey,
          activeVisibleIndex: activeIdx,
          slotWidth: sw,
          emitter: navEmitter,
          navigateToTab: navToTab,
        } = latestRef.current;

        isInteractingRef.current = false;
        const finalIndex = lastCrossedIndexRef.current;
        setScrubIndex(null);

        Animated.spring(capsuleScale, {
          toValue: 1,
          ...LENS_SCALE_SPRING,
        }).start();

        const targetRoute = routes[finalIndex];
        if (targetRoute !== undefined) {
          if (!hapticFiredOnGestureRef.current) {
            hapticSelection();
          }
          const event = navEmitter.emit({
            type: 'tabPress',
            target: targetRoute.key,
            canPreventDefault: true,
          });
          const isFocused = targetRoute.key === currentKey;
          if (!isFocused && !event.defaultPrevented) {
            if (sw > 0) {
              Animated.spring(translateX, {
                toValue: finalIndex * sw,
                ...CAPSULE_SETTLE_SPRING,
              }).start();
            }
            navToTab(targetRoute.key);
            return;
          }
        }

        if (sw > 0) {
          Animated.spring(translateX, {
            toValue: activeIdx * sw,
            ...CAPSULE_SETTLE_SPRING,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        const { activeVisibleIndex: activeIdx, slotWidth: sw } = latestRef.current;
        isInteractingRef.current = false;
        setScrubIndex(null);

        Animated.spring(capsuleScale, {
          toValue: 1,
          ...LENS_SCALE_SPRING,
        }).start();

        if (sw > 0) {
          Animated.spring(translateX, {
            toValue: activeIdx * sw,
            ...CAPSULE_SETTLE_SPRING,
          }).start();
        }
      },
    }),
  ).current;

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0 && Math.abs(nextWidth - innerWidth) > 0.5) {
      const nextSlot = (nextWidth - BAR_INNER_PADDING * 2) / tabCount;
      if (!hasMeasuredRef.current) {
        hasMeasuredRef.current = true;
        translateX.setValue(activeVisibleIndex * nextSlot);
      }
      setInnerWidth(nextWidth);
    }
  };

  if (visibleRoutes.length === 0) {
    return null;
  }

  const bottomOffset = Math.max(insets.bottom - 14, 10);
  const highlightedIndex = scrubIndex ?? activeVisibleIndex;
  const activeColor = colors.accent;
  const inactiveColor = isDark ? 'rgba(235, 235, 245, 0.60)' : 'rgba(60, 60, 67, 0.60)';
  const hasRealGlass = canUseNativeLiquidGlass();
  const capsuleBg = hasRealGlass
    ? isDark
      ? 'rgba(255, 255, 255, 0.16)'
      : 'rgba(120, 120, 128, 0.12)'
    : isDark
      ? 'rgba(255, 255, 255, 0.14)'
      : 'rgba(60, 60, 67, 0.08)';
  const capsuleBorder = isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.78)';
  const scrimHeight = bottomOffset + BAR_HEIGHT + (isDark ? 8 : 18);
  const scrimOpacities = isDark ? [0.05, 0.16, 0.34, 0.6] : [0.1, 0.28, 0.54, 0.82];

  const handleOrbPressIn = () => {
    Animated.spring(orbScale, {
      toValue: 0.92,
      ...ORB_PRESS_SPRING,
    }).start();
  };

  const handleOrbPressOut = () => {
    Animated.spring(orbScale, {
      toValue: 1,
      ...ORB_PRESS_SPRING,
    }).start();
  };

  const handleOrbPress = () => {
    hapticMedium();
    router.push('/ai-bot');
  };

  return (
    <View pointerEvents="box-none" style={styles.rootAnchor}>
      {/* Soft 4-step bottom feather scrim so scrolling text recedes cleanly behind the floating glass bar */}
      <View pointerEvents="none" style={[styles.bottomScrim, { height: scrimHeight }]}>
        {scrimOpacities.map((opacity, idx) => (
          <View key={idx} style={[styles.scrimBand, { backgroundColor: colors.bg, opacity }]} />
        ))}
      </View>

      <View
        pointerEvents="box-none"
        style={[
          styles.outerWrap,
          {
            paddingBottom: bottomOffset,
          },
        ]}
      >
        <LiquidGlassGroup spacing={10} style={styles.barRow}>
          <LiquidGlassView
            variant="regular"
            radius={32}
            elevated
            isInteractive
            style={styles.barShadow}
            contentStyle={styles.barContent}
          >
            <View
              style={styles.tabRow}
              onLayout={handleLayout}
              accessibilityRole="tablist"
              {...panResponder.panHandlers}
            >
              {slotWidth > 0 && (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.activeCapsule,
                    {
                      width: slotWidth,
                      backgroundColor: capsuleBg,
                      borderColor: capsuleBorder,
                      transform: [{ translateX }, { scale: capsuleScale }],
                    },
                  ]}
                />
              )}

              {visibleRoutes.map((route, index) => {
                const descriptor = descriptors[route.key];
                const options = descriptor?.options;
                const isFocused = route.key === activeRouteKey;
                const isHighlighted = index === highlightedIndex;
                const label =
                  typeof options?.tabBarLabel === 'string'
                    ? options.tabBarLabel
                    : typeof options?.title === 'string'
                      ? options.title
                      : route.name;
                const tint = isHighlighted ? activeColor : inactiveColor;

                return (
                  <View
                    key={route.key}
                    pointerEvents="none"
                    accessible
                    accessibilityRole="tab"
                    accessibilityState={{ selected: isFocused }}
                    accessibilityLabel={options?.tabBarAccessibilityLabel ?? label}
                    testID={options?.tabBarButtonTestID}
                    style={styles.tabItem}
                  >
                    <TabIconPop highlighted={isHighlighted}>
                      {options?.tabBarIcon?.({
                        focused: isHighlighted,
                        color: tint,
                        size: 22,
                      })}
                    </TabIconPop>
                    <Text
                      style={[
                        styles.tabLabel,
                        {
                          color: tint,
                          fontWeight: isHighlighted ? '600' : '500',
                        },
                      ]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      {label}
                    </Text>
                  </View>
                );
              })}
            </View>
          </LiquidGlassView>

          <Animated.View style={[styles.aiOrbWrap, { transform: [{ scale: orbScale }] }]}>
            <LiquidGlassView
              variant="regular"
              radius={30}
              elevated
              isInteractive
              style={styles.aiOrbOuter}
              contentStyle={styles.aiOrbContent}
            >
              <Pressable
                onPressIn={handleOrbPressIn}
                onPressOut={handleOrbPressOut}
                onPress={handleOrbPress}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.headerAiBot')}
                testID="floating-ai-orb"
                style={styles.aiOrbButton}
              >
                <SymbolIcon name="sparkles" size={24} color={colors.accent} />
              </Pressable>
            </LiquidGlassView>
          </Animated.View>
        </LiquidGlassGroup>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rootAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  bottomScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'column',
  },
  scrimBand: {
    flex: 1,
  },
  outerWrap: {
    paddingHorizontal: 18,
    alignItems: 'center',
  },
  barRow: {
    width: '100%',
    maxWidth: 440,
    flexDirection: 'row',
    alignItems: 'center',
  },
  barShadow: {
    flex: 1,
  },
  barContent: {
    height: BAR_HEIGHT,
    justifyContent: 'center',
  },
  aiOrbWrap: {
    flexShrink: 0,
  },
  aiOrbOuter: {
    width: BAR_HEIGHT,
    height: BAR_HEIGHT,
  },
  aiOrbContent: {
    width: BAR_HEIGHT,
    height: BAR_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiOrbButton: {
    width: BAR_HEIGHT,
    height: BAR_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: BAR_INNER_PADDING,
    paddingVertical: BAR_INNER_PADDING,
  },
  activeCapsule: {
    position: 'absolute',
    left: BAR_INNER_PADDING,
    top: BAR_INNER_PADDING,
    bottom: BAR_INNER_PADDING,
    borderRadius: 999,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabItem: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Platform.OS === 'ios' ? 2 : 1,
  },
  iconSlot: {
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontSize: 10,
    letterSpacing: -0.1,
  },
});
