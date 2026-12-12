import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  const { create } = useLocalSearchParams<{ create?: string }>();
  const lastCreate = useRef(create);
  const [newWorkTrigger, setNewWorkTrigger] = useState(create ? 1 : 0);
  useEffect(() => {
    if (create && create !== lastCreate.current) {
      lastCreate.current = create;
      setNewWorkTrigger((n) => n + 1);
    }
  }, [create]);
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
            hitSlop={3}
            accessibilityRole="button"
            accessibilityLabel={t('common.search')}
            style={({ pressed }) => [
              styles.headerIconBtn,
              { backgroundColor: pressed ? colors.fill : 'transparent' },
            ]}
          >
            <SymbolIcon name="magnifyingglass" size={18} color={colors.ink} weight="medium" />
          </Pressable>
          <Pressable
            onPress={() => {
              hapticLight();
              setNewWorkTrigger((n) => n + 1);
            }}
            hitSlop={3}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.worksNewBtn')}
            style={({ pressed }) => [
              styles.headerIconBtn,
              { backgroundColor: pressed ? colors.fill : 'transparent' },
            ]}
          >
            <SymbolIcon name="plus" size={20} color={colors.ink} weight="medium" />
          </Pressable>
        </View>
      ),
    });
  }, [navigation, colors.ink, colors.fill]);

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
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
