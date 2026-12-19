import type {
  CheckLevel,
  Platform,
  PublishCheckItem,
  PublishChecklist,
} from '@qiu-creator/contracts';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocale, t, type MessageKey } from '../i18n';
import {
  checklistGaps,
  checklistRows,
  suggestionBadge,
  summaryIsDescription,
} from '../lib/publishGaps';
import { af } from '../i18n/aiFill';
import { formatApiError } from '../lib/client';
import { platformLabel } from '../lib/format';
import { hapticLight, hapticSelection } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

const KNOWN_CODES: ReadonlySet<string> = new Set([
  'filled',
  'missing',
  'too_long',
  'too_many',
  'cover_not_image',
  'no_account',
  'account_ready',
]);

export type ChecklistJumpField = NonNullable<PublishCheckItem['field']>;

export interface PublishChecklistCardProps {
  workId: string;
  platform: Platform;
  /** A video lists no 正文 row. */
  workType?: string | undefined;
  separateRelayAccount?: boolean;
  /** Optional pre-fetched checklist; if omitted, fetched from `client.variants.checklist`. */
  checklist?: PublishChecklist | null;
  /** Change this value to re-fetch after platform fields are updated. */
  refreshKey?: number | string;
  /** One-tap jump to fix a blocking or suggested field. */
  onJumpToAdapt?: (field: ChecklistJumpField) => void;
  /** Initial expanded state (defaults to auto: expanded when there are blockers). */
  defaultExpanded?: boolean;
  /**
   * The publish page (QC-274): always open, every row fixed in place. `fixRow` is the AI button
   * (and undo) under a row, `valueOf` what a row holds now, so a good row can be read through.
   */
  inPlace?: boolean;
  fixRow?: (item: PublishCheckItem) => React.ReactNode;
  valueOf?: (item: PublishCheckItem) => string | null;
}

const ITEM_FIELD_KEYS: Readonly<Partial<Record<string, MessageKey>>> = {
  title: 'mobile.pubFieldTitle',
  summary: 'mobile.pubFieldSummary',
  cover: 'mobile.pubFieldCover',
  tags: 'mobile.pubFieldTags',
  body: 'mobile.pubFieldBody',
  images: 'mobile.pubFieldImages',
  account: 'mobile.pubFieldAccount',
};

/**
 * A check this App does not know yet (the service may add one, e.g. a 【待補充】 left in the
 * text): its label and a plain line, still with 「去修正」 and no AI button.
 */
export function describeChecklistItem(item: PublishCheckItem): string {
  const code: string = item.code;
  if (!KNOWN_CODES.has(code)) {
    return item.level === 'ok' ? af('pubOtherOk') : af('pubOtherTodo');
  }
  switch (item.code) {
    case 'filled': {
      if (item.id === 'tags' && item.actual !== null) {
        return t('mobile.pubOkTags', { count: item.actual });
      }
      if (item.id === 'cover') {
        return t('mobile.pubOkCover');
      }
      if (item.actual !== null) {
        return t('mobile.pubOkChars', { count: item.actual });
      }
      return t('mobile.pubOkReady');
    }
    case 'missing': {
      if (item.placeholders !== undefined) {
        return t('mobile.pubPlaceholders', { count: item.placeholders });
      }
      if (item.level === 'blocking') {
        return t('mobile.pubEmptyBlocking');
      }
      return t('mobile.pubEmptySuggestion');
    }
    case 'too_long': {
      const actual = item.actual !== null ? String(item.actual) : '—';
      const limit = item.limit !== null ? String(item.limit) : '—';
      if (item.level === 'blocking') {
        return t('mobile.pubOverHardLimit', { actual, limit });
      }
      if (item.level === 'unverified') {
        return t('mobile.pubOverRefLimit', { actual, limit });
      }
      return t('mobile.pubOverSoftLimit', { actual, limit });
    }
    case 'too_many': {
      const actual = item.actual !== null ? String(item.actual) : '—';
      const limit = item.limit !== null ? String(item.limit) : '—';
      return item.id === 'images'
        ? t('mobile.pubOverImageCount', { actual, limit })
        : t('mobile.pubOverTagCount', { actual, limit });
    }
    case 'cover_not_image':
      return t('mobile.pubCoverMissing');
    case 'no_account':
      return t('mobile.pubAccountMissing');
    case 'account_ready':
      return item.name !== null
        ? t('mobile.pubAccountConnectedNamed', { name: item.name })
        : t('mobile.pubAccountReady');
  }
}

const labelOf = (item: PublishCheckItem, platform: string): string => {
  if (item.id === 'summary' && summaryIsDescription(platform)) return af('descLabel');
  const key = ITEM_FIELD_KEYS[item.id];
  return key !== undefined ? t(key) : af('pubOtherLabel');
};

