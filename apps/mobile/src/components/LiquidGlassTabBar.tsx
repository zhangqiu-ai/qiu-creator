import type { Tabs } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { hapticSelection } from '../lib/haptics';
import { useTheme } from '../theme/theme';
import { LiquidGlassView } from './LiquidGlassView';

export type LiquidGlassTabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>
>[0];

const BAR_HEIGHT = 60;
const BAR_INNER_PADDING = 5;
const CAPSULE_SPRING = {
  damping: 24,
  stiffness: 300,
  mass: 0.8,
};

/**
 * Floating iOS 26 Liquid Glass capsule tab bar built on JS `<Tabs>` + `LiquidGlassView`
 * (`BlurView` + specular top rim + Reanimated sliding glass capsule), avoiding native
 * `RNSTabBarController` iOS 26/27 TestFlight launch crashes.
 */
export function LiquidGlassTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
}: LiquidGlassTabBarProps): React.JSX.Element | null {
  const { theme } = useTheme();
  const { colors, isDark } = theme;
  const [innerWidth, setInnerWidth] = useState(0);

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

  const translateX = useSharedValue(0);

  useEffect(() => {
    if (slotWidth <= 0) return;
    translateX.value = withSpring(activeVisibleIndex * slotWidth, CAPSULE_SPRING);
  }, [activeVisibleIndex, slotWidth, translateX]);

  const capsuleStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0 && Math.abs(nextWidth - innerWidth) > 0.5) {
      setInnerWidth(nextWidth);
      const nextSlot = (nextWidth - BAR_INNER_PADDING * 2) / tabCount;
      translateX.value = activeVisibleIndex * nextSlot;
    }
  };

  if (visibleRoutes.length === 0) {
    return null;
  }

  const bottomOffset = Math.max(insets.bottom, 10);
  const activeColor = colors.accent;
  const inactiveColor = isDark ? 'rgba(235, 235, 245, 0.58)' : 'rgba(36, 36, 41, 0.54)';
  const capsuleBg = isDark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(36, 36, 41, 0.075)';
  const capsuleBorder = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.72)';

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.outerWrap,
        {
          paddingBottom: bottomOffset,
        },
      ]}
    >
      <LiquidGlassView
        variant="regular"
        radius={999}
        elevated
        style={styles.barShadow}
        contentStyle={styles.barContent}
      >
        <View style={styles.tabRow} onLayout={handleLayout}>
          {slotWidth > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.activeCapsule,
                {
                  width: slotWidth,
                  backgroundColor: capsuleBg,
                  borderColor: capsuleBorder,
                },
                capsuleStyle,
              ]}
            />
          )}

          {visibleRoutes.map((route) => {
            const descriptor = descriptors[route.key];
            const options = descriptor?.options;
            const isFocused = route.key === activeRouteKey;
            const label =
              typeof options?.tabBarLabel === 'string'
                ? options.tabBarLabel
                : typeof options?.title === 'string'
                  ? options.title
                  : route.name;
            const tint = isFocused ? activeColor : inactiveColor;

            const handlePress = () => {
              hapticSelection();
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!isFocused && !event.defaultPrevented) {
                navigateToTab(route.key);
              }
            };

            const handleLongPress = () => {
              emitter.emit({
                type: 'tabLongPress',
                target: route.key,
              });
            };

            return (
              <Pressable
                key={route.key}
                onPress={handlePress}
                onLongPress={handleLongPress}
                accessibilityRole="tab"
                accessibilityState={{ selected: isFocused }}
                accessibilityLabel={options?.tabBarAccessibilityLabel ?? label}
                testID={options?.tabBarButtonTestID}
                style={({ pressed }) => [styles.tabItem, { opacity: pressed ? 0.72 : 1 }]}
              >
                <View style={styles.iconSlot}>
                  {options?.tabBarIcon?.({
                    focused: isFocused,
                    color: tint,
                    size: 21,
                  })}
                </View>
                <Text
                  style={[
                    styles.tabLabel,
                    {
                      color: tint,
                      fontWeight: isFocused ? '600' : '500',
                    },
                  ]}
                  numberOfLines={1}
                  allowFontScaling={false}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </LiquidGlassView>
    </View>
  );
}

const styles = StyleSheet.create({
  outerWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 0,
    alignItems: 'center',
  },
  barShadow: {
    width: '100%',
    maxWidth: 440,
  },
  barContent: {
    height: BAR_HEIGHT,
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
    height: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontSize: 10.5,
    letterSpacing: -0.1,
  },
});
