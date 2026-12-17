import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { t } from '../i18n';
import { af } from '../i18n/aiFill';
import { workTypeLabel } from '../lib/format';
import { hapticLight, hapticSelection } from '../lib/haptics';
import { TAB_LENS_SPRING } from '../lib/tabLens';
import { useReducedMotion } from '../lib/useReducedMotion';
import { FILTER_TYPES, type FilterType } from '../lib/worksType';
import { pickCopy } from '../lib/workTrash';
import { chatPalette } from '../theme/chatPalette';
import { useTheme } from '../theme/theme';
import {
  FLOATING_BUTTON_SIZE,
  FLOATING_HEADER_HEIGHT,
  FLOATING_HEADER_TOP_OFFSET,
  FloatingGlassButton,
  FloatingGlassCapsule,
  FloatingGlassCapsuleButton,
} from './FloatingGlassButton';
import { GlassHeaderMenu, type GlassMenuAnchor, type GlassMenuEntry } from './GlassHeaderMenu';
import { SymbolIcon } from './SymbolIcon';

/** Where the list's first row starts: clear of the floating controls. */
export const worksHeaderClearance = (topInset: number) => topInset + FLOATING_HEADER_HEIGHT + 8;

/** Text in a fixed-height capsule grows with the system's size only as far as it fits. */
const MAX_TEXT_SCALE = 1.2;

export interface WorksHeaderProps {
  topInset: number;
  locale: string;
  title: string;
  /** The type the list is narrowed to; null is all works. */
  typeFilter: FilterType | null;
  /** The type the second segment names: the current one, or the one "All" goes back to. */
  shownType: FilterType;
  onTypeFilter: (value: FilterType | null) => void;
  /** Filter and sort choices; picking one closes the menu. */
  menuItems: GlassMenuEntry[];
  /** A filter or an order other than the usual one is on; `filterSummary` says which. */
  filtered: boolean;
  filterSummary: string;
  searching: boolean;
  query: string;
  onQuery: (value: string) => void;
  searchInputRef: React.RefObject<React.ComponentRef<typeof TextInput> | null>;
  onSearch: () => void;
  onCancelSearch: () => void;
  onNew: () => void;
}

/**
 * The library's floating controls, in the glass of the Bot page: filters on the left, all works
 * or articles in the middle, search and new on the right. Searching turns the middle and right
 * into the search field.
 */
