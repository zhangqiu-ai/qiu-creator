import type { WorkStatus, WorkType } from '@qiu-creator/contracts';
import type { SFSymbol } from 'expo-symbols';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocale } from '../i18n';
import { workStatusLabel, workTypeLabel } from '../lib/format';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface StatusBadgeProps {
  status: WorkStatus;
  size?: 'sm' | 'md';
}

export function StatusBadge({ status, size = 'md' }: StatusBadgeProps): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors } = theme;
  const isPublished = status === 'published';
  const compact = size === 'sm';

  const palette = isPublished
    ? {
        bg: colors.okSoft,
        fg: colors.ok,
        border: theme.isDark ? 'rgba(100, 200, 155, 0.34)' : 'rgba(26, 110, 79, 0.24)',
      }
    : status === 'ready'
      ? { bg: colors.accentSoft, fg: colors.accent, border: 'transparent' }
      : status === 'in_review'
        ? { bg: colors.warnSoft, fg: colors.warn, border: 'transparent' }
        : { bg: colors.sunken, fg: colors.ink2, border: 'transparent' };

  return (
    <View
      style={[
        styles.badge,
        compact ? styles.badgeSm : styles.badgeMd,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          borderWidth: isPublished ? theme.hairline : 0,
        },
      ]}
    >
      {isPublished && (
        <SymbolIcon
          name="checkmark.circle.fill"
          size={compact ? 11 : 12}
          color={palette.fg}
          weight="semibold"
        />
      )}
      <Text
        style={[
          compact ? styles.textSm : styles.textMd,
          { color: palette.fg, fontWeight: isPublished ? '700' : '600' },
        ]}
      >
        {workStatusLabel(status)}
      </Text>
    </View>
  );
}

const WORK_TYPE_SYMBOLS: Readonly<Record<WorkType, SFSymbol>> = {
  article: 'doc.text',
  image: 'photo.on.rectangle',
  video: 'video',
  mixed: 'square.grid.2x2',
};

export interface WorkTypeBadgeProps {
  type: WorkType;
  size?: 'sm' | 'md';
}

export function WorkTypeBadge({ type, size = 'md' }: WorkTypeBadgeProps): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors } = theme;
  const compact = size === 'sm';

  return (
    <View
      style={[
        styles.badge,
        compact ? styles.badgeSm : styles.badgeMd,
        {
          backgroundColor: colors.sunken,
          borderColor: colors.line,
          borderWidth: theme.hairline,
        },
      ]}
    >
      <SymbolIcon
        name={WORK_TYPE_SYMBOLS[type]}
        size={compact ? 11 : 12}
        color={colors.ink2}
        weight="medium"
      />
      <Text style={[compact ? styles.textSm : styles.textMd, { color: colors.ink2 }]}>
        {workTypeLabel(type)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    borderCurve: 'continuous',
    alignSelf: 'flex-start',
  },
  badgeSm: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
  },
  badgeMd: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
  },
  textSm: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  textMd: {
    fontSize: 12,
    fontWeight: '600',
  },
});
