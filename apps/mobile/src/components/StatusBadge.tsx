import type { WorkStatus } from '@qiu-creator/contracts';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { WORK_STATUS_LABELS } from '../lib/format';
import { useTheme } from '../theme/theme';

export function StatusBadge({ status }: { status: WorkStatus }): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;

  const palette =
    status === 'published'
      ? { bg: colors.okSoft, fg: colors.ok }
      : status === 'ready'
        ? { bg: colors.accentSoft, fg: colors.accent }
        : status === 'in_review'
          ? { bg: colors.warnSoft, fg: colors.warn }
          : { bg: colors.sunken, fg: colors.ink2 };

  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }]}>
      <Text style={[styles.text, { color: palette.fg }]}>{WORK_STATUS_LABELS[status]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  text: {
    fontSize: 11.5,
    fontWeight: '600',
  },
});
