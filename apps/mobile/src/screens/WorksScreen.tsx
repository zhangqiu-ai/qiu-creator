import type { Project, WorkDetail, WorkListItem, WorkStatus } from '@qiu-creator/contracts';
import { Image } from 'expo-image';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  type TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ConnectionPill } from '../components/ConnectionPill';
import { EmptyState } from '../components/EmptyState';
import type { GlassMenuEntry } from '../components/GlassHeaderMenu';
import { DOCK_VEIL_RISE, tabClearance } from '../components/LiquidGlassTabBar';
import { NewWorkModal } from '../components/NewWorkModal';
import { ProgressiveBlurOverlay } from '../components/ProgressiveBlurOverlay';
import { SymbolIcon } from '../components/SymbolIcon';
import { WorkMetaSheet } from '../components/WorkMetaSheet';
import { WorksHeader, worksHeaderClearance } from '../components/WorksHeader';
import { formatDateTime, useLocale, t } from '../i18n';
import { af } from '../i18n/aiFill';
import { subscribeArticles } from '../lib/articleFilter';
import {
  FILTER_TYPES,
  rememberType,
  rememberedType,
  toggleType,
  type FilterType,
} from '../lib/worksType';
import { formatApiError } from '../lib/client';
import { rewriteMediaOrigin } from '../lib/endpointRouter';
import { formatRelativeTime, projectColor, workStatusLabel, workTypeLabel } from '../lib/format';
import {
  hapticError,
  hapticLight,
  hapticMedium,
  hapticSelection,
  hapticSuccess,
  hapticWarning,
} from '../lib/haptics';
import { headerVeil } from '../lib/progressiveVeil';
import { cardSnippet, cardTags } from '../lib/worksCard';
import { createWorksFeed, InvalidWorksCursor, type WorksSortBy } from '../lib/worksFeed';
import {
  pickCopy,
  trashConfirmed,
  trashConflict,
  trashDescription,
  trashFailed,
  trashLabel,
} from '../lib/workTrash';
import { useSession } from '../state/session';
import { chatPalette } from '../theme/chatPalette';
import { useTheme } from '../theme/theme';

const STATUS_FILTER_VALUES: readonly (WorkStatus | null)[] = [
  null,
  'drafting',
  'in_review',
  'ready',
  'published',
];

export interface WorksScreenProps {
  /** On iPad Split View, project filter may be driven by the left sidebar. */
  externalProjectId?: string | null;
  onSelectWork: (workId: string) => void;
  onOpenConnect?: () => void;
  hideProjectPills?: boolean;
  /** iPad: the page sits inside the split view and shows its title in the content. */
  headerTitle?: string;
  /** Monotonic counter: each increase opens NewWorkModal. */
  newWorkTrigger?: number;
}

