import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { t, useLocale } from '../i18n';
import { hapticLight } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { LiquidGlassView } from './LiquidGlassView';

export interface ConnectionPillProps {
  compact?: boolean;
  onPress?: () => void;
}

export function ConnectionPill({
  compact = false,
  onPress,
}: ConnectionPillProps): React.JSX.Element {
  useLocale();
  const { status, latencyMs, activeRoute, lanLatencyMs, remoteLatencyMs, reprobeEndpoints } =
    useSession();
  const { theme } = useTheme();
  const { colors, isDark } = theme;

  const dotColor =
    status === 'online'
      ? isDark
        ? '#4CDB90'
        : colors.ok
      : status === 'reconnecting'
        ? isDark
          ? '#FABE52'
          : colors.warn
        : status === 'unconfigured'
          ? colors.ink3
          : isDark
            ? '#FF7A75'
            : colors.bad;

  const textColor =
    status === 'online'
      ? colors.ink
      : status === 'reconnecting'
        ? isDark
          ? '#FABE52'
          : colors.warn
        : status === 'unconfigured'
          ? colors.ink2
          : isDark
            ? '#FF7A75'
            : colors.bad;

  const tintOverlay =
    status === 'offline'
      ? isDark
        ? 'rgba(61, 28, 24, 0.72)'
        : 'rgba(251, 231, 228, 0.78)'
      : undefined;

  const routeLabel = activeRoute === 'lan' ? t('mobile.pillLan') : t('mobile.pillRemote');
  const effectiveLatency = (activeRoute === 'lan' ? lanLatencyMs : remoteLatencyMs) ?? latencyMs;

  const label =
    status === 'online'
      ? effectiveLatency !== null
        ? t('mobile.connRouteLatency', { label: routeLabel, ms: effectiveLatency })
        : routeLabel
      : status === 'reconnecting'
        ? t('mobile.pillChecking')
        : status === 'unconfigured'
          ? compact
            ? t('mobile.pillUnpaired')
            : t('mobile.pillNotConnected')
          : t('mobile.pillOffline');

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
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={t('mobile.pillA11y', { label })}
      style={({ pressed }) => ({ opacity: pressed ? 0.78 : 1 })}
    >
      <LiquidGlassView
        variant="regular"
        radius={9999}
        elevated={false}
        tintColor={tintOverlay}
        contentStyle={styles.pill}
      >
        <View
          style={[
            styles.dot,
            { backgroundColor: dotColor },
            isDark &&
              status === 'online' && {
                shadowColor: '#4CDB90',
                shadowOpacity: 0.7,
                shadowRadius: 3,
                shadowOffset: { width: 0, height: 0 },
              },
          ]}
        />
        <Text
          style={[styles.label, { color: textColor, fontVariant: ['tabular-nums'] }]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          {label}
        </Text>
      </LiquidGlassView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    height: 28,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  label: {
    fontSize: 11.5,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
});
