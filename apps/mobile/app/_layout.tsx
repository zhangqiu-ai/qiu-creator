import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PadSplitShell } from '../src/screens/PadSplitShell';
import { SessionProvider } from '../src/state/session';
import { ThemeProvider, useTheme } from '../src/theme/theme';

function AdaptiveRoot(): React.JSX.Element {
  const { width } = useWindowDimensions();
  const { theme } = useTheme();
  const { colors } = theme;
  const isPad = width >= 768;

  return (
    <>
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
            name="work/[id]"
            options={{
              title: '作品編輯',
              headerBackTitle: '作品庫',
              headerBlurEffect: theme.isDark
                ? 'systemChromeMaterialDark'
                : 'systemChromeMaterialLight',
            }}
          />
        </Stack>
      )}
    </>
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
