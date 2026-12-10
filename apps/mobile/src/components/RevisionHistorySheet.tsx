import type { Revision, RevisionDetail, WorkDetail } from '@qiu-creator/contracts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocale, t } from '../i18n';
import { formatApiError } from '../lib/client';
import { countChars, formatRelativeTime } from '../lib/format';
import { hapticError, hapticLight, hapticSelection, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme, type AppTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface RevisionHistorySheetProps {
  visible: boolean;
  workId: string;
  currentRevisionId: string;
  onClose: () => void;
  onRestored: (updatedWork: WorkDetail) => void;
}

interface BadgeStyle {
  label: string;
  bg: string;
  fg: string;
  dot: string;
}

function getRevisionBadge(rev: Revision, theme: AppTheme): BadgeStyle {
  const { colors, v2 } = theme;
  if (rev.agent !== null && rev.agent !== undefined) {
    return {
      label: `Agent · ${rev.agent.name}`,
      bg: `${v2.accentAi}1F`,
      fg: v2.accentAi,
      dot: v2.accentAi,
    };
  }
  switch (rev.source) {
    case 'ai_accepted':
      return {
        label: t('mobile.revKindAi'),
        bg: `${v2.accentAi}1F`,
        fg: v2.accentAi,
        dot: v2.accentAi,
      };
    case 'create':
      return {
        label: t('mobile.revKindInit'),
        bg: colors.okSoft,
        fg: colors.ok,
        dot: colors.ok,
      };
    case 'restore':
      return {
        label: t('mobile.revKindRestore'),
        bg: colors.warnSoft,
        fg: colors.warn,
        dot: colors.warn,
      };
    case 'external':
      return {
        label: t('mobile.revKindExternal'),
        bg: colors.sunken,
        fg: colors.ink2,
        dot: colors.ink3,
      };
    case 'edit':
    default:
      return {
        label: t('mobile.revKindManual'),
        bg: colors.accentSoft,
        fg: colors.accent,
        dot: colors.accent,
      };
  }
}

function formatClockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function buildPreviewSnippet(markdown: string): string {
  const cleaned = markdown
    .replace(/^---[\s\S]*?---\s*/, '')
    .replace(/[#>*`[\]!()_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned === '') return t('mobile.revEmptySnippet');
  return cleaned.length > 90 ? `${cleaned.slice(0, 90)}…` : cleaned;
}

export function RevisionHistorySheet({
  visible,
  workId,
  currentRevisionId,
  onClose,
  onRestored,
}: RevisionHistorySheetProps): React.JSX.Element {
  useLocale();
  const { client } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;

  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [detailCache, setDetailCache] = useState<Readonly<Record<string, RevisionDetail>>>({});
  const detailCacheRef = useRef<Readonly<Record<string, RevisionDetail>>>({});

  const loadRevisions = useCallback(async () => {
    if (workId.trim() === '') return;
    setLoading(true);
    setError(null);
    try {
      const res = await client.works.revisions(workId);
      const sorted = [...res.items].sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
      );
      setRevisions(sorted);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [client, workId]);

  useEffect(() => {
    if (visible) {
      setSelectedRevisionId(null);
      setDetailError(null);
      void loadRevisions();
    }
  }, [visible, loadRevisions]);

  useEffect(() => {
    detailCacheRef.current = {};
    setDetailCache({});
  }, [workId]);

  const revisionNumbers = useMemo(() => {
    const map = new Map<string, number>();
    const total = revisions.length;
    revisions.forEach((rev, index) => {
      map.set(rev.revision_id, total - index);
    });
    return map;
  }, [revisions]);

  const selectedRevision = useMemo(
    () => revisions.find((rev) => rev.revision_id === selectedRevisionId) ?? null,
    [revisions, selectedRevisionId],
  );

  const selectedDetail =
    selectedRevisionId !== null ? (detailCache[selectedRevisionId] ?? null) : null;

  const handleSelectRevision = useCallback(
    async (rev: Revision) => {
      hapticSelection();
      setSelectedRevisionId(rev.revision_id);
      setDetailError(null);

      if (detailCacheRef.current[rev.revision_id] !== undefined) {
        return;
      }

      setDetailLoading(true);
      try {
        const detail = await client.works.revision(workId, rev.revision_id);
        detailCacheRef.current = { ...detailCacheRef.current, [rev.revision_id]: detail };
        setDetailCache(detailCacheRef.current);
      } catch (err) {
        setDetailError(formatApiError(err));
      } finally {
        setDetailLoading(false);
      }
    },
    [client, workId],
  );

  const executeRestore = useCallback(
    async (rev: Revision) => {
      setRestoring(true);
      setDetailError(null);
      try {
        const updatedWork = await client.works.restore(
          workId,
          rev.revision_id,
          { base_revision: currentRevisionId },
          { ifMatch: currentRevisionId },
        );
        hapticSuccess();
        onRestored(updatedWork);
        onClose();
      } catch (err) {
        hapticError();
        setDetailError(formatApiError(err));
      } finally {
        setRestoring(false);
      }
    },
    [client, workId, currentRevisionId, onRestored, onClose],
  );

  const handleConfirmRestore = useCallback(
    (rev: Revision) => {
      const revNum = revisionNumbers.get(rev.revision_id) ?? 1;
      hapticLight();
      Alert.alert(
        t('mobile.revRestoreAskTitle', { num: revNum }),
        t('mobile.revRestoreAskDesc', { num: revNum }),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('mobile.revRestoreBtn'),
            style: 'destructive',
            onPress: () => {
              void executeRestore(rev);
            },
          },
        ],
      );
    },
    [revisionNumbers, executeRestore],
  );

  const handleSafeClose = () => {
    if (restoring) return;
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleSafeClose}
    >
      <View style={[styles.root, { backgroundColor: colors.bg }]}>
        {/* Top Navigation Bar */}
        <View
          style={[
            styles.header,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.line,
              borderBottomWidth: theme.hairline,
            },
          ]}
        >
          {selectedRevision !== null ? (
            <Pressable
              onPress={() => {
                hapticLight();
                setSelectedRevisionId(null);
                setDetailError(null);
              }}
              disabled={restoring}
              style={styles.headerSideBtn}
              accessibilityRole="button"
              accessibilityLabel={t('mobile.revBackListA11y')}
            >
              <View style={styles.backRow}>
                <SymbolIcon name="chevron.left" size={15} color={colors.accent} weight="semibold" />
                <Text style={[styles.headerBtnText, { color: colors.accent }]}>
                  {t('mobile.revBackList')}
                </Text>
              </View>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => {
                hapticLight();
                void loadRevisions();
              }}
              disabled={loading}
              style={styles.headerSideBtn}
              accessibilityRole="button"
              accessibilityLabel={t('mobile.revRefreshA11y')}
            >
              <SymbolIcon name="arrow.clockwise" size={16} color={colors.ink2} />
            </Pressable>
          )}

          <View style={styles.headerCenter}>
            <Text style={[styles.headerTitle, { color: colors.ink }]} numberOfLines={1}>
              {selectedRevision !== null
                ? t('mobile.revItemTitle', {
                    num: revisionNumbers.get(selectedRevision.revision_id) ?? 1,
                  })
                : t('mobile.revTitle')}
            </Text>
            {selectedRevision === null && revisions.length > 0 && (
              <Text
                style={[
                  styles.headerSubtitle,
                  { color: colors.ink3, fontVariant: ['tabular-nums'] },
                ]}
              >
                {t('mobile.revCount', { count: revisions.length })}
              </Text>
            )}
          </View>

          <Pressable
            onPress={handleSafeClose}
            disabled={restoring}
            style={[styles.headerSideBtn, styles.headerRightBtn]}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.revCloseA11y')}
          >
            <Text style={[styles.headerBtnText, styles.headerPrimary, { color: colors.accent }]}>
              {t('common.done')}
            </Text>
          </Pressable>
        </View>

        {/* Body */}
        {selectedRevision !== null ? (
          <View style={styles.previewContainer}>
            <ScrollView contentContainerStyle={styles.previewScroll}>
              {/* Revision Meta Card */}
              <View
                style={[
                  styles.metaCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.line,
                    borderWidth: theme.hairline,
                  },
                ]}
              >
                <View style={styles.metaTopRow}>
                  {(() => {
                    const badge = getRevisionBadge(selectedRevision, theme);
                    const isCurrent = selectedRevision.revision_id === currentRevisionId;
                    return (
                      <View style={styles.badgeRow}>
                        <View style={[styles.badgePill, { backgroundColor: badge.bg }]}>
                          <Text style={[styles.badgeText, { color: badge.fg }]}>{badge.label}</Text>
                        </View>
                        {isCurrent && (
                          <View style={[styles.badgePill, { backgroundColor: colors.okSoft }]}>
                            <Text style={[styles.badgeText, { color: colors.ok }]}>
                              {t('mobile.revCurrentBadge')}
                            </Text>
                          </View>
                        )}
                      </View>
                    );
                  })()}
                  <Text
                    style={[styles.timeText, { color: colors.ink3, fontVariant: ['tabular-nums'] }]}
                  >
                    {formatRelativeTime(selectedRevision.created_at)} ·{' '}
                    {formatClockTime(selectedRevision.created_at)}
                  </Text>
                </View>

                {selectedDetail !== null && (
                  <View style={styles.previewTitleBlock}>
                    <Text style={[styles.previewTitle, { color: colors.ink }]}>
                      {selectedDetail.title}
                    </Text>
                    <Text
                      style={[
                        styles.charCount,
                        { color: colors.ink3, fontVariant: ['tabular-nums'] },
                      ]}
                    >
                      {t('mobile.charCount', { count: countChars(selectedDetail.markdown) })} · SHA{' '}
                      {selectedRevision.content_hash.slice(0, 7)}
                    </Text>
                  </View>
                )}
              </View>

              {detailError !== null && (
                <View style={[styles.noticeBox, { backgroundColor: colors.badSoft }]}>
                  <Text style={[styles.noticeText, { color: colors.bad }]}>{detailError}</Text>
                </View>
              )}

              {detailLoading ? (
                <View style={styles.centerState}>
                  <ActivityIndicator size="small" color={colors.accent} />
                  <Text style={[styles.stateText, { color: colors.ink3 }]}>
                    {t('mobile.revLoadingDetail')}
                  </Text>
                </View>
              ) : selectedDetail !== null ? (
                <View
                  style={[
                    styles.contentCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.line,
                      borderWidth: theme.hairline,
                    },
                  ]}
                >
                  <Text style={[styles.contentBody, { color: colors.ink }]} selectable>
                    {selectedDetail.markdown.trim() === ''
                      ? t('mobile.revNoBody')
                      : selectedDetail.markdown}
                  </Text>
                </View>
              ) : null}
            </ScrollView>

            {/* Bottom Restore Action Bar */}
            {selectedRevision.revision_id !== currentRevisionId && (
              <View
                style={[
                  styles.footerBar,
                  {
                    backgroundColor: colors.surface,
                    borderTopColor: colors.line,
                    borderTopWidth: theme.hairline,
                  },
                ]}
              >
                <Pressable
                  onPress={() => {
                    handleConfirmRestore(selectedRevision);
                  }}
                  disabled={restoring || detailLoading}
                  accessibilityRole="button"
                  accessibilityLabel={t('mobile.revRestoreBtn')}
                  style={({ pressed }) => [
                    styles.restoreBtn,
                    {
                      backgroundColor: colors.accent,
                      opacity: pressed || restoring || detailLoading ? 0.78 : 1,
                    },
                  ]}
                >
                  {restoring ? (
                    <ActivityIndicator size="small" color={colors.onAccent} />
                  ) : (
                    <>
                      <SymbolIcon
                        name="arrow.uturn.backward"
                        size={15}
                        color={colors.onAccent}
                        weight="semibold"
                      />
                      <Text style={[styles.restoreBtnText, { color: colors.onAccent }]}>
                        {t('mobile.revRestoreBtn')}
                      </Text>
                    </>
                  )}
                </Pressable>
              </View>
            )}
          </View>
        ) : loading && revisions.length === 0 ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={[styles.stateText, { color: colors.ink3 }]}>
              {t('mobile.revLoadingList')}
            </Text>
          </View>
        ) : error !== null && revisions.length === 0 ? (
          <View style={styles.centerState}>
            <SymbolIcon name="exclamationmark.triangle.fill" size={26} color={colors.warn} />
            <Text style={[styles.stateText, { color: colors.ink2 }]}>{error}</Text>
            <Pressable
              onPress={() => {
                void loadRevisions();
              }}
              style={[styles.retryBtn, { backgroundColor: colors.accentSoft }]}
            >
              <Text style={[styles.retryBtnText, { color: colors.accent }]}>
                {t('common.retry')}
              </Text>
            </Pressable>
          </View>
        ) : revisions.length === 0 ? (
          <View style={styles.centerState}>
            <SymbolIcon name="doc.text" size={28} color={colors.ink3} />
            <Text style={[styles.stateText, { color: colors.ink3 }]}>
              {t('mobile.revEmptyHistory')}
            </Text>
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.timelineScroll}>
            {error !== null && (
              <View style={[styles.noticeBox, { backgroundColor: colors.badSoft }]}>
                <Text style={[styles.noticeText, { color: colors.bad }]}>{error}</Text>
              </View>
            )}

            {revisions.map((rev, index) => {
              const revNum = revisionNumbers.get(rev.revision_id) ?? revisions.length - index;
              const isCurrent = rev.revision_id === currentRevisionId;
              const isLast = index === revisions.length - 1;
              const badge = getRevisionBadge(rev, theme);
              const cachedDetail = detailCache[rev.revision_id];

              return (
                <View key={rev.revision_id} style={styles.timelineRow}>
                  {/* Vertical Timeline Rail */}
                  <View style={styles.railCol}>
                    <View
                      style={[
                        styles.railLineTop,
                        { backgroundColor: index === 0 ? 'transparent' : colors.line },
                      ]}
                    />
                    <View
                      style={[
                        styles.railDot,
                        {
                          backgroundColor: isCurrent ? colors.accent : badge.dot,
                          borderColor: isCurrent ? colors.accentSoft : colors.bg,
                        },
                      ]}
                    />
                    <View
                      style={[
                        styles.railLineBottom,
                        { backgroundColor: isLast ? 'transparent' : colors.line },
                      ]}
                    />
                  </View>

                  {/* Revision Card */}
                  <Pressable
                    onPress={() => void handleSelectRevision(rev)}
                    accessibilityRole="button"
                    accessibilityLabel={t('mobile.revViewItemA11y', { num: revNum })}
                    style={({ pressed }) => [
                      styles.revCard,
                      {
                        backgroundColor: colors.surface,
                        borderColor: isCurrent ? colors.accent : colors.line,
                        borderWidth: isCurrent ? 1 : theme.hairline,
                        opacity: pressed ? 0.78 : 1,
                      },
                    ]}
                  >
                    <View style={styles.revCardHeader}>
                      <View style={styles.revCardLeft}>
                        <Text
                          style={[
                            styles.revNumber,
                            { color: isCurrent ? colors.accent : colors.ink },
                          ]}
                        >
                          r{revNum}
                        </Text>
                        <View style={[styles.badgePill, { backgroundColor: badge.bg }]}>
                          <Text style={[styles.badgeText, { color: badge.fg }]}>{badge.label}</Text>
                        </View>
                        {isCurrent && (
                          <View style={[styles.badgePill, { backgroundColor: colors.okSoft }]}>
                            <Text style={[styles.badgeText, { color: colors.ok }]}>
                              {t('mobile.revCurrentShort')}
                            </Text>
                          </View>
                        )}
                      </View>
                      <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
                    </View>

                    <Text
                      style={[
                        styles.revTime,
                        { color: colors.ink3, fontVariant: ['tabular-nums'] },
                      ]}
                    >
                      {formatRelativeTime(rev.created_at)} · {formatClockTime(rev.created_at)} ·{' '}
                      {rev.content_hash.slice(0, 7)}
                    </Text>

                    <Text style={[styles.revSnippet, { color: colors.ink2 }]} numberOfLines={2}>
                      {cachedDetail !== undefined
                        ? buildPreviewSnippet(cachedDetail.markdown)
                        : t('mobile.revTapHint')}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    minHeight: 56,
  },
  headerSideBtn: {
    minWidth: 64,
    minHeight: 44,
    justifyContent: 'center',
  },
  headerRightBtn: {
    alignItems: 'flex-end',
  },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 16.5,
    fontWeight: '600',
  },
  headerSubtitle: {
    fontSize: 11.5,
    fontWeight: '500',
    marginTop: 1,
  },
  headerBtnText: {
    fontSize: 16,
    fontWeight: '500',
  },
  headerPrimary: {
    fontWeight: '600',
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 12,
  },
  stateText: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
  retryBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  retryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  timelineScroll: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    paddingBottom: 40,
  },
  timelineRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 12,
  },
  railCol: {
    width: 18,
    alignItems: 'center',
  },
  railLineTop: {
    width: 2,
    height: 18,
  },
  railDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
  railLineBottom: {
    width: 2,
    flex: 1,
    minHeight: 16,
  },
  revCard: {
    flex: 1,
    borderRadius: 16,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
    gap: 6,
  },
  revCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  revCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
  },
  revNumber: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  badgePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  badgeText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  revTime: {
    fontSize: 12,
    fontWeight: '500',
  },
  revSnippet: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  previewContainer: {
    flex: 1,
  },
  previewScroll: {
    padding: 16,
    paddingBottom: 32,
    gap: 14,
  },
  metaCard: {
    borderRadius: 16,
    borderCurve: 'continuous',
    padding: 14,
    gap: 10,
  },
  metaTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  timeText: {
    fontSize: 12,
    fontWeight: '500',
  },
  previewTitleBlock: {
    gap: 4,
  },
  previewTitle: {
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 23,
  },
  charCount: {
    fontSize: 12,
    fontWeight: '500',
  },
  contentCard: {
    borderRadius: 16,
    borderCurve: 'continuous',
    padding: 16,
  },
  contentBody: {
    fontSize: 15,
    lineHeight: 24,
  },
  noticeBox: {
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  noticeText: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '500',
  },
  footerBar: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 28,
  },
  restoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  restoreBtnText: {
    fontSize: 15.5,
    fontWeight: '600',
  },
});
