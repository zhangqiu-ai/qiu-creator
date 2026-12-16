import type { AiProviderStatus } from '@qiu-creator/contracts';
import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { t } from '../i18n';
import { af } from '../i18n/aiFill.ts';
import type { FieldOutcome, OutcomeKey } from '../lib/aiFill.ts';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

/** The notice in the app's language; the server's own text only if it names no template. */
function noticeText(status: AiProviderStatus): string {
  const { template, params } = status.notice;
  if (template === 'relay') return t('ai.noticeRelay');
  if (template === 'cloud_provider' && params !== undefined) {
    return t('ai.noticeCloudProvider', params);
  }
  return status.notice.text;
}

const RETRYABLE: ReadonlySet<OutcomeKey> = new Set<OutcomeKey>([
  'failed',
  'wrong_language',
  'truncated',
  'rate_limited',
  'skipped_source_changed',
]);

const OUTCOME_LINE: Record<
  Exclude<OutcomeKey, 'written_over_target' | 'over_limit'>,
  () => string
> = {
  written: () => af('outWritten'),
  unchanged_same: () => af('outSame'),
  unchanged_no_image: () => af('outNoImage'),
  skipped_user_edited: () => af('outUserEdited'),
  skipped_source_changed: () => af('outSourceChanged'),
  wrong_language: () => af('outWrongLanguage'),
  truncated: () => af('outTruncated'),
  rate_limited: () => af('outRateLimited'),
  failed: () => af('outFailed'),
};

/** One sentence for a field's result; the words never claim more than the service said. */
export function outcomeLine(outcome: FieldOutcome): string {
  if (outcome.key === 'written_over_target') {
    return af('outOverTarget', { over: Math.max(0, (outcome.actual ?? 0) - (outcome.limit ?? 0)) });
  }
  if (outcome.key === 'over_limit') {
    return af('outOverLimit', { limit: outcome.limit ?? 0, actual: outcome.actual ?? 0 });
  }
  return OUTCOME_LINE[outcome.key]();
}

export interface AiFieldBarProps {
  label: string;
  busy: boolean;
  disabled?: boolean;
  onPress: () => void;
  /** Shown after a write: undo this field's last AI change. */
  onUndo?: (() => void) | undefined;
  outcome?: FieldOutcome | null | undefined;
  /** `over_limit`: the shortest try, to use as is. */
  onUseCandidate?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
}

/**
 * The AI button under a field, the same place for every field so nothing
 * moves when a result arrives: the line below it is always reserved (QC-274).
 */
export function AiFieldBar(props: AiFieldBarProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  const { outcome } = props;
  const tone =
    outcome === null || outcome === undefined
      ? colors.ink3
      : outcome.tone === 'ok'
        ? colors.ok
        : outcome.tone === 'bad'
          ? colors.bad
          : colors.ink3;
  return (
    <View style={styles.bar}>
      <View style={styles.barRow}>
        <Pressable
          onPress={props.onPress}
          disabled={props.busy || props.disabled === true}
          accessibilityRole="button"
          accessibilityState={{ busy: props.busy, disabled: props.busy || props.disabled === true }}
          style={({ pressed }) => [
            styles.aiBtn,
            {
              backgroundColor: colors.accentSoft,
              opacity: pressed || props.busy || props.disabled === true ? 0.6 : 1,
            },
          ]}
        >
          {props.busy ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : (
            <SymbolIcon name="sparkles" size={14} color={colors.accent} />
          )}
          <Text style={[styles.aiBtnText, { color: colors.accent }]}>
            {props.busy ? af('btnBusy') : props.label}
          </Text>
        </Pressable>
        {props.onUndo !== undefined && !props.busy && (
          <Pressable
            onPress={props.onUndo}
            accessibilityRole="button"
            hitSlop={6}
            style={({ pressed }) => [styles.undoBtn, { opacity: pressed ? 0.5 : 1 }]}
          >
            <SymbolIcon name="arrow.uturn.backward" size={13} color={colors.ink2} />
            <Text style={[styles.undoText, { color: colors.ink2 }]}>{af('btnUndo')}</Text>
          </Pressable>
        )}
      </View>
      <View style={styles.lineRow}>
        {outcome !== null && outcome !== undefined && !props.busy && (
          <>
            <Text style={[styles.line, { color: tone }]} numberOfLines={2}>
              {outcomeLine(outcome)}
            </Text>
            {outcome.key === 'over_limit' && outcome.candidate !== undefined && (
              <Pressable
                onPress={props.onUseCandidate}
                accessibilityRole="button"
                style={styles.lineAction}
              >
                <Text style={[styles.lineActionText, { color: colors.accent }]}>
                  {af('useCandidate')}
                </Text>
              </Pressable>
            )}
            {RETRYABLE.has(outcome.key) && outcome.candidate === undefined && (
              <Pressable
                onPress={props.onRetry}
                accessibilityRole="button"
                style={styles.lineAction}
              >
                <Text style={[styles.lineActionText, { color: colors.accent }]}>{af('retry')}</Text>
              </Pressable>
            )}
          </>
        )}
      </View>
    </View>
  );
}

