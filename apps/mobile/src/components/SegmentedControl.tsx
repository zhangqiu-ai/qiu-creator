import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { hapticSelection } from '../lib/haptics';
import { useTheme } from '../theme/theme';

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
  const { colors } = theme;

  return (
    <View
      style={[
        styles.track,
        {
          backgroundColor: colors.sunken,
          borderColor: colors.line,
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
                  backgroundColor: colors.surface,
                  shadowColor: '#000000',
                  shadowOpacity: theme.isDark ? 0.35 : 0.08,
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
    borderRadius: 10,
    padding: 3,
    minHeight: 38,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    minHeight: 32,
    paddingHorizontal: 10,
  },
  itemSelected: {
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    elevation: 1,
  },
  label: {
    fontSize: 13.5,
    letterSpacing: -0.1,
  },
});