export function WorksScreen({
  externalProjectId,
  onSelectWork,
  onOpenConnect,
  hideProjectPills = false,
  headerTitle,
  newWorkTrigger = 0,
}: WorksScreenProps): React.JSX.Element {
  const { width, fontScale } = useWindowDimensions();
  // At the accessibility text sizes one line no longer holds even the status.
  const hugeText = fontScale > 1.6;
  const insets = useSafeAreaInsets();
  const [listWidth, setListWidth] = useState(width);
  const numColumns = listWidth >= 720 ? 2 : 1;

  const locale = useLocale();
  const { client, status, changeEpoch, activeServerUrl } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;
  // The Bot page's colours: cards are as quiet on the page as its bubbles.
  const chat = chatPalette(theme.isDark);
  const canvas = chat.canvas;
  const cardSurface = chat.assistantBubble;
  const cardPressedSurface = theme.isDark ? '#2C2C2E' : '#EAEAEB';
  const topInset = headerTitle === undefined ? insets.top : 0;
  const headerClearance = worksHeaderClearance(topInset);

  const [typeFilter, setTypeFilterState] = useState<FilterType | null>(null);
  const setTypeFilter = useCallback((value: FilterType | null) => {
    if (value !== null) rememberType(value);
    setTypeFilterState(value);
  }, []);
  const [articleRequest, setArticleRequest] = useState<{ projectId: string | null }>();
  const [internalProjectId, setInternalProjectId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<WorkStatus | null>(null);
  const [sortBy, setSortBy] = useState<WorksSortBy>('updated_at');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [metaWork, setMetaWork] = useState<WorkListItem | null>(null);

  const searchInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const listRef = useRef<FlatList<WorkListItem>>(null);
  const pillsRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const handleCancelSearch = useCallback(() => {
    hapticLight();
    setSearchQuery('');
    setSearchOpen(false);
    searchInputRef.current?.blur();
  }, []);

  const lastNewWorkTriggerRef = useRef(0);
  useEffect(() => {
    if (newWorkTrigger > lastNewWorkTriggerRef.current) {
      lastNewWorkTriggerRef.current = newWorkTrigger;
      setNewModalOpen(true);
    }
  }, [newWorkTrigger]);

  useLayoutEffect(() => {
    setArticleRequest(undefined);
  }, [externalProjectId]);

  useLayoutEffect(
    () =>
      subscribeArticles((request) => {
        setTypeFilter('article');
        setSearchOpen(false);
        setSearchQuery('');
        setStatusFilter(null);
        setSortBy('updated_at');
        setInternalProjectId(request.projectId);
        setArticleRequest(request);
        pillsRef.current?.scrollTo({ x: 0, animated: false });
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
      }),
    [],
  );

  const activeProjectId =
    externalProjectId === undefined
      ? internalProjectId
      : articleRequest !== undefined
        ? articleRequest.projectId
        : externalProjectId;

  const query = searchQuery.trim();
  const feed = useMemo(
    () =>
      createWorksFeed(
        (params) => client.works.list(params),
        () => client.projects.list(),
        {
          project_id: activeProjectId ?? undefined,
          status: statusFilter ?? undefined,
          q: query || undefined,
          type: typeFilter ?? undefined,
        },
        sortBy,
      ),
    [client, activeProjectId, statusFilter, query, typeFilter, sortBy, articleRequest],
  );
  const {
    items: works,
    away,
    projects,
    phase,
    next,
    failure,
    notice,
  } = useSyncExternalStore(feed.subscribe, feed.snapshot);
  const loading = phase === 'initial';
  const error =
    failure?.error instanceof InvalidWorksCursor
      ? t('mobile.worksLoadFailedTitle')
      : failure
        ? formatApiError(failure.error)
        : null;

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    openSwipeableRef.current?.close();
    openSwipeableRef.current = null;
    return feed.cancel;
  }, [feed]);

  useEffect(() => {
    if (status === 'unconfigured') return;
    const timer = setTimeout(
      () => {
        void feed.refresh();
      },
      query ? 180 : 0,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [feed, status, changeEpoch, query]);

  useEffect(() => {
    if (notice === null || notice === 'new') return;
    const timer = setTimeout(feed.dismissNotice, 2600);
    return () => {
      clearTimeout(timer);
    };
  }, [feed, notice]);

  const handleRefresh = () => {
    hapticLight();
    if (status !== 'unconfigured') void feed.refresh(true);
  };

  const handleWorkCreated = (created: WorkDetail) => {
    setNewModalOpen(false);
    void feed.refresh();
    onSelectWork(created.id);
  };

  const projectMap = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const hasActiveFilter =
    query !== '' || statusFilter !== null || typeFilter !== null || activeProjectId !== null;
  const listData = status === 'unconfigured' ? [] : works;

  const executeSwipeTrash = async (item: WorkListItem, swipeable: SwipeableMethods) => {
    try {
      const result = await trashConfirmed(client.works, item.id, item.current_revision_id);
      if (result === 'busy') return;
      if (result === 'conflict') {
        hapticWarning();
        Alert.alert(t('mobile.conflictAlertTitle'), trashConflict(locale), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('mobile.worksRefresh'), onPress: handleRefresh },
        ]);
        return;
      }
      hapticSuccess();
      void feed.remove(item.id);
    } catch (err) {
      hapticError();
      Alert.alert(trashFailed(locale), formatApiError(err));
    } finally {
      swipeable.close();
      if (openSwipeableRef.current === swipeable) openSwipeableRef.current = null;
    }
  };

  const handleConfirmSwipeTrash = (item: WorkListItem, swipeable: SwipeableMethods) => {
    hapticWarning();
    Alert.alert(
      trashLabel(locale),
      trashDescription(locale, item, [
        workTypeLabel(item.type),
        workStatusLabel(item.status),
        ...(item.project_ids ?? []).flatMap((id) => projectMap.get(id)?.name ?? []),
        formatDateTime(new Date(item.updated_at)),
      ]),
      [
        {
          text: t('common.cancel'),
          style: 'cancel',
          onPress: () => {
            swipeable.close();
          },
        },
        {
          text: trashLabel(locale),
          style: 'destructive',
          onPress: () => {
            void executeSwipeTrash(item, swipeable);
          },
        },
      ],
    );
  };

  const renderCard = ({ item }: { item: WorkListItem }) => {
    const thumbUrl =
      item.card_image?.url != null
        ? rewriteMediaOrigin(item.card_image.url, activeServerUrl)
        : null;
    const projectNames = (item.project_ids ?? []).flatMap((id) => projectMap.get(id)?.name ?? []);
    const firstProjectId = item.project_ids?.[0];
    const project = firstProjectId !== undefined ? projectMap.get(firstProjectId) : undefined;
    const statusColor =
      item.status === 'published'
        ? colors.ok
        : item.status === 'in_review'
          ? colors.warn
          : colors.ink2;
    const title = item.title.trim() || t('mobile.untitledWork');
    const snippet = cardSnippet(item, { hasCover: thumbUrl !== null, searching: query !== '' });
    let rowSwipeable: SwipeableMethods | null = null;

    return (
      <ReanimatedSwipeable
        friction={2}
        rightThreshold={40}
        overshootRight={false}
        containerStyle={[styles.swipeContainer, numColumns > 1 && styles.cardPad]}
        childrenContainerStyle={numColumns > 1 ? styles.cardPad : undefined}
        onSwipeableWillOpen={() => {
          if (openSwipeableRef.current !== null && openSwipeableRef.current !== rowSwipeable) {
            openSwipeableRef.current.close();
          }
          openSwipeableRef.current = rowSwipeable;
          hapticLight();
        }}
        renderRightActions={(progress, _translation, swipeableMethods) => {
          rowSwipeable = swipeableMethods;
          return (
            <SwipeTrash
              progress={progress}
              title={title}
              onPress={() => {
                handleConfirmSwipeTrash(item, swipeableMethods);
              }}
            />
          );
        }}
      >
        <Pressable
          onPress={() => {
            if (openSwipeableRef.current !== null) {
              openSwipeableRef.current.close();
              openSwipeableRef.current = null;
            }
            hapticSelection();
            onSelectWork(item.id);
          }}
          onLongPress={() => {
            hapticMedium();
            setMetaWork(item);
          }}
          accessibilityRole="button"
          delayLongPress={320}
          style={({ pressed }) => [
            styles.card,
            { backgroundColor: pressed ? cardPressedSurface : cardSurface },
          ]}
        >
          <View style={styles.cardBody}>
            <Text style={[styles.cardTitle, { color: colors.ink }]} numberOfLines={2}>
              {title}
            </Text>
            {snippet !== null && (
              <Text style={[styles.cardExcerpt, { color: colors.ink2 }]} numberOfLines={1}>
                {snippet}
              </Text>
            )}
            <View style={[styles.cardMeta, hugeText && styles.cardMetaHuge]}>
              {item.status === 'published' && (
                <SymbolIcon
                  name="checkmark.circle.fill"
                  size={13}
                  color={statusColor}
                  weight="semibold"
                />
              )}
              <Text
                style={[styles.metaText, { color: colors.ink2 }]}
                numberOfLines={hugeText ? 2 : 1}
              >
                <Text style={{ color: statusColor, fontWeight: '600' }}>
                  {workStatusLabel(item.status)}
                </Text>
                {project !== undefined && (
                  <>
                    {'  '}
                    <Text style={{ color: projectColor(project.color) }}>●</Text> {project.name}
                  </>
                )}
                {'  '}
                {[
                  workTypeLabel(item.type),
                  ...cardTags(item.tags, projectNames).map((tag) => `#${tag}`),
                ].join('  ')}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.timeText, hugeText && styles.timeTextHuge, { color: colors.ink2 }]}
              >
                {sortBy === 'created_at'
                  ? t('mobile.worksCreatedPrefix', { time: formatRelativeTime(item.created_at) })
                  : formatRelativeTime(item.updated_at)}
              </Text>
            </View>
          </View>
          {thumbUrl !== null && (
            <Image
              source={{ uri: thumbUrl }}
              style={[styles.cardCover, { backgroundColor: colors.sunken }]}
              contentFit="cover"
              transition={180}
            />
          )}
        </Pressable>
      </ReanimatedSwipeable>
    );
  };

  const menuItems: GlassMenuEntry[] = [
    ...(['updated_at', 'created_at'] as const).map((value) => ({
      key: value,
      label: t(value === 'updated_at' ? 'mobile.worksSortUpdated' : 'mobile.worksSortCreated'),
      selected: sortBy === value,
      onPress: () => {
        setSortBy(value);
      },
    })),
    ...STATUS_FILTER_VALUES.map((value, index) => ({
      key: value ?? 'all',
      label: value === null ? t('mobile.statusAll') : workStatusLabel(value),
      selected: statusFilter === value,
      group: index === 0,
      onPress: () => {
        setStatusFilter(value);
      },
    })),
    // The search field takes the place of the segments, so the choice moves in here.
    ...(searchOpen
      ? FILTER_TYPES.map((value, index) => ({
          key: `type-${value}`,
          label: workTypeLabel(value),
          selected: typeFilter === value,
          group: index === 0,
          onPress: () => {
            setTypeFilter(toggleType(typeFilter, value));
          },
        }))
      : []),
  ];
  const filterSummary = [
    t(sortBy === 'updated_at' ? 'mobile.worksSortUpdated' : 'mobile.worksSortCreated'),
    statusFilter === null ? t('mobile.statusAll') : workStatusLabel(statusFilter),
    ...(searchOpen && typeFilter !== null ? [workTypeLabel(typeFilter)] : []),
  ].join(', ');

  const listHeader = (
    <View style={styles.topSection}>
      {headerTitle !== undefined && (
        <View style={styles.padTitleRow}>
          <Text numberOfLines={1} style={[styles.padTitle, { color: colors.ink }]}>
            {headerTitle}
          </Text>
          <ConnectionPill compact onPress={onOpenConnect} />
        </View>
      )}
      {!hideProjectPills && projects.length > 0 && (
        <ScrollView
          ref={pillsRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.pillsScroll}
          contentContainerStyle={styles.pillsContent}
          keyboardShouldPersistTaps="handled"
        >
          <FilterPill
            label={pickCopy(locale, { zhHant: '全部項目', zhHans: '全部项目', en: 'All projects' })}
            selected={activeProjectId === null}
            onPress={() => {
              hapticSelection();
              setInternalProjectId(null);
            }}
          />
          {projects.map((project) => (
            <FilterPill
              key={project.id}
              label={project.name}
              count={project.work_count}
              dot={projectColor(project.color)}
              selected={activeProjectId === project.id}
              onPress={() => {
                hapticSelection();
                setInternalProjectId(project.id);
              }}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );

  // Only the type is narrowing the list: say so rather than "no match".
  const onlyTypeFilter =
    typeFilter !== null && query === '' && statusFilter === null && activeProjectId === null;
  const listEmpty =
    status === 'unconfigured' ? (
      <EmptyState
        icon="laptopcomputer"
        title={t('mobile.worksEmptyDisconnectedTitle')}
        description={t('mobile.worksEmptyDisconnectedDesc')}
        actionLabel={t('mobile.worksGoConnect')}
        onAction={onOpenConnect}
      />
    ) : loading && works.length === 0 ? (
      <View style={styles.center}>
        <ActivityIndicator color={colors.ink} />
      </View>
    ) : error !== null && works.length === 0 ? (
      <EmptyState
        icon="exclamationmark.triangle.fill"
        title={t('mobile.worksLoadFailedTitle')}
        description={error}
        actionLabel={t('mobile.worksRefresh')}
        onAction={handleRefresh}
      />
    ) : (
      <EmptyState
        icon="doc.text"
        title={
          typeFilter !== null
            ? af(onlyTypeFilter ? 'typeEmptyTitle' : 'typeEmptyFilterTitle', {
                type: workTypeLabel(typeFilter),
              })
            : hasActiveFilter
              ? t('mobile.worksEmptyFilterTitle')
              : t('mobile.worksEmptyAllTitle')
        }
        description={
          onlyTypeFilter
            ? af('typeEmptyDesc')
            : hasActiveFilter
              ? t('mobile.worksEmptyFilterDesc')
              : t('mobile.worksEmptyAllDesc')
        }
        actionLabel={!hasActiveFilter ? t('mobile.worksNewBtn') : undefined}
        onAction={
          !hasActiveFilter
            ? () => {
                setNewModalOpen(true);
              }
            : undefined
        }
      />
    );

  // Notices and the end of the list rest above the veil under the tab bar, not in it.
  const bottomClearance =
    headerTitle === undefined ? tabClearance(insets.bottom) + DOCK_VEIL_RISE - 12 : 0;
  const noticeText =
    notice === 'new'
      ? pickCopy(locale, {
          zhHant: '有新作品，回到頂部',
          zhHans: '有新作品，回到顶部',
          en: 'New works · Back to top',
        })
      : notice === 'updated'
        ? pickCopy(locale, { zhHant: '作品已更新', zhHans: '作品已更新', en: 'Works updated' })
        : pickCopy(locale, { zhHant: '已是最新', zhHans: '已是最新', en: 'Up to date' });
  const refreshFailed = failure?.action === 'refresh' && listData.length > 0;
  const moreFailed = failure?.action === 'more';
  const showNotice = refreshFailed || (notice !== null && !moreFailed);

  return (
    <View
      style={[styles.root, { backgroundColor: canvas }]}
      onLayout={({ nativeEvent }) => {
        if (nativeEvent.layout.width > 0) setListWidth(nativeEvent.layout.width);
      }}
    >
      <FlatList
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        key={`works-cols-${numColumns}`}
        ref={listRef}
        data={listData}
        maintainVisibleContentPosition={away ? { minIndexForVisible: 0 } : undefined}
        onScroll={({ nativeEvent }) => {
          feed.setAway(nativeEvent.contentOffset.y > 24);
        }}
        scrollEventThrottle={32}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (listData.length > 0) void feed.more();
        }}
        ListFooterComponent={
          listData.length > 0 && next !== null ? (
            <View style={styles.footer}>
              {phase === 'more' ? (
                <ActivityIndicator color={colors.ink} />
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={phase !== 'idle' || refreshFailed}
                  onPress={() => {
                    void feed.more(true);
                  }}
                  style={styles.footerAction}
                >
                  {moreFailed && <Text style={{ color: colors.bad }}>{error}</Text>}
                  <Text style={{ color: colors.ink }}>
                    {moreFailed ? t('common.retry') : t('assets.loadMore')}
                  </Text>
                </Pressable>
              )}
            </View>
          ) : undefined
        }
        numColumns={numColumns}
        keyExtractor={(item) => item.id}
        renderItem={renderCard}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustsScrollIndicatorInsets={false}
        scrollIndicatorInsets={{ top: headerClearance, bottom: bottomClearance }}
        keyboardDismissMode="on-drag"
        contentContainerStyle={[
          styles.listContent,
          { paddingTop: headerClearance },
          { paddingBottom: bottomClearance + (showNotice ? 80 : 12) },
          listData.length === 0 && styles.listContentEmpty,
        ]}
        columnWrapperStyle={numColumns > 1 ? styles.columnWrap : undefined}
        refreshControl={
          <RefreshControl
            refreshing={phase === 'refresh'}
            onRefresh={handleRefresh}
            tintColor={colors.ink}
            progressViewOffset={headerClearance}
          />
        }
      />

      <ProgressiveBlurOverlay
        edge="top"
        canvasColor={canvas}
        {...headerVeil(topInset)}
        pictures
        style={styles.topBlur}
      />
      <WorksHeader
        topInset={topInset}
        locale={locale}
        title={headerTitle ?? t('mobile.headerWorks')}
        typeFilter={typeFilter}
        shownType={typeFilter ?? rememberedType()}
        onTypeFilter={setTypeFilter}
        menuItems={menuItems}
        filtered={
          statusFilter !== null || sortBy !== 'updated_at' || (searchOpen && typeFilter !== null)
        }
        filterSummary={filterSummary}
        searching={searchOpen}
        query={searchQuery}
        onQuery={setSearchQuery}
        searchInputRef={searchInputRef}
        onSearch={() => {
          setSearchOpen(true);
        }}
        onCancelSearch={handleCancelSearch}
        onNew={() => {
          setNewModalOpen(true);
        }}
      />

      {status !== 'unconfigured' && showNotice && (
        <View
          style={[
            styles.notice,
            {
              bottom: bottomClearance + 12,
              backgroundColor: colors.surfaceElevated,
              borderColor: colors.line,
            },
          ]}
        >
          {refreshFailed || notice === 'new' ? (
            <Pressable
              accessibilityRole="button"
              style={styles.noticeAction}
              onPress={
                refreshFailed
                  ? handleRefresh
                  : () => {
                      feed.reveal();
                      listRef.current?.scrollToOffset({ offset: 0, animated: true });
                    }
              }
            >
              {refreshFailed && (
                <Text style={{ color: colors.bad, flexShrink: 1 }} numberOfLines={2}>
                  {t('mobile.worksLoadFailedTitle')} · {error}
                </Text>
              )}
              <Text style={{ color: colors.ink, fontWeight: '600' }}>
                {refreshFailed ? t('common.retry') : noticeText}
              </Text>
            </Pressable>
          ) : (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.noticeText, { color: colors.ink }]}
            >
              {noticeText}
            </Text>
          )}
        </View>
      )}

      <NewWorkModal
        visible={newModalOpen}
        projects={projects}
        defaultProjectId={activeProjectId}
        onClose={() => {
          setNewModalOpen(false);
        }}
        onCreated={handleWorkCreated}
      />

      <WorkMetaSheet
        visible={metaWork !== null}
        work={metaWork}
        projects={projects}
        onClose={() => {
          setMetaWork(null);
        }}
        onRefreshList={handleRefresh}
        onUpdated={() => {
          void feed.refresh();
        }}
        onTrashed={(trashedId) => {
          setMetaWork(null);
          void feed.remove(trashedId);
        }}
      />
    </View>
  );
}

