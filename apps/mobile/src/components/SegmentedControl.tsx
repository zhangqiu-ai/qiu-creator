import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { hapticSelection } from '../lib/haptics.ts';
import { useTheme } from '../theme/theme.ts';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentOption<T>[];
  value: T;
  large?: boolean;
  onChange: (value: T) => void;
}

const TRACK_PADDING = 2;
const PILL_SPRING = {
  damping: 28,
  stiffness: 380,
  mass: 0.85,
  useNativeDriver: true,
} as const;

export function SegmentedControl<T extends string>({
  options,
  value,
  large = false,
  onChange,
}: SegmentedControlProps<T>): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, isDark } = theme;
  const [trackWidth, setTrackWidth] = useState(0);

  const count = Math.max(1, options.length);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const segmentWidth = trackWidth > 0 ? (trackWidth - TRACK_PADDING * 2) / count : 0;

  const translateX = useRef(new Animated.Value(0)).current;
  const hasMeasuredRef = useRef(false);

  useEffect(() => {
    if (segmentWidth <= 0) return;
    const targetX = selectedIndex * segmentWidth;
    if (!hasMeasuredRef.current) {
      hasMeasuredRef.current = true;
      translateX.setValue(targetX);
      return;
    }
    const animation = Animated.spring(translateX, {
      toValue: targetX,
      ...PILL_SPRING,
    });
    animation.start();
    return () => {
      animation.stop();
    };
  }, [selectedIndex, segmentWidth, translateX]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0 && Math.abs(nextWidth - trackWidth) > 0.5) {
      const nextSegmentWidth = (nextWidth - TRACK_PADDING * 2) / count;
      if (!hasMeasuredRef.current) {
        hasMeasuredRef.current = true;
        translateX.setValue(selectedIndex * nextSegmentWidth);
      }
      setTrackWidth(nextWidth);
    }
  };

  const trackBg = colors.fill;
  const thumbBg = isDark ? colors.surfaceElevated : colors.surface;
  const thumbBorder = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(60,60,67,0.06)';

  return (
    <View
      style={[
        styles.track,
        {
          backgroundColor: trackBg,
        },
      ]}
      onLayout={handleLayout}
      accessibilityRole="tablist"
    >
      {segmentWidth > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.activePill,
            {
              width: segmentWidth,
              backgroundColor: thumbBg,
              borderColor: thumbBorder,
              borderWidth: theme.hairline,
              shadowColor: '#000000',
              shadowOpacity: isDark ? 0.34 : 0.1,
              transform: [{ translateX }],
            },
          ]}
        />
      )}

      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => {
              if (!selected) {
                hapticSelection();
                onChange(option.value);
              }
            }}
            style={[styles.item, large && { minHeight: 44 }]}
          >
            <Text
              style={[
                styles.label,
                {
                  color: selected ? colors.ink : colors.ink2,
                  fontWeight: selected ? '600' : '500',
                },
              ]}
              numberOfLines={1}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    borderRadius: 10,
    borderCurve: 'continuous',
    padding: TRACK_PADDING,
    minHeight: 36,
    position: 'relative',
  },
  activePill: {
    position: 'absolute',
    left: TRACK_PADDING,
    top: TRACK_PADDING,
    bottom: TRACK_PADDING,
    borderRadius: 8,
    borderCurve: 'continuous',
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    elevation: 2,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    minHeight: 32,
    paddingHorizontal: 10,
  },
  label: {
    fontSize: 13.5,
    letterSpacing: -0.1,
  },
});
