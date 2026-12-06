import { BlurView } from 'expo-blur';
import { Tabs } from 'expo-router';
import React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { ConnectionPill } from '../../src/components/ConnectionPill';
import { SymbolIcon } from '../../src/components/SymbolIcon';
import { hapticSelection } from '../../src/lib/haptics';
import { useTheme } from '../../src/theme/theme';

export default function TabsLayout(): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.ink3,
        tabBarStyle: {
          position: Platform.OS === 'ios' ? 'absolute' : 'relative',
          backgroundColor: Platform.OS === 'ios' ? 'transparent' : colors.surface,
          borderTopColor: colors.line,
          borderTopWidth: theme.hairline,
          elevation: 0,
        },
        tabBarBackground:
          Platform.OS === 'ios'
            ? () => (
                <BlurView
                  intensity={theme.isDark ? 65 : 85}
                  tint={theme.blurTint}
                  style={StyleSheet.absoluteFill}
                />
              )
            : undefined,
        headerStyle: {
          backgroundColor: colors.surface,
        },
        headerTitleStyle: {
          color: colors.ink,
          fontWeight: '700',
          fontSize: 17,
        },
        headerShadowVisible: false,
      }}
      screenListeners={{
        tabPress: () => {
          hapticSelection();
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: '作品',
          headerTitle: '作品庫',
          headerRight: () => <ConnectionPill compact />,
          headerRightContainerStyle: { paddingRight: 14 },
          tabBarIcon: ({ color, focused }) => (
            <SymbolIcon name={focused ? 'doc.text.fill' : 'doc.text'} size={22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="assets"
        options={{
          title: '素材',
          headerTitle: '素材庫',
          tabBarIcon: ({ color, focused }) => (
            <SymbolIcon
              name={focused ? 'photo.fill.on.rectangle.fill' : 'photo.on.rectangle.angled'}
              size={22}
              color={color}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="connect"
        options={{
          title: '連線',
          headerTitle: '連線與設定',
          tabBarIcon: ({ color }) => <SymbolIcon name="laptopcomputer" size={22} color={color} />,
        }}
      />
    </Tabs>
  );
}