/** The red action behind a card. Hidden while the card is closed: it would show at its corners. */
function SwipeTrash({
  progress,
  title,
  onPress,
}: {
  progress: SharedValue<number>;
  title: string;
  onPress: () => void;
}): React.JSX.Element {
  const locale = useLocale();
  const {
    theme: { colors, isDark },
  } = useTheme();
  // The dark theme's red is a light one: black reads on it, white does not.
  const label = chatPalette(isDark).canvas;
  const shown = useAnimatedStyle(() => ({ opacity: progress.value > 0 ? 1 : 0 }));
  return (
    <Animated.View style={[styles.swipeDelete, shown]}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={trashLabel(locale) + ' · ' + title}
        style={({ pressed }) => [
          styles.swipeDeleteAction,
          { backgroundColor: colors.bad, opacity: pressed ? 0.85 : 1 },
        ]}
      >
        <SymbolIcon name="trash.fill" size={18} color={label} weight="medium" />
        <Text style={[styles.swipeDeleteText, { color: label }]}>{trashLabel(locale)}</Text>
      </Pressable>
    </Animated.View>
  );
}

function FilterPill({
  label,
  selected,
  onPress,
  dot,
  count,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  dot?: string;
  count?: number;
}): React.JSX.Element {
  const {
    theme: { colors, v2, isDark },
  } = useTheme();
  const tint = selected ? v2.onActionPrimary : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      hitSlop={{ top: 4, bottom: 4 }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.filterPill,
        {
          backgroundColor: selected
            ? v2.actionPrimary
            : pressed
              ? v2.bgSelected
              : chatPalette(isDark).assistantBubble,
          opacity: selected && pressed ? 0.75 : 1,
        },
      ]}
    >
      {dot && <View style={[styles.projectDot, { backgroundColor: dot }]} />}
      <Text style={[styles.filterPillText, { color: tint }]}>{label}</Text>
      {count !== undefined && (
        <Text style={[styles.pillCount, { color: selected ? tint : colors.ink2 }]}>{count}</Text>
      )}
    </Pressable>
  );
}

