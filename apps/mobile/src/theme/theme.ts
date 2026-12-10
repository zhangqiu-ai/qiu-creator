import {
  COLOR_TOKENS,
  palettes,
  V2_LEGACY_MAP,
  v2Palettes,
  type ColorPalette,
  type ColorScheme,
  type ColorToken,
  type V2Palette,
} from '@qiu-creator/design-tokens';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { StyleSheet, useColorScheme } from 'react-native';
import { loadThemePreference, saveThemePreference, type ThemePreference } from '../lib/storage.ts';

function buildV2AlignedPalette(scheme: ColorScheme): ColorPalette {
  const v2 = v2Palettes[scheme];
  const fallback = palettes[scheme];
  const entries = {} as Record<ColorToken, string>;
  for (const token of COLOR_TOKENS) {
    const mapped = V2_LEGACY_MAP[token];
    entries[token] = mapped !== undefined ? v2[mapped] : fallback[token];
  }
  if (scheme === 'light') {
    entries.onHit = v2.textPrimary;
    entries.scrim = 'rgba(36, 36, 41, 0.32)';
  } else {
    // Keep dark primary accent crisp against both dark surfaces (#1c1c20 / #202024)
    // and white foregrounds (`onAccent` as well as any hardcoded `#ffffff` badges/icons).
    entries.accent = '#5e76d6';
    entries.onAccent = '#ffffff';
    entries.onHit = v2.bgApp;
    entries.scrim = 'rgba(0, 0, 0, 0.55)';
  }
  return entries;
}

/** Mobile semantic palettes aligned with Mac's v2 appearance tokens. */
export const MOBILE_PALETTES: Readonly<Record<ColorScheme, ColorPalette>> = {
  light: buildV2AlignedPalette('light'),
  dark: buildV2AlignedPalette('dark'),
};

export interface AppTheme {
  scheme: ColorScheme;
  isDark: boolean;
  /** Semantic palette aligned with Mac's v2 tokens (`v2Palettes` via `V2_LEGACY_MAP`). */
  colors: ColorPalette;
  /** Direct Mac v2 semantic tokens (including `accentAi`, `bgSelected`, `borderControl`). */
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
    colors: MOBILE_PALETTES[scheme],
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
