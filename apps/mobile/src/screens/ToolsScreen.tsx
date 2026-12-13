import type { Locale } from '@qiu-creator/i18n';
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
import {
  FLOATING_BUTTON_SIZE,
  FLOATING_HEADER_TOP_OFFSET,
  FloatingGlassButton,
} from '../components/FloatingGlassButton';
import { tabClearance } from '../components/LiquidGlassTabBar';
import { LiquidGlassView, useReduceTransparency } from '../components/LiquidGlassView';
import { ProgressiveBlurOverlay } from '../components/ProgressiveBlurOverlay';
import { SymbolIcon, type SymbolIconProps } from '../components/SymbolIcon';
import { t, useLocale } from '../i18n';
import { searchTools, toolLabels, type ToolTarget } from '../lib/creatorTools';
import { hapticLight } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type ToolBadge = {
  name: SymbolIconProps['name'];
  lightBg: string;
  darkBg: string;
};

const badges: Record<ToolTarget, ToolBadge> = {
  assets: { name: 'photo.fill.on.rectangle.fill', lightBg: '#0D9488', darkBg: '#14B8A6' },
  settings: { name: 'slider.horizontal.3', lightBg: '#475569', darkBg: '#64748B' },
  'new-work': { name: 'square.and.pencil', lightBg: '#F59E0B', darkBg: '#FBBF24' },
  'add-asset': { name: 'square.and.arrow.down.fill', lightBg: '#10B981', darkBg: '#34D399' },
  connection: { name: 'laptopcomputer', lightBg: '#007AFF', darkBg: '#0A84FF' },
  works: { name: 'folder.fill', lightBg: '#4F46E5', darkBg: '#6366F1' },
  home: { name: 'house.fill', lightBg: '#F43F5E', darkBg: '#FB7185' },
  bot: { name: 'bubble.left.and.bubble.right.fill', lightBg: '#8B5CF6', darkBg: '#A78BFA' },
};

const bottomHintCopy: Record<Locale, string> = {
  'zh-Hant': '長按或點擊工具快速切換',
  'zh-Hans': '长按或点击工具快速切换',
  en: 'Tap or hold a tool to switch quickly',
};

export interface ToolsScreenProps {
  onOpen: (target: ToolTarget) => void;
  compact?: boolean;
}

