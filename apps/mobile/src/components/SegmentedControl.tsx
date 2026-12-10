import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { hapticSelection } from '../lib/haptics.ts';
import { useTheme } from '../theme/theme.ts';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: SegmentedControlProps<T>): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, v2 } = theme;

  const trackBg = theme.isDark ? v2.bgPanel : v2.bgSelected;
  const trackBorder = theme.isDark ? colors.line : 'rgba(36, 36, 41, 0.05)';
  const thumbBg = theme.isDark ? v2.bgSelected : colors.surface;
  const thumbBorder = theme.isDark ? colors.line : 'rgba(36, 36, 41, 0.06)';

  return (
    <View
      style={[
        styles.track,
        {
          backgroundColor: trackBg,
          borderColor: trackBorder,
          borderWidth: theme.hairline,
        },
      ]}
      accessibilityRole="tablist"
    >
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
            style={({ pressed }) => [
              styles.item,
              selected && [
                styles.itemSelected,
                {
                  backgroundColor: thumbBg,
                  borderColor: thumbBorder,
                  borderWidth: theme.hairline,
                  shadowColor: '#000000',
                  shadowOpacity: theme.isDark ? 0.3 : 0.08,
                },
              ],
              !selected && pressed && { opacity: 0.65 },
            ]}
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
    borderRadius: 8,
    padding: 2,
    minHeight: 36,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    minHeight: 32,
    paddingHorizontal: 10,
  },
  itemSelected: {
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 2.5,
    elevation: 1,
  },
  label: {
    fontSize: 13.5,
    letterSpacing: -0.1,
  },
});
