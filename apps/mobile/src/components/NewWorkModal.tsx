import type { Project, WorkDetail, WorkType } from '@qiu-creator/contracts';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { formatApiError } from '../lib/client';
import { createIdempotencyKey, projectColor, WORK_TYPE_LABELS } from '../lib/format';
import { hapticError, hapticSelection, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { SegmentedControl } from './SegmentedControl';

export interface NewWorkModalProps {
  visible: boolean;
  projects: readonly Project[];
  defaultProjectId?: string | null;
  onClose: () => void;
  onCreated: (work: WorkDetail) => void;
}

const TYPE_OPTIONS: readonly { value: WorkType; label: string }[] = [
  { value: 'article', label: WORK_TYPE_LABELS.article },
  { value: 'image', label: WORK_TYPE_LABELS.image },
  { value: 'video', label: WORK_TYPE_LABELS.video },
];

export function NewWorkModal({
  visible,
  projects,
  defaultProjectId = null,
  onClose,
  onCreated,
}: NewWorkModalProps): React.JSX.Element {
  const { client } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;

  const [title, setTitle] = useState('');
  const [workType, setWorkType] = useState<WorkType>('article');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(defaultProjectId);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setTitle('');
    setWorkType('article');
    setSelectedProjectId(defaultProjectId);
    setError(null);
  };

  const handleClose = () => {
    if (submitting) return;
    reset();
    onClose();
  };

  const handleCreate = async () => {
    const cleanTitle = title.trim();
    if (cleanTitle === '') {
      setError('請輸入作品標題');
      hapticError();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await client.works.create(
        {
          title: cleanTitle,
          type: workType,
          source: 'ios-app',
          markdown: workType === 'article' ? `# ${cleanTitle}\n\n` : '',
          project_ids: selectedProjectId !== null ? [selectedProjectId] : undefined,
        },
        { idempotencyKey: createIdempotencyKey('create-work') },
      );
      hapticSuccess();
      reset();
      onCreated(created);
    } catch (err) {
      hapticError();
      setError(formatApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        style={[styles.root, { backgroundColor: colors.bg }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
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
          <Pressable onPress={handleClose} style={styles.headerBtn} disabled={submitting}>
            <Text style={[styles.headerBtnText, { color: colors.ink2 }]}>取消</Text>
          </Pressable>
          <Text style={[styles.headerTitle, { color: colors.ink }]}>新建作品</Text>
          <Pressable
            onPress={() => void handleCreate()}
            style={styles.headerBtn}
            disabled={submitting}
          >
            {submitting ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Text style={[styles.headerBtnText, styles.headerPrimary, { color: colors.accent }]}>
                建立
              </Text>
            )}
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.ink2 }]}>標題</Text>
            <View
              style={[
                styles.inputBox,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: theme.hairline,
                },
              ]}
            >
              <TextInput
                value={title}
                onChangeText={(text) => {
                  setTitle(text);
                  if (error !== null) setError(null);
                }}
                placeholder="例如：週末露營裝備清單"
                placeholderTextColor={colors.ink3}
                style={[styles.input, { color: colors.ink }]}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={() => void handleCreate()}
              />
            </View>
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.ink2 }]}>作品類型</Text>
            <SegmentedControl options={TYPE_OPTIONS} value={workType} onChange={setWorkType} />
          </View>

          {projects.length > 0 && (
            <View style={styles.section}>
              <Text style={[styles.label, { color: colors.ink2 }]}>所屬專案（選填）</Text>
              <View style={styles.chipWrap}>
                <Pressable
                  onPress={() => {
                    hapticSelection();
                    setSelectedProjectId(null);
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor:
                        selectedProjectId === null ? colors.accentSoft : colors.surface,
                      borderColor: selectedProjectId === null ? colors.accent : colors.line,
                      borderWidth: selectedProjectId === null ? 1 : theme.hairline,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: selectedProjectId === null ? colors.accent : colors.ink2 },
                    ]}
                  >
                    不指定
                  </Text>
                </Pressable>
                {projects
                  .filter((p) => !p.archived)
                  .map((project) => {
                    const active = selectedProjectId === project.id;
                    return (
                      <Pressable
                        key={project.id}
                        onPress={() => {
                          hapticSelection();
                          setSelectedProjectId(project.id);
                        }}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? colors.accentSoft : colors.surface,
                            borderColor: active ? colors.accent : colors.line,
                            borderWidth: active ? 1 : theme.hairline,
                          },
                        ]}
                      >
                        <View
                          style={[styles.dot, { backgroundColor: projectColor(project.color) }]}
                        />
                        <Text
                          style={[styles.chipText, { color: active ? colors.accent : colors.ink }]}
                        >
                          {project.name}
                        </Text>
                      </Pressable>
                    );
                  })}
              </View>
            </View>
          )}

          {error !== null && (
            <View style={[styles.errorBox, { backgroundColor: colors.badSoft }]}>
              <Text style={[styles.errorText, { color: colors.bad }]}>{error}</Text>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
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
    minHeight: 54,
  },
  headerBtn: {
    minWidth: 56,
    minHeight: 44,
    justifyContent: 'center',
  },
  headerBtnText: {
    fontSize: 16,
    fontWeight: '500',
  },
  headerPrimary: {
    textAlign: 'right',
    fontWeight: '600',
  },
  headerTitle: {
    fontSize: 16.5,
    fontWeight: '600',
  },
  body: {
    padding: 20,
    gap: 22,
  },
  section: {
    gap: 8,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    paddingHorizontal: 4,
  },
  inputBox: {
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 48,
    justifyContent: 'center',
  },
  input: {
    fontSize: 16,
    paddingVertical: 12,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 38,
    borderRadius: 999,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  chipText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  errorBox: {
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
});
