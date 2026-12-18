import type { MemoryItem, MemoryUnmet } from '@qiu-creator/contracts';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { mt } from '../i18n/memory';
import { itemCountLabel, unmetActionLabel, unmetMessage } from '../lib/memoryUi';
import { useTheme } from '../theme/theme';
import { MemorySettings } from './MemorySettings';
import { SymbolIcon } from './SymbolIcon';

/**
 * Single-use "參考我的記憶" checkbox row + expandable memory list for writing
 * entries (`AiBriefCard`, `AiDocSheet`, `AiFillSheet`).
 */
export function MemoryUseRow({
  items,
  failed,
  offline,
  checked,
  onCheckedChange,
  scopeLabel,
  onManage,
}: {
  items: readonly MemoryItem[];
  failed: boolean;
  offline: boolean;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  scopeLabel: (item: Pick<MemoryItem, 'scope' | 'scope_id'>) => string;
  onManage?: (() => void) | undefined;
}): React.JSX.Element | null {
  const { theme } = useTheme();
  const { colors, hairline } = theme;
  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  if (offline) return null;
  if (failed) {
    return (
      <View style={styles.subRow}>
        <Text style={[styles.subText, { color: colors.ink3 }]}>{mt('cantReadWriting')}</Text>
      </View>
    );
  }
  if (items.length === 0) return null;

  const countText = itemCountLabel(items.length);

  return (
    <View style={styles.wrap}>
      <View style={styles.useRow}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked }}
          onPress={() => {
            onCheckedChange(!checked);
          }}
          style={({ pressed }) => [styles.checkBtn, { opacity: pressed ? 0.65 : 1 }]}
        >
          <View
            style={[
              styles.box,
              {
                borderColor: checked ? colors.ink : colors.ink3,
                backgroundColor: checked ? colors.ink : 'transparent',
              },
            ]}
          >
            {checked && <SymbolIcon name="checkmark" size={11} color={colors.bg} weight="bold" />}
          </View>
          <Text style={[styles.useLabel, { color: colors.ink }]}>{mt('useMyMemory')}</Text>
        </Pressable>

        {checked ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={`${countText}, ${mt('showItems')}`}
            onPress={() => {
              setOpen((v) => !v);
            }}
            hitSlop={6}
            style={({ pressed }) => [styles.countBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Text style={[styles.countText, { color: colors.accent }]}>{countText}</Text>
            <SymbolIcon
              name={open ? 'chevron.up' : 'chevron.down'}
              size={12}
              color={colors.accent}
            />
          </Pressable>
        ) : (
          <Text style={[styles.notNowText, { color: colors.ink3 }]}>{mt('notThisTime')}</Text>
        )}
      </View>

      {open && checked && (
        <View
          style={[
            styles.list,
            {
              backgroundColor: colors.sunken,
              borderColor: colors.line,
              borderWidth: hairline,
            },
          ]}
        >
          {items.map((item, idx) => (
            <View
              key={item.id}
              style={[
                styles.listRow,
                idx > 0 && { borderTopColor: colors.line, borderTopWidth: hairline },
              ]}
            >
              <Text style={[styles.listText, { color: colors.ink }]}>{item.content}</Text>
              <Text style={[styles.listScope, { color: colors.ink3 }]}>{scopeLabel(item)}</Text>
            </View>
          ))}
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              if (onManage !== undefined) {
                onManage();
              } else {
                setSettingsOpen(true);
              }
            }}
            style={({ pressed }) => [
              styles.manageRow,
              {
                borderTopColor: colors.line,
                borderTopWidth: hairline,
                opacity: pressed ? 0.6 : 1,
              },
            ]}
          >
            <Text style={[styles.manageText, { color: colors.accent }]}>{mt('manageMemory')}</Text>
            <SymbolIcon name="chevron.right" size={12} color={colors.accent} />
          </Pressable>
        </View>
      )}

      {settingsOpen && (
        <MemorySettings
          onClose={() => {
            setSettingsOpen(false);
          }}
        />
      )}
    </View>
  );
}

/**
 * Inline unkept-preference (`memory_unmet`) notice with 1-sentence reason,
 * 1-click fix button, and `×` dismiss button.
 */
export function UnmetNotice({
  unmet,
  field,
  targetLimit,
  disabled,
  onFix,
  onDismiss,
}: {
  unmet: MemoryUnmet;
  field: 'title' | 'summary' | 'tags' | 'body';
  targetLimit?: number | undefined;
  disabled?: boolean | undefined;
  onFix: () => void;
  onDismiss: () => void;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, hairline } = theme;
  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.unmet,
        {
          backgroundColor: colors.warnSoft,
          borderColor: colors.warn,
          borderWidth: hairline,
        },
      ]}
    >
      <SymbolIcon name="exclamationmark.circle.fill" size={15} color={colors.warn} />
      <Text style={[styles.unmetText, { color: colors.ink }]} numberOfLines={3}>
        {unmetMessage(unmet, field)}
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={disabled === true}
        onPress={onFix}
        hitSlop={6}
        style={({ pressed }) => [
          styles.unmetFixBtn,
          {
            backgroundColor: colors.surface,
            borderColor: colors.line,
            borderWidth: hairline,
            opacity: pressed || disabled === true ? 0.55 : 1,
          },
        ]}
      >
        <Text style={[styles.unmetFixText, { color: colors.accent }]}>
          {unmetActionLabel(unmet, field, targetLimit)}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={mt('unmetDismiss')}
        onPress={onDismiss}
        hitSlop={8}
        style={({ pressed }) => [styles.unmetCloseBtn, { opacity: pressed ? 0.5 : 1 }]}
      >
        <SymbolIcon name="xmark" size={12} color={colors.ink3} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  subRow: { paddingVertical: 4 },
  subText: { fontSize: 12.5, lineHeight: 17 },
  useRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 36,
    gap: 8,
  },
  checkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 36,
    flexShrink: 1,
  },
  box: {
    width: 19,
    height: 19,
    borderRadius: 5,
    borderCurve: 'continuous',
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  useLabel: { fontSize: 14, fontWeight: '500' },
  countBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 4,
  },
  countText: { fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
  notNowText: { fontSize: 13 },
  list: { borderRadius: 12, borderCurve: 'continuous', overflow: 'hidden' },
  listRow: { paddingHorizontal: 12, paddingVertical: 9, gap: 2 },
  listText: { fontSize: 13.5, lineHeight: 19 },
  listScope: { fontSize: 11.5 },
  manageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    minHeight: 40,
  },
  manageText: { fontSize: 13.5, fontWeight: '500' },
  unmet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderCurve: 'continuous',
    marginTop: 6,
    marginBottom: 4,
  },
  unmetText: { flex: 1, fontSize: 12.5, lineHeight: 17, fontVariant: ['tabular-nums'] },
  unmetFixBtn: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    justifyContent: 'center',
    alignItems: 'center',
  },
  unmetFixText: { fontSize: 12.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  unmetCloseBtn: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
