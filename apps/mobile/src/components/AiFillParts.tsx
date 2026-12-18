import type { AiProviderStatus, MemoryItem, MemoryUnmet } from '@qiu-creator/contracts';
import React, { useState } from 'react';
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
import { mt } from '../i18n/memory';
import type { FieldOutcome, OutcomeKey } from '../lib/aiFill.ts';
import { itemCountLabel } from '../lib/memoryUi';
import { useTheme } from '../theme/theme';
import { PlatformMark } from './PlatformMark';
import { SymbolIcon } from './SymbolIcon';
import { MemoryUseRow, UnmetNotice } from './WritingMemoryParts';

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
  'layout_lost',
  'references_changed',
  'content_lost',
  'skipped_source_changed',
]);

const OUTCOME_LINE: Record<
  Exclude<OutcomeKey, 'written_over_target' | 'over_limit'>,
  () => string
> = {
  written: () => af('outWritten'),
  written_credits_left_out: () => af('outCreditsLeftOut'),
  written_mine_kept: () => af('outMineKept'),
  unchanged_same: () => af('outSame'),
  unchanged_no_image: () => af('outNoImage'),
  skipped_user_edited: () => af('outUserEdited'),
  skipped_source_changed: () => af('outSourceChanged'),
  wrong_language: () => af('outWrongLanguage'),
  truncated: () => af('outTruncated'),
  rate_limited: () => af('outRateLimited'),
  layout_lost: () => af('outLayoutLost'),
  content_lost: () => af('outContentLost'),
  references_changed: () => af('outReferencesChanged'),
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
  /** Another word for the undo button (e.g. 去歷史). */
  undoLabel?: string | undefined;
  outcome?: FieldOutcome | null | undefined;
  /** `over_limit`: the shortest try, to use as is. */
  onUseCandidate?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  /** Plain purple text instead of a pill, as the create page's title link is drawn. */
  link?: boolean | undefined;
  /** Said before the press: what the button touches (e.g. the draft every platform shares). */
  note?: string | undefined;
  /** Number of applicable memories for this field (text fields only, > 0 shows split menu). */
  memoryCount?: number | undefined;
  /** Whether this field's next AI call uses memory (default true). */
  useMemory?: boolean | undefined;
  onUseMemoryChange?: ((next: boolean) => void) | undefined;
  /** Unmet memory preference notice to render below this field. */
  unmet?: MemoryUnmet | null | undefined;
  unmetField?: 'title' | 'summary' | 'tags' | 'body' | undefined;
  unmetTargetLimit?: number | undefined;
  onUnmetFix?: (() => void) | undefined;
  onUnmetDismiss?: (() => void) | undefined;
}

/**
 * The AI button under a field, the same place for every field so nothing
 * moves when a result arrives: the line below it is always reserved (QC-274).
 */
