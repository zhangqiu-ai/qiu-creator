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
import {
  collapsedCardHeight,
  deckBackCard,
  dragProgress,
  MIN_HEADER_HEIGHT,
  settleExpanded,
} from '../lib/homeDeck';
import { useReducedMotion } from '../lib/useReducedMotion';
import { useTheme } from '../theme/theme';
import { SymbolIcon, type SymbolIconProps } from './SymbolIcon';

const CTA_SECTION_HEIGHT = 58;
const OPEN_BY_TAP_VELOCITY = 10000;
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
  /** The front card's closed height, the length the back cards are pulled up by. */
  stackHeight: SharedValue<number>;
  /** Front card only: reports its one-line header's height, see `HeaderProbe`. */
  onHeaderLayout?: (event: LayoutChangeEvent) => void;
}

/**
 * The card's icon and caption row. `lines` is how many lines each caption may take: one while the
 * deck is closed, two once it is open.
 */
function CardHeader({
  item,
  lines,
  primaryInk,
  secondaryInk,
}: {
  item: Suggestion;
  lines: number;
  primaryInk: string;
  secondaryInk: string;
}): React.JSX.Element {
  return (
    <View style={styles.cardHeader}>
      <View style={[styles.iconBadge, { backgroundColor: item.tint }]}>
        <SymbolIcon name={item.icon} color={item.tone} size={19} />
      </View>
      <View style={styles.caption}>
        <Text style={[styles.cardTitle, { color: primaryInk }]} numberOfLines={lines}>
          {item.title}
        </Text>
        <Text style={[styles.cardSubtitle, { color: secondaryInk }]} numberOfLines={lines}>
          {item.note}
        </Text>
      </View>
    </View>
  );
}

