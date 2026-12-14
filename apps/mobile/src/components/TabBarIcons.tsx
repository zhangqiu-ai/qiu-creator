import React from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { BotMascotAvatar } from './BotMascotAvatar';
import { SymbolIcon } from './SymbolIcon';

export type TabBarIconName = 'home' | 'bot' | 'works' | 'tools';

export interface TabBarIconProps {
  name: TabBarIconName;
  focused: boolean;
  size?: number;
  color: ColorValue;
}

export interface IndividualTabIconProps {
  focused: boolean;
  size?: number;
  color: ColorValue;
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

/** Unselected, the Bot is dimmed like the other tab icons' grey (see BOT_TAB_ICON_OPACITY). */
export const BOT_TAB_ICON_OPACITY = { selected: 1, unselected: 0.55 } as const;

/**
 * The Bot tab: a small copy of the header's Bot (B, short-velvet droplet; the smooth outline
 * at this size). It never moves: no breathing, blinking or glancing, selected or not. The
 * lens may refract it as it passes; the icon itself stays still.
 */
export function BotTabIcon({ focused, size = 22 }: IndividualTabIconProps): React.JSX.Element {
  const box = size + 4;
  return (
    <View
      style={[
        styles.slot,
        {
          width: box,
          height: box,
          opacity: focused ? BOT_TAB_ICON_OPACITY.selected : BOT_TAB_ICON_OPACITY.unselected,
        },
      ]}
    >
      <BotMascotAvatar size={box} animated={false} interactive={false} dimensional={false} />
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
}: TabBarIconProps): React.JSX.Element {
  switch (name) {
    case 'home':
      return <HomeTabIcon focused={focused} size={size} color={color} />;
    case 'bot':
      return <BotTabIcon focused={focused} size={size} color={color} />;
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
});
