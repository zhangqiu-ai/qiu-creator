import type { MemoryItem } from '@qiu-creator/contracts';
import type { SFSymbol } from 'expo-symbols';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { af } from '../i18n/aiFill';
import { DOC_LENGTH_CHARS, type DocAction, type DocLength } from '../lib/aiFill';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';
import { MemoryUseRow } from './WritingMemoryParts';

export interface WritingMemoryToggleProps {
  items: readonly MemoryItem[];
  failed: boolean;
  offline: boolean;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  scopeLabel: (item: Pick<MemoryItem, 'scope' | 'scope_id'>) => string;
}

/** 「想寫什麼？」: the brief card under an empty article's title, with 「用 AI 起草」. */
export function AiBriefCard(props: {
  length: DocLength;
  onLength: (length: DocLength) => void;
  brief: string;
  onBrief: (text: string) => void;
  /** Cost line, or null while it is not known. */
  costUsd: number | null;
  busy: boolean;
  disabled: boolean;
  onDraft: () => void;
  memory?: WritingMemoryToggleProps | undefined;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  const lengths: readonly DocLength[] = ['short', 'mid', 'long'];
  const label = (l: DocLength): string =>
    af(l === 'short' ? 'lenShort' : l === 'mid' ? 'lenMid' : 'lenLong');
  return (
    <View style={[styles.brief, { backgroundColor: colors.surface, borderColor: colors.line }]}>
      <Text style={[styles.briefTitle, { color: colors.ink2 }]}>{af('briefTitle')}</Text>
      <TextInput
        value={props.brief}
        onChangeText={props.onBrief}
        placeholder={af('briefPlaceholder')}
        placeholderTextColor={colors.ink3}
        multiline
        style={[styles.briefInput, { color: colors.ink }]}
      />
      <View style={styles.lenRow} accessibilityRole="tablist">
        {lengths.map((l) => {
          const on = props.length === l;
          return (
            <Pressable
              key={l}
              onPress={() => {
                props.onLength(l);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={[styles.lenBtn, { backgroundColor: on ? colors.sunken : 'transparent' }]}
            >
              <Text style={[styles.lenText, { color: on ? colors.ink : colors.ink3 }]}>
                {label(l)}
              </Text>
            </Pressable>
          );
        })}
        <Text style={[styles.lenCost, { color: colors.ink3 }]} numberOfLines={1}>
          {props.costUsd === null
            ? af('briefCost', { chars: DOC_LENGTH_CHARS[props.length], cost: '—' })
            : af('briefCost', {
                chars: DOC_LENGTH_CHARS[props.length],
                cost: props.costUsd.toFixed(4),
              })}
        </Text>
      </View>
      {props.memory !== undefined && <MemoryUseRow {...props.memory} />}
      <Pressable
        onPress={props.onDraft}
        disabled={props.busy || props.disabled}
        accessibilityRole="button"
        accessibilityState={{ busy: props.busy, disabled: props.busy || props.disabled }}
        style={({ pressed }) => [
          styles.draftBtn,
          {
            backgroundColor: `${v2.accentAi}26`,
            opacity: pressed || props.busy || props.disabled ? 0.6 : 1,
          },
        ]}
      >
        {props.busy ? (
          <ActivityIndicator size="small" color={v2.accentAi} />
        ) : (
          <SymbolIcon name="sparkles" size={15} color={v2.accentAi} />
        )}
        <Text style={[styles.draftText, { color: v2.accentAi }]}>
          {props.busy ? af('docRunning') : af('btnDraft')}
        </Text>
      </Pressable>
    </View>
  );
}

/** What the AI just did to the text, with 撤銷 (or 去歷史 once something came after). */
export function AiNoteLine(props: {
  text: string;
  undoLabel: string;
  onUndo: () => void;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  return (
    <View style={styles.note} accessibilityRole="alert">
      <SymbolIcon name="checkmark.circle.fill" size={15} color={colors.ok} />
      <Text style={[styles.noteText, { color: colors.ok }]}>{props.text}</Text>
      <Pressable
        onPress={props.onUndo}
        accessibilityRole="button"
        hitSlop={8}
        style={styles.noteUndoBtn}
      >
        <Text style={[styles.noteUndo, { color: colors.accent }]}>{props.undoLabel}</Text>
      </Pressable>
    </View>
  );
}

/** A rewrite waiting for the user's word: apply the AI's version, or keep what they have. */
export function AiPendingLine(props: {
  text: string;
  /** Extra lines under the text (what was lost or added). */
  details?: readonly string[] | undefined;
  applyLabel: string;
  skipLabel: string;
  onApply: () => void;
  onSkip: () => void;
  /** A third choice: ask again (a held rewrite that changed pictures or links). */
  retryLabel?: string | undefined;
  onRetry?: (() => void) | undefined;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  return (
    <View
      style={[styles.pending, { backgroundColor: colors.surface, borderColor: v2.accentAi }]}
      accessibilityRole="alert"
    >
      <Text style={[styles.noteText, { color: colors.ink }]}>{props.text}</Text>
      {(props.details ?? []).map((line) => (
        <Text key={line} style={[styles.noteText, { color: colors.ink2 }]} numberOfLines={2}>
          {line}
        </Text>
      ))}
      <View style={styles.pendingRow}>
        <Pressable onPress={props.onSkip} accessibilityRole="button" style={styles.pendingBtn}>
          <Text style={[styles.noteUndo, { color: colors.ink2 }]}>{props.skipLabel}</Text>
        </Pressable>
        {props.retryLabel !== undefined && props.onRetry !== undefined ? (
          <Pressable onPress={props.onRetry} accessibilityRole="button" style={styles.pendingBtn}>
            <Text style={[styles.noteUndo, { color: colors.ink }]}>{props.retryLabel}</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={props.onApply} accessibilityRole="button" style={styles.pendingBtn}>
          <Text style={[styles.noteUndo, { color: v2.accentAi }]}>{props.applyLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** A running or failed AI write, in the place the result will go (nothing moves when it ends). */
export function AiDocStatus(props: {
  running: boolean;
  error: string | null;
  onRetry: (() => void) | null;
  onClose: () => void;
  /** Not a failure (nothing to add, nothing changed): plain colour, nothing to undo. */
  neutral?: boolean | undefined;
}): React.JSX.Element | null {
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  if (props.running) {
    return (
      <View style={styles.note} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={v2.accentAi} />
        <Text style={[styles.noteText, { color: colors.ink2 }]}>{af('docRunning')}</Text>
      </View>
    );
  }
  if (props.error === null) return null;
  return (
    <View style={styles.note} accessibilityRole="alert">
      <Text style={[styles.noteText, { color: props.neutral === true ? colors.ink2 : colors.bad }]}>
        {props.error}
      </Text>
      {props.onRetry !== null && (
        <Pressable onPress={props.onRetry} accessibilityRole="button" hitSlop={8}>
          <Text style={[styles.noteUndo, { color: colors.accent }]}>{af('retry')}</Text>
        </Pressable>
      )}
      <Pressable onPress={props.onClose} accessibilityRole="button" hitSlop={8}>
        <Text style={[styles.noteUndo, { color: colors.ink2 }]}>{af('close')}</Text>
      </Pressable>
    </View>
  );
}

type Row = { key: string; label: string; symbol: SFSymbol; run: () => void };

/** The sheet behind the floating 「AI」 on an article: what can be done to the text. */
export function AiDocSheet(props: {
  visible: boolean;
  /** Characters of the selection, or of the whole text when nothing is selected. */
  selectedChars: number | null;
  totalChars: number;
  onClose: () => void;
  onAction: (action: DocAction, tone?: string) => void;
  onImage: () => void;
  onAdapt: () => void;
  memory?: WritingMemoryToggleProps | undefined;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  const [toneOpen, setToneOpen] = useState(false);
  const close = (): void => {
    setToneOpen(false);
    props.onClose();
  };
  const pick = (run: () => void) => () => {
    close();
    run();
  };
  const rows: Row[] = toneOpen
    ? (['toneCasual', 'toneFormal', 'toneWarm'] as const).map((k) => ({
        key: k,
        label: af(k),
        symbol: 'sparkles',
        run: () => {
          props.onAction('tone', af(k));
        },
      }))
    : [
        {
          key: 'continue',
          label: af('btnMore'),
          symbol: 'text.alignleft',
          run: () => {
            props.onAction('continue');
          },
        },
        {
          key: 'polish',
          label: af('docPolish'),
          symbol: 'sparkles',
          run: () => {
            props.onAction('polish');
          },
        },
        {
          key: 'shorten',
          label: af('docShorten'),
          symbol: 'arrow.down.right.and.arrow.up.left',
          run: () => {
            props.onAction('shorten');
          },
        },
        {
          key: 'expand',
          label: af('docExpand'),
          symbol: 'text.badge.plus',
          run: () => {
            props.onAction('expand');
          },
        },
      ];
  return (
    <Modal visible={props.visible} animationType="slide" transparent onRequestClose={close}>
      <View style={styles.modalRoot}>
        <Pressable
          style={[styles.scrim, { backgroundColor: 'rgba(0,0,0,0.45)' }]}
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel={af('close')}
        />
        <View style={[styles.panel, { backgroundColor: colors.bg }]}>
          <View style={[styles.grabber, { backgroundColor: colors.line }]} />
          <Text style={[styles.panelTitle, { color: colors.ink }]}>{af('docTitle')}</Text>
          <View
            style={[styles.rows, { backgroundColor: colors.surface, borderColor: colors.line }]}
          >
            {rows.map((row, i) => (
              <Pressable
                key={row.key}
                onPress={pick(row.run)}
                accessibilityRole="button"
                style={[
                  styles.row,
                  i > 0 && {
                    borderTopColor: colors.line,
                    borderTopWidth: StyleSheet.hairlineWidth,
                  },
                ]}
              >
                <SymbolIcon name={row.symbol} size={17} color={colors.ink2} />
                <Text style={[styles.rowText, { color: colors.ink }]}>{row.label}</Text>
              </Pressable>
            ))}
            {!toneOpen && (
              <>
                <Pressable
                  onPress={() => {
                    setToneOpen(true);
                  }}
                  accessibilityRole="button"
                  style={[
                    styles.row,
                    { borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
                  ]}
                >
                  <SymbolIcon name="bubble.left" size={17} color={colors.ink2} />
                  <Text style={[styles.rowText, { color: colors.ink }]}>{af('docTone')}</Text>
                </Pressable>
                <Pressable
                  onPress={pick(props.onImage)}
                  accessibilityRole="button"
                  style={[
                    styles.row,
                    { borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
                  ]}
                >
                  <SymbolIcon name="photo" size={17} color={colors.ink2} />
                  <Text style={[styles.rowText, { color: colors.ink }]}>{af('docImage')}</Text>
                </Pressable>
                <Pressable
                  onPress={pick(props.onAdapt)}
                  accessibilityRole="button"
                  style={[
                    styles.row,
                    { borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
                  ]}
                >
                  <SymbolIcon name="square.grid.2x2" size={17} color={colors.ink2} />
                  <Text style={[styles.rowText, { color: colors.ink }]}>{af('docAdapt')}</Text>
                </Pressable>
              </>
            )}
          </View>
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
          <Text style={[styles.scope, { color: colors.ink3 }]}>
            {props.selectedChars !== null && props.selectedChars > 0
              ? af('docScopeSel', { chars: props.selectedChars })
              : af('docScopeAll', { chars: props.totalChars })}
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  brief: { borderRadius: 16, borderCurve: 'continuous', borderWidth: 1, padding: 16, gap: 10 },
  briefTitle: { fontSize: 13 },
  briefInput: { minHeight: 84, fontSize: 16, lineHeight: 23, textAlignVertical: 'top' },
  lenRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  lenBtn: {
    minHeight: 32,
    minWidth: 40,
    paddingHorizontal: 12,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  lenText: { fontSize: 14, fontWeight: '600' },
  lenCost: { flex: 1, fontSize: 12.5, textAlign: 'right', fontVariant: ['tabular-nums'] },
  draftBtn: {
    minHeight: 44,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 18,
    alignSelf: 'flex-end',
  },
  draftText: { fontSize: 15, fontWeight: '600' },
  pending: { borderRadius: 14, borderWidth: 1, padding: 12, gap: 8, marginBottom: 12 },
  pendingRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4 },
  pendingBtn: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 28, marginBottom: 8 },
  noteText: { flexShrink: 1, fontSize: 14 },
  noteUndoBtn: { flexShrink: 0 },
  noteUndo: { fontSize: 14, fontWeight: '600' },
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill },
  panel: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 16,
    paddingBottom: 28,
    gap: 12,
  },
  grabber: { alignSelf: 'center', width: 38, height: 5, borderRadius: 3 },
  panelTitle: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  rows: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  memoryGroup: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 6 },
  row: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
  },
  rowText: { fontSize: 16 },
  scope: { fontSize: 13, lineHeight: 18 },
});
