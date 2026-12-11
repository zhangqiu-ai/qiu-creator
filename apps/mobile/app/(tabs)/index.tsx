import { useNavigation, useRouter } from 'expo-router';
import React, { useLayoutEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SymbolIcon } from '../../src/components/SymbolIcon';
import { t, useLocale } from '../../src/i18n';
import { hapticLight } from '../../src/lib/haptics';
import { WorksScreen } from '../../src/screens/WorksScreen';
import { useTheme } from '../../src/theme/theme';

export default function WorksTabRoute(): React.JSX.Element {
  useLocale();
  const router = useRouter();
  const navigation = useNavigation();
  const { theme } = useTheme();
  const { colors } = theme;
  const [newWorkTrigger, setNewWorkTrigger] = useState(0);
  const [searchTrigger, setSearchTrigger] = useState(0);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <View style={styles.headerActions}>
          <Pressable
            onPress={() => {
              hapticLight();
              setSearchTrigger((n) => n + 1);
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('common.search')}
            style={({ pressed }) => [
              styles.headerIconBtn,
              { backgroundColor: pressed ? colors.fill : 'transparent' },
            ]}
          >
            <SymbolIcon name="magnifyingglass" size={18} color={colors.accent} weight="medium" />
          </Pressable>
          <Pressable
            onPress={() => {
              hapticLight();
              setNewWorkTrigger((n) => n + 1);
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.worksNewBtn')}
            style={({ pressed }) => [
              styles.headerIconBtn,
              { backgroundColor: pressed ? colors.fill : 'transparent' },
            ]}
          >
            <SymbolIcon name="plus" size={20} color={colors.accent} weight="medium" />
          </Pressable>
        </View>
      ),
    });
  }, [navigation, colors.accent, colors.fill]);

  return (
    <WorksScreen
      newWorkTrigger={newWorkTrigger}
      searchTrigger={searchTrigger}
      onSelectWork={(workId) => {
        router.push(`/work/${workId}`);
      }}
      onOpenConnect={() => {
        router.push('/settings/connection');
      }}
    />
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
