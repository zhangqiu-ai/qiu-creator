import type {
  CheckLevel,
  Platform,
  PublishCheckItem,
  PublishChecklist,
} from '@qiu-creator/contracts';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatApiError } from '../lib/client';
import { PLATFORM_LABELS } from '../lib/format';
import { hapticLight, hapticSelection } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export type ChecklistJumpField = NonNullable<PublishCheckItem['field']>;

export interface PublishChecklistCardProps {
  workId: string;
  platform: Platform;
  /** Optional pre-fetched checklist; if omitted, fetched from `client.variants.checklist`. */
  checklist?: PublishChecklist | null;
  /** Change this value to re-fetch after platform fields are updated. */
  refreshKey?: number | string;
  /** One-tap jump to fix a blocking or suggested field. */
  onJumpToAdapt?: (field: ChecklistJumpField) => void;
  /** Initial expanded state (defaults to auto: expanded when there are blockers). */
  defaultExpanded?: boolean;
}

const ITEM_FIELD_LABELS: Readonly<Record<PublishCheckItem['id'], string>> = {
  title: '標題',
  summary: '摘要',
  cover: '封面',
  tags: '標籤',
  body: '正文',
  images: '圖片數量',
  account: '公眾號帳號',
};

export function describeChecklistItem(item: PublishCheckItem): string {
  switch (item.code) {
    case 'filled': {
      if (item.id === 'tags' && item.actual !== null) {
        return `已填寫 ${String(item.actual)} 個標籤`;
      }
      if (item.id === 'cover') {
        return '已設定封面圖片';
      }
      if (item.actual !== null) {
        return `已填寫（${String(item.actual)} 字）`;
      }
      return '已符合發布要求';
    }
    case 'missing': {
      if (item.level === 'blocking') {
        return '尚未填寫，傳入草稿箱前必須補齊';
      }
      return '尚未填寫，建議補齊以提升閱讀與推薦效果';
    }
    case 'too_long': {
      const actual = item.actual !== null ? String(item.actual) : '—';
      const limit = item.limit !== null ? String(item.limit) : '—';
      if (item.level === 'blocking') {
        return `目前 ${actual} 字，已超出硬上限 ${limit} 字`;
      }
      if (item.level === 'unverified') {
        return `目前 ${actual} 字，超出參考值 ${limit} 字（僅供參考）`;
      }
      return `目前 ${actual} 字，建議控制在 ${limit} 字以內`;
    }
    case 'too_many': {
      const actual = item.actual !== null ? String(item.actual) : '—';
      const limit = item.limit !== null ? String(item.limit) : '—';
      const unit = item.id === 'images' ? '張' : '個';
      return `目前 ${actual} ${unit}，建議不超過 ${limit} ${unit}`;
    }
    case 'cover_not_image':
      return '公眾號草稿箱需要圖片素材作為封面';
    case 'no_account':
      return '尚未在 Mac 端連接公眾號發布帳號';
    case 'account_ready':
      return item.name !== null ? `已連接：${item.name}` : '公眾號帳號已就緒';
  }
}

