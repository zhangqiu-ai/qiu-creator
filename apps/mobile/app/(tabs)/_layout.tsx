import { BlurView } from 'expo-blur';
import { Tabs } from 'expo-router';
import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { ConnectionPill } from '../../src/components/ConnectionPill';
import { LiquidGlassTabBar } from '../../src/components/LiquidGlassTabBar';
import { SymbolIcon } from '../../src/components/SymbolIcon';
import { t, useLocale } from '../../src/i18n';
import { useTheme } from '../../src/theme/theme';

export default function TabsLayout(): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors, isDark } = theme;

  const renderHeaderBackground = () => (
    <View
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor:
            Platform.OS === 'ios'
              ? isDark
                ? 'rgba(0, 0, 0, 0.72)'
                : 'rgba(242, 242, 247, 0.78)'
              : colors.bg,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.line,
        },
      ]}
    >
      {Platform.OS === 'ios' && (
        <BlurView
          tint={isDark ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
          intensity={isDark ? 68 : 80}
          style={StyleSheet.absoluteFill}
        />
      )}
    </View>
  );

  return (
    <Tabs
      tabBar={(props) => <LiquidGlassTabBar {...props} />}
      screenOptions={{
        headerTintColor: colors.accent,
        headerBackground: renderHeaderBackground,
        headerStyle: {
          backgroundColor: 'transparent',
        },
        headerTitleStyle: {
          color: colors.ink,
          fontWeight: '600',
          fontSize: 17,
          letterSpacing: -0.2,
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
          headerRightContainerStyle: { paddingRight: 10 },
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
          headerRightContainerStyle: { paddingRight: 10 },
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
