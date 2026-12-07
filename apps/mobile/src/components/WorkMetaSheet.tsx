import type { Project, WorkDetail, WorkStatus } from '@qiu-creator/contracts';
import React, { useCallback, useEffect, useState } from 'react';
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, formatApiError } from '../lib/client';
import { projectColor, WORK_STATUS_LABELS } from '../lib/format';
import {
  hapticError,
  hapticLight,
  hapticSelection,
  hapticSuccess,
  hapticWarning,
} from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface WorkMetaTarget {
  id: string;
  title: string;
  status: WorkStatus;
  current_revision_id: string;
  project_ids?: readonly string[];
}

export interface WorkMetaSheetProps {
  visible: boolean;
  work: WorkMetaTarget | null;
  /** Optional preloaded active projects; sheet also refreshes via `client.projects.list()`. */
  projects?: readonly Project[];
  onClose: () => void;
  /** Invoked whenever status or project assignment succeeds. */
  onUpdated?: (updatedWork?: WorkDetail) => void;
  /** Invoked after moving the work to trash succeeds. */
  onTrashed?: (workId: string) => void;
}

const STATUS_ORDER: readonly WorkStatus[] = ['drafting', 'in_review', 'ready', 'published'];

export function WorkMetaSheet({
  visible,
  work,
  projects: initialProjects,
  onClose,
  onUpdated,
  onTrashed,
}: WorkMetaSheetProps): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { client } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;

  const [currentStatus, setCurrentStatus] = useState<WorkStatus>('drafting');
  const [currentRevisionId, setCurrentRevisionId] = useState<string>('');
  const [assignedProjectIds, setAssignedProjectIds] = useState<string[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [statusSaving, setStatusSaving] = useState(false);
  const [projectSavingId, setProjectSavingId] = useState<string | null>(null);
  const [trashing, setTrashing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || work === null) return;
    setCurrentStatus(work.status);
    setCurrentRevisionId(work.current_revision_id);
    setAssignedProjectIds([...(work.project_ids ?? [])]);
    setFeedback(null);
    if (initialProjects !== undefined && initialProjects.length > 0) {
      setProjects([...initialProjects]);
    }
  }, [visible, work, initialProjects]);

  const loadProjects = useCallback(async () => {
    if (!visible || work === null) return;
    setProjectsLoading(true);
    try {
      const [projectsRes, membershipsRes] = await Promise.all([
        client.projects.list(),
        client.projects.workMemberships(work.id).catch(() => null),
      ]);
      setProjects(projectsRes.items.filter((p) => !p.archived));
      if (membershipsRes !== null) {
        setAssignedProjectIds(membershipsRes.items.map((item) => item.project_id));
      }
    } catch {
      // Keep preloaded projects if offline
    } finally {
      setProjectsLoading(false);
    }
  }, [visible, work, client]);

  useEffect(() => {
    if (visible && work !== null) {
      void loadProjects();
    }
  }, [visible, work, loadProjects]);

  const handleSelectStatus = async (nextStatus: WorkStatus) => {
    if (work === null || statusSaving || trashing || nextStatus === currentStatus) return;
    hapticSelection();
    setStatusSaving(true);
    setFeedback(null);
    try {
      const updated = await client.works.patch(work.id, {
        base_revision: currentRevisionId,
        status: nextStatus,
      });
      setCurrentStatus(updated.status);
      setCurrentRevisionId(updated.current_revision_id);
      hapticSuccess();
      setFeedback(`已切換為「${WORK_STATUS_LABELS[updated.status]}」`);
      onUpdated?.(updated);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        hapticWarning();
        Alert.alert('版本衝突（409）', '這篇作品已在其他裝置更新，請重新整理後再變更狀態。');
      } else {
        hapticError();
        Alert.alert('更新狀態失敗', formatApiError(err));
      }
    } finally {
      setStatusSaving(false);
    }
  };

  const handleToggleProject = async (project: Project) => {
    if (work === null || projectSavingId !== null || trashing) return;
    const isAssigned = assignedProjectIds.includes(project.id);
    hapticSelection();
    setProjectSavingId(project.id);
    setFeedback(null);
    try {
      const res = await client.projects.batchWorks({
        work_ids: [work.id],
        add: isAssigned ? [] : [project.id],
        remove: isAssigned ? [project.id] : [],
      });
      const itemResult = res.results[0];
      if (itemResult !== undefined && !itemResult.ok) {
        throw new Error(itemResult.error.message);
      }
      const nextIds = isAssigned
        ? assignedProjectIds.filter((id) => id !== project.id)
        : [...assignedProjectIds, project.id];
      setAssignedProjectIds(nextIds);
      hapticSuccess();
      setFeedback(isAssigned ? `已從「${project.name}」移除` : `已歸入「${project.name}」`);
      onUpdated?.();
    } catch (err) {
      hapticError();
      Alert.alert('更新專案歸屬失敗', formatApiError(err));
    } finally {
      setProjectSavingId(null);
    }
  };

  const handleConfirmTrash = () => {
    if (work === null || trashing) return;
    hapticWarning();
    Alert.alert(
      '移至回收站',
      `確定要將「${work.title}」移至回收站嗎？你仍可在 Mac 端回收站內還原。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '移至回收站',
          style: 'destructive',
          onPress: () => {
            void executeTrash();
          },
        },
      ],
    );
  };

  const executeTrash = async () => {
    if (work === null) return;
    setTrashing(true);
    try {
      await client.works.trash(work.id, { base_revision: currentRevisionId });
      hapticSuccess();
      onClose();
      onTrashed?.(work.id);
    } catch (err) {
      hapticError();
      Alert.alert('移至回收站失敗', formatApiError(err));
    } finally {
      setTrashing(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.root, { backgroundColor: colors.bg }]}>
        {/* Header */}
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
          <View style={styles.headerTextWrap}>
            <Text style={[styles.headerTitle, { color: colors.ink }]}>作品管理</Text>
            {work !== null && (
              <Text style={[styles.headerSubtitle, { color: colors.ink3 }]} numberOfLines={1}>
                {work.title}
              </Text>
            )}
          </View>
          <Pressable
            onPress={() => {
              hapticLight();
              onClose();
            }}
            accessibilityLabel="關閉作品管理"
            style={({ pressed }) => [
              styles.closeBtn,
              { backgroundColor: colors.sunken, opacity: pressed ? 0.75 : 1 },
            ]}
          >
            <SymbolIcon name="xmark" size={14} color={colors.ink2} weight="semibold" />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingBottom: Math.max(28, insets.bottom + 16) },
          ]}
        >
          {feedback !== null && (
            <View style={[styles.feedbackBanner, { backgroundColor: colors.okSoft }]}>
              <SymbolIcon name="checkmark.circle.fill" size={15} color={colors.ok} />
              <Text style={[styles.feedbackText, { color: colors.ok }]}>{feedback}</Text>
            </View>
          )}

          {/* Status Section */}
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: colors.ink2 }]}>創作狀態</Text>
              {statusSaving && <ActivityIndicator size="small" color={colors.accent} />}
            </View>
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: theme.hairline,
                },
              ]}
            >
              <View style={styles.statusGrid}>
                {STATUS_ORDER.map((st) => {
                  const selected = st === currentStatus;
                  return (
                    <Pressable
                      key={st}
                      onPress={() => void handleSelectStatus(st)}
                      disabled={statusSaving || trashing}
                      style={({ pressed }) => [
                        styles.statusPill,
                        {
                          backgroundColor: selected ? colors.accent : colors.sunken,
                          borderColor: selected ? colors.accent : colors.line,
                          borderWidth: theme.hairline,
                          opacity: pressed ? 0.78 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusPillText,
                          { color: selected ? colors.onAccent : colors.ink },
                        ]}
                      >
                        {WORK_STATUS_LABELS[st]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>

          {/* Projects Section */}
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: colors.ink2 }]}>所屬專案</Text>
              {projectsLoading && <ActivityIndicator size="small" color={colors.ink3} />}
            </View>
            <View
              style={[
                styles.groupedList,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: theme.hairline,
                },
              ]}
            >
              {projects.length === 0 ? (
                <View style={styles.emptyProjects}>
                  <Text style={[styles.emptyProjectsText, { color: colors.ink3 }]}>
                    {projectsLoading ? '正在載入專案…' : '尚無可用專案'}
                  </Text>
                </View>
              ) : (
                projects.map((proj, idx) => {
                  const checked = assignedProjectIds.includes(proj.id);
                  const busy = projectSavingId === proj.id;
                  return (
                    <React.Fragment key={proj.id}>
                      {idx > 0 && (
                        <View
                          style={[
                            styles.rowDivider,
                            { backgroundColor: colors.line, height: theme.hairline },
                          ]}
                        />
                      )}
                      <Pressable
                        onPress={() => void handleToggleProject(proj)}
                        disabled={projectSavingId !== null || trashing}
                        style={({ pressed }) => [
                          styles.projectRow,
                          { opacity: pressed ? 0.72 : 1 },
                        ]}
                      >
                        <View
                          style={[styles.projectDot, { backgroundColor: projectColor(proj.color) }]}
                        />
                        <Text style={[styles.projectName, { color: colors.ink }]} numberOfLines={1}>
                          {proj.name}
                        </Text>
                        <Text
                          style={[
                            styles.projectCount,
                            { color: colors.ink3, fontVariant: ['tabular-nums'] },
                          ]}
                        >
                          {proj.work_count}
                        </Text>
                        {busy ? (
                          <ActivityIndicator size="small" color={colors.accent} />
                        ) : (
                          <View
                            style={[
                              styles.checkCircle,
                              {
                                backgroundColor: checked ? colors.accent : 'transparent',
                                borderColor: checked ? colors.accent : colors.line,
                              },
                            ]}
                          >
                            {checked && (
                              <SymbolIcon
                                name="checkmark"
                                size={11}
                                color={colors.onAccent}
                                weight="bold"
                              />
                            )}
                          </View>
                        )}
                      </Pressable>
                    </React.Fragment>
                  );
                })
              )}
            </View>
          </View>

          {/* Danger Zone: Trash */}
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.ink2 }]}>危險操作</Text>
            <Pressable
              onPress={handleConfirmTrash}
              disabled={trashing}
              style={({ pressed }) => [
                styles.trashBtn,
                {
                  backgroundColor: colors.badSoft,
                  borderColor: `${colors.bad}40`,
                  borderWidth: theme.hairline,
                  opacity: pressed || trashing ? 0.75 : 1,
                },
              ]}
            >
              {trashing ? (
                <ActivityIndicator size="small" color={colors.bad} />
              ) : (
                <>
                  <SymbolIcon name="trash" size={16} color={colors.bad} weight="semibold" />
                  <Text style={[styles.trashBtnText, { color: colors.bad }]}>移至回收站</Text>
                </>
              )}
            </Pressable>
          </View>
        </ScrollView>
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
    paddingHorizontal: 18,
    paddingVertical: 14,
    gap: 12,
  },
  headerTextWrap: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  headerSubtitle: {
    fontSize: 13,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    padding: 18,
    gap: 22,
  },
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
  },
  feedbackText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  section: {
    gap: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  card: {
    borderRadius: 14,
    padding: 12,
  },
  statusGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  statusPill: {
    flexGrow: 1,
    flexBasis: '45%',
    minHeight: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  statusPillText: {
    fontSize: 14,
    fontWeight: '600',
  },
  groupedList: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  emptyProjects: {
    padding: 16,
    alignItems: 'center',
  },
  emptyProjectsText: {
    fontSize: 13.5,
  },
  rowDivider: {
    marginLeft: 38,
  },
  projectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    minHeight: 48,
  },
  projectDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  projectName: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
  },
  projectCount: {
    fontSize: 12.5,
  },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trashBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: 12,
  },
  trashBtnText: {
    fontSize: 15.5,
    fontWeight: '600',
  },
});
