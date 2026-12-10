import { Stack } from 'expo-router';
import React from 'react';
import { ConnectionPill } from '../../../src/components/ConnectionPill';
import { t, useLocale } from '../../../src/i18n';
import { useTheme } from '../../../src/theme/theme';

export default function AiBotStackLayout(): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors } = theme;

  return (
    <Stack
      screenOptions={{
        headerTintColor: colors.accent,
        headerStyle: { backgroundColor: colors.bg },
        headerTitleStyle: { color: colors.ink, fontWeight: '700', fontSize: 17 },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen
        name="index"
        options={{
          title: t('mobile.headerAiBot'),
          headerRight: () => <ConnectionPill compact />,
        }}
      />
    </Stack>
  );
}
