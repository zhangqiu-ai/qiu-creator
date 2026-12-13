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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ConnectionPill } from '../components/ConnectionPill';
import { EmptyState } from '../components/EmptyState';
import {
  FLOATING_BUTTON_SIZE,
  FLOATING_HEADER_TOP_OFFSET,
  FloatingGlassButton,
} from '../components/FloatingGlassButton';
import { tabClearance } from '../components/LiquidGlassTabBar';
import { NewWorkModal } from '../components/NewWorkModal';
import { ProgressiveBlurOverlay } from '../components/ProgressiveBlurOverlay';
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
  const insets = useSafeAreaInsets();
  const [listWidth, setListWidth] = useState(width);
  const numColumns = listWidth >= 720 ? 2 : 1;

  const locale = useLocale();
  const { client, status, changeEpoch, activeServerUrl } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;
  const canvas = theme.isDark ? '#000000' : '#FCFCFC';
  const cardSurface = theme.isDark ? '#1C1C1E' : '#FFFFFF';
  const cardPressedSurface = theme.isDark ? '#262628' : '#F7F7F8';
  const cardBorderColor = theme.isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.06)';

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

  const lastNewWorkTriggerRef = useRef(0);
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
    const snippet = (item.match_excerpt ?? item.excerpt)?.trim();
    const firstProjectId = item.project_ids?.[0];
    const project = firstProjectId !== undefined ? projectMap.get(firstProjectId) : undefined;
    const isPublished = item.status === 'published';
    const statusColor = isPublished
      ? colors.ok
      : item.status === 'in_review'
        ? colors.warn
        : colors.ink2;
    const publishedBorderColor = theme.isDark
      ? 'rgba(100, 200, 155, 0.28)'
      : 'rgba(26, 110, 79, 0.22)';
    const title = item.title.trim() || t('mobile.untitledWork');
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
        renderRightActions={(_progress, _translation, swipeableMethods) => {
          rowSwipeable = swipeableMethods;
          return (
            <Pressable
              onPress={() => {
                handleConfirmSwipeTrash(item, swipeableMethods);
              }}
              accessibilityRole="button"
              accessibilityLabel={trashLabel(locale) + ' · ' + title}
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
          accessibilityRole="button"
          delayLongPress={320}
          style={({ pressed }) => [
            styles.card,
            {
              backgroundColor: pressed ? cardPressedSurface : cardSurface,
              borderColor: isPublished ? publishedBorderColor : cardBorderColor,
              shadowOpacity: theme.isDark ? 0.24 : 0.05,
            },
          ]}
        >
          {isPublished && (
            <View
              pointerEvents="none"
              style={[styles.publishedAccentBar, { backgroundColor: colors.ok }]}
            />
          )}
          <View style={styles.cardMain}>
            <View style={styles.cardBody}>
              <Text style={[styles.cardTitle, { color: colors.ink }]} numberOfLines={2}>
                {title}
              </Text>
              {snippet !== undefined && snippet !== '' && snippet !== title && (
                <Text style={[styles.cardExcerpt, { color: colors.ink2 }]} numberOfLines={2}>
                  {snippet}
                </Text>
              )}
            </View>
            {thumbUrl !== null && (
              <Image
                source={{ uri: thumbUrl }}
                style={[styles.cardCover, { backgroundColor: colors.sunken }]}
                contentFit="cover"
                transition={180}
              />
            )}
          </View>
          <View style={styles.cardMeta}>
            {isPublished ? (
              <StatusBadge status="published" size="sm" />
            ) : (
              <Text style={[styles.metaText, { color: statusColor }]}>
                {workStatusLabel(item.status)}
              </Text>
            )}
            <Text style={[styles.metaText, { color: colors.ink3 }]}>
              {workTypeLabel(item.type)}
            </Text>
            <Text numberOfLines={1} style={[styles.timeText, { color: colors.ink3 }]}>
              {sortBy === 'created_at'
                ? t('mobile.worksCreatedPrefix', { time: formatRelativeTime(item.created_at) })
                : formatRelativeTime(item.updated_at)}
            </Text>
          </View>
          {(project !== undefined || item.tags.length > 0) && (
            <View style={styles.cardFooter}>
              {project !== undefined && (
                <View style={styles.projectTag}>
                  <View
                    style={[styles.projectDot, { backgroundColor: projectColor(project.color) }]}
                  />
                  <Text style={[styles.metaText, { color: colors.ink2 }]} numberOfLines={1}>
                    {project.name}
                  </Text>
                </View>
              )}
              {item.tags.slice(0, 3).map((tag) => (
                <Text key={tag} style={[styles.metaText, { color: colors.ink3 }]} numberOfLines={1}>
                  #{tag}
                </Text>
              ))}
            </View>
          )}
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

  const padHeaderTop = FLOATING_HEADER_TOP_OFFSET;
  const padHeaderClearance =
    headerTitle !== undefined ? padHeaderTop + FLOATING_BUTTON_SIZE + 12 : 0;

  const listHeader = (
    <View style={[styles.topSection, padHeaderClearance > 0 && { paddingTop: padHeaderClearance }]}>
      <ScrollView
        ref={pillsRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.pillsScroll}
        contentContainerStyle={styles.pillsContent}
        keyboardShouldPersistTaps="handled"
      >
        <FilterPill
          label={filterChipLabel}
          selected={hasCustomFilterOrSort}
          onPress={handleOpenFilterSheet}
          sortHint={
            sortBy === 'updated_at'
              ? t('mobile.worksSortUpdatedA11y')
              : t('mobile.worksSortCreatedA11y')
          }
        />
        <FilterPill
          label={workTypeLabel('article')}
          selected={articlesOnly}
          onPress={() => {
            hapticSelection();
            setArticlesOnly((value) => !value);
          }}
          removable
        />
        {!hideProjectPills && projects.length > 0 && (
          <>
            <FilterPill
              label={
                articlesOnly || statusFilter !== null
                  ? pickCopy(locale, { zhHant: '全部項目', zhHans: '全部项目', en: 'All projects' })
                  : t('mobile.worksAllProjects')
              }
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

  const bottomClearance = headerTitle === undefined ? tabClearance(insets.bottom) : 0;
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
    <View
      style={[styles.root, { backgroundColor: canvas }]}
      onLayout={({ nativeEvent }) => {
        if (nativeEvent.layout.width > 0) setListWidth(nativeEvent.layout.width);
      }}
    >
      {showStickySearch && (
        <View
          style={[
            styles.stickySearchBar,
            padHeaderClearance > 0 && { paddingTop: padHeaderClearance + 4 },
          ]}
        >
          <View
            style={[
              styles.searchBox,
              {
                backgroundColor: cardSurface,
                borderColor: cardBorderColor,
                shadowOpacity: theme.isDark ? 0.24 : 0.05,
              },
            ]}
          >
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
            <Text style={[styles.cancelSearchText, { color: colors.ink }]}>
              {t('common.cancel')}
            </Text>
          </Pressable>
        </View>
      )}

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
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustsScrollIndicatorInsets
        scrollIndicatorInsets={{ bottom: bottomClearance }}
        keyboardDismissMode="on-drag"
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: bottomClearance + (showNotice ? 80 : 20) },
          listData.length === 0 && styles.listContentEmpty,
        ]}
        columnWrapperStyle={numColumns > 1 ? styles.columnWrap : undefined}
        refreshControl={
          <RefreshControl
            refreshing={phase === 'refresh'}
            onRefresh={handleRefresh}
            tintColor={colors.ink}
          />
        }
      />

      <ProgressiveBlurOverlay
        edge="top"
        canvasColor={canvas}
        height={headerTitle !== undefined ? padHeaderClearance + 14 : 26}
        style={styles.topBlur}
      />

      {headerTitle !== undefined && (
        <View
          pointerEvents="box-none"
          style={[styles.padFloatingHeader, { paddingTop: padHeaderTop }]}
        >
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={[styles.padTitle, { color: colors.ink }]}
          >
            {headerTitle}
          </Text>
          <View style={styles.padHeaderRight}>
            <ConnectionPill compact onPress={onOpenConnect} />
            <FloatingGlassButton
              accessibilityLabel={t('common.search')}
              onPress={() => {
                hapticLight();
                focusSearchBar();
              }}
            >
              <SymbolIcon name="magnifyingglass" size={18} color={colors.ink} weight="medium" />
            </FloatingGlassButton>
            <FloatingGlassButton
              accessibilityLabel={t('mobile.worksNewBtn')}
              onPress={() => {
                hapticLight();
                setNewModalOpen(true);
              }}
            >
              <SymbolIcon name="plus" size={20} color={colors.ink} weight="semibold" />
            </FloatingGlassButton>
          </View>
        </View>
      )}

      {bottomClearance > 0 && (
        <ProgressiveBlurOverlay
          edge="bottom"
          canvasColor={canvas}
          height={bottomClearance + 24}
          style={styles.bottomBlur}
        />
      )}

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
              <Text style={[styles.sheetOptionText, { color: colors.ink }]}>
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
                      color: colors.ink,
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

function FilterPill({
  label,
  selected,
  onPress,
  dot,
  count,
  sortHint,
  removable,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  dot?: string;
  count?: number;
  sortHint?: string;
  removable?: boolean;
}): React.JSX.Element {
  const {
    theme: { colors, v2, isDark },
  } = useTheme();
  const tint = selected ? v2.onActionPrimary : colors.ink;
  const idleBg = isDark ? '#1C1C1E' : '#FFFFFF';
  const idleBorder = isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.06)';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={sortHint}
      accessibilityState={{ selected }}
      hitSlop={{ top: 4, bottom: 4 }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.filterPill,
        {
          backgroundColor: selected ? v2.actionPrimary : pressed ? v2.bgSelected : idleBg,
          borderColor: selected ? 'transparent' : idleBorder,
          opacity: selected && pressed ? 0.75 : 1,
        },
      ]}
    >
      {dot && <View style={[styles.projectDot, { backgroundColor: dot }]} />}
      <Text style={[styles.filterPillText, { color: tint }]}>{label}</Text>
      {count !== undefined && (
        <Text style={[styles.pillCount, { color: selected ? tint : colors.ink2 }]}>{count}</Text>
      )}
      {sortHint !== undefined && (
        <SymbolIcon name="chevron.down" size={11} color={tint} weight="medium" />
      )}
      {removable && selected && <SymbolIcon name="xmark" size={11} color={tint} />}
    </Pressable>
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
  topBlur: {
    zIndex: 1,
  },
  bottomBlur: {
    zIndex: 1,
  },
  padFloatingHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  padTitle: {
    flexShrink: 1,
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  padHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stickySearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 8,
    zIndex: 3,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    minHeight: 44,
    borderRadius: 22,
    borderCurve: 'continuous',
    borderWidth: 0.5,
    shadowColor: '#000000',
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    paddingVertical: 8,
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
    marginHorizontal: -20,
  },
  pillsContent: {
    paddingHorizontal: 20,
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
    borderWidth: 0.5,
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
    paddingHorizontal: 20,
    paddingTop: 4,
  },
  listContentEmpty: {
    flexGrow: 1,
  },
  columnWrap: {
    gap: 14,
  },
  swipeContainer: {
    marginBottom: 10,
    overflow: 'visible',
  },
  card: {
    padding: 16,
    gap: 8,
    borderRadius: 18,
    borderCurve: 'continuous',
    borderWidth: 0.5,
    shadowColor: '#000000',
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  publishedAccentBar: {
    position: 'absolute',
    left: 0,
    top: 14,
    bottom: 14,
    width: 3,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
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
    borderRadius: 16,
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
  cardMain: {
    flexDirection: 'row',
    gap: 16,
    alignItems: 'flex-start',
  },
  cardCover: {
    width: 72,
    height: 72,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  cardBody: {
    flex: 1,
    gap: 4,
  },
  cardMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  metaText: {
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  timeText: {
    marginLeft: 'auto',
    flexShrink: 1,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '600',
    lineHeight: 25,
    letterSpacing: -0.2,
  },
  cardExcerpt: {
    fontSize: 15,
    lineHeight: 21,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  projectTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '55%',
  },
  projectDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: 16,
    paddingBottom: 32,
  },
  sheetCard: {
    borderRadius: 16,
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
