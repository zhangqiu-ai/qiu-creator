import React, { useEffect, useState } from 'react';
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
import { t, useLocale } from '../i18n';
import { hapticLight } from '../lib/haptics';
import { DEFAULT_SERVER_URL } from '../lib/storage';
import { useTheme } from '../theme/theme';
import { InsetRow, InsetSection } from './InsetGroup';

export type EndpointKind = 'lan' | 'remote';

export interface EndpointEditSheetProps {
  visible: boolean;
  kind: EndpointKind;
  initialUrl: string;
  saving: boolean;
  errorText: string | null;
  onSave: (kind: EndpointKind, rawUrl: string) => void;
  onClose: () => void;
}

/**
 * Focused Shadowrocket-style `pageSheet` modal for editing a LAN or Remote Mac endpoint URL.
 */
export function EndpointEditSheet({
  visible,
  kind,
  initialUrl,
  saving,
  errorText,
  onSave,
  onClose,
}: EndpointEditSheetProps): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors, hairline } = theme;
  const [urlInput, setUrlInput] = useState(initialUrl);

  useEffect(() => {
    if (visible) {
      setUrlInput(initialUrl);
    }
  }, [visible, initialUrl]);

  const title = kind === 'lan' ? t('mobile.connLanUrlLabel') : t('mobile.connRemoteUrlLabel');
  const placeholder =
    kind === 'lan' ? t('mobile.connLanUrlPlaceholder') : t('mobile.connRemoteUrlPlaceholder');

  const handleSubmit = () => {
    if (saving) return;
    onSave(kind, urlInput);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[styles.container, { backgroundColor: colors.bg }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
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
          <Pressable
            onPress={onClose}
            disabled={saving}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('common.cancel')}
            style={({ pressed }) => [styles.headerSideBtn, { opacity: pressed ? 0.55 : 1 }]}
          >
            <Text style={[styles.cancelText, { color: colors.ink2 }]}>{t('common.cancel')}</Text>
          </Pressable>

          <Text style={[styles.headerTitle, { color: colors.ink }]} numberOfLines={1}>
            {title}
          </Text>

          <Pressable
            onPress={handleSubmit}
            disabled={saving}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('common.save')}
            style={({ pressed }) => [
              styles.headerSideBtn,
              styles.headerSideRight,
              { opacity: pressed || saving ? 0.55 : 1 },
            ]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Text style={[styles.saveText, { color: colors.accent }]}>{t('common.save')}</Text>
            )}
          </Pressable>
        </View>

        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <InsetSection title={title}>
            <View style={styles.inputRow}>
              <TextInput
                value={urlInput}
                onChangeText={setUrlInput}
                placeholder={placeholder}
                placeholderTextColor={colors.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                keyboardType="url"
                returnKeyType="done"
                clearButtonMode="while-editing"
                onSubmitEditing={handleSubmit}
                style={[styles.monoInput, { color: colors.ink }]}
              />
            </View>
          </InsetSection>

          {kind === 'lan' && (
            <InsetSection>
              <InsetRow
                icon="wifi"
                title={t('mobile.connSimulatorShortcut')}
                isLast
                onPress={() => {
                  hapticLight();
                  setUrlInput(DEFAULT_SERVER_URL);
                }}
              />
            </InsetSection>
          )}

          {errorText !== null && (
            <View style={[styles.feedbackBanner, { backgroundColor: colors.badSoft }]}>
              <Text style={[styles.feedbackText, { color: colors.bad }]}>{errorText}</Text>
            </View>
          )}

          <Pressable
            onPress={handleSubmit}
            disabled={saving}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.connSaveAndProbe')}
            style={({ pressed }) => [
              styles.primaryBtn,
              {
                backgroundColor: colors.accent,
                opacity: pressed || saving ? 0.8 : 1,
              },
            ]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.onAccent} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>
                {t('mobile.connSaveAndProbe')}
              </Text>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface PairingCodeSheetProps {
  visible: boolean;
  defaultDeviceName: string;
  pairing: boolean;
  errorText: string | null;
  onPair: (code: string, deviceName: string) => void;
  onClose: () => void;
}

/**
 * Focused `pageSheet` modal for 6-digit Mac pairing code entry.
 */
export function PairingCodeSheet({
  visible,
  defaultDeviceName,
  pairing,
  errorText,
  onPair,
  onClose,
}: PairingCodeSheetProps): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors, hairline } = theme;
  const [codeInput, setCodeInput] = useState('');
  const [deviceNameInput, setDeviceNameInput] = useState(defaultDeviceName);

  useEffect(() => {
    if (visible) {
      setCodeInput('');
      setDeviceNameInput(defaultDeviceName);
    }
  }, [visible, defaultDeviceName]);

  const handleSubmit = () => {
    if (pairing) return;
    onPair(codeInput, deviceNameInput);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[styles.container, { backgroundColor: colors.bg }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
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
          <Pressable
            onPress={onClose}
            disabled={pairing}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('common.cancel')}
            style={({ pressed }) => [styles.headerSideBtn, { opacity: pressed ? 0.55 : 1 }]}
          >
            <Text style={[styles.cancelText, { color: colors.ink2 }]}>{t('common.cancel')}</Text>
          </Pressable>

          <Text style={[styles.headerTitle, { color: colors.ink }]} numberOfLines={1}>
            {t('mobile.connPairCodeLabel')}
          </Text>

          <View style={[styles.headerSideBtn, styles.headerSideRight]} />
        </View>

        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <InsetSection title={t('mobile.connPairCodeLabel')}>
            <View style={styles.codeRow}>
              <TextInput
                value={codeInput}
                onChangeText={(text) => {
                  setCodeInput(text.replace(/\D/g, '').slice(0, 6));
                }}
                placeholder="000000"
                placeholderTextColor={colors.ink3}
                keyboardType="number-pad"
                maxLength={6}
                textContentType="oneTimeCode"
                autoCorrect={false}
                autoFocus
                style={[styles.codeInput, { color: colors.ink }]}
              />
            </View>
            <View
              style={[styles.insetDivider, { height: hairline, backgroundColor: colors.border }]}
            />
            <View style={styles.labeledInputRow}>
              <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>
                {t('mobile.connDeviceNameLabel')}
              </Text>
              <TextInput
                value={deviceNameInput}
                onChangeText={setDeviceNameInput}
                placeholder={defaultDeviceName}
                placeholderTextColor={colors.ink3}
                maxLength={100}
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
                style={[styles.deviceInput, { color: colors.ink }]}
              />
            </View>
          </InsetSection>

          {errorText !== null && (
            <View style={[styles.feedbackBanner, { backgroundColor: colors.badSoft }]}>
              <Text style={[styles.feedbackText, { color: colors.bad }]}>{errorText}</Text>
            </View>
          )}

          <Pressable
            onPress={handleSubmit}
            disabled={pairing}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.connPairAndConnect')}
            style={({ pressed }) => [
              styles.primaryBtn,
              {
                backgroundColor: colors.accent,
                opacity: pressed || pairing ? 0.8 : 1,
              },
            ]}
          >
            {pairing ? (
              <ActivityIndicator size="small" color={colors.onAccent} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>
                {t('mobile.connPairAndConnect')}
              </Text>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface TokenPasteSheetProps {
  visible: boolean;
  saving: boolean;
  errorText: string | null;
  onSave: (rawToken: string) => void;
  onClose: () => void;
}

/**
 * Focused `pageSheet` modal for manually pasting a Mac access token.
 */
export function TokenPasteSheet({
  visible,
  saving,
  errorText,
  onSave,
  onClose,
}: TokenPasteSheetProps): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors, hairline } = theme;
  const [tokenInput, setTokenInput] = useState('');

  useEffect(() => {
    if (visible) {
      setTokenInput('');
    }
  }, [visible]);

  const handleSubmit = () => {
    if (saving) return;
    onSave(tokenInput);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[styles.container, { backgroundColor: colors.bg }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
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
          <Pressable
            onPress={onClose}
            disabled={saving}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('common.cancel')}
            style={({ pressed }) => [styles.headerSideBtn, { opacity: pressed ? 0.55 : 1 }]}
          >
            <Text style={[styles.cancelText, { color: colors.ink2 }]}>{t('common.cancel')}</Text>
          </Pressable>

          <Text style={[styles.headerTitle, { color: colors.ink }]} numberOfLines={1}>
            {t('mobile.connAccessTokenLabel')}
          </Text>

          <View style={[styles.headerSideBtn, styles.headerSideRight]} />
        </View>

        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <InsetSection title={t('mobile.connAccessTokenLabel')}>
            <View style={styles.inputRow}>
              <TextInput
                value={tokenInput}
                onChangeText={setTokenInput}
                placeholder={t('mobile.connAccessTokenPlaceholder')}
                placeholderTextColor={colors.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                secureTextEntry
                clearButtonMode="while-editing"
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
                style={[styles.monoInput, { color: colors.ink }]}
              />
            </View>
          </InsetSection>

          {errorText !== null && (
            <View style={[styles.feedbackBanner, { backgroundColor: colors.badSoft }]}>
              <Text style={[styles.feedbackText, { color: colors.bad }]}>{errorText}</Text>
            </View>
          )}

          <Pressable
            onPress={handleSubmit}
            disabled={saving}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.connSaveToken')}
            style={({ pressed }) => [
              styles.primaryBtn,
              {
                backgroundColor: colors.accent,
                opacity: pressed || saving ? 0.8 : 1,
              },
            ]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.onAccent} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>
                {t('mobile.connSaveToken')}
              </Text>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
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
  headerSideBtn: {
    width: 68,
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingVertical: 6,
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
  cancelText: {
    fontSize: 16.5,
    fontWeight: '400',
  },
  saveText: {
    fontSize: 16.5,
    fontWeight: '600',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 36,
    gap: 18,
  },
  inputRow: {
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  monoInput: {
    fontSize: 15.5,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    minHeight: 28,
    paddingVertical: 2,
  },
  codeRow: {
    paddingHorizontal: 16,
    paddingVertical: 18,
    alignItems: 'center',
  },
  codeInput: {
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: 10,
    fontVariant: ['tabular-nums'],
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    textAlign: 'center',
    width: '100%',
    minHeight: 42,
    paddingVertical: 2,
  },
  insetDivider: {
    marginLeft: 16,
  },
  labeledInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    minHeight: 48,
    gap: 12,
  },
  fieldLabel: {
    fontSize: 16,
    fontWeight: '400',
  },
  deviceInput: {
    flex: 1,
    fontSize: 16,
    textAlign: 'right',
    paddingVertical: 8,
  },
  feedbackBanner: {
    borderRadius: 14,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  feedbackText: {
    fontSize: 13.5,
    fontWeight: '500',
    lineHeight: 19,
  },
  primaryBtn: {
    minHeight: 50,
    borderRadius: 16,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  primaryBtnText: {
    fontSize: 16.5,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
});
