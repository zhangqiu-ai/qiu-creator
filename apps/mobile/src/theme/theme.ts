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
import { Appearance, StyleSheet, useColorScheme } from 'react-native';
import { loadThemePreference, saveThemePreference, type ThemePreference } from '../lib/storage.ts';

/**
 * Mobile semantic color palette aligned with Apple HIG / iOS 26-27 system colors
 * while keeping full compatibility with shared `@qiu-creator/design-tokens` names.
 */
export interface MobileColorPalette extends ColorPalette {
  surfaceElevated: string;
  border: string;
  fill: string;
}

function buildMobilePalette(scheme: ColorScheme): MobileColorPalette {
  const v2 = v2Palettes[scheme];
  const fallback = palettes[scheme];
  const entries = {} as Record<ColorToken, string>;
  for (const token of COLOR_TOKENS) {
    const mapped = V2_LEGACY_MAP[token];
    entries[token] = mapped !== undefined ? v2[mapped] : fallback[token];
  }

  if (scheme === 'light') {
    entries.bg = '#F2F2F7';
    entries.surface = '#FFFFFF';
    entries.sunken = '#E5E5EA';
    entries.line = 'rgba(60,60,67,0.12)';
    entries.accent = '#007AFF';
    entries.accentSoft = 'rgba(0,122,255,0.12)';
    entries.onAccent = '#FFFFFF';
    entries.onHit = v2.textPrimary;
    entries.scrim = 'rgba(0, 0, 0, 0.32)';
    return {
      ...entries,
      surfaceElevated: '#FFFFFF',
      border: 'rgba(60,60,67,0.12)',
      fill: 'rgba(120,120,128,0.14)',
    };
  }

  entries.bg = '#000000';
  entries.surface = '#1C1C1E';
  entries.sunken = '#141416';
  entries.line = 'rgba(255,255,255,0.08)';
  entries.accent = '#0A84FF';
  entries.accentSoft = 'rgba(10,132,255,0.18)';
  entries.onAccent = '#FFFFFF';
  entries.onHit = v2.bgApp;
  entries.scrim = 'rgba(0, 0, 0, 0.58)';
  return {
    ...entries,
    surfaceElevated: '#2C2C2E',
    border: 'rgba(255,255,255,0.08)',
    fill: 'rgba(120,120,128,0.24)',
  };
}

/** Mobile semantic palettes aligned with Apple HIG / Shadowrocket iOS 26/27. */
export const MOBILE_PALETTES: Readonly<Record<ColorScheme, MobileColorPalette>> = {
  light: buildMobilePalette('light'),
  dark: buildMobilePalette('dark'),
};

export interface AppTheme {
  scheme: ColorScheme;
  isDark: boolean;
  /** Semantic palette aligned with Apple HIG / iOS 26-27 system colors. */
  colors: MobileColorPalette;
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

  useEffect(() => {
    if (typeof Appearance.setColorScheme === 'function') {
      Appearance.setColorScheme(preference === 'system' ? 'auto' : preference);
    }
  }, [preference]);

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