export interface PlanRow {
  key: string;
  label: string;
  /** What is wrong with it now: 空白 or 超過 N 字. */
  why: string;
}

export interface AiFillSheetProps {
  visible: boolean;
  platformLabel: string;
  rows: readonly PlanRow[];
  material: string;
  costUsd: number | null | undefined;
  status: AiProviderStatus | null;
  /** The user has to agree to the notice before anything is sent. */
  needsConsent: boolean;
  consentFailed: boolean;
  onAgree: () => void;
  onStart: () => void;
  onClose: () => void;
}

/** The plan sheet behind 「AI 補齊」: what will be filled, from what, at what cost, sent where. */
export function AiFillSheet(props: AiFillSheetProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  const costLine =
    props.costUsd === undefined
      ? null
      : props.costUsd === null
        ? af('planCostUnknown')
        : af('planCost', { cost: props.costUsd.toFixed(4) });
  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <View style={[styles.sheet, { backgroundColor: colors.bg }]}>
        <View style={[styles.sheetHeader, { borderBottomColor: colors.line }]}>
          <Text style={[styles.sheetTitle, { color: colors.ink }]}>
            {props.needsConsent ? af('consentTitle') : af('planTitle')} · {props.platformLabel}
          </Text>
          <Pressable
            onPress={props.onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={af('close')}
          >
            <Text style={[styles.sheetClose, { color: colors.accent }]}>{af('close')}</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.sheetBody}>
          {props.needsConsent && props.status !== null ? (
            <>
              <Text style={[styles.notice, { color: colors.ink }]}>{noticeText(props.status)}</Text>
              <Text style={[styles.hint, { color: colors.ink3 }]}>{af('consentNote')}</Text>
              {props.consentFailed && (
                <Text style={[styles.hint, { color: colors.bad }]}>{af('consentFailed')}</Text>
              )}
            </>
          ) : (
            <>
              <Text style={[styles.hint, { color: colors.ink2 }]}>{af('planIntro')}</Text>
              {props.rows.length === 0 ? (
                <Text style={[styles.empty, { color: colors.ink2 }]}>{af('planNothing')}</Text>
              ) : (
                <View
                  style={[
                    styles.rows,
                    { backgroundColor: colors.surface, borderColor: colors.line },
                  ]}
                >
                  {props.rows.map((row, i) => (
                    <View
                      key={row.key}
                      style={[
                        styles.planRow,
                        i > 0 && {
                          borderTopColor: colors.line,
                          borderTopWidth: StyleSheet.hairlineWidth,
                        },
                      ]}
                    >
                      <Text style={[styles.rowLabel, { color: colors.ink }]}>{row.label}</Text>
                      <Text style={[styles.rowWhy, { color: colors.ink3 }]}>{row.why}</Text>
                    </View>
                  ))}
                </View>
              )}
              <Text style={[styles.hint, { color: colors.ink3 }]}>
                {af('planFrom', { material: props.material })}
              </Text>
              {costLine !== null && (
                <Text style={[styles.hint, { color: colors.ink3 }]}>{costLine}</Text>
              )}
              {props.status !== null && (
                <Text style={[styles.hint, { color: colors.ink3 }]}>
                  {af('planSend', { name: props.status.name, company: props.status.company })}
                </Text>
              )}
            </>
          )}
        </ScrollView>
        <View style={[styles.sheetFooter, { borderTopColor: colors.line }]}>
          <Pressable
            onPress={props.needsConsent ? props.onAgree : props.onStart}
            disabled={!props.needsConsent && props.rows.length === 0}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.primary,
              {
                backgroundColor: colors.accent,
                opacity: pressed || (!props.needsConsent && props.rows.length === 0) ? 0.5 : 1,
              },
            ]}
          >
            <Text style={[styles.primaryText, { color: colors.onAccent }]}>
              {props.needsConsent ? af('consentAgree') : af('planStart')}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  bar: { marginTop: 8 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  aiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
  },
  aiBtnText: { fontSize: 14, fontWeight: '600' },
  undoBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36 },
  undoText: { fontSize: 13, fontWeight: '500' },
  lineRow: { minHeight: 20, marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 10 },
  line: { flexShrink: 1, fontSize: 12.5 },
  lineAction: { minHeight: 28, justifyContent: 'center' },
  lineActionText: { fontSize: 12.5, fontWeight: '600' },
  sheet: { flex: 1 },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    height: 54,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetTitle: { fontSize: 17, fontWeight: '600' },
  sheetClose: { fontSize: 16 },
  sheetBody: { padding: 16, gap: 12 },
  notice: { fontSize: 15, lineHeight: 22 },
  hint: { fontSize: 13, lineHeight: 19 },
  empty: { fontSize: 15, paddingVertical: 12 },
  rows: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  planRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 44,
    alignItems: 'center',
  },
  rowLabel: { fontSize: 15, fontWeight: '500' },
  rowWhy: { fontSize: 13 },
  sheetFooter: { padding: 16, borderTopWidth: StyleSheet.hairlineWidth },
  primary: { minHeight: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontSize: 16, fontWeight: '600' },
});
