import React, { useEffect, useRef, useState } from 'react';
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
import { useLocale, t } from '../i18n';
import { formatApiError } from '../lib/client';
import { createIdempotencyKey } from '../lib/format';
import { hapticError, hapticLight, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface ImportUrlModalProps {
  visible: boolean;
  onClose: () => void;
  onImported: () => void;
}

type ImportPhase = 'idle' | 'submitting' | 'downloading' | 'succeeded';

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function ImportUrlModal({
  visible,
  onClose,
  onImported,
}: ImportUrlModalProps): React.JSX.Element {
  useLocale();
  const { client } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;

  const [urlText, setUrlText] = useState('');
  const [filenameText, setFilenameText] = useState('');
  const [phase, setPhase] = useState<ImportPhase>('idle');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const busy = phase === 'submitting' || phase === 'downloading';

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const reset = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setUrlText('');
    setFilenameText('');
    setPhase('idle');
    setStatusMessage(null);
    setError(null);
  };

  const handleClose = () => {
    const wasDownloading = phase === 'downloading';
    reset();
    if (wasDownloading) {
      onImported();
    }
    onClose();
  };

  const handleImport = async () => {
    const cleanUrl = urlText.trim();
    if (cleanUrl === '') {
      setError(t('mobile.importUrlErrEmpty'));
      hapticError();
      return;
    }
    if (!isValidHttpUrl(cleanUrl)) {
      setError(t('mobile.importUrlErrScheme'));
      hapticError();
      return;
    }

    const cleanFilename = filenameText.trim();
    setPhase('submitting');
    setStatusMessage(t('mobile.importUrlStatusCreating'));
    setError(null);
    hapticLight();

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const job = await client.imports.url(
        {
          url: cleanUrl,
          filename: cleanFilename === '' ? undefined : cleanFilename,
        },
        { idempotencyKey: createIdempotencyKey('import-url') },
      );

      if (abortRef.current !== controller) return;

      if (job.status === 'succeeded') {
        setPhase('succeeded');
        setStatusMessage(t('mobile.importUrlStatusDone'));
        hapticSuccess();
        onImported();
        closeTimerRef.current = setTimeout(() => {
          reset();
          onClose();
        }, 650);
        return;
      }

      if (job.status === 'failed') {
        setPhase('idle');
        setStatusMessage(null);
        setError(job.error ?? t('mobile.importUrlErrDownload'));
        hapticError();
        return;
      }

      setPhase('downloading');
      setStatusMessage(t('mobile.importUrlStatusDownloading'));

      const finished = await client.jobs.wait(job.id, {
        intervalMs: 700,
        timeoutMs: 45_000,
        signal: controller.signal,
      });

      if (abortRef.current !== controller) return;

      if (finished.status === 'succeeded') {
        setPhase('succeeded');
        setStatusMessage(t('mobile.importUrlStatusDone'));
        hapticSuccess();
        onImported();
        closeTimerRef.current = setTimeout(() => {
          reset();
          onClose();
        }, 650);
      } else {
        setPhase('idle');
        setStatusMessage(null);
        setError(finished.error ?? t('mobile.importUrlErrInvalidMedia'));
        hapticError();
      }
    } catch (err) {
      if (abortRef.current !== controller) return;
      setPhase('idle');
      setStatusMessage(null);
      hapticError();
      setError(formatApiError(err));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };

  const canSubmit = !busy && phase !== 'succeeded' && urlText.trim() !== '';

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
          <Pressable onPress={handleClose} style={styles.headerBtn}>
            <Text style={[styles.headerBtnText, { color: colors.ink2 }]}>
              {phase === 'downloading' ? t('mobile.importUrlBackground') : t('common.cancel')}
            </Text>
          </Pressable>
          <Text style={[styles.headerTitle, { color: colors.ink }]}>
            {t('mobile.importUrlTitle')}
          </Text>
          <Pressable
            onPress={() => void handleImport()}
            disabled={!canSubmit}
            style={styles.headerBtn}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Text
                style={[
                  styles.headerBtnText,
                  styles.headerBtnPrimary,
                  { color: colors.accent, opacity: canSubmit ? 1 : 0.4 },
                ]}
              >
                {t('mobile.importUrlAction')}
              </Text>
            )}
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View
            style={[
              styles.hintCard,
              {
                backgroundColor: colors.accentSoft,
                borderColor: colors.line,
                borderWidth: theme.hairline,
              },
            ]}
          >
            <SymbolIcon name="link" size={16} color={colors.accent} weight="semibold" />
            <Text style={[styles.hintText, { color: colors.ink2 }]}>
              {t('mobile.importUrlLead')}
            </Text>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={[styles.label, { color: colors.ink2 }]}>
              {t('mobile.importUrlFieldUrl')}
            </Text>
            <View
              style={[
                styles.inputWrap,
                {
                  backgroundColor: colors.surface,
                  borderColor: error !== null ? colors.bad : colors.line,
                  borderWidth: theme.hairline,
                },
              ]}
            >
              <TextInput
                value={urlText}
                onChangeText={(text) => {
                  setUrlText(text);
                  if (error !== null) setError(null);
                }}
                placeholder="https://example.com/media.jpg"
                placeholderTextColor={colors.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                editable={!busy && phase !== 'succeeded'}
                keyboardType="url"
                returnKeyType="go"
                onSubmitEditing={() => {
                  if (canSubmit) void handleImport();
                }}
                style={[styles.input, { color: colors.ink }]}
              />
              {urlText !== '' && !busy && phase !== 'succeeded' && (
                <Pressable
                  onPress={() => {
                    hapticLight();
                    setUrlText('');
                    setError(null);
                  }}
                  hitSlop={10}
                  accessibilityLabel={t('mobile.importUrlClearA11y')}
                  style={styles.clearBtn}
                >
                  <SymbolIcon name="xmark" size={13} color={colors.ink3} weight="semibold" />
                </Pressable>
              )}
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={[styles.label, { color: colors.ink2 }]}>
              {t('mobile.importUrlFieldName')}
            </Text>
            <View
              style={[
                styles.inputWrap,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: theme.hairline,
                },
              ]}
            >
              <TextInput
                value={filenameText}
                onChangeText={setFilenameText}
                placeholder={t('mobile.importUrlNamePlaceholder')}
                placeholderTextColor={colors.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy && phase !== 'succeeded'}
                returnKeyType="done"
                style={[styles.input, { color: colors.ink }]}
              />
            </View>
          </View>

          {statusMessage !== null && (
            <View
              style={[
                styles.statusCard,
                {
                  backgroundColor: phase === 'succeeded' ? colors.okSoft : colors.surface,
                  borderColor: phase === 'succeeded' ? colors.ok : colors.line,
                  borderWidth: theme.hairline,
                },
              ]}
            >
              {phase === 'succeeded' ? (
                <SymbolIcon name="checkmark.circle.fill" size={18} color={colors.ok} />
              ) : (
                <ActivityIndicator size="small" color={colors.accent} />
              )}
              <Text
                style={[
                  styles.statusText,
                  { color: phase === 'succeeded' ? colors.ok : colors.ink },
                ]}
              >
                {statusMessage}
              </Text>
            </View>
          )}

          {error !== null && (
            <View
              style={[
                styles.errorCard,
                {
                  backgroundColor: colors.badSoft,
                  borderColor: colors.bad,
                  borderWidth: theme.hairline,
                },
              ]}
            >
              <SymbolIcon name="exclamationmark.triangle.fill" size={16} color={colors.bad} />
              <Text style={[styles.errorText, { color: colors.bad }]}>{error}</Text>
            </View>
          )}

          <Pressable
            onPress={() => void handleImport()}
            disabled={!canSubmit}
            style={({ pressed }) => [
              styles.submitBtn,
              {
                backgroundColor: colors.accent,
                opacity: !canSubmit ? 0.45 : pressed ? 0.85 : 1,
              },
            ]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.onAccent} />
            ) : (
              <SymbolIcon
                name="arrow.down.circle.fill"
                size={18}
                color={colors.onAccent}
                weight="semibold"
              />
            )}
            <Text style={[styles.submitBtnText, { color: colors.onAccent }]}>
              {phase === 'submitting'
                ? t('mobile.importUrlBtnSending')
                : phase === 'downloading'
                  ? t('mobile.importUrlBtnDownloading')
                  : phase === 'succeeded'
                    ? t('mobile.importUrlBtnDone')
                    : t('mobile.importUrlBtnSubmit')}
            </Text>
          </Pressable>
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
    minWidth: 64,
    minHeight: 44,
    justifyContent: 'center',
  },
  headerBtnText: {
    fontSize: 16,
    fontWeight: '500',
  },
  headerBtnPrimary: {
    fontWeight: '600',
    textAlign: 'right',
  },
  headerTitle: {
    fontSize: 16.5,
    fontWeight: '600',
  },
  content: {
    padding: 16,
    gap: 16,
  },
  hintCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  hintText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
  },
  fieldGroup: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    paddingHorizontal: 2,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    minHeight: 46,
    gap: 8,
  },
  input: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 10,
  },
  clearBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  statusText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  errorText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
    marginTop: 4,
  },
  submitBtnText: {
    fontSize: 15.5,
    fontWeight: '600',
  },
});