export function PublishChecklistCard({
  workId,
  platform,
  workType,
  separateRelayAccount,
  checklist: externalChecklist,
  refreshKey,
  onJumpToAdapt,
  defaultExpanded,
  inPlace,
  fixRow,
  valueOf,
}: PublishChecklistCardProps): React.JSX.Element {
  useLocale();
  const { client, changeEpoch } = useSession();
  const { theme } = useTheme();
  const { colors, hairline } = theme;

  const [fetched, setFetched] = useState<PublishChecklist | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<boolean>(inPlace === true || (defaultExpanded ?? false));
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

  const rows = checklistRows(checklist?.items ?? [], workType ?? '', separateRelayAccount);
  const summary = checklistGaps(rows, workType ?? '');
  const blockingCount = summary.blocking;
  const suggestionCount = rows.filter(
    (i) => i.level === 'suggestion' || i.level === 'unverified',
  ).length;
  const allReady = checklist !== null && blockingCount === 0 && summary.gaps === 0;

  useEffect(() => {
    if (hasAutoExpanded || checklist === null) return;
    if (blockingCount > 0) setExpanded(true);
    setHasAutoExpanded(true);
  }, [checklist, hasAutoExpanded, blockingCount]);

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
          if (inPlace === true) return;
          hapticSelection();
          setExpanded((prev) => !prev);
        }}
        accessibilityRole={inPlace === true ? 'header' : 'button'}
        accessibilityLabel={t('mobile.pubChecklistA11y', { platform: platformLabel(platform) })}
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
          <Text style={[styles.title, { color: colors.ink }]}>{t('mobile.pubChecklistTitle')}</Text>
          <View style={[styles.platformTag, { backgroundColor: colors.sunken }]}>
            <Text style={[styles.platformTagText, { color: colors.ink2 }]}>
              {platformLabel(platform)}
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          {loading && checklist === null ? (
            <ActivityIndicator size="small" color={colors.ink3} />
          ) : checklist !== null ? (
            <View style={styles.pillRow}>
              {inPlace !== true && blockingCount > 0 && (
                <View style={[styles.countPill, { backgroundColor: colors.badSoft }]}>
                  <Text style={[styles.countPillText, { color: colors.bad }]}>
                    {t('mobile.pubBlockingCount', { count: blockingCount })}
                  </Text>
                </View>
              )}
              {inPlace === true && summary.gaps > 0 ? (
                <View style={[styles.countPill, { backgroundColor: colors.warnSoft }]}>
                  <Text style={[styles.countPillText, { color: colors.warn }]}>
                    {af('pubLeft', { count: summary.gaps })}
                  </Text>
                </View>
              ) : null}
              {inPlace !== true && suggestionCount > 0 && (
                <View style={[styles.countPill, { backgroundColor: colors.warnSoft }]}>
                  <Text style={[styles.countPillText, { color: colors.warn }]}>
                    {t('mobile.pubSuggestionCount', { count: suggestionCount })}
                  </Text>
                </View>
              )}
              {allReady && (
                <View style={[styles.countPill, { backgroundColor: colors.okSoft }]}>
                  <Text style={[styles.countPillText, { color: colors.ok }]}>
                    {inPlace === true
                      ? summary.adviceOnly > 0
                        ? af('pubAllGoodAdvice', { count: summary.adviceOnly })
                        : af('pubAllGood')
                      : t('mobile.pubAllReady')}
                  </Text>
                </View>
              )}
            </View>
          ) : null}
          {inPlace === true ? null : (
            <SymbolIcon
              name={expanded ? 'chevron.down' : 'chevron.right'}
              size={13}
              color={colors.ink3}
            />
          )}
        </View>
      </Pressable>

      {inPlace === true && allReady && summary.adviceOnly > 0 ? (
        <Text style={[styles.adviceNote, { color: colors.ink3 }]}>{af('pubAdviceCanPublish')}</Text>
      ) : null}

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
            {t('mobile.pubLoadFailed', { error })}
          </Text>
          <Pressable
            onPress={() => {
              hapticLight();
              void loadChecklist();
            }}
            hitSlop={8}
            style={styles.retryLink}
          >
            <Text style={[styles.retryLinkText, { color: colors.accent }]}>
              {t('common.retry')}
            </Text>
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
          {rows.map((item, idx) => {
            const icon = iconForLevel(item.level);
            // An unknown check has no field to go to: the text is what to fix.
            const jumpField: ChecklistJumpField | null =
              item.field ?? (ITEM_FIELD_KEYS[item.id] === undefined ? 'body' : null);
            const canJump =
              item.level !== 'ok' && jumpField !== null && onJumpToAdapt !== undefined;
            const isLast = idx === rows.length - 1;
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
                      {labelOf(item, platform)}
                    </Text>
                    {item.level === 'blocking' && (
                      <View style={[styles.miniBadge, { backgroundColor: colors.badSoft }]}>
                        <Text style={[styles.miniBadgeText, { color: colors.bad }]}>
                          {t('mobile.pubBlockingBadge')}
                        </Text>
                      </View>
                    )}
                    {item.level === 'suggestion' && (
                      <View style={[styles.miniBadge, { backgroundColor: colors.warnSoft }]}>
                        <Text style={[styles.miniBadgeText, { color: colors.warn }]}>
                          {suggestionBadge(item, workType ?? '') === 'gap'
                            ? af('pubGapBadge')
                            : t('mobile.pubSuggestionBadge')}
                        </Text>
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
                    {(item.level === 'ok' && valueOf?.(item)) || describeChecklistItem(item)}
                  </Text>
                  {fixRow?.(item) ?? null}
                </View>

                {canJump && (
                  <Pressable
                    onPress={() => {
                      hapticLight();
                      onJumpToAdapt(jumpField);
                    }}
                    hitSlop={8}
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
                      {t('mobile.pubFixBtn')}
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
    borderRadius: 16,
    borderCurve: 'continuous',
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
    borderCurve: 'continuous',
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
    borderCurve: 'continuous',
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
  adviceNote: { fontSize: 12.5, paddingHorizontal: 16, paddingBottom: 12 },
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
    borderRadius: 5,
    borderCurve: 'continuous',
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
    borderCurve: 'continuous',
  },
  fixBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