export function PublishChecklistCard({
  workId,
  platform,
  checklist: externalChecklist,
  refreshKey,
  onJumpToAdapt,
  defaultExpanded,
}: PublishChecklistCardProps): React.JSX.Element {
  const { client, changeEpoch } = useSession();
  const { theme } = useTheme();
  const { colors, hairline } = theme;

  const [fetched, setFetched] = useState<PublishChecklist | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded ?? false);
  const [hasAutoExpanded, setHasAutoExpanded] = useState<boolean>(defaultExpanded !== undefined);

  const checklist = externalChecklist !== undefined ? externalChecklist : fetched;

  const loadChecklist = useCallback(async () => {
    if (externalChecklist !== undefined) return;
    setLoading(true);
    try {
      const data = await client.variants.checklist(workId, platform);
      setFetched(data);
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [client, workId, platform, externalChecklist]);

  useEffect(() => {
    void loadChecklist();
  }, [loadChecklist, refreshKey, changeEpoch]);

  useEffect(() => {
    if (hasAutoExpanded || checklist === null) return;
    if (checklist.counts.blocking > 0) {
      setExpanded(true);
    }
    setHasAutoExpanded(true);
  }, [checklist, hasAutoExpanded]);

  const blockingCount = checklist?.counts.blocking ?? 0;
  const suggestionCount = (checklist?.counts.suggestion ?? 0) + (checklist?.counts.unverified ?? 0);
  const allReady = checklist !== null && blockingCount === 0 && suggestionCount === 0;

  const iconForLevel = (
    level: CheckLevel,
  ): {
    name: 'checkmark.circle.fill' | 'exclamationmark.triangle.fill' | 'exclamationmark.circle.fill';
    color: string;
  } => {
    if (level === 'ok') {
      return { name: 'checkmark.circle.fill', color: colors.ok };
    }
    if (level === 'blocking') {
      return { name: 'exclamationmark.triangle.fill', color: colors.bad };
    }
    return { name: 'exclamationmark.circle.fill', color: colors.warn };
  };

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: blockingCount > 0 ? colors.bad : colors.line,
          borderWidth: blockingCount > 0 ? 1 : hairline,
        },
      ]}
    >
      {/* Card Header */}
      <Pressable
        onPress={() => {
          hapticSelection();
          setExpanded((prev) => !prev);
        }}
        accessibilityRole="button"
        accessibilityLabel={`發布檢查，${PLATFORM_LABELS[platform]}`}
        style={({ pressed }) => [styles.headerRow, pressed && { opacity: 0.72 }]}
      >
        <View style={styles.headerLeft}>
          <SymbolIcon
            name={
              blockingCount > 0
                ? 'exclamationmark.triangle.fill'
                : allReady
                  ? 'checkmark.circle.fill'
                  : 'checklist'
            }
            size={16}
            color={blockingCount > 0 ? colors.bad : allReady ? colors.ok : colors.accent}
          />
          <Text style={[styles.title, { color: colors.ink }]}>發布檢查</Text>
          <View style={[styles.platformTag, { backgroundColor: colors.sunken }]}>
            <Text style={[styles.platformTagText, { color: colors.ink2 }]}>
              {PLATFORM_LABELS[platform]}
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          {loading && checklist === null ? (
            <ActivityIndicator size="small" color={colors.ink3} />
          ) : checklist !== null ? (
            <View style={styles.pillRow}>
              {blockingCount > 0 && (
                <View style={[styles.countPill, { backgroundColor: colors.badSoft }]}>
                  <Text style={[styles.countPillText, { color: colors.bad }]}>
                    {blockingCount} 項阻塞
                  </Text>
                </View>
              )}
              {suggestionCount > 0 && (
                <View style={[styles.countPill, { backgroundColor: colors.warnSoft }]}>
                  <Text style={[styles.countPillText, { color: colors.warn }]}>
                    {suggestionCount} 項建議
                  </Text>
                </View>
              )}
              {allReady && (
                <View style={[styles.countPill, { backgroundColor: colors.okSoft }]}>
                  <Text style={[styles.countPillText, { color: colors.ok }]}>全部就緒</Text>
                </View>
              )}
            </View>
          ) : null}
          <SymbolIcon
            name={expanded ? 'chevron.down' : 'chevron.right'}
            size={13}
            color={colors.ink3}
          />
        </View>
      </Pressable>

      {/* Error State */}
      {error !== null && (
        <View
          style={[
            styles.errorRow,
            {
              backgroundColor: colors.badSoft,
              borderTopColor: colors.line,
              borderTopWidth: hairline,
            },
          ]}
        >
          <Text style={[styles.errorText, { color: colors.bad }]} numberOfLines={2}>
            無法載入發布檢查：{error}
          </Text>
          <Pressable
            onPress={() => {
              hapticLight();
              void loadChecklist();
            }}
            style={styles.retryLink}
          >
            <Text style={[styles.retryLinkText, { color: colors.accent }]}>重試</Text>
          </Pressable>
        </View>
      )}

      {/* Expandable Items */}
      {expanded && checklist !== null && (
        <View
          style={[
            styles.itemsWrap,
            {
              borderTopColor: colors.line,
              borderTopWidth: hairline,
            },
          ]}
        >
          {checklist.items.map((item, idx) => {
            const icon = iconForLevel(item.level);
            const canJump =
              item.level !== 'ok' && item.field !== null && onJumpToAdapt !== undefined;
            const isLast = idx === checklist.items.length - 1;
            return (
              <View
                key={item.id}
                style={[
                  styles.itemRow,
                  !isLast && {
                    borderBottomColor: colors.line,
                    borderBottomWidth: hairline,
                  },
                ]}
              >
                <View style={styles.itemIconWrap}>
                  <SymbolIcon name={icon.name} size={15} color={icon.color} />
                </View>
                <View style={styles.itemBody}>
                  <View style={styles.itemTitleRow}>
                    <Text style={[styles.itemLabel, { color: colors.ink }]}>
                      {ITEM_FIELD_LABELS[item.id]}
                    </Text>
                    {item.level === 'blocking' && (
                      <View style={[styles.miniBadge, { backgroundColor: colors.badSoft }]}>
                        <Text style={[styles.miniBadgeText, { color: colors.bad }]}>阻塞</Text>
                      </View>
                    )}
                    {item.level === 'suggestion' && (
                      <View style={[styles.miniBadge, { backgroundColor: colors.warnSoft }]}>
                        <Text style={[styles.miniBadgeText, { color: colors.warn }]}>建議</Text>
                      </View>
                    )}
                  </View>
                  <Text
                    style={[
                      styles.itemDetail,
                      {
                        color:
                          item.level === 'blocking'
                            ? colors.bad
                            : item.level === 'ok'
                              ? colors.ink3
                              : colors.ink2,
                      },
                    ]}
                  >
                    {describeChecklistItem(item)}
                  </Text>
                </View>

                {canJump && item.field !== null && (
                  <Pressable
                    onPress={() => {
                      hapticLight();
                      if (item.field !== null) {
                        onJumpToAdapt(item.field);
                      }
                    }}
                    style={({ pressed }) => [
                      styles.fixBtn,
                      {
                        backgroundColor:
                          item.level === 'blocking' ? colors.badSoft : colors.accentSoft,
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.fixBtnText,
                        { color: item.level === 'blocking' ? colors.bad : colors.accent },
                      ]}
                    >
                      去修正
                    </Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
  },
  title: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  platformTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  platformTagText: {
    fontSize: 11,
    fontWeight: '600',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  countPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  countPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 12.5,
  },
  retryLink: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  retryLinkText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  itemsWrap: {
    paddingHorizontal: 14,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    gap: 10,
  },
  itemIconWrap: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemBody: {
    flex: 1,
    gap: 2,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  itemLabel: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  miniBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  miniBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  itemDetail: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  fixBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  fixBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
