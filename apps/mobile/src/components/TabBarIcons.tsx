import React from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export type TabBarIconName = 'home' | 'bot' | 'works' | 'tools';

export interface TabBarIconProps {
  name: TabBarIconName;
  focused: boolean;
  size?: number;
  color: ColorValue;
  /** Fill color used for negative-space cutouts (e.g. Bot eyes) when focused. */
  cutoutColor?: ColorValue;
}

export interface IndividualTabIconProps {
  focused: boolean;
  size?: number;
  color: ColorValue;
  cutoutColor?: ColorValue;
}

export function HomeTabIcon({
  focused,
  size = 22,
  color,
}: IndividualTabIconProps): React.JSX.Element {
  return (
    <View style={[styles.slot, { width: size, height: size }]}>
      <SymbolIcon
        name={focused ? 'house.fill' : 'house'}
        size={size}
        color={color}
        weight="medium"
      />
    </View>
  );
}

/**
 * Pure React Native geometric Dot Bot mascot icon matching the `#039CFE` header
 * avatar and ChatGPT's rounded Dot silhouette.
 */
export function BotTabIcon({
  focused,
  size = 22,
  color,
  cutoutColor,
}: IndividualTabIconProps): React.JSX.Element {
  const {
    theme: { isDark },
  } = useTheme();
  const resolvedCutout = cutoutColor ?? (isDark ? '#2C2C2E' : '#EAE8EC');

  const headWidth = Math.round(size * 0.94 * 2) / 2;
  const headHeight = Math.round(size * 0.86 * 2) / 2;
  const strokeWidth = Math.max(1.6, Number((size * 0.085).toFixed(2)));
  const eyeWidth = Math.max(2, Number((size * 0.12).toFixed(2)));
  const eyeHeight = Math.max(3.5, Number((size * 0.215).toFixed(2)));
  const eyeGap = Math.max(2.5, Number((size * 0.17).toFixed(2)));
  const eyeColor = focused ? resolvedCutout : color;

  return (
    <View style={[styles.slot, { width: size, height: size }]}>
      <View
        style={[
          styles.botHead,
          {
            width: headWidth,
            height: headHeight,
            borderTopLeftRadius: headWidth * 0.5,
            borderTopRightRadius: headWidth * 0.5,
            borderBottomLeftRadius: headWidth * 0.42,
            borderBottomRightRadius: headWidth * 0.42,
            backgroundColor: focused ? color : 'transparent',
            borderWidth: focused ? 0 : strokeWidth,
            borderColor: color,
          },
        ]}
      >
        <View style={[styles.botEyes, { gap: eyeGap }]}>
          <View
            style={{
              width: eyeWidth,
              height: eyeHeight,
              borderRadius: eyeWidth / 2,
              backgroundColor: eyeColor,
            }}
          />
          <View
            style={{
              width: eyeWidth,
              height: eyeHeight,
              borderRadius: eyeWidth / 2,
              backgroundColor: eyeColor,
            }}
          />
        </View>
      </View>
    </View>
  );
}

export function WorksTabIcon({
  focused,
  size = 22,
  color,
}: IndividualTabIconProps): React.JSX.Element {
  return (
    <View style={[styles.slot, { width: size, height: size }]}>
      <SymbolIcon
        name={focused ? 'book.pages.fill' : 'book.pages'}
        size={size}
        color={color}
        weight="medium"
      />
    </View>
  );
}

export function ToolsTabIcon({
  focused,
  size = 22,
  color,
}: IndividualTabIconProps): React.JSX.Element {
  return (
    <View style={[styles.slot, { width: size, height: size }]}>
      <SymbolIcon
        name={focused ? 'circle.grid.2x2.fill' : 'circle.grid.2x2'}
        size={size}
        color={color}
        weight="medium"
      />
    </View>
  );
}

export function TabBarIcon({
  name,
  focused,
  size = 22,
  color,
  cutoutColor,
}: TabBarIconProps): React.JSX.Element {
  switch (name) {
    case 'home':
      return <HomeTabIcon focused={focused} size={size} color={color} />;
    case 'bot':
      return <BotTabIcon focused={focused} size={size} color={color} cutoutColor={cutoutColor} />;
    case 'works':
      return <WorksTabIcon focused={focused} size={size} color={color} />;
    case 'tools':
      return <ToolsTabIcon focused={focused} size={size} color={color} />;
  }
}

const styles = StyleSheet.create({
  slot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  botHead: {
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  botEyes: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
