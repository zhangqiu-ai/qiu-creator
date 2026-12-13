import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { type LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { formatWhen, t, useLocale } from '../i18n';
import { hapticLight } from '../lib/haptics';
import { useReducedMotion } from '../lib/useReducedMotion';
import { useTheme } from '../theme/theme';
import { SymbolIcon, type SymbolIconProps } from './SymbolIcon';

const DRAG_DISTANCE = 160;
const EXPAND_THRESHOLD = 0.35;
const EXPAND_VELOCITY = 550;
const DEFAULT_COLLAPSED_CARD_HEIGHT = 78;
const EXPANDED_CARD_GAP = 12;
const CTA_SECTION_HEIGHT = 58;
const DECK_SPRING = { damping: 22, stiffness: 260, mass: 0.9 } as const;

type Suggestion = {
  id: string;
  icon: SymbolIconProps['name'];
  tone: string;
  tint: string;
  title: string;
  note: string;
  cta: string;
  act: () => void;
};

export interface HomeWelcomeProps {
  recent: { title: string; date: string; preview: string } | null;
  resume: () => void;
  count: () => void;
  create: () => void;
  pick: () => void;
  video: () => void;
  busy: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}

interface DeckCardProps {
  item: Suggestion;
  index: number;
  total: number;
  isExpanded: boolean;
  busy: boolean;
  isDark: boolean;
  progress: SharedValue<number>;
  collapsedCardHeight: SharedValue<number>;
  onFrontCardLayout?: (event: LayoutChangeEvent) => void;
}

function DeckCard({
  item,
  index,
  total,
  isExpanded,
  busy,
  isDark,
  progress,
  collapsedCardHeight,
  onFrontCardLayout,
}: DeckCardProps): React.JSX.Element {
  const cardBg = isDark ? '#1C1C1E' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)';
  const primaryInk = isDark ? '#F5F5F7' : '#111111';
  const secondaryInk = isDark ? '#8E8E93' : '#6E6E73';
  const ctaBg = isDark ? '#2C2C2E' : '#FFFFFF';
  const ctaPressedBg = isDark ? '#3A3A3C' : '#F5F5F7';
  const ctaBorder = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.10)';

  const cardAnimatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    if (index === 0) {
      return {
        zIndex: total,
        opacity: 1,
        marginTop: 0,
        transform: [{ translateY: 0 }, { scale: 1 }],
      };
    }

    const collapsedOffsetY = index === 1 ? 8 : 15;
    const collapsedScale = index === 1 ? 0.95 : index === 2 ? 0.9 : 0.86;
    const collapsedOpacity = index === 1 ? 0.92 : index === 2 ? 0.72 : 0;

    const marginTop = interpolate(
      p,
      [0, 1],
      [-collapsedCardHeight.value, EXPANDED_CARD_GAP],
      Extrapolation.CLAMP,
    );
    const translateY = interpolate(p, [0, 1], [collapsedOffsetY, 0], Extrapolation.CLAMP);
    const scale = interpolate(p, [0, 1], [collapsedScale, 1], Extrapolation.CLAMP);
    const opacity =
      index >= 3
        ? interpolate(p, [0, 0.25, 0.85], [0, 0.2, 1], Extrapolation.CLAMP)
        : interpolate(p, [0, 1], [collapsedOpacity, 1], Extrapolation.CLAMP);

    return {
      zIndex: total - index,
      opacity,
      marginTop,
      transform: [{ translateY }, { scale }],
    };
  }, [collapsedCardHeight, index, progress, total]);

  const ctaAnimatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      height: interpolate(p, [0.32, 1], [0, CTA_SECTION_HEIGHT], Extrapolation.CLAMP),
      opacity: interpolate(p, [0.45, 0.95], [0, 1], Extrapolation.CLAMP),
    };
  }, [progress]);

  const interactive = isExpanded || index === 0;

  return (
    <Animated.View
      onLayout={index === 0 ? onFrontCardLayout : undefined}
      pointerEvents={interactive ? 'auto' : 'none'}
      accessibilityElementsHidden={!interactive}
      importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
      style={[
        styles.card,
        {
          backgroundColor: cardBg,
          borderColor: cardBorder,
          shadowOpacity: isDark ? 0.28 : 0.07,
        },
        cardAnimatedStyle,
      ]}
    >
      <View style={styles.cardHeader}>
        <View style={[styles.iconBadge, { backgroundColor: item.tint }]}>
          <SymbolIcon name={item.icon} color={item.tone} size={19} />
        </View>
        <View style={styles.caption}>
          <Text
            style={[styles.cardTitle, { color: primaryInk }]}
            numberOfLines={isExpanded ? 2 : 1}
          >
            {item.title}
          </Text>
          <Text
            style={[styles.cardSubtitle, { color: secondaryInk }]}
            numberOfLines={isExpanded ? 2 : 1}
          >
            {item.note}
          </Text>
        </View>
      </View>

      <Animated.View
        pointerEvents={isExpanded ? 'auto' : 'none'}
        style={[styles.ctaContainer, ctaAnimatedStyle]}
      >
        <Pressable
          accessible={isExpanded}
          accessibilityRole="button"
          accessibilityLabel={item.cta}
          accessibilityHint={item.note}
          accessibilityState={{ disabled: busy }}
          disabled={busy || !isExpanded}
          onPress={item.act}
          style={({ pressed }) => [
            styles.ctaButton,
            {
              backgroundColor: pressed ? ctaPressedBg : ctaBg,
              borderColor: ctaBorder,
              opacity: busy ? 0.5 : 1,
            },
          ]}
        >
          <Text style={[styles.ctaLabel, { color: primaryInk }]} numberOfLines={1}>
            {item.cta}
          </Text>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

export function HomeWelcome({
  recent,
  resume,
  count,
  create,
  pick,
  video,
  busy,
  expanded,
  onExpandedChange,
}: HomeWelcomeProps): React.JSX.Element {
  useLocale();
  const {
    theme: { isDark },
  } = useTheme();
  const reduced = useReducedMotion();

  const [internalExpanded, setInternalExpanded] = useState(false);
  const isControlled = expanded !== undefined;
  const isExpanded = isControlled ? expanded : internalExpanded;

  const progress = useSharedValue(isExpanded ? 1 : 0);
  const collapsedCardHeight = useSharedValue(DEFAULT_COLLAPSED_CARD_HEIGHT);

  const commitExpanded = useCallback(
    (next: boolean) => {
      if (next !== isExpanded) {
        hapticLight();
      }
      if (!isControlled) {
        setInternalExpanded(next);
      }
      onExpandedChange?.(next);
    },
    [isControlled, isExpanded, onExpandedChange],
  );

  useEffect(() => {
    const target = isExpanded ? 1 : 0;
    if (reduced) {
      progress.value = target;
    } else {
      progress.value = withSpring(target, DECK_SPRING);
    }
  }, [isExpanded, progress, reduced]);

  const items = useMemo<Suggestion[]>(() => {
    const base: Suggestion[] = [
      {
        id: 'create',
        icon: 'square.and.pencil',
        tone: isDark ? '#B79AFA' : '#7850BF',
        tint: isDark ? 'rgba(183, 154, 250, 0.16)' : 'rgba(120, 80, 191, 0.10)',
        title: t('mobile.botCardDraftTitle'),
        note: t('mobile.botDraftHint'),
        cta: t('mobile.botCardDraftTitle'),
        act: create,
      },
      {
        id: 'count',
        icon: 'books.vertical.fill',
        tone: isDark ? '#68C4FF' : '#137CAC',
        tint: isDark ? 'rgba(104, 196, 255, 0.16)' : 'rgba(19, 124, 172, 0.10)',
        title: t('mobile.botAskCount'),
        note: t('mobile.botCountQuery'),
        cta: t('mobile.botAskCount'),
        act: count,
      },
      {
        id: 'pick',
        icon: 'doc.text.fill',
        tone: isDark ? '#58DAB7' : '#008368',
        tint: isDark ? 'rgba(88, 218, 183, 0.16)' : 'rgba(0, 131, 104, 0.10)',
        title: t('mobile.botSelectWork'),
        note: t('mobile.homeEditNote'),
        cta: t('mobile.botSelectWork'),
        act: pick,
      },
      {
        id: 'video',
        icon: 'film',
        tone: isDark ? '#FFAE5B' : '#B8550B',
        tint: isDark ? 'rgba(255, 174, 91, 0.16)' : 'rgba(184, 85, 11, 0.10)',
        title: t('mobile.botCardVideoTitle'),
        note: t('mobile.botCardVideoDesc'),
        cta: t('mobile.botCardVideoTitle'),
        act: video,
      },
    ];
    if (recent) {
      base.unshift({
        id: 'recent',
        icon: 'doc.text.fill',
        tone: isDark ? '#68C4FF' : '#137CAC',
        tint: isDark ? 'rgba(104, 196, 255, 0.16)' : 'rgba(19, 124, 172, 0.10)',
        title: recent.title || t('mobile.untitledWork'),
        note: recent.preview || formatWhen(recent.date),
        cta: t('mobile.botResume'),
        act: resume,
      });
    }
    return base;
  }, [count, create, isDark, pick, recent, resume, video]);

  const handleFrontCardLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (!isExpanded) {
        const measured = event.nativeEvent.layout.height;
        if (measured > 40) {
          collapsedCardHeight.value = measured;
        }
      }
    },
    [collapsedCardHeight, isExpanded],
  );

  const pullUpGesture = usePanGesture({
    enabled: !busy && !isExpanded,
    activeOffsetY: [-8, 8],
    failOffsetX: [-20, 20],
    onUpdate: (event) => {
      'worklet';
      const next = Math.min(1, Math.max(0, -event.translationY / DRAG_DISTANCE));
      progress.value = next;
    },
    onDeactivate: (event) => {
      'worklet';
      if (event.canceled) {
        progress.value = reduced ? 0 : withSpring(0, DECK_SPRING);
        return;
      }
      const shouldExpand = progress.value >= EXPAND_THRESHOLD || event.velocityY < -EXPAND_VELOCITY;
      if (shouldExpand) {
        progress.value = reduced ? 1 : withSpring(1, DECK_SPRING);
        scheduleOnRN(commitExpanded, true);
      } else {
        progress.value = reduced ? 0 : withSpring(0, DECK_SPRING);
      }
    },
  });

  const tapToExpandGesture = useTapGesture({
    enabled: !busy && !isExpanded,
    maxDistance: 12,
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled) {
        progress.value = reduced ? 1 : withSpring(1, DECK_SPRING);
        scheduleOnRN(commitExpanded, true);
      }
    },
  });

  const pullDownGesture = usePanGesture({
    enabled: isExpanded,
    activeOffsetY: 14,
    failOffsetY: -10,
    failOffsetX: [-24, 24],
    onUpdate: (event) => {
      'worklet';
      const next = Math.min(1, Math.max(0, 1 - event.translationY / DRAG_DISTANCE));
      progress.value = next;
    },
    onDeactivate: (event) => {
      'worklet';
      if (event.canceled) {
        progress.value = reduced ? 1 : withSpring(1, DECK_SPRING);
        return;
      }
      const shouldCollapse =
        progress.value <= 1 - EXPAND_THRESHOLD || event.velocityY > EXPAND_VELOCITY;
      if (shouldCollapse) {
        progress.value = reduced ? 0 : withSpring(0, DECK_SPRING);
        scheduleOnRN(commitExpanded, false);
      } else {
        progress.value = reduced ? 1 : withSpring(1, DECK_SPRING);
      }
    },
  });

  const deckGesture = useCompetingGestures(pullUpGesture, tapToExpandGesture, pullDownGesture);

  const heroAnimatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      transform: [
        { translateY: interpolate(p, [0, 1], [0, -10], Extrapolation.CLAMP) },
        { scale: interpolate(p, [0, 1], [1, 0.96], Extrapolation.CLAMP) },
      ],
    };
  }, [progress]);

  const deckAnimatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      paddingBottom: interpolate(p, [0, 1], [18, 0], Extrapolation.CLAMP),
    };
  }, [progress]);

  const primaryInk = isDark ? '#F5F5F7' : '#111111';
  const secondaryInk = isDark ? '#8E8E93' : '#6E6E73';
  const frontItem = items[0];

  return (
    <View style={styles.welcome}>
      <Animated.View style={[styles.hero, heroAnimatedStyle]}>
        <Text style={[styles.greeting, { color: primaryInk }]}>{t('mobile.homeGreeting')}</Text>
        <Text style={[styles.subtitle, { color: secondaryInk }]}>{t('mobile.homeWelcome')}</Text>
      </Animated.View>

      <GestureDetector gesture={deckGesture}>
        <Animated.View
          accessible={!isExpanded}
          accessibilityRole={isExpanded ? undefined : 'button'}
          accessibilityLabel={
            isExpanded
              ? undefined
              : frontItem
                ? `${t('mobile.homeSuggestions')} · ${frontItem.title}`
                : t('mobile.homeSuggestions')
          }
          accessibilityHint={isExpanded ? undefined : (frontItem?.note ?? t('mobile.homeWays'))}
          accessibilityState={isExpanded ? undefined : { expanded: false, disabled: busy }}
          accessibilityActions={isExpanded ? undefined : [{ name: 'activate' }]}
          onAccessibilityAction={
            isExpanded
              ? undefined
              : (event) => {
                  if (event.nativeEvent.actionName === 'activate' && !busy) {
                    commitExpanded(true);
                  }
                }
          }
          style={[styles.deck, deckAnimatedStyle]}
        >
          {items.map((item, index) => (
            <DeckCard
              key={item.id}
              item={item}
              index={index}
              total={items.length}
              isExpanded={isExpanded}
              busy={busy}
              isDark={isDark}
              progress={progress}
              collapsedCardHeight={collapsedCardHeight}
              onFrontCardLayout={index === 0 ? handleFrontCardLayout : undefined}
            />
          ))}
        </Animated.View>
      </GestureDetector>

      {isExpanded && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('mobile.homeCollapse')}
          onPress={() => {
            commitExpanded(false);
          }}
          style={styles.collapseButton}
        >
          <Text style={[styles.collapseLabel, { color: secondaryInk }]}>
            {t('mobile.homeCollapse')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  welcome: {
    width: '100%',
    alignItems: 'center',
  },
  hero: {
    gap: 6,
    marginBottom: 22,
    alignItems: 'center',
  },
  greeting: {
    fontSize: 25,
    lineHeight: 31,
    fontWeight: '600',
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '400',
    letterSpacing: -0.2,
    textAlign: 'center',
  },
  deck: {
    width: '100%',
    alignSelf: 'stretch',
  },
  card: {
    width: '100%',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 24,
    borderCurve: 'continuous',
    borderWidth: 0.5,
    shadowColor: '#000',
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
  },
  cardHeader: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    flex: 1,
    gap: 3,
  },
  cardTitle: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  cardSubtitle: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '400',
  },
  ctaContainer: {
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  ctaButton: {
    height: 46,
    borderRadius: 23,
    borderCurve: 'continuous',
    borderWidth: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  ctaLabel: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.15,
  },
  collapseButton: {
    minHeight: 44,
    marginTop: 8,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  collapseLabel: {
    fontSize: 15,
    fontWeight: '500',
  },
});