export function ToolsScreen({ onOpen, compact = false }: ToolsScreenProps): React.JSX.Element {
  const locale = useLocale();
  const labels = toolLabels[locale];
  const { theme } = useTheme();
  const { colors, isDark } = theme;
  const reduceTransparency = useReduceTransparency();
  const { status, activeRoute } = useSession();
  const insets = useSafeAreaInsets();
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(Keyboard.isVisible());
  const [footerHeight, setFooterHeight] = useState(80);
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

  const top = compact ? FLOATING_HEADER_TOP_OFFSET : insets.top + FLOATING_HEADER_TOP_OFFSET;
  const headerBlurHeight = top + FLOATING_BUTTON_SIZE + 16;
  const gridTopPadding = top + FLOATING_BUTTON_SIZE + 14;
  const bottom = compact || keyboardOpen ? 10 : tabClearance(insets.bottom) + 10;
  const backgroundColor = isDark ? '#000000' : '#F3F3F3';
  const tileColor = isDark ? '#1C1C1E' : '#FFFFFF';
  const tilePressedColor = isDark ? '#262628' : '#F7F7F8';
  const tileBorderColor = isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.06)';
  const searchSurfaceBg = isDark
    ? reduceTransparency
      ? '#1C1C1E'
      : 'rgba(28, 28, 30, 0.90)'
    : reduceTransparency
      ? '#FFFFFF'
      : 'rgba(255, 255, 255, 0.92)';
  const searchBorderColor = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)';
  const showHint = !keyboardOpen && query.length === 0;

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
        <ScrollView
          ref={scroll}
          contentInsetAdjustmentBehavior="never"
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          scrollIndicatorInsets={{ top: gridTopPadding, bottom: bottom + footerHeight }}
          contentContainerStyle={[
            styles.grid,
            {
              paddingTop: gridTopPadding,
              paddingBottom: bottom + footerHeight + 20,
            },
          ]}
        >
          {results.map((target) => {
            const badge = badges[target];
            return (
              <View key={target} style={styles.cell}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={labels[target]}
                  onPress={() => {
                    open(target);
                  }}
                  onLongPress={() => {
                    open(target);
                  }}
                  style={({ pressed }) => [
                    styles.tile,
                    {
                      backgroundColor: pressed ? tilePressedColor : tileColor,
                      borderColor: tileBorderColor,
                      shadowOpacity: isDark ? 0.24 : 0.05,
                      transform: [{ scale: pressed ? 0.985 : 1 }],
                    },
                  ]}
                >
                  <Text style={[styles.name, { color: colors.ink }]} numberOfLines={2}>
                    {labels[target]}
                  </Text>
                  <View
                    style={[
                      styles.iconBadge,
                      { backgroundColor: isDark ? badge.darkBg : badge.lightBg },
                    ]}
                  >
                    <SymbolIcon name={badge.name} color="#FFFFFF" size={19} weight="semibold" />
                  </View>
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

        <ProgressiveBlurOverlay
          edge="top"
          canvasColor={backgroundColor}
          height={headerBlurHeight}
          style={styles.topBlur}
        />

        <View pointerEvents="box-none" style={[styles.header, { paddingTop: top }]}>
          <FloatingGlassButton
            accessibilityLabel={t('mobile.pillA11y', { label: state.label })}
            onPress={() => {
              open('connection');
            }}
          >
            <SymbolIcon name={state.name} color={colors.ink} size={19} />
            <View style={[styles.indicator, { backgroundColor: state.color }]} />
          </FloatingGlassButton>
          <FloatingGlassButton
            accessibilityLabel={labels.settings}
            onPress={() => {
              open('settings');
            }}
          >
            <SymbolIcon name="gearshape" size={20} color={colors.ink} />
          </FloatingGlassButton>
        </View>

        <ProgressiveBlurOverlay
          edge="bottom"
          canvasColor={backgroundColor}
          height={bottom + footerHeight + 18}
          style={styles.bottomBlur}
        />

        <View
          style={[styles.footer, { bottom }]}
          onLayout={(event) => {
            setFooterHeight(event.nativeEvent.layout.height);
          }}
        >
          {showHint && (
            <Text style={styles.hint} numberOfLines={1}>
              {bottomHintCopy[locale]}
            </Text>
          )}
          <View style={[styles.searchShadow, { shadowOpacity: isDark ? 0.28 : 0.06 }]}>
            <LiquidGlassView
              radius={25}
              elevated={false}
              tintColor={searchSurfaceBg}
              contentStyle={[
                styles.search,
                {
                  backgroundColor: searchSurfaceBg,
                  borderColor: searchBorderColor,
                },
              ]}
            >
              <View pointerEvents="none" style={styles.magnifier}>
                <SymbolIcon name="magnifyingglass" size={18} color={colors.ink2} />
              </View>
              <TextInput
                accessibilityRole="search"
                accessibilityLabel={labels.search}
                placeholder={labels.search}
                placeholderTextColor="#8E8E93"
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
            </LiquidGlassView>
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  canvas: { flex: 1, width: '100%', maxWidth: 680, alignSelf: 'center' },
  topBlur: { zIndex: 1 },
  bottomBlur: { zIndex: 1 },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  indicator: { position: 'absolute', top: 9, right: 8, width: 7, height: 7, borderRadius: 3.5 },
  grid: {
    paddingHorizontal: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 12,
  },
  cell: { width: '50%', paddingHorizontal: 6 },
  tile: {
    height: 138,
    padding: 18,
    justifyContent: 'space-between',
    borderRadius: 24,
    borderCurve: 'continuous',
    borderWidth: 0.5,
    shadowColor: '#000000',
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  name: { fontSize: 16, fontWeight: '600', letterSpacing: -0.25 },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: { flex: 1, textAlign: 'center', fontSize: 16, paddingVertical: 40 },
  footer: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 2,
    gap: 10,
  },
  hint: {
    textAlign: 'center',
    fontSize: 13,
    color: '#8E8E93',
    letterSpacing: -0.1,
  },
  searchShadow: {
    borderRadius: 25,
    borderCurve: 'continuous',
    shadowColor: '#000000',
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  search: {
    height: 50,
    justifyContent: 'center',
    borderRadius: 25,
    borderCurve: 'continuous',
    borderWidth: 0.5,
  },
  magnifier: { position: 'absolute', left: 16, zIndex: 1 },
  input: { height: 50, fontSize: 16, paddingLeft: 44, paddingRight: 16 },
  placeholder: { textAlign: 'center', paddingRight: 44 },
});
