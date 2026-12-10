import { Stack } from 'expo-router';
import React from 'react';
import { t, useLocale } from '../../../src/i18n';
import { useTheme } from '../../../src/theme/theme';

export default function SettingsStackLayout(): React.JSX.Element {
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
          title: t('mobile.headerSettings'),
        }}
      />
      <Stack.Screen
        name="connection"
        options={{
          title: t('mobile.headerConnection'),
          headerBackTitle: t('mobile.headerSettings'),
        }}
      />
    </Stack>
  );
}