export function AiFieldBar(props: AiFieldBarProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, v2, hairline } = theme;
  const [menuOpen, setMenuOpen] = useState(false);
  const { outcome, unmet } = props;
  const showSplit =
    props.memoryCount !== undefined &&
    props.memoryCount > 0 &&
    props.onUseMemoryChange !== undefined;
  const useMemory = props.useMemory !== false;
  // Warning merge rule: hide soft "比建議長" when a memory length notice is shown.
  const hideSoftOver =
    unmet !== null &&
    unmet !== undefined &&
    unmet.limit !== undefined &&
    outcome?.key === 'written_over_target';
  const visibleOutcome = hideSoftOver ? null : outcome;
  const tone =
    visibleOutcome === null || visibleOutcome === undefined
      ? colors.ink3
      : visibleOutcome.tone === 'ok'
        ? colors.ok
        : visibleOutcome.tone === 'bad'
          ? colors.bad
          : colors.ink3;
  return (
    <View style={styles.bar}>
      <View style={styles.barRow}>
        <View style={styles.splitWrap}>
          <Pressable
            onPress={() => {
              setMenuOpen(false);
              props.onPress();
            }}
            disabled={props.busy || props.disabled === true}
            accessibilityRole="button"
            accessibilityState={{
              busy: props.busy,
              disabled: props.busy || props.disabled === true,
            }}
            style={({ pressed }) => [
              styles.aiBtn,
              props.link === true && styles.aiBtnLink,
              showSplit && props.link !== true && styles.aiBtnSplitLeft,
              {
                backgroundColor: props.link === true ? 'transparent' : `${v2.accentAi}26`,
                opacity: pressed || props.busy || props.disabled === true ? 0.6 : 1,
              },
            ]}
          >
            {props.busy ? (
              <ActivityIndicator size="small" color={v2.accentAi} />
            ) : (
              <SymbolIcon name="sparkles" size={14} color={v2.accentAi} />
            )}
            <Text style={[styles.aiBtnText, { color: v2.accentAi }]}>
              {props.busy ? af('btnBusy') : props.label}
            </Text>
          </Pressable>
          {showSplit && (
            <Pressable
              onPress={() => {
                setMenuOpen((v) => !v);
              }}
              disabled={props.busy || props.disabled === true}
              accessibilityRole="button"
              accessibilityLabel={mt('moreOptions')}
              accessibilityState={{
                expanded: menuOpen,
                disabled: props.busy || props.disabled === true,
              }}
              hitSlop={6}
              style={({ pressed }) => [
                styles.splitToggle,
                props.link === true && styles.splitToggleLink,
                {
                  backgroundColor: props.link === true ? 'transparent' : `${v2.accentAi}26`,
                  borderLeftColor: props.link === true ? 'transparent' : `${v2.accentAi}40`,
                  borderLeftWidth: props.link === true ? 0 : hairline,
                  opacity: pressed || props.busy || props.disabled === true ? 0.6 : 1,
                },
              ]}
            >
              <SymbolIcon
                name={menuOpen ? 'chevron.up' : 'chevron.down'}
                size={12}
                color={v2.accentAi}
              />
            </Pressable>
          )}
        </View>
        {props.onUndo !== undefined && !props.busy && (
          <Pressable
            onPress={props.onUndo}
            accessibilityRole="button"
            hitSlop={6}
            style={({ pressed }) => [styles.undoBtn, { opacity: pressed ? 0.5 : 1 }]}
          >
            <SymbolIcon name="arrow.uturn.backward" size={13} color={colors.ink2} />
            <Text style={[styles.undoText, { color: colors.ink2 }]}>
              {props.undoLabel ?? af('btnUndo')}
            </Text>
          </Pressable>
        )}
      </View>
      {showSplit && menuOpen && (
        <View
          style={[
            styles.splitMenu,
            {
              backgroundColor: colors.surface,
              borderColor: colors.line,
              borderWidth: hairline,
            },
          ]}
        >
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: useMemory }}
            onPress={() => {
              props.onUseMemoryChange?.(!useMemory);
            }}
            style={({ pressed }) => [styles.splitMenuRow, { opacity: pressed ? 0.65 : 1 }]}
          >
            <Text style={[styles.splitMenuLabel, { color: colors.ink }]}>{mt('useMyMemory')}</Text>
            <View style={styles.splitMenuRight}>
              <Text style={[styles.splitMenuMeta, { color: colors.ink3 }]}>
                {useMemory ? itemCountLabel(props.memoryCount ?? 0) : mt('notThisTime')}
              </Text>
              {useMemory && <SymbolIcon name="checkmark" size={14} color={colors.accent} />}
            </View>
          </Pressable>
        </View>
      )}
      {props.note !== undefined && (
        <Text style={[styles.line, { color: colors.ink3 }]}>{props.note}</Text>
      )}
      <View style={styles.lineRow}>
        {visibleOutcome !== null && visibleOutcome !== undefined && !props.busy && (
          <>
            <Text style={[styles.line, { color: tone }]} numberOfLines={2}>
              {outcomeLine(visibleOutcome)}
            </Text>
            {visibleOutcome.key === 'over_limit' &&
              visibleOutcome.candidate !== undefined &&
              props.onUseCandidate !== undefined && (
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
            {RETRYABLE.has(visibleOutcome.key) && visibleOutcome.candidate === undefined && (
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
      {unmet !== null &&
        unmet !== undefined &&
        props.unmetField !== undefined &&
        props.onUnmetFix !== undefined &&
        props.onUnmetDismiss !== undefined &&
        !props.busy && (
          <UnmetNotice
            unmet={unmet}
            field={props.unmetField}
            targetLimit={props.unmetTargetLimit}
            disabled={props.disabled}
            onFix={props.onUnmetFix}
            onDismiss={props.onUnmetDismiss}
          />
        )}
    </View>
  );
}

export interface PlanItem {
  key: string;
  /** The platform it is for; shown (as its icon) only when the sheet spans platforms. */
  platform: string;
  label: string;
  /** What will be done, or 已填，不動. */
  say: string;
  /** Something is left to fill; a filled one cannot be ticked. */
  needs: boolean;
  checked: boolean;
}

export interface AiFillSheetProps {
  visible: boolean;
  platformLabel: string;
  /** More than one platform: offer 本平台 / 全部平台. */
  showScope: boolean;
  scope: 'one' | 'all';
  onScope: (scope: 'one' | 'all') => void;
  items: readonly PlanItem[];
  onToggle: (key: string) => void;
  material: string;
  costUsd: number | null | undefined;
  status: AiProviderStatus | null;
  /** The user has to agree to the notice before anything is sent. */
  needsConsent: boolean;
  consentFailed: boolean;
  onAgree: () => void;
  onStart: () => void;
  onClose: () => void;
  memory?:
    | {
        items: readonly MemoryItem[];
        failed: boolean;
        offline: boolean;
        checked: boolean;
        onCheckedChange: (next: boolean) => void;
        scopeLabel: (item: Pick<MemoryItem, 'scope' | 'scope_id'>) => string;
      }
    | undefined;
}

/** The plan sheet behind 「AI 補齊」: what will be filled, from what, at what cost, sent where. */
export function AiFillSheet(props: AiFillSheetProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  const count = props.items.filter((i) => i.needs && i.checked).length;
  const costLine =
    props.costUsd === undefined
      ? null
      : props.costUsd === null
        ? af('planCostUnknown')
        : af('planCost', { cost: props.costUsd.toFixed(4) });
  const canStart = props.needsConsent || count > 0;
  return (
    <Modal visible={props.visible} animationType="slide" transparent onRequestClose={props.onClose}>
      <View style={styles.modalRoot}>
        <Pressable
          style={[styles.scrim, { backgroundColor: 'rgba(0,0,0,0.45)' }]}
          onPress={props.onClose}
          accessibilityRole="button"
          accessibilityLabel={af('close')}
        />
        <View style={[styles.panel, { backgroundColor: colors.bg }]}>
          <View style={[styles.grabber, { backgroundColor: colors.line }]} />
          <Text style={[styles.panelTitle, { color: colors.ink }]}>
            {props.needsConsent ? af('consentTitle') : af('planTitle')}
          </Text>
          <ScrollView
            style={styles.panelScroll}
            contentContainerStyle={styles.panelBody}
            bounces={false}
          >
            {props.needsConsent && props.status !== null ? (
              <>
                <Text style={[styles.notice, { color: colors.ink }]}>
                  {noticeText(props.status)}
                </Text>
                <Text style={[styles.hint, { color: colors.ink3 }]}>{af('consentNote')}</Text>
                {props.consentFailed && (
                  <Text style={[styles.hint, { color: colors.bad }]}>{af('consentFailed')}</Text>
                )}
              </>
            ) : (
              <>
                {props.showScope && (
                  <View
                    style={[styles.scope, { backgroundColor: colors.sunken }]}
                    accessibilityRole="tablist"
                  >
                    {(['one', 'all'] as const).map((value) => {
                      const on = props.scope === value;
                      return (
                        <Pressable
                          key={value}
                          onPress={() => {
                            props.onScope(value);
                          }}
                          accessibilityRole="tab"
                          accessibilityState={{ selected: on }}
                          style={[styles.scopeBtn, on && { backgroundColor: colors.surface }]}
                        >
                          <Text style={[styles.scopeText, { color: colors.ink }]} numberOfLines={1}>
                            {value === 'one' ? props.platformLabel : af('planScopeAll')}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
                {props.items.length === 0 ? (
                  <Text style={[styles.empty, { color: colors.ink2 }]}>{af('planNothing')}</Text>
                ) : (
                  <View
                    style={[
                      styles.rows,
                      { backgroundColor: colors.surface, borderColor: colors.line },
                    ]}
                  >
                    {props.items.map((item, i) => (
                      <Pressable
                        key={item.key}
                        onPress={() => {
                          props.onToggle(item.key);
                        }}
                        disabled={!item.needs}
                        accessibilityRole="checkbox"
                        accessibilityState={{
                          checked: item.needs && item.checked,
                          disabled: !item.needs,
                        }}
                        style={[
                          styles.planRow,
                          i > 0 && {
                            borderTopColor: colors.line,
                            borderTopWidth: StyleSheet.hairlineWidth,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.tick,
                            {
                              borderColor: item.needs ? colors.ink3 : colors.line,
                              backgroundColor:
                                item.needs && item.checked ? colors.ink : 'transparent',
                            },
                          ]}
                        >
                          {item.needs && item.checked && (
                            <SymbolIcon
                              name="checkmark"
                              size={11}
                              color={colors.bg}
                              weight="bold"
                            />
                          )}
                        </View>
                        {props.scope === 'all' && (
                          <PlatformMark platform={item.platform} size={18} />
                        )}
                        <Text
                          style={[
                            styles.rowLabel,
                            { color: item.needs ? colors.ink : colors.ink3 },
                          ]}
                        >
                          {item.label}
                        </Text>
                        <Text style={[styles.rowWhy, { color: colors.ink3 }]} numberOfLines={2}>
                          {item.say}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                {props.memory !== undefined &&
                  !props.memory.offline &&
                  (props.memory.failed || props.memory.items.length > 0) && (
                    <View
                      style={[
                        styles.memoryGroup,
                        { backgroundColor: colors.surface, borderColor: colors.line },
                      ]}
                    >
                      <MemoryUseRow {...props.memory} />
                    </View>
                  )}
                <Text style={[styles.hint, { color: colors.ink3 }]}>
                  {af('planFrom', { material: props.material })}
                  {props.status !== null
                    ? `\n${af('planSend', { name: props.status.name, company: props.status.company })}`
                    : ''}
                  {costLine !== null ? `\n${costLine}` : ''}
                </Text>
              </>
            )}
          </ScrollView>
          <Pressable
            onPress={props.needsConsent ? props.onAgree : props.onStart}
            disabled={!canStart}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.primary,
              { backgroundColor: v2.actionPrimary, opacity: pressed || !canStart ? 0.45 : 1 },
            ]}
          >
            <Text style={[styles.primaryText, { color: v2.onActionPrimary }]}>
              {props.needsConsent ? af('consentAgree') : af('planGo', { count })}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  bar: { marginTop: 2 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  splitWrap: { flexDirection: 'row', alignItems: 'center' },
  aiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
  },
  aiBtnSplitLeft: {
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
    paddingRight: 10,
  },
  aiBtnLink: { paddingHorizontal: 0, minHeight: 30 },
  aiBtnText: { fontSize: 14, fontWeight: '600' },
  splitToggle: {
    minHeight: 36,
    minWidth: 30,
    paddingHorizontal: 8,
    borderTopRightRadius: 18,
    borderBottomRightRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  splitToggleLink: {
    minHeight: 30,
    minWidth: 26,
    paddingHorizontal: 4,
    borderRadius: 12,
  },
  splitMenu: {
    marginTop: 6,
    borderRadius: 12,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  splitMenuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    minHeight: 42,
    gap: 8,
  },
  splitMenuLabel: { fontSize: 14, fontWeight: '500' },
  splitMenuRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  splitMenuMeta: { fontSize: 12.5, fontVariant: ['tabular-nums'] },
  memoryGroup: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 6 },
  undoBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36 },
  undoText: { fontSize: 13, fontWeight: '500' },
  lineRow: { marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 10 },
  line: { flexShrink: 1, fontSize: 12.5 },
  lineAction: { minHeight: 28, justifyContent: 'center' },
  lineActionText: { fontSize: 12.5, fontWeight: '600' },
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill },
  panel: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderCurve: 'continuous',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 28,
    maxHeight: '88%',
    gap: 12,
  },
  grabber: { alignSelf: 'center', width: 36, height: 5, borderRadius: 3 },
  panelTitle: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  panelScroll: { flexGrow: 0 },
  panelBody: { gap: 12 },
  scope: { flexDirection: 'row', borderRadius: 10, padding: 2 },
  scopeBtn: {
    flex: 1,
    minHeight: 34,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  scopeText: { fontSize: 14, fontWeight: '600' },
  notice: { fontSize: 15, lineHeight: 22 },
  hint: { fontSize: 13, lineHeight: 19 },
  empty: { fontSize: 15, paddingVertical: 12 },
  rows: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  planRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 48,
    alignItems: 'center',
  },
  tick: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: { fontSize: 15, fontWeight: '600' },
  rowWhy: { flex: 1, fontSize: 13, lineHeight: 18 },
  primary: { minHeight: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontSize: 16, fontWeight: '600' },
});
