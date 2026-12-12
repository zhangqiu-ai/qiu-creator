import React, { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tabClearance } from '../components/LiquidGlassTabBar';
import { LiquidGlassView } from '../components/LiquidGlassView';
import { SymbolIcon, type SymbolIconProps } from '../components/SymbolIcon';
import { t, useLocale } from '../i18n';
import { searchTools, toolLabels, type ToolTarget } from '../lib/creatorTools';
import { hapticLight } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type ToolIcon = { name: SymbolIconProps['name']; light: string; dark: string };
const icons: Record<ToolTarget, ToolIcon> = {
  assets: { name: 'photo.fill.on.rectangle.fill', light: '#007EA6', dark: '#53D6FF' },
  settings: { name: 'slider.horizontal.3', light: '#8244C3', dark: '#C17AFF' },
  'new-work': { name: 'square.and.pencil', light: '#AC6100', dark: '#FFCA38' },
  'add-asset': { name: 'square.and.arrow.down.fill', light: '#097F61', dark: '#30DAB2' },
  connection: { name: 'laptopcomputer', light: '#1767D8', dark: '#65A9FF' },
  works: { name: 'folder.fill', light: '#057EB0', dark: '#4DC7FA' },
  home: { name: 'house.fill', light: '#B94336', dark: '#FF886E' },
  bot: { name: 'bubble.left.and.bubble.right.fill', light: '#624AC9', dark: '#9E95FF' },
};

export interface ToolsScreenProps {
  onOpen: (target: ToolTarget) => void;
  compact?: boolean;
}

