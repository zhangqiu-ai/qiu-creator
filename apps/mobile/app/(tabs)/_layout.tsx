import { Tabs } from 'expo-router';
import React from 'react';
import { ConnectionPill } from '../../src/components/ConnectionPill';
import { LiquidGlassTabBar } from '../../src/components/LiquidGlassTabBar';
import { SymbolIcon } from '../../src/components/SymbolIcon';
import { t, useLocale } from '../../src/i18n';
import { useTheme } from '../../src/theme/theme';

export default function TabsLayout(): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors } = theme;

  return (
    <Tabs
      tabBar={(props) => <LiquidGlassTabBar {...props} />}
      screenOptions={{
        headerTintColor: colors.accent,
        headerStyle: {
          backgroundColor: colors.bg,
        },
        headerTitleStyle: {
          color: colors.ink,
          fontWeight: '700',
          fontSize: 17,
        },
        headerShadowVisible: false,
        sceneStyle: {
          backgroundColor: colors.bg,
        },
      }}
    >
      <Tabs.Screen
        name="ai-bot"
        options={{
          title: t('mobile.tabAiBot'),
          headerTitle: t('mobile.headerAiBot'),
          headerRight: () => <ConnectionPill compact />,
          headerRightContainerStyle: { paddingRight: 14 },
          tabBarIcon: ({ color, size }) => <SymbolIcon name="sparkles" size={size} color={color} />,
        }}
      />

      <Tabs.Screen
        name="index"
        options={{
          title: t('mobile.tabWorks'),
          headerTitle: t('mobile.headerWorks'),
          headerRight: () => <ConnectionPill compact />,
          headerRightContainerStyle: { paddingRight: 14 },
          tabBarIcon: ({ color, focused, size }) => (
            <SymbolIcon name={focused ? 'doc.text.fill' : 'doc.text'} size={size} color={color} />
          ),
        }}
      />

      <Tabs.Screen
        name="assets"
        options={{
          title: t('mobile.tabAssets'),
          headerTitle: t('mobile.headerAssets'),
          tabBarIcon: ({ color, focused, size }) => (
            <SymbolIcon
              name={focused ? 'photo.fill.on.rectangle.fill' : 'photo.on.rectangle.angled'}
              size={size}
              color={color}
            />
          ),
        }}
      />

      <Tabs.Screen
        name="settings"
        options={{
          title: t('mobile.tabSettings'),
          headerTitle: t('mobile.headerSettings'),
          tabBarIcon: ({ color, focused, size }) => (
            <SymbolIcon name={focused ? 'gearshape.fill' : 'gearshape'} size={size} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
