import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider as NavigationThemeProvider,
} from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useMemo } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { hydrateLanguagePreference, t, useLocale } from '../src/i18n';
import { PadSplitShell } from '../src/screens/PadSplitShell';
import { SessionProvider } from '../src/state/session';
import { ThemeProvider, useTheme } from '../src/theme/theme';

function AdaptiveRoot(): React.JSX.Element {
  useLocale();
  const { width } = useWindowDimensions();
  const { theme } = useTheme();
  const { colors } = theme;
  const isPad = width >= 768;

  useEffect(() => {
    void hydrateLanguagePreference();
  }, []);

  const navigationTheme = useMemo(() => {
    const base = theme.isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: theme.isDark,
      colors: {
        ...base.colors,
        primary: colors.accent,
        background: colors.bg,
        card: colors.surface,
        text: colors.ink,
        border: colors.line,
        notification: colors.accent,
      },
    };
  }, [theme.isDark, colors]);

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />
      {isPad ? (
        <PadSplitShell />
      ) : (
        <Stack
          screenOptions={{
            headerTintColor: colors.accent,
            headerStyle: { backgroundColor: colors.surface },
            headerTitleStyle: { color: colors.ink, fontWeight: '600' },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: colors.bg },
            gestureEnabled: true,
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="settings/connection"
            options={{
              title: t('mobile.headerConnection'),
              headerBackTitle: t('mobile.headerSettings'),
            }}
          />
          <Stack.Screen
            name="work/[id]"
            options={{
              title: t('mobile.headerWorkEdit'),
              headerBackTitle: t('mobile.headerWorks'),
              headerBlurEffect: theme.isDark
                ? 'systemChromeMaterialDark'
                : 'systemChromeMaterialLight',
            }}
          />
        </Stack>
      )}
    </NavigationThemeProvider>
  );
}

export default function RootLayout(): React.JSX.Element {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <ThemeProvider>
          <SessionProvider>
            <AdaptiveRoot />
          </SessionProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