const CARD_COVER = 96;
const CARD_PAD = 10;
const CARD_RADIUS = 24;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topSection: {
    paddingBottom: 8,
    gap: 8,
  },
  padTitleRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  topBlur: {
    zIndex: 1,
  },
  padTitle: {
    flexShrink: 1,
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  pillsScroll: {
    marginHorizontal: -16,
  },
  pillsContent: {
    paddingHorizontal: 16,
    alignItems: 'center',
    minHeight: 44,
    gap: 8,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    minHeight: 36,
    minWidth: 44,
    justifyContent: 'center',
    borderRadius: 9999,
    borderCurve: 'continuous',
  },
  filterPillText: {
    fontSize: 14,
    fontWeight: '500',
  },
  pillCount: {
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  center: {
    flex: 1,
    minHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingHorizontal: 16,
  },
  listContentEmpty: {
    flexGrow: 1,
  },
  columnWrap: {
    gap: 14,
  },
  swipeContainer: {
    marginBottom: 8,
    overflow: 'visible',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: CARD_COVER + 2 * CARD_PAD,
    padding: CARD_PAD,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
  },
  cardPad: {
    flex: 1,
  },
  footer: {
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  footerAction: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  notice: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '92%',
    borderCurve: 'continuous',
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
  },
  noticeAction: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minHeight: 44,
    alignItems: 'center',
  },
  noticeText: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  swipeDelete: {
    width: 106,
    marginLeft: 8,
  },
  swipeDeleteAction: {
    flex: 1,
    paddingHorizontal: 8,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  swipeDeleteText: {
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '600',
  },
  cardCover: {
    width: CARD_COVER,
    height: CARD_COVER,
    borderRadius: CARD_RADIUS - CARD_PAD,
    borderCurve: 'continuous',
  },
  cardBody: {
    flex: 1,
    gap: 6,
    paddingLeft: 6,
  },
  cardMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaText: {
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  timeText: {
    marginLeft: 'auto',
    paddingLeft: 8,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  cardMetaHuge: {
    flexWrap: 'wrap',
  },
  timeTextHuge: {
    flexBasis: '100%',
    marginLeft: 0,
    paddingLeft: 0,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 23,
    letterSpacing: -0.2,
  },
  cardExcerpt: {
    fontSize: 15,
    lineHeight: 21,
  },
  projectDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
