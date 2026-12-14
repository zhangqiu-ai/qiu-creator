import { Tabs } from 'expo-router';
import React from 'react';
import { LiquidGlassTabBar } from '../../src/components/LiquidGlassTabBar';
import { TabBarIcon } from '../../src/components/TabBarIcons';
import { t, useLocale } from '../../src/i18n';
import { useTheme } from '../../src/theme/theme';

export const unstable_settings = { initialRouteName: 'index' };

export default function TabsLayout(): React.JSX.Element {
  useLocale();
  const {
    theme: { colors, isDark },
  } = useTheme();
  const canvas = isDark ? '#000000' : '#F7F7F8';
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
        name="index"
        options={{
          title: t('mobile.tabHome'),
          tabBarIcon: ({ color, focused, size }) => (
            <TabBarIcon name="home" focused={focused} size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="ai-bot"
        options={{
          title: t('mobile.tabBot'),
          tabBarIcon: ({ color, focused, size }) => (
            <TabBarIcon name="bot" focused={focused} size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="works"
        options={{
          headerShown: true,
          title: t('mobile.tabWorks'),
          headerTitle: t('mobile.headerWorks'),
          headerRightContainerStyle: { paddingRight: 12 },
          tabBarIcon: ({ color, focused, size }) => (
            <TabBarIcon name="works" focused={focused} size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="tools"
        options={{
          title: t('mobile.tabTools'),
          tabBarIcon: ({ color, focused, size }) => (
            <TabBarIcon name="tools" focused={focused} size={size} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