export function WorksHeader({
  topInset,
  locale,
  title,
  typeFilter,
  shownType,
  onTypeFilter,
  menuItems,
  filtered,
  filterSummary,
  searching,
  query,
  onQuery,
  searchInputRef,
  onSearch,
  onCancelSearch,
  onNew,
}: WorksHeaderProps): React.JSX.Element {
  const {
    theme: { isDark, colors, v2 },
  } = useTheme();
  const chat = chatPalette(isDark);
  const filterRef = useRef<React.ComponentRef<typeof View>>(null);
  const [anchor, setAnchor] = useState<GlassMenuAnchor | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [typeAnchor, setTypeAnchor] = useState<GlassMenuAnchor | null>(null);
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const menuTitle = pickCopy(locale, {
    zhHant: '篩選與排序',
    zhHans: '筛选与排序',
    en: 'Filter and sort',
  });

  return (
    <View
      pointerEvents="box-none"
      style={[styles.header, { height: topInset + FLOATING_HEADER_HEIGHT }]}
    >
      {/* The page has no visible title; VoiceOver still finds its heading here first. */}
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={title}
        pointerEvents="none"
        style={[styles.heading, { top: topInset }]}
      />
      <View
        // A new row for each layout: the sides kept their old width after the search closed.
        key={searching ? 'search' : 'browse'}
        pointerEvents="box-none"
        style={[styles.row, { top: topInset + FLOATING_HEADER_TOP_OFFSET }]}
      >
        <View pointerEvents="box-none" style={searching ? null : styles.side}>
          <View ref={filterRef} collapsable={false}>
            <FloatingGlassButton
              overPictures
              accessibilityLabel={menuTitle}
              accessibilityHint={filterSummary}
              testID="works-filter-button"
              onPress={() => {
                hapticLight();
                filterRef.current?.measureInWindow((x, y, width, height) => {
                  setAnchor({ x, y, width, height });
                  setMenuOpen(true);
                });
              }}
            >
              <SymbolIcon
                name="line.3.horizontal.decrease"
                size={19}
                color={chat.icon}
                weight="medium"
              />
            </FloatingGlassButton>
            {filtered && (
              <View
                pointerEvents="none"
                testID="works-filter-dot"
                style={[
                  styles.dot,
                  { backgroundColor: v2.actionPrimary, borderColor: chat.canvas },
                ]}
              />
            )}
          </View>
        </View>

        {searching ? (
          <>
            <FloatingGlassCapsule style={styles.search} contentStyle={styles.searchContent}>
              <SymbolIcon name="magnifyingglass" size={16} color={colors.ink2} weight="medium" />
              <TextInput
                ref={searchInputRef}
                autoFocus
                value={query}
                onChangeText={onQuery}
                placeholder={t('mobile.worksSearchPlaceholder')}
                placeholderTextColor={colors.ink2}
                maxFontSizeMultiplier={MAX_TEXT_SCALE}
                style={[styles.searchInput, { color: colors.ink }]}
                clearButtonMode="while-editing"
                returnKeyType="search"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </FloatingGlassCapsule>
            <FloatingGlassButton
              overPictures
              accessibilityLabel={t('common.cancel')}
              onPress={onCancelSearch}
            >
              <SymbolIcon name="xmark" size={17} color={chat.icon} weight="medium" />
            </FloatingGlassButton>
          </>
        ) : (
          <>
            <GlassSegments
              labels={[
                pickCopy(locale, { zhHant: '全部', zhHans: '全部', en: 'All' }),
                workTypeLabel(shownType),
              ]}
              index={typeFilter === null ? 0 : 1}
              // The type segment is a menu once it is the one chosen.
              menuIndex={1}
              hints={[
                undefined,
                af(typeFilter === null ? 'typeSegmentHintAll' : 'typeSegmentHint'),
              ]}
              onIndex={(index) => {
                onTypeFilter(index === 0 ? null : shownType);
              }}
              onMenu={(anchor) => {
                setTypeAnchor(anchor);
                setTypeMenuOpen(true);
              }}
            />
            <View pointerEvents="box-none" style={[styles.side, styles.trailing]}>
              <FloatingGlassCapsule>
                <FloatingGlassCapsuleButton
                  accessibilityLabel={t('common.search')}
                  onPress={() => {
                    hapticLight();
                    onSearch();
                  }}
                >
                  <SymbolIcon name="magnifyingglass" size={18} color={chat.icon} weight="medium" />
                </FloatingGlassCapsuleButton>
                <FloatingGlassCapsuleButton
                  accessibilityLabel={t('mobile.worksNewBtn')}
                  onPress={() => {
                    hapticLight();
                    onNew();
                  }}
                >
                  <SymbolIcon name="plus" size={20} color={chat.icon} weight="medium" />
                </FloatingGlassCapsuleButton>
              </FloatingGlassCapsule>
            </View>
          </>
        )}
      </View>
      <GlassHeaderMenu
        open={menuOpen}
        anchor={anchor}
        title={menuTitle}
        items={menuItems.map((item) => ({
          ...item,
          onPress: () => {
            hapticSelection();
            setMenuOpen(false);
            item.onPress();
          },
        }))}
        onDismiss={() => {
          setMenuOpen(false);
        }}
      />
      <GlassHeaderMenu
        open={typeMenuOpen}
        anchor={typeAnchor}
        title={af('typeMenuTitle')}
        items={FILTER_TYPES.map((value) => ({
          key: `type-${value}`,
          label: workTypeLabel(value),
          selected: typeFilter === value,
          onPress: () => {
            hapticSelection();
            setTypeMenuOpen(false);
            onTypeFilter(value);
          },
        }))}
        onDismiss={() => {
          setTypeMenuOpen(false);
        }}
      />
    </View>
  );
}

