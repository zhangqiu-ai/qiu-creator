import type { Project, WorkDetail, WorkListItem, WorkStatus } from '@qiu-creator/contracts';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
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
import { ConnectionPill } from '../components/ConnectionPill';
import { EmptyState } from '../components/EmptyState';
import { TAB_BAR_CLEARANCE } from '../components/LiquidGlassTabBar';
import { NewWorkModal } from '../components/NewWorkModal';
import { StatusBadge } from '../components/StatusBadge';
import { SymbolIcon } from '../components/SymbolIcon';
import { WorkMetaSheet } from '../components/WorkMetaSheet';
import { useLocale, t } from '../i18n';
import { formatApiError } from '../lib/client';
import { rewriteMediaOrigin } from '../lib/endpointRouter';
import { formatRelativeTime, projectColor, workStatusLabel, workTypeLabel } from '../lib/format';
import { hapticLight, hapticMedium, hapticSelection } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type WorksSortBy = 'updated_at' | 'created_at';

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
}

export function WorksScreen({
  externalProjectId,
  onSelectWork,
  onOpenConnect,
  hideProjectPills = false,
  headerTitle,
  newWorkTrigger = 0,
}: WorksScreenProps): React.JSX.Element {
  const { width } = useWindowDimensions();
  const isPad = width >= 768;
  const numColumns = isPad ? 2 : 1;

  useLocale();
  const { client, status, changeEpoch, activeServerUrl } = useSession();
  const { theme } = useTheme();
  const { colors, isDark } = theme;

  const [works, setWorks] = useState<WorkListItem[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [internalProjectId, setInternalProjectId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<WorkStatus | null>(null);
  const [sortBy, setSortBy] = useState<WorksSortBy>('updated_at');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [metaWork, setMetaWork] = useState<WorkListItem | null>(null);

  const lastNewWorkTriggerRef = useRef(newWorkTrigger);
  useEffect(() => {
    if (newWorkTrigger > lastNewWorkTriggerRef.current) {
      lastNewWorkTriggerRef.current = newWorkTrigger;
      setNewModalOpen(true);
    }
  }, [newWorkTrigger]);

  const activeProjectId = externalProjectId !== undefined ? externalProjectId : internalProjectId;

  const statusFilterOptions = STATUS_FILTER_VALUES.map((value) => ({
    value,
    label: value === null ? t('mobile.statusAll') : workStatusLabel(value),
  }));

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (status === 'unconfigured') {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const [worksRes, projectsRes] = await Promise.all([
          client.works.list({
            project_id: activeProjectId ?? undefined,
            status: statusFilter ?? undefined,
            q: searchQuery.trim() !== '' ? searchQuery.trim() : undefined,
            limit: 60,
          }),
          client.projects.list(),
        ]);
        setWorks(worksRes.items);
        setProjects(projectsRes.items.filter((p) => !p.archived));
        setError(null);
      } catch (err) {
        setError(formatApiError(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client, activeProjectId, statusFilter, searchQuery, status],
  );

  useEffect(() => {
    const timer = setTimeout(
      () => {
        void loadData(false);
      },
      searchQuery.trim() === '' ? 0 : 180,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [loadData, changeEpoch, searchQuery]);

  const handleRefresh = () => {
    hapticLight();
    void loadData(true);
  };

  const handleWorkCreated = (created: WorkDetail) => {
    setNewModalOpen(false);
    void loadData(false);
    onSelectWork(created.id);
  };

  const projectMap = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const sortedWorks = useMemo(() => {
    if (sortBy === 'updated_at') return works;
    return [...works].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }, [works, sortBy]);

  const hasActiveFilter = searchQuery.trim() !== '' || statusFilter !== null;
  const showEmptyOrState =
    status === 'unconfigured' ||
    (loading && works.length === 0) ||
    (error !== null && works.length === 0);
  const listData = showEmptyOrState ? [] : sortedWorks;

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

  const renderCard = ({ item }: { item: WorkListItem }) => {
    const thumbUrl =
      item.card_image?.url != null
        ? rewriteMediaOrigin(item.card_image.url, activeServerUrl)
        : null;
    const snippet = item.match_excerpt ?? item.excerpt ?? null;
    const firstProjectId = item.project_ids?.[0];
    const project = firstProjectId !== undefined ? projectMap.get(firstProjectId) : undefined;
    const pressedBg = isDark ? colors.surfaceElevated : '#F5F5F7';

    return (
      <Pressable
        onPress={() => {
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
          isPad && styles.cardPad,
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
            <Text style={[styles.timeText, { color: colors.ink3, fontVariant: ['tabular-nums'] }]}>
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
                <Text key={tag} style={[styles.tagText, { color: colors.ink3 }]} numberOfLines={1}>
                  #{tag}
                </Text>
              ))}
            </View>
          )}
        </View>
      </Pressable>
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

      {/* Sleek iOS Search Pill */}
      <View style={[styles.searchBox, { backgroundColor: colors.fill }]}>
        <SymbolIcon name="magnifyingglass" size={15} color={colors.ink3} />
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder={t('mobile.worksSearchPlaceholder')}
          placeholderTextColor={colors.ink3}
          style={[styles.searchInput, { color: colors.ink }]}
          clearButtonMode="while-editing"
          returnKeyType="search"
        />
      </View>

      {/* Single Compact Horizontal Filter Strip (Status/Sort sheet trigger + Project pills) */}
      <ScrollView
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
        onAction={() => void loadData(true)}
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

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <FlatList
        key={`works-cols-${numColumns}`}
        data={listData}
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
          { paddingBottom: bottomClearance > 0 ? bottomClearance + 24 : 32 },
          listData.length === 0 && styles.listContentEmpty,
        ]}
        columnWrapperStyle={numColumns > 1 ? styles.columnWrap : undefined}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={colors.accent}
          />
        }
      />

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
        onUpdated={() => {
          void loadData(false);
        }}
        onTrashed={(trashedId) => {
          setWorks((prev) => prev.filter((w) => w.id !== trashedId));
          setMetaWork(null);
          void loadData(false);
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
  searchBox: {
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