function DeckCard({
  item,
  index,
  total,
  isExpanded,
  busy,
  isDark,
  progress,
  stackHeight,
  onHeaderLayout,
}: DeckCardProps): React.JSX.Element {
  const cardBg = isDark ? '#1C1C1E' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)';
  const primaryInk = isDark ? '#F5F5F7' : '#111111';
  const secondaryInk = isDark ? '#8E8E93' : '#6E6E73';
  const ctaBg = isDark ? '#2C2C2E' : '#FFFFFF';
  const ctaPressedBg = isDark ? '#3A3A3C' : '#F5F5F7';
  const ctaBorder = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.10)';

  const cardAnimatedStyle = useAnimatedStyle(() => {
    if (index === 0) {
      return { zIndex: total, opacity: 1 };
    }
    const back = deckBackCard(index, total, progress.value, stackHeight.value);
    return {
      zIndex: back.zIndex,
      opacity: back.opacity,
      marginTop: back.marginTop,
      transform: [{ translateY: back.translateY }, { scale: back.scale }],
    };
  });

  const ctaAnimatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      height: interpolate(p, [0.32, 1], [0, CTA_SECTION_HEIGHT], Extrapolation.CLAMP),
      opacity: interpolate(p, [0.45, 0.95], [0, 1], Extrapolation.CLAMP),
    };
  });

  const interactive = isExpanded || index === 0;

  return (
    <Animated.View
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
      {onHeaderLayout ? (
        // A hidden copy of the header with one line per caption, never animated. The front
        // card's own height moves with the pull, so the stack is placed from this one.
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onLayout={onHeaderLayout}
          style={styles.headerProbe}
        >
          <CardHeader item={item} lines={1} primaryInk={primaryInk} secondaryInk={secondaryInk} />
        </View>
      ) : null}
      <CardHeader
        item={item}
        lines={isExpanded ? 2 : 1}
        primaryInk={primaryInk}
        secondaryInk={secondaryInk}
      />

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

  // `progress` is where the deck is (0 closed, 1 open); `expandedSV` is whether it is meant to end
  // open. Both live on the UI thread and are set together at every release, so a gesture can
  // never leave them apart; `isExpanded` follows as the JS mirror that the screen and the
  // accessibility tree read.
  const progress = useSharedValue(isExpanded ? 1 : 0);
  const expandedSV = useSharedValue(isExpanded ? 1 : 0);
  const dragStart = useSharedValue(0);
  const dragOrigin = useSharedValue(0);
  const stackHeight = useSharedValue(collapsedCardHeight(MIN_HEADER_HEIGHT));

  const applyExpanded = useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setInternalExpanded(next);
      }
      onExpandedChange?.(next);
    },
    [isControlled, onExpandedChange],
  );

  const commitExpanded = useCallback(
    (next: boolean) => {
      if (next !== isExpanded) {
        hapticLight();
      }
      applyExpanded(next);
    },
    [applyExpanded, isExpanded],
  );

  // The deck follows `isExpanded` when something other than a gesture changed it (the collapse
  // button, the accessibility action, the parent). A gesture has already moved the deck by the
  // time its result reaches here, which `expandedSV` shows, so it is not moved a second time.
  useEffect(() => {
    const target = isExpanded ? 1 : 0;
    if (expandedSV.value === target) {
      return;
    }
    expandedSV.value = target;
    if (reduced) {
      progress.value = target;
    } else {
      progress.value = withSpring(target, DECK_SPRING);
    }
  }, [expandedSV, isExpanded, progress, reduced]);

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

  const handleHeaderLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const next = collapsedCardHeight(event.nativeEvent.layout.height);
      if (stackHeight.value !== next) {
        stackHeight.value = next;
      }
    },
    [stackHeight],
  );

  // Every way a drag or a tap ends goes through here: the deck lands fully open or fully closed
  // and the target is recorded in the same step.
  const settle = (velocityY: number) => {
    'worklet';
    const wasExpanded = expandedSV.value === 1;
    const open = settleExpanded({ progress: progress.value, velocityY, wasExpanded });
    expandedSV.value = open ? 1 : 0;
    const target = open ? 1 : 0;
    progress.value = reduced ? target : withSpring(target, DECK_SPRING);
    if (open !== wasExpanded) {
      scheduleOnRN(hapticLight);
    }
    scheduleOnRN(applyExpanded, open);
  };

  const pullUpGesture = usePanGesture({
    enabled: !busy && !isExpanded,
    activeOffsetY: [-8, 8],
    failOffsetX: [-20, 20],
    onActivate: (event) => {
      'worklet';
      // The finger has already travelled the activation distance and the spring may have moved
      // the deck since it touched down, so the drag is measured from this moment, not from
      // touch-down.
      dragStart.value = progress.value;
      dragOrigin.value = event.translationY;
    },
    onUpdate: (event) => {
      'worklet';
      progress.value = dragProgress(dragStart.value, event.translationY, dragOrigin.value);
    },
    onDeactivate: (event) => {
      'worklet';
      settle(event.canceled ? 0 : event.velocityY);
    },
  });

  const tapToExpandGesture = useTapGesture({
    enabled: !busy && !isExpanded,
    maxDistance: 12,
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled) {
        // A tap opens it, as a flick up does.
        settle(-OPEN_BY_TAP_VELOCITY);
      }
    },
  });

  const pullDownGesture = usePanGesture({
    enabled: isExpanded,
    activeOffsetY: 14,
    failOffsetY: -10,
    failOffsetX: [-24, 24],
    onActivate: (event) => {
      'worklet';
      // The finger has already travelled the activation distance and the spring may have moved
      // the deck since it touched down, so the drag is measured from this moment, not from
      // touch-down.
      dragStart.value = progress.value;
      dragOrigin.value = event.translationY;
    },
    onUpdate: (event) => {
      'worklet';
      progress.value = dragProgress(dragStart.value, event.translationY, dragOrigin.value);
    },
    onDeactivate: (event) => {
      'worklet';
      settle(event.canceled ? 0 : event.velocityY);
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
  });

  const deckAnimatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      paddingBottom: interpolate(p, [0, 1], [18, 0], Extrapolation.CLAMP),
    };
  });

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
              stackHeight={stackHeight}
              onHeaderLayout={index === 0 ? handleHeaderLayout : undefined}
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
  headerProbe: {
    position: 'absolute',
    top: 14,
    left: 16,
    right: 16,
    opacity: 0,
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
