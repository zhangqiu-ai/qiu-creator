import type { SFSymbol } from 'expo-symbols';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { hapticLight } from '../lib/haptics';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface EmptyStateProps {
  icon: SFSymbol;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.iconCircle,
          {
            backgroundColor: colors.sunken,
            borderColor: colors.line,
            borderWidth: theme.hairline,
          },
        ]}
      >
        <SymbolIcon name={icon} size={26} color={colors.ink3} />
      </View>
      <Text style={[styles.title, { color: colors.ink }]}>{title}</Text>
      {description !== undefined && (
        <Text style={[styles.description, { color: colors.ink2 }]}>{description}</Text>
      )}
      {actionLabel !== undefined && onAction !== undefined && (
        <Pressable
          onPress={() => {
            hapticLight();
            onAction();
          }}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: colors.accent, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Text style={[styles.buttonText, { color: colors.onAccent }]}>{actionLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingVertical: 56,
    gap: 10,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  description: {
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 300,
  },
  button: {
    marginTop: 8,
    paddingHorizontal: 18,
    minHeight: 44,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
});
