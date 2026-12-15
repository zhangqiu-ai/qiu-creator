import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { rt } from '../i18n/relay';
import { hapticLight } from '../lib/haptics';
import { useTheme } from '../theme/theme';
import { FloatingGlassButton } from './FloatingGlassButton';
import { SymbolIcon } from './SymbolIcon';

export interface PillButtonProps {
  label: string;
  onPress: () => void;
  /** `primary` once per screen. */
  kind?: 'primary' | 'secondary' | 'text';
  disabled?: boolean;
}

export function PillButton({
  label,
  onPress,
  kind = 'primary',
  disabled = false,
}: PillButtonProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  const background = { primary: colors.ink, secondary: colors.fill, text: 'transparent' }[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        hapticLight();
        onPress();
      }}
      style={({ pressed }) => [
        styles.pill,
        { backgroundColor: background, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      <Text style={[styles.pillText, { color: kind === 'primary' ? colors.surface : colors.ink }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export interface RelaySheetProps {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

export function RelaySheet({
  visible,
  title,
  onClose,
  children,
}: RelaySheetProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.sheet, { backgroundColor: colors.bg }]}>
        <View style={styles.sheetHead}>
          <View style={styles.sheetSide} />
          <Text
            accessibilityRole="header"
            style={[styles.sheetTitle, { color: colors.ink }]}
            numberOfLines={1}
          >
            {title}
          </Text>
          <FloatingGlassButton accessibilityLabel={rt('close')} onPress={onClose}>
            <SymbolIcon name="xmark" size={16} color={colors.ink} weight="semibold" />
          </FloatingGlassButton>
        </View>
        <ScrollView
          contentContainerStyle={styles.sheetBody}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pill: {
    minHeight: 50,
    borderRadius: 999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  pillText: {
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  sheet: {
    flex: 1,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  sheetSide: {
    width: 44,
  },
  sheetTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.25,
  },
  sheetBody: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 40,
    gap: 20,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
});
