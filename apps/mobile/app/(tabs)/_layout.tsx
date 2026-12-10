import { NativeTabs } from 'expo-router/native-tabs';
import React from 'react';
import { t, useLocale } from '../../src/i18n';
import { hapticSelection } from '../../src/lib/haptics';
import { useTheme } from '../../src/theme/theme';

export default function TabsLayout(): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors } = theme;

  return (
    <NativeTabs
      sidebarAdaptable={false}
      tintColor={colors.accent}
      blurEffect={theme.isDark ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
      minimizeBehavior="automatic"
      unstable_nativeProps={{
        colorScheme: theme.isDark ? 'dark' : 'light',
        nativeContainerStyle: { backgroundColor: colors.bg },
      }}
      screenListeners={{
        tabPress: () => {
          hapticSelection();
        },
      }}
    >
      <NativeTabs.Trigger name="ai-bot">
        <NativeTabs.Trigger.Icon sf={{ default: 'sparkles', selected: 'sparkles' }} />
        <NativeTabs.Trigger.Label>{t('mobile.tabAiBot')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="(works)">
        <NativeTabs.Trigger.Icon sf={{ default: 'doc.text', selected: 'doc.text.fill' }} />
        <NativeTabs.Trigger.Label>{t('mobile.tabWorks')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="assets">
        <NativeTabs.Trigger.Icon
          sf={{
            default: 'photo.on.rectangle.angled',
            selected: 'photo.fill.on.rectangle.fill',
          }}
        />
        <NativeTabs.Trigger.Label>{t('mobile.tabAssets')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} />
        <NativeTabs.Trigger.Label>{t('mobile.tabSettings')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
