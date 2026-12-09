import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { hapticLight } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

export interface ConnectionPillProps {
  compact?: boolean;
  onPress?: () => void;
}

export function ConnectionPill({
  compact = false,
  onPress,
}: ConnectionPillProps): React.JSX.Element {
  const { status, latencyMs, activeRoute, lanLatencyMs, remoteLatencyMs, reprobeEndpoints } =
    useSession();
  const { theme } = useTheme();
  const { colors } = theme;

  const dotColor =
    status === 'online'
      ? colors.ok
      : status === 'reconnecting'
        ? colors.warn
        : status === 'unconfigured'
          ? colors.ink3
          : colors.bad;

  const bgColor =
    status === 'online'
      ? colors.okSoft
      : status === 'reconnecting'
        ? colors.warnSoft
        : status === 'unconfigured'
          ? colors.sunken
          : colors.badSoft;

  const textColor =
    status === 'online'
      ? colors.ok
      : status === 'reconnecting'
        ? colors.warn
        : status === 'unconfigured'
          ? colors.ink2
          : colors.bad;

  const routeLabel = activeRoute === 'lan' ? '區網' : '遠端';
  const effectiveLatency = (activeRoute === 'lan' ? lanLatencyMs : remoteLatencyMs) ?? latencyMs;

  const label =
    status === 'online'
      ? effectiveLatency !== null
        ? `${routeLabel} · ${effectiveLatency}ms`
        : routeLabel
      : status === 'reconnecting'
        ? '連線中'
        : status === 'unconfigured'
          ? compact
            ? '未連線'
            : '尚未連線'
          : '離線';

  const handlePress = () => {
    hapticLight();
    if (onPress) {
      onPress();
    } else {
      void reprobeEndpoints();
    }
  };

  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`連線狀態：${label}`}
      style={({ pressed }) => [
        styles.pill,
        {
          backgroundColor: bgColor,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: dotColor }]} />
      <Text
        style={[styles.label, { color: textColor, fontVariant: ['tabular-nums'] }]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    minHeight: 28,
  },
  dot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 999,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
});