export function ToolsScreen({ onOpen, compact = false }: ToolsScreenProps): React.JSX.Element {
  const labels = toolLabels[useLocale()];
  const { theme } = useTheme();
  const { colors, isDark } = theme;
  const { status, activeRoute } = useSession();
  const insets = useSafeAreaInsets();
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(Keyboard.isVisible());
  const [searchHeight, setSearchHeight] = useState(44);
  const { results } = searchTools(query);

  useEffect(() => {
    if (compact) return;
    const show = Keyboard.addListener('keyboardWillShow', () => {
      setKeyboardOpen(true);
    });
    const hide = Keyboard.addListener('keyboardWillHide', () => {
      setKeyboardOpen(false);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [compact]);

  const open = (target: ToolTarget) => {
    Keyboard.dismiss();
    hapticLight();
    onOpen(target);
  };
  const top = compact ? 8 : insets.top;
  const bottom = compact || keyboardOpen ? 8 : tabClearance(insets.bottom) + 8;
  const backgroundColor = isDark ? colors.bg : colors.surface;
  const tileColor = isDark ? colors.surface : colors.bg;
  const connection = {
    online: {
      name: activeRoute === 'lan' ? 'wifi' : 'network',
      label: activeRoute === 'lan' ? t('mobile.pillLan') : t('mobile.pillRemote'),
      color: theme.v2.statusSuccess,
    },
    reconnecting: {
      name: 'arrow.clockwise',
      label: t('mobile.pillChecking'),
      color: theme.v2.statusWarning,
    },
    offline: { name: 'wifi.slash', label: t('mobile.pillOffline'), color: theme.v2.statusError },
    unconfigured: {
      name: 'laptopcomputer',
      label: t('mobile.pillNotConnected'),
      color: colors.ink2,
    },
  } as const;
  const state = connection[status];

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={compact ? insets.top : 0}
      style={[
        styles.root,
        {
          backgroundColor,
          paddingLeft: compact ? 0 : insets.left,
          paddingRight: compact ? 0 : insets.right,
        },
      ]}
    >
      <View style={styles.canvas}>
        <View style={[styles.header, { paddingTop: top }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('mobile.pillA11y', { label: state.label })}
            onPress={() => {
              open('connection');
            }}
            style={({ pressed }) => ({ opacity: pressed ? 0.64 : 1 })}
          >
            <LiquidGlassView radius={22} elevated={false} contentStyle={styles.circle}>
              <SymbolIcon name={state.name} color={colors.ink} size={19} />
              <View style={[styles.indicator, { backgroundColor: state.color }]} />
            </LiquidGlassView>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels.settings}
            onPress={() => {
              open('settings');
            }}
            style={({ pressed }) => ({ opacity: pressed ? 0.64 : 1 })}
          >
            <LiquidGlassView radius={22} elevated={false} contentStyle={styles.circle}>
              <SymbolIcon name="gearshape" size={21} color={colors.ink} />
            </LiquidGlassView>
          </Pressable>
        </View>
        <ScrollView
          ref={scroll}
          contentInsetAdjustmentBehavior="never"
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          scrollIndicatorInsets={{ bottom: bottom + searchHeight }}
          contentContainerStyle={[styles.grid, { paddingBottom: bottom + searchHeight + 20 }]}
        >
          {results.map((target) => {
            const icon = icons[target];
            return (
              <View key={target} style={styles.cell}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={labels[target]}
                  onPress={() => {
                    open(target);
                  }}
                  style={({ pressed }) => [
                    styles.tile,
                    { backgroundColor: pressed ? colors.sunken : tileColor },
                  ]}
                >
                  <Text style={[styles.name, { color: colors.ink }]}>{labels[target]}</Text>
                  <SymbolIcon name={icon.name} color={isDark ? icon.dark : icon.light} size={24} />
                </Pressable>
              </View>
            );
          })}
          {results.length === 0 && (
            <Text accessibilityLiveRegion="polite" style={[styles.empty, { color: colors.ink2 }]}>
              {labels.empty}
            </Text>
          )}
        </ScrollView>
        <View
          style={[styles.footer, { bottom }]}
          onLayout={(event) => {
            setSearchHeight(event.nativeEvent.layout.height);
          }}
        >
          <View style={[styles.search, { backgroundColor: isDark ? '#202020' : '#f2f2f4' }]}>
            <View pointerEvents="none" style={styles.magnifier}>
              <SymbolIcon name="magnifyingglass" size={18} color={colors.ink} />
            </View>
            <TextInput
              accessibilityRole="search"
              accessibilityLabel={labels.search}
              placeholder={labels.search}
              placeholderTextColor={colors.ink2}
              keyboardAppearance={theme.scheme}
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
              returnKeyType="search"
              value={query}
              onFocus={() => {
                setFocused(true);
              }}
              onBlur={() => {
                setFocused(false);
              }}
              onChangeText={(value) => {
                setQuery(value);
                scroll.current?.scrollTo({ y: 0, animated: false });
              }}
              onSubmitEditing={({ nativeEvent }) => {
                const { submit } = searchTools(nativeEvent.text);
                if (submit) open(submit);
              }}
              style={[
                styles.input,
                { color: colors.ink },
                !focused && !query && styles.placeholder,
              ]}
            />
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  canvas: { flex: 1, width: '100%', maxWidth: 680, alignSelf: 'center' },
  header: {
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  circle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  indicator: { position: 'absolute', top: 9, right: 8, width: 7, height: 7, borderRadius: 3.5 },
  grid: {
    paddingTop: 16,
    paddingHorizontal: 13,
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 14,
  },
  cell: { width: '50%', paddingHorizontal: 7 },
  tile: {
    flexGrow: 1,
    minHeight: 110,
    padding: 18,
    gap: 20,
    justifyContent: 'space-between',
    borderRadius: 22,
    borderCurve: 'continuous',
  },
  name: { fontSize: 16, fontWeight: '500', letterSpacing: -0.25 },
  empty: { flex: 1, textAlign: 'center', fontSize: 16, paddingVertical: 40 },
  footer: { position: 'absolute', left: 20, right: 20 },
  search: { justifyContent: 'center', borderRadius: 23, borderCurve: 'continuous' },
  magnifier: { position: 'absolute', left: 14 },
  input: { minHeight: 44, fontSize: 16, paddingLeft: 42, paddingRight: 12 },
  placeholder: { textAlign: 'center', paddingRight: 42 },
});
