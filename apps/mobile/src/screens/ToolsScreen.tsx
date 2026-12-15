import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  FLOATING_BUTTON_SIZE,
  FLOATING_HEADER_TOP_OFFSET,
  FloatingGlassButton,
} from '../components/FloatingGlassButton';
import { tabClearance } from '../components/LiquidGlassTabBar';
import { ProgressiveBlurOverlay } from '../components/ProgressiveBlurOverlay';
import { RelayNoticeBanner } from '../components/RelayNoticeBanner';
import { SymbolIcon, type SymbolIconProps } from '../components/SymbolIcon';
import { t, useLocale } from '../i18n';
import { toolCards, toolLabels, type ToolCardTarget, type ToolTarget } from '../lib/creatorTools';
import { hapticLight } from '../lib/haptics';
import { isSlow } from '../lib/relayNotice';
import { routeName, routeSymbol } from '../lib/routeDisplay';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type ToolBadge = {
  name: SymbolIconProps['name'];
  lightBg: string;
  darkBg: string;
};

const badges: Record<ToolCardTarget, ToolBadge> = {
  assets: { name: 'photo.fill.on.rectangle.fill', lightBg: '#0D9488', darkBg: '#14B8A6' },
  'new-work': { name: 'square.and.pencil', lightBg: '#F59E0B', darkBg: '#FBBF24' },
  'add-asset': { name: 'square.and.arrow.down.fill', lightBg: '#10B981', darkBg: '#34D399' },
};

export interface ToolsScreenProps {
  onOpen: (target: ToolTarget) => void;
  compact?: boolean;
}

export function ToolsScreen({ onOpen, compact = false }: ToolsScreenProps): React.JSX.Element {
  const locale = useLocale();
  const labels = toolLabels[locale];
  const { theme } = useTheme();
  const { colors, v2, isDark, hairline } = theme;
  const { status, activeRoute, relay, remoteUrl } = useSession();
  const insets = useSafeAreaInsets();

  const open = (target: ToolTarget) => {
    hapticLight();
    onOpen(target);
  };

  const top = compact ? FLOATING_HEADER_TOP_OFFSET : insets.top + FLOATING_HEADER_TOP_OFFSET;
  const headerBlurHeight = top + FLOATING_BUTTON_SIZE + 16;
  const gridTopPadding = top + FLOATING_BUTTON_SIZE + 16;
  const bottomPadding = compact ? 24 : tabClearance(insets.bottom) + 24;
  const backgroundColor = isDark ? colors.bg : v2.bgApp;
  const tileColor = v2.bgSurface;
  const tilePressedColor = v2.bgHover;
  const tileBorderColor = v2.borderSubtle;

  const [primaryTool, ...actionTools] = toolCards;
  const primaryBadge = badges[primaryTool];

  const connection = {
    online: {
      name: routeSymbol(activeRoute),
      label: routeName({ activeRoute, relay, remoteUrl }),
      color: activeRoute === 'relay' && isSlow(relay.network) ? v2.statusWarning : v2.statusSuccess,
    },
    reconnecting: {
      name: 'arrow.clockwise',
      label: t('mobile.pillChecking'),
      color: v2.statusWarning,
    },
    offline: { name: 'wifi.slash', label: t('mobile.pillOffline'), color: v2.statusError },
    unconfigured: {
      name: 'laptopcomputer',
      label: t('mobile.pillNotConnected'),
      color: colors.ink2,
    },
  } as const;
  const state = connection[status];

  return (
    <View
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
          contentInsetAdjustmentBehavior="never"
          scrollIndicatorInsets={{ top: gridTopPadding, bottom: bottomPadding }}
          contentContainerStyle={[
            styles.content,
            {
              paddingTop: gridTopPadding,
              paddingBottom: bottomPadding,
            },
          ]}
        >
          <RelayNoticeBanner />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels[primaryTool]}
            onPress={() => {
              open(primaryTool);
            }}
            style={({ pressed }) => [
              styles.primaryTile,
              {
                backgroundColor: pressed ? tilePressedColor : tileColor,
                borderColor: tileBorderColor,
                borderWidth: hairline,
                shadowOpacity: isDark ? 0.22 : 0.04,
                transform: [{ scale: pressed ? 0.988 : 1 }],
              },
            ]}
          >
            <View style={styles.primaryHeader}>
              <Text style={[styles.primaryName, { color: v2.textPrimary }]} numberOfLines={1}>
                {labels[primaryTool]}
              </Text>
              <SymbolIcon name="chevron.right" size={14} weight="semibold" color={v2.textMuted} />
            </View>
            <View
              style={[
                styles.primaryIconBadge,
                { backgroundColor: isDark ? primaryBadge.darkBg : primaryBadge.lightBg },
              ]}
            >
              <SymbolIcon name={primaryBadge.name} color="#FFFFFF" size={20} weight="semibold" />
            </View>
          </Pressable>

          <View style={styles.actionRow}>
            {actionTools.map((target) => {
              const badge = badges[target];
              return (
                <Pressable
                  key={target}
                  accessibilityRole="button"
                  accessibilityLabel={labels[target]}
                  onPress={() => {
                    open(target);
                  }}
                  style={({ pressed }) => [
                    styles.actionTile,
                    {
                      backgroundColor: pressed ? tilePressedColor : tileColor,
                      borderColor: tileBorderColor,
                      borderWidth: hairline,
                      shadowOpacity: isDark ? 0.22 : 0.04,
                      transform: [{ scale: pressed ? 0.985 : 1 }],
                    },
                  ]}
                >
                  <Text style={[styles.actionName, { color: v2.textPrimary }]} numberOfLines={2}>
                    {labels[target]}
                  </Text>
                  <View
                    style={[
                      styles.actionIconBadge,
                      { backgroundColor: isDark ? badge.darkBg : badge.lightBg },
                    ]}
                  >
                    <SymbolIcon name={badge.name} color="#FFFFFF" size={19} weight="semibold" />
                  </View>
                </Pressable>
              );
            })}
          </View>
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
            accessibilityLabel={t('mobile.headerSettings')}
            onPress={() => {
              open('settings');
            }}
          >
            <SymbolIcon name="gearshape" size={20} color={colors.ink} />
          </FloatingGlassButton>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  canvas: { flex: 1, width: '100%', maxWidth: 680, alignSelf: 'center' },
  topBlur: { zIndex: 1 },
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
  content: {
    paddingHorizontal: 16,
    gap: 12,
  },
  primaryTile: {
    height: 138,
    padding: 18,
    justifyContent: 'space-between',
    borderRadius: 22,
    borderCurve: 'continuous',
    shadowColor: '#000000',
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  primaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  primaryName: {
    flex: 1,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  primaryIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
  },
  actionTile: {
    flex: 1,
    height: 138,
    padding: 18,
    justifyContent: 'space-between',
    borderRadius: 22,
    borderCurve: 'continuous',
    shadowColor: '#000000',
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  actionName: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: -0.25,
  },
  actionIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
