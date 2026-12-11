import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { t, useLocale } from '../i18n';
import { hapticSelection } from '../lib/haptics';
import { useTheme } from '../theme/theme';
import { InsetRow, InsetSection } from './InsetGroup';
import { SymbolIcon } from './SymbolIcon';

export interface OptionPickerItem<T extends string> {
  value: T;
  label: string;
  subtitle?: string;
}

export interface OptionPickerSheetProps<T extends string> {
  visible: boolean;
  title: string;
  footer?: string;
  options: readonly OptionPickerItem<T>[];
  value: T;
  onSelect: (value: T) => void;
  onClose: () => void;
}

/**
 * Clean Apple HIG / Shadowrocket `pageSheet` option picker built with `InsetSection` + `InsetRow`.
 */
export function OptionPickerSheet<T extends string>({
  visible,
  title,
  footer,
  options,
  value,
  onSelect,
  onClose,
}: OptionPickerSheetProps<T>): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors, hairline } = theme;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.container, { backgroundColor: colors.bg }]}>
        <View
          style={[
            styles.header,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.border,
              borderBottomWidth: hairline,
            },
          ]}
        >
          <View style={styles.headerSide} />
          <Text style={[styles.headerTitle, { color: colors.ink }]} numberOfLines={1}>
            {title}
          </Text>
          <View style={[styles.headerSide, styles.headerSideRight]}>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('common.done')}
              style={({ pressed }) => [styles.doneBtn, { opacity: pressed ? 0.55 : 1 }]}
            >
              <Text style={[styles.doneText, { color: colors.accent }]}>{t('common.done')}</Text>
            </Pressable>
          </View>
        </View>

        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <InsetSection footer={footer}>
            {options.map((opt, idx) => {
              const selected = opt.value === value;
              return (
                <InsetRow
                  key={opt.value}
                  title={opt.label}
                  subtitle={opt.subtitle}
                  isLast={idx === options.length - 1}
                  onPress={() => {
                    hapticSelection();
                    onSelect(opt.value);
                    onClose();
                  }}
                  right={
                    selected ? (
                      <SymbolIcon name="checkmark" size={16} color={colors.accent} weight="bold" />
                    ) : undefined
                  }
                />
              );
            })}
          </InsetSection>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    height: 54,
  },
  headerSide: {
    width: 68,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  headerSideRight: {
    alignItems: 'flex-end',
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.25,
  },
  doneBtn: {
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  doneText: {
    fontSize: 16.5,
    fontWeight: '600',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 36,
  },
});
