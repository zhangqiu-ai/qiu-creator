import {
  palettes,
  v2Palettes,
  type ColorPalette,
  type ColorScheme,
  type V2Palette,
} from '@qiu-creator/design-tokens';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { StyleSheet, useColorScheme } from 'react-native';
import { loadThemePreference, saveThemePreference, type ThemePreference } from '../lib/storage';

export interface AppTheme {
  scheme: ColorScheme;
  isDark: boolean;
  /** Semantic palette directly from `@qiu-creator/design-tokens` (`palettes.light` / `palettes.dark`). */
  colors: ColorPalette;
  /** v2 semantic accents (including `accentAi` for 頁間). */
  v2: V2Palette;
  /** Translucent backdrop tint for frosted headers & sidebars. */
  blurTint: 'light' | 'dark';
  hairline: number;
  radius: {
    xs: number;
    sm: number;
    md: number;
    lg: number;
    xl: number;
    pill: number;
  };
  space: {
    xs: number;
    sm: number;
    md: number;
    lg: number;
    xl: number;
    xxl: number;
  };
}

export function buildTheme(scheme: ColorScheme): AppTheme {
  return {
    scheme,
    isDark: scheme === 'dark',
    colors: palettes[scheme],
    v2: v2Palettes[scheme],
    blurTint: scheme === 'dark' ? 'dark' : 'light',
    hairline: StyleSheet.hairlineWidth,
    radius: {
      xs: 6,
      sm: 10,
      md: 12,
      lg: 16,
      xl: 22,
      pill: 999,
    },
    space: {
      xs: 4,
      sm: 8,
      md: 12,
      lg: 16,
      xl: 20,
      xxl: 28,
    },
  };
}

interface ThemeContextValue {
  theme: AppTheme;
  preference: ThemePreference;
  setPreference: (pref: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');

  useEffect(() => {
    let active = true;
    void loadThemePreference().then((saved) => {
      if (active) setPreferenceState(saved);
    });
    return () => {
      active = false;
    };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    void saveThemePreference(next);
  }, []);

  const resolvedScheme: ColorScheme =
    preference === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : preference;

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme: buildTheme(resolvedScheme),
      preference,
      setPreference,
    }),
    [resolvedScheme, preference, setPreference],
  );

  return React.createElement(ThemeContext.Provider, { value }, children);
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (ctx === null) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return ctx;
}
