import { RelayEnrollment } from '../src/components/RelayEnrollment';
import { ReminderNotifications } from '../src/components/ReminderNotifications';
import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider as NavigationThemeProvider,
  usePathname,
  useRouter,
} from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useMemo } from 'react';
import { AppState, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ScreenStack, ScreenStackItem } from 'react-native-screens';
import { hydrateLanguagePreference, t, useLocale } from '../src/i18n';
import { rt } from '../src/i18n/relay';
import { connectionIntent } from '../src/lib/connectionIntent';
import { relayGateway } from '../src/lib/relay';
import { PadSplitShell } from '../src/screens/PadSplitShell';
import { SessionProvider } from '../src/state/session';
import { ThemeProvider, useTheme, type AppTheme } from '../src/theme/theme';

interface RootErrorBoundaryProps {
  theme: AppTheme;
  children: React.ReactNode;
}

interface RootErrorBoundaryState {
  errorMessage: string | null;
  retryEpoch: number;
}

class RootErrorBoundary extends React.Component<RootErrorBoundaryProps, RootErrorBoundaryState> {
  override state: RootErrorBoundaryState = {
    errorMessage: null,
    retryEpoch: 0,
  };

  static getDerivedStateFromError(error: unknown): Partial<RootErrorBoundaryState> {
    const detail =
      error instanceof Error && error.message.trim() !== '' ? error.message : String(error);
    return { errorMessage: detail };
  }

  private handleRetry = (): void => {
    this.setState((prev) => ({
      errorMessage: null,
      retryEpoch: prev.retryEpoch + 1,
    }));
  };

  override render(): React.ReactNode {
    const { errorMessage, retryEpoch } = this.state;
    if (errorMessage === null) {
      return <React.Fragment key={retryEpoch}>{this.props.children}</React.Fragment>;
    }

    const { colors, hairline } = this.props.theme;
    let title = '發生錯誤，請稍後再試';
    let retryLabel = '重試';
    try {
      title = t('common.unknownError');
      retryLabel = t('common.retry');
    } catch {
      // Keep safe hardcoded fallback if translation itself encountered an error.
    }

    return (
      <View style={[styles.recoveryRoot, { backgroundColor: colors.bg }]}>
        <View
          style={[
            styles.recoveryCard,
            {
              backgroundColor: colors.surface,
              borderColor: colors.line,
              borderWidth: hairline,
            },
          ]}
        >
          <Text style={[styles.recoveryTitle, { color: colors.ink }]}>{title}</Text>
          <Text style={[styles.recoveryDetail, { color: colors.ink2 }]} numberOfLines={4}>
            {errorMessage}
          </Text>
          <Pressable
            onPress={this.handleRetry}
            accessibilityRole="button"
            accessibilityLabel={retryLabel}
            style={({ pressed }) => [
              styles.recoveryButton,
              { backgroundColor: colors.accent, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Text style={[styles.recoveryButtonText, { color: colors.onAccent }]}>
              {retryLabel}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }
}

function AdaptiveRoot(): React.JSX.Element {
  useLocale();
  const { width } = useWindowDimensions();
  const { theme } = useTheme();
  const { colors } = theme;
  const isPad = width >= 768;

  useEffect(() => {
    void hydrateLanguagePreference();
  }, []);
  // Does nothing on a phone without a relay certificate.
  useEffect(() => relayGateway.watch(AppState), []);

  // On iPad the shell does this; there are no routes behind it.
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (isPad) return;
    return connectionIntent.subscribe(() => {
      if (connectionIntent.current() === null || pathname === '/settings/connection') return;
      router.push('/settings/connection');
    });
  }, [isPad, pathname, router]);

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

  const statusBarStyle = theme.isDark ? 'light' : 'dark';

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} animated />
      <RootErrorBoundary theme={theme}>
        <ReminderNotifications />
        <RelayEnrollment />
        {isPad ? (
          <ScreenStack style={styles.root}>
            <ScreenStackItem
              screenId="pad-split-shell"
              activityState={2}
              headerConfig={{ hidden: true }}
              statusBarStyle={statusBarStyle}
              statusBarAnimation="fade"
              style={StyleSheet.absoluteFill}
              contentStyle={[styles.root, { backgroundColor: colors.bg }]}
            >
              <PadSplitShell />
            </ScreenStackItem>
          </ScreenStack>
        ) : (
          <Stack
            screenOptions={{
              headerTintColor: colors.ink,
              headerStyle: { backgroundColor: colors.surface },
              headerTitleStyle: { color: colors.ink, fontWeight: '600' },
              headerShadowVisible: false,
              contentStyle: { backgroundColor: colors.bg },
              gestureEnabled: true,
              statusBarStyle,
              statusBarAnimation: 'fade',
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen
              name="assets"
              options={{ title: t('mobile.headerAssets'), headerBackButtonDisplayMode: 'minimal' }}
            />
            <Stack.Screen
              name="settings"
              options={{
                title: t('mobile.headerSettings'),
                headerBackButtonDisplayMode: 'minimal',
              }}
            />
            <Stack.Screen
              name="settings/connection"
              options={{
                title: t('mobile.headerConnection'),
                headerBackButtonDisplayMode: 'minimal',
              }}
            />
            <Stack.Screen
              name="settings/diagnostics"
              options={{ title: rt('diagnostics'), headerBackButtonDisplayMode: 'minimal' }}
            />
            <Stack.Screen
              name="work/[id]"
              options={{
                title: t('mobile.headerWorkEdit'),
                headerBackButtonDisplayMode: 'minimal',
                headerBlurEffect: theme.isDark
                  ? 'systemChromeMaterialDark'
                  : 'systemChromeMaterialLight',
              }}
            />
          </Stack>
        )}
      </RootErrorBoundary>
    </NavigationThemeProvider>
  );
}

function ThemedSessionShell(): React.JSX.Element {
  const { theme } = useTheme();
  return (
    <RootErrorBoundary theme={theme}>
      <SessionProvider>
        <AdaptiveRoot />
      </SessionProvider>
    </RootErrorBoundary>
  );
}

export default function RootLayout(): React.JSX.Element {
  return (
    <GestureHandlerRootView style={styles.root}>
      <KeyboardProvider>
        <SafeAreaProvider>
          <ThemeProvider>
            <ThemedSessionShell />
          </ThemeProvider>
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  recoveryRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  recoveryCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 18,
    borderCurve: 'continuous',
    padding: 22,
    alignItems: 'center',
    gap: 12,
  },
  recoveryTitle: {
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  recoveryDetail: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  recoveryButton: {
    marginTop: 4,
    minHeight: 42,
    paddingHorizontal: 22,
    borderRadius: 999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recoveryButtonText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
});
