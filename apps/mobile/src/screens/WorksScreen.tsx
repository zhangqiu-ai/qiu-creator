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
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import { ConnectionPill } from '../components/ConnectionPill';
import { EmptyState } from '../components/EmptyState';
import { TAB_BAR_CLEARANCE } from '../components/LiquidGlassTabBar';
import { NewWorkModal } from '../components/NewWorkModal';
import { StatusBadge } from '../components/StatusBadge';
import { SymbolIcon } from '../components/SymbolIcon';
import { WorkMetaSheet } from '../components/WorkMetaSheet';
import { formatDateTime, useLocale, t } from '../i18n';
import { subscribeArticles } from '../lib/articleFilter';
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
  headerTitle?: string;
  /** Monotonic counter incremented by the navigation bar `+` button to open NewWorkModal. */
  newWorkTrigger?: number;
  /** Monotonic counter incremented by the navigation bar search button to open & focus search. */
  searchTrigger?: number;
}

export function WorksScreen({
  externalProjectId,
  onSelectWork,
  onOpenConnect,
  hideProjectPills = false,
  headerTitle,
  newWorkTrigger = 0,
  searchTrigger = 0,
}: WorksScreenProps): React.JSX.Element {
  const { width } = useWindowDimensions();
  const isPad = width >= 768;
  const numColumns = isPad ? 2 : 1;

  const locale = useLocale();
  const { client, status, changeEpoch, activeServerUrl } = useSession();
  const { theme } = useTheme();
  const { colors, isDark } = theme;

  const [articlesOnly, setArticlesOnly] = useState(false);
  const [articleRequest, setArticleRequest] = useState<{ projectId: string | null }>();
  const [internalProjectId, setInternalProjectId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<WorkStatus | null>(null);
  const [sortBy, setSortBy] = useState<WorksSortBy>('updated_at');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [metaWork, setMetaWork] = useState<WorkListItem | null>(null);

  const searchInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const listRef = useRef<FlatList<WorkListItem>>(null);
  const pillsRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const focusSearchBar = useCallback(() => {
    setSearchOpen(true);
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);
  }, []);

  const handleCancelSearch = useCallback(() => {
    hapticLight();
    setSearchQuery('');
    setSearchOpen(false);
    searchInputRef.current?.blur();
  }, []);

  const lastNewWorkTriggerRef = useRef(newWorkTrigger);
  useEffect(() => {
    if (newWorkTrigger > lastNewWorkTriggerRef.current) {
      lastNewWorkTriggerRef.current = newWorkTrigger;
      setNewModalOpen(true);
    }
  }, [newWorkTrigger]);

  const lastSearchTriggerRef = useRef(searchTrigger);
  useEffect(() => {
    if (searchTrigger > lastSearchTriggerRef.current) {
      lastSearchTriggerRef.current = searchTrigger;
      focusSearchBar();
    }
  }, [searchTrigger, focusSearchBar]);

  useLayoutEffect(() => {
    setArticleRequest(undefined);
  }, [externalProjectId]);

  useLayoutEffect(
    () =>
      subscribeArticles((request) => {
        setArticlesOnly(true);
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

  const statusFilterOptions = STATUS_FILTER_VALUES.map((value) => ({
    value,
    label: value === null ? t('mobile.statusAll') : workStatusLabel(value),
  }));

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
          type: articlesOnly ? 'article' : undefined,
        },
        sortBy,
      ),
    [client, activeProjectId, statusFilter, query, articlesOnly, sortBy, articleRequest],
  );
  const {
    items: works,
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
    query !== '' || statusFilter !== null || articlesOnly || activeProjectId !== null;
  const listData = status === 'unconfigured' ? [] : works;

  const handleOpenFilterSheet = () => {
    hapticLight();
    const toggleSortLabel =
      sortBy === 'updated_at' ? t('mobile.worksSortCreated') : t('mobile.worksSortUpdated');

    if (Platform.OS === 'ios') {
      const options = [
        t('common.cancel'),
        toggleSortLabel,
        ...statusFilterOptions.map((opt) =>
          statusFilter === opt.value ? `✓ ${opt.label}` : opt.label,
        ),
      ];
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options,
          cancelButtonIndex: 0,
        },
        (buttonIndex) => {
          if (buttonIndex === 1) {
            hapticSelection();
            setSortBy((prev) => (prev === 'updated_at' ? 'created_at' : 'updated_at'));
          } else if (buttonIndex >= 2) {
            const chosen = statusFilterOptions[buttonIndex - 2];
            if (chosen !== undefined) {
              hapticSelection();
              setStatusFilter(chosen.value);
            }
          }
        },
      );
    } else {
      setFilterSheetOpen(true);
    }
  };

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
    const snippet = item.match_excerpt ?? item.excerpt ?? null;
    const firstProjectId = item.project_ids?.[0];
    const project = firstProjectId !== undefined ? projectMap.get(firstProjectId) : undefined;
    const pressedBg = isDark ? colors.surfaceElevated : '#F5F5F7';
    let rowSwipeable: SwipeableMethods | null = null;

    return (
      <ReanimatedSwipeable
        friction={2}
        rightThreshold={40}
        overshootRight={false}
        containerStyle={isPad ? styles.cardPad : undefined}
        childrenContainerStyle={isPad ? styles.cardPad : undefined}
        onSwipeableWillOpen={() => {
          if (openSwipeableRef.current !== null && openSwipeableRef.current !== rowSwipeable) {
            openSwipeableRef.current.close();
          }
          openSwipeableRef.current = rowSwipeable;
          hapticLight();
        }}
        renderRightActions={(_progress, _translation, swipeableMethods) => {
          rowSwipeable = swipeableMethods;
          return (
            <Pressable
              onPress={() => {
                handleConfirmSwipeTrash(item, swipeableMethods);
              }}
              accessibilityRole="button"
              accessibilityLabel={trashLabel(locale) + ' · ' + item.title}
              style={({ pressed }) => [
                styles.swipeDeleteAction,
                {
                  backgroundColor: colors.bad,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <SymbolIcon name="trash.fill" size={18} color="#ffffff" weight="medium" />
              <Text style={styles.swipeDeleteText}>{trashLabel(locale)}</Text>
            </Pressable>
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
          delayLongPress={320}
          style={({ pressed }) => [
            styles.card,
            {
              backgroundColor: pressed ? pressedBg : colors.surface,
              transform: [{ scale: pressed ? 0.992 : 1 }],
            },
          ]}
        >
          {thumbUrl !== null && (
            <Image
              source={{ uri: thumbUrl }}
              style={[styles.cardCover, { backgroundColor: colors.sunken }]}
              contentFit="cover"
              transition={180}
            />
          )}
          <View style={styles.cardBody}>
            <View style={styles.cardTopRow}>
              <StatusBadge status={item.status} />
              <Text style={[styles.typeLabel, { color: colors.ink3 }]}>
                {workTypeLabel(item.type)}
              </Text>
              <Text
                style={[styles.timeText, { color: colors.ink3, fontVariant: ['tabular-nums'] }]}
              >
                {sortBy === 'created_at'
                  ? t('mobile.worksCreatedPrefix', { time: formatRelativeTime(item.created_at) })
                  : formatRelativeTime(item.updated_at)}
              </Text>
            </View>

            <Text style={[styles.cardTitle, { color: colors.ink }]} numberOfLines={2}>
              {item.title}
            </Text>

            {snippet !== null && snippet.trim() !== '' && (
              <Text style={[styles.cardExcerpt, { color: colors.ink2 }]} numberOfLines={2}>
                {snippet}
              </Text>
            )}

            {(project !== undefined || item.tags.length > 0) && (
              <View style={styles.cardFooter}>
                {project !== undefined && (
                  <View style={styles.projectTag}>
                    <View
                      style={[styles.projectDot, { backgroundColor: projectColor(project.color) }]}
                    />
                    <Text style={[styles.projectTagText, { color: colors.ink2 }]} numberOfLines={1}>
                      {project.name}
                    </Text>
                  </View>
                )}
                {item.tags.slice(0, 3).map((tag) => (
                  <Text
                    key={tag}
                    style={[styles.tagText, { color: colors.ink3 }]}
                    numberOfLines={1}
                  >
                    #{tag}
                  </Text>
                ))}
              </View>
            )}
          </View>
        </Pressable>
      </ReanimatedSwipeable>
    );
  };

  const hasCustomFilterOrSort = statusFilter !== null || sortBy !== 'updated_at';
  const filterChipLabel =
    statusFilter !== null
      ? workStatusLabel(statusFilter)
      : sortBy === 'created_at'
        ? t('mobile.worksSortCreated')
        : t('mobile.worksSortUpdated');

  const listHeader = (
    <View style={styles.topSection}>
      {headerTitle !== undefined && (
        <View style={styles.padHeaderRow}>
          <Text style={[styles.padTitle, { color: colors.ink }]}>{headerTitle}</Text>
          <View style={styles.padHeaderRight}>
            <ConnectionPill compact onPress={onOpenConnect} />
            <Pressable
              onPress={() => {
                hapticLight();
                focusSearchBar();
              }}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={t('common.search')}
              style={({ pressed }) => [
                styles.padSearchBtn,
                { backgroundColor: pressed ? colors.fill : colors.surface },
              ]}
            >
              <SymbolIcon name="magnifyingglass" size={16} color={colors.accent} weight="medium" />
            </Pressable>
            <Pressable
              onPress={() => {
                hapticLight();
                setNewModalOpen(true);
              }}
              hitSlop={4}
              style={({ pressed }) => [
                styles.newBtn,
                {
                  backgroundColor: colors.accent,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
            >
              <SymbolIcon name="plus" size={15} color={colors.onAccent} weight="semibold" />
              <Text style={[styles.newBtnText, { color: colors.onAccent }]}>
                {t('mobile.worksNewBtn')}
              </Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Single Compact Horizontal Filter Strip (Status/Sort sheet trigger + Project pills) */}
      <ScrollView
        ref={pillsRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.pillsScroll}
        contentContainerStyle={styles.pillsContent}
      >
        <Pressable
          onPress={handleOpenFilterSheet}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={
            sortBy === 'updated_at'
              ? t('mobile.worksSortUpdatedA11y')
              : t('mobile.worksSortCreatedA11y')
          }
          style={({ pressed }) => [
            styles.filterPill,
            {
              backgroundColor: hasCustomFilterOrSort
                ? colors.accentSoft
                : pressed
                  ? colors.fill
                  : colors.surface,
            },
          ]}
        >
          <SymbolIcon
            name="line.3.horizontal.decrease.circle"
            size={13}
            color={hasCustomFilterOrSort ? colors.accent : colors.ink2}
            weight="medium"
          />
          <Text
            style={[
              styles.filterPillText,
              { color: hasCustomFilterOrSort ? colors.accent : colors.ink2 },
            ]}
          >
            {filterChipLabel}
          </Text>
          <SymbolIcon
            name="chevron.down"
            size={10}
            color={hasCustomFilterOrSort ? colors.accent : colors.ink3}
          />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: articlesOnly }}
          hitSlop={6}
          onPress={() => {
            hapticSelection();
            setArticlesOnly((value) => !value);
          }}
          style={({ pressed }) => [
            styles.filterPill,
            {
              backgroundColor: articlesOnly
                ? colors.accent
                : pressed
                  ? colors.fill
                  : colors.surface,
            },
          ]}
        >
          <Text
            style={[styles.filterPillText, { color: articlesOnly ? colors.onAccent : colors.ink2 }]}
          >
            {workTypeLabel('article')}
          </Text>
          {articlesOnly && <SymbolIcon name="xmark" size={11} color={colors.onAccent} />}
        </Pressable>

        {!hideProjectPills && projects.length > 0 && (
          <>
            <Pressable
              onPress={() => {
                hapticSelection();
                setInternalProjectId(null);
              }}
              hitSlop={6}
              style={({ pressed }) => [
                styles.filterPill,
                {
                  backgroundColor:
                    activeProjectId === null
                      ? colors.accent
                      : pressed
                        ? colors.fill
                        : colors.surface,
                },
              ]}
            >
              <Text
                style={[
                  styles.filterPillText,
                  { color: activeProjectId === null ? colors.onAccent : colors.ink2 },
                ]}
              >
                {t('mobile.worksAllProjects')}
              </Text>
            </Pressable>
            {projects.map((p) => {
              const active = activeProjectId === p.id;
              return (
                <Pressable
                  key={p.id}
                  onPress={() => {
                    hapticSelection();
                    setInternalProjectId(p.id);
                  }}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.filterPill,
                    {
                      backgroundColor: active
                        ? colors.accent
                        : pressed
                          ? colors.fill
                          : colors.surface,
                    },
                  ]}
                >
                  <View style={[styles.projectDot, { backgroundColor: projectColor(p.color) }]} />
                  <Text
                    style={[
                      styles.filterPillText,
                      { color: active ? colors.onAccent : colors.ink2 },
                    ]}
                  >
                    {p.name}
                  </Text>
                  <Text
                    style={[
                      styles.pillCount,
                      {
                        color: active ? colors.onAccent : colors.ink3,
                        fontVariant: ['tabular-nums'],
                      },
                    ]}
                  >
                    {p.work_count}
                  </Text>
                </Pressable>
              );
            })}
          </>
        )}
      </ScrollView>
    </View>
  );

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
        <ActivityIndicator color={colors.accent} />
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
        title={hasActiveFilter ? t('mobile.worksEmptyFilterTitle') : t('mobile.worksEmptyAllTitle')}
        description={
          hasActiveFilter ? t('mobile.worksEmptyFilterDesc') : t('mobile.worksEmptyAllDesc')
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

  const bottomClearance = headerTitle === undefined ? TAB_BAR_CLEARANCE : 0;
  const showStickySearch = searchOpen || searchQuery !== '';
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
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      {showStickySearch && (
        <View
          style={[
            styles.stickySearchBar,
            {
              backgroundColor: colors.bg,
              borderBottomColor: colors.line,
              borderBottomWidth: theme.hairline,
            },
          ]}
        >
          <View style={[styles.searchBox, { backgroundColor: colors.fill }]}>
            <SymbolIcon name="magnifyingglass" size={15} color={colors.ink3} />
            <TextInput
              ref={searchInputRef}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={t('mobile.worksSearchPlaceholder')}
              placeholderTextColor={colors.ink3}
              style={[styles.searchInput, { color: colors.ink }]}
              clearButtonMode="while-editing"
              returnKeyType="search"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
          <Pressable
            onPress={handleCancelSearch}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('common.cancel')}
            style={({ pressed }) => [styles.cancelSearchBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Text style={[styles.cancelSearchText, { color: colors.accent }]}>
              {t('common.cancel')}
            </Text>
          </Pressable>
        </View>
      )}

      <FlatList
        key={`works-cols-${numColumns}`}
        ref={listRef}
        data={listData}
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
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
                <ActivityIndicator color={colors.accent} />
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
                  <Text style={{ color: colors.accent }}>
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
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustsScrollIndicatorInsets
        scrollIndicatorInsets={{ bottom: bottomClearance }}
        keyboardDismissMode="on-drag"
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: bottomClearance + (showNotice ? 80 : 32) },
          listData.length === 0 && styles.listContentEmpty,
        ]}
        columnWrapperStyle={numColumns > 1 ? styles.columnWrap : undefined}
        refreshControl={
          <RefreshControl
            refreshing={phase === 'refresh'}
            onRefresh={handleRefresh}
            tintColor={colors.accent}
          />
        }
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
              <Text style={{ color: colors.accent, fontWeight: '600' }}>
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

      {/* Non-iOS Fallback Filter & Sort Sheet */}
      <Modal
        visible={filterSheetOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setFilterSheetOpen(false);
        }}
      >
        <Pressable
          style={[styles.sheetBackdrop, { backgroundColor: colors.scrim }]}
          onPress={() => {
            setFilterSheetOpen(false);
          }}
        >
          <View style={[styles.sheetCard, { backgroundColor: colors.surface }]}>
            <Pressable
              onPress={() => {
                hapticSelection();
                setSortBy((prev) => (prev === 'updated_at' ? 'created_at' : 'updated_at'));
                setFilterSheetOpen(false);
              }}
              style={({ pressed }) => [
                styles.sheetOption,
                { backgroundColor: pressed ? colors.fill : 'transparent' },
              ]}
            >
              <Text style={[styles.sheetOptionText, { color: colors.accent }]}>
                {sortBy === 'updated_at'
                  ? t('mobile.worksSortCreated')
                  : t('mobile.worksSortUpdated')}
              </Text>
            </Pressable>
            {statusFilterOptions.map((opt) => (
              <Pressable
                key={opt.value ?? 'all'}
                onPress={() => {
                  hapticSelection();
                  setStatusFilter(opt.value);
                  setFilterSheetOpen(false);
                }}
                style={({ pressed }) => [
                  styles.sheetOption,
                  {
                    borderTopColor: colors.line,
                    borderTopWidth: theme.hairline,
                    backgroundColor: pressed ? colors.fill : 'transparent',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.sheetOptionText,
                    {
                      color: statusFilter === opt.value ? colors.accent : colors.ink,
                      fontWeight: statusFilter === opt.value ? '600' : '500',
                    },
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() => {
                setFilterSheetOpen(false);
              }}
              style={({ pressed }) => [
                styles.sheetOption,
                {
                  borderTopColor: colors.line,
                  borderTopWidth: theme.hairline,
                  backgroundColor: pressed ? colors.fill : 'transparent',
                },
              ]}
            >
              <Text style={[styles.sheetOptionText, { color: colors.ink3, fontWeight: '600' }]}>
                {t('common.cancel')}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topSection: {
    paddingTop: 4,
    paddingBottom: 4,
    gap: 10,
  },
  padHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingTop: 6,
  },
  padTitle: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  padHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  padSearchBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  newBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  stickySearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    minHeight: 36,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 7,
  },
  cancelSearchBtn: {
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  cancelSearchText: {
    fontSize: 15.5,
    fontWeight: '500',
  },
  pillsScroll: {
    marginHorizontal: -16,
  },
  pillsContent: {
    paddingHorizontal: 16,
    gap: 8,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    minHeight: 32,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  filterPillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  pillCount: {
    fontSize: 11.5,
    fontWeight: '500',
    opacity: 0.78,
  },
  center: {
    flex: 1,
    minHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 12,
  },
  listContentEmpty: {
    flexGrow: 1,
  },
  columnWrap: {
    gap: 12,
  },
  card: {
    borderRadius: 20,
    borderCurve: 'continuous',
    overflow: 'hidden',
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
  swipeDeleteAction: {
    width: 114,
    paddingHorizontal: 8,
    marginLeft: 8,
    borderRadius: 20,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  swipeDeleteText: {
    textAlign: 'center',
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  cardCover: {
    width: '100%',
    height: 156,
  },
  cardBody: {
    padding: 16,
    gap: 7,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  typeLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  timeText: {
    marginLeft: 'auto',
    fontSize: 12,
  },
  cardTitle: {
    fontSize: 16.5,
    fontWeight: '600',
    lineHeight: 22,
    letterSpacing: -0.2,
  },
  cardExcerpt: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  projectTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  projectDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  projectTagText: {
    fontSize: 12,
    fontWeight: '500',
    maxWidth: 120,
  },
  tagText: {
    fontSize: 12,
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: 16,
    paddingBottom: 32,
  },
  sheetCard: {
    borderRadius: 20,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  sheetOption: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  sheetOptionText: {
    fontSize: 16,
    fontWeight: '500',
  },
});