/** A glass capsule of choices; the grey pill of the tab bar marks the current one. */
function GlassSegments({
  labels,
  index,
  menuIndex,
  hints,
  onIndex,
  onMenu,
}: {
  labels: readonly string[];
  index: number;
  /** This segment carries a chevron, and a tap on it while chosen opens a menu. */
  menuIndex: number;
  hints: readonly (string | undefined)[];
  onIndex: (index: number) => void;
  onMenu: (anchor: GlassMenuAnchor) => void;
}): React.JSX.Element {
  const {
    theme: { isDark, colors },
  } = useTheme();
  const reduced = useReducedMotion();
  const [slots, setSlots] = useState<Readonly<Record<number, { x: number; width: number }>>>({});
  const slot = slots[index];
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const placed = useRef(false);
  const segmentRefs = useRef<Record<number, React.ComponentRef<typeof View> | null>>({});

  useEffect(() => {
    if (slot === undefined) return;
    const still = reduced || !placed.current;
    x.value = still ? slot.x : withSpring(slot.x, TAB_LENS_SPRING);
    width.value = still ? slot.width : withSpring(slot.width, TAB_LENS_SPRING);
    placed.current = true;
  }, [slot, reduced, x, width]);
  const pill = useAnimatedStyle(() => ({
    width: width.value,
    transform: [{ translateX: x.value }],
  }));

  return (
    <FloatingGlassCapsule
      accessibilityRole="tablist"
      testID="works-segments"
      style={styles.segments}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.segmentPill,
          { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(0, 0, 0, 0.09)' },
          pill,
        ]}
      />
      {labels.map((label, i) => (
        <Pressable
          key={i}
          ref={(node) => {
            segmentRefs.current[i] = node;
          }}
          collapsable={false}
          accessibilityRole="tab"
          accessibilityLabel={label}
          accessibilityHint={hints[i]}
          accessibilityState={{ selected: i === index }}
          onLayout={({ nativeEvent: { layout } }) => {
            setSlots((all) => ({ ...all, [i]: { x: layout.x, width: layout.width } }));
          }}
          onPress={() => {
            if (i === index) {
              if (i !== menuIndex) return;
              hapticLight();
              segmentRefs.current[i]?.measureInWindow((x, y, width, height) => {
                onMenu({ x, y, width, height });
              });
              return;
            }
            hapticSelection();
            onIndex(i);
          }}
          style={({ pressed }) => [styles.segment, { opacity: pressed ? 0.72 : 1 }]}
        >
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_TEXT_SCALE}
            style={[styles.segmentText, { color: colors.ink }]}
          >
            {label}
          </Text>
          {i === menuIndex && (
            <SymbolIcon name="chevron.down" size={11} color={colors.ink2} weight="bold" />
          )}
        </Pressable>
      ))}
    </FloatingGlassCapsule>
  );
}

const styles = StyleSheet.create({
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
  },
  heading: {
    position: 'absolute',
    left: 16,
    right: 16,
    height: FLOATING_HEADER_TOP_OFFSET,
  },
  row: {
    position: 'absolute',
    left: 16,
    right: 16,
    height: FLOATING_BUTTON_SIZE,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  // Equal sides keep the middle capsule centred on the page.
  side: {
    flex: 1,
    minWidth: FLOATING_BUTTON_SIZE,
    alignItems: 'flex-start',
  },
  // Search and new: never narrower than the two buttons, so a long type name cannot cover them.
  trailing: {
    minWidth: FLOATING_BUTTON_SIZE * 2,
    alignItems: 'flex-end',
  },
  dot: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
  search: {
    flex: 1,
  },
  searchContent: {
    gap: 8,
    paddingHorizontal: 14,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    fontSize: 16,
  },
  // A long type name or a large text size gives way in the middle, not into the buttons.
  segments: {
    flexShrink: 1,
  },
  segmentPill: {
    position: 'absolute',
    left: 0,
    top: 4,
    bottom: 4,
    borderRadius: (FLOATING_BUTTON_SIZE - 8) / 2,
    borderCurve: 'continuous',
  },
  segment: {
    height: FLOATING_BUTTON_SIZE,
    minWidth: 66,
    paddingHorizontal: 14,
    marginHorizontal: 4,
    flexDirection: 'row',
    flexShrink: 1,
    gap: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentText: {
    fontSize: 16,
    fontWeight: '600',
  },
});
