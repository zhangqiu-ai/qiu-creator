import { Tabs } from 'expo-router';
import React from 'react';
import { LiquidGlassTabBar } from '../../src/components/LiquidGlassTabBar';
import { SymbolIcon } from '../../src/components/SymbolIcon';
import { t, useLocale } from '../../src/i18n';
import { useTheme } from '../../src/theme/theme';

export const unstable_settings = { initialRouteName: 'index' };

export default function TabsLayout(): React.JSX.Element {
  useLocale();
  const {
    theme: { colors, isDark },
  } = useTheme();
  const canvas = isDark ? '#000000' : '#ffffff';
  return (
    <Tabs
      backBehavior="history"
      tabBar={(props) => <LiquidGlassTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        headerTintColor: colors.ink,
        headerStyle: { backgroundColor: canvas },
        headerTitleStyle: { color: colors.ink, fontWeight: '600', fontSize: 17 },
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: canvas },
      }}
    >
      <Tabs.Screen
        name="works"
        options={{
          headerShown: true,
          title: t('mobile.tabWorks'),
          headerTitle: t('mobile.headerWorks'),
          headerRightContainerStyle: { paddingRight: 12 },
          tabBarIcon: ({ color, focused, size }) => (
            <SymbolIcon name={focused ? 'doc.text.fill' : 'doc.text'} size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="index"
        options={{
          title: t('mobile.tabHome'),
          tabBarIcon: ({ color, focused, size }) => (
            <SymbolIcon name={focused ? 'house.fill' : 'house'} size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="ai-bot"
        options={{
          title: t('mobile.tabBot'),
          tabBarIcon: ({ color, focused, size }) => (
            <SymbolIcon name={focused ? 'message.fill' : 'message'} size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="tools"
        options={{
          title: t('mobile.tabTools'),
          tabBarIcon: ({ color, focused, size }) => (
            <SymbolIcon
              name={focused ? 'square.grid.2x2.fill' : 'square.grid.2x2'}
              size={size}
              color={color}
            />
          ),
        }}
      />
    </Tabs>
  );
}
