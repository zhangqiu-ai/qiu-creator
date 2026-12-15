import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocale } from '../i18n';
import { rt } from '../i18n/relay';
import { hapticError, hapticLight } from '../lib/haptics';
import { readRelayInvitation } from '../lib/relayEnrollment';
import { relayInvitations } from '../lib/relayInvitations';
import { useRecheck } from '../lib/useRecheck';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { InsetFooter, InsetSection } from './InsetGroup';
import { PillButton, RelaySheet } from './RelayParts';

const COPIED_MS = 1600;

export interface RelayCodeSheetProps {
  visible: boolean;
  onClose: () => void;
}

/** The code stays in this sheet's own state and is dropped when it closes. */
export function RelayCodeSheet({ visible, onClose }: RelayCodeSheetProps): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors } = theme;
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState(false);
  const empty = text.trim() === '';

  useEffect(() => {
    if (!visible) {
      setText('');
      setInvalid(false);
    }
  }, [visible]);

  const submit = () => {
    const invitation = readRelayInvitation(text);
    if (invitation === null) {
      hapticError();
      setInvalid(true);
      return;
    }
    onClose();
    relayInvitations.offer(invitation);
  };

  return (
    <RelaySheet visible={visible} title={rt('useCode')} onClose={onClose}>
      <InsetSection footer={invalid ? undefined : rt('codeHint')}>
        <TextInput
          value={text}
          onChangeText={(next) => {
            setText(next);
            setInvalid(false);
          }}
          multiline
          submitBehavior="blurAndSubmit"
          onSubmitEditing={submit}
          returnKeyType="done"
          accessibilityLabel={rt('useCode')}
          placeholder={rt('codePlaceholder')}
          placeholderTextColor={colors.ink3}
          keyboardType="ascii-capable"
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          spellCheck={false}
          style={[styles.code, { color: colors.ink }]}
        />
      </InsetSection>
      {invalid && (
        <InsetFooter style={[styles.invalid, { color: colors.bad }]}>
          {rt('codeInvalid')}
        </InsetFooter>
      )}
      <PillButton label={rt('enroll')} onPress={submit} disabled={empty} />
      {empty && (
        <PillButton
          kind="secondary"
          label={rt('paste')}
          onPress={() => {
            void Clipboard.getStringAsync().then(setText);
          }}
        />
      )}
    </RelaySheet>
  );
}

export interface RelayStepsSheetProps {
  visible: boolean;
  onClose: () => void;
}

export function RelayStepsSheet({ visible, onClose }: RelayStepsSheetProps): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors, hairline } = theme;
  const { relay } = useSession();
  const checkAgain = useRecheck();
  const [copied, setCopied] = useState<number | null>(null);

  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => {
      setCopied(null);
    }, COPIED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const address = relay.relayAddress;
  const rules = [
    ...(relay.host === null ? [] : [`DOMAIN,${relay.host},DIRECT`]),
    ...(address === null
      ? []
      : [
          address.includes(':')
            ? `IP-CIDR6,${address}/128,DIRECT,no-resolve`
            : `IP-CIDR,${address}/32,DIRECT,no-resolve`,
        ]),
  ];
  const two = rules.length > 1;
  const steps = [
    rt('step1'),
    rt('step2'),
    rt(two ? 'step3Two' : 'step3One'),
    rt(two ? 'step4Two' : 'step4One'),
    rt('step5'),
  ];

  return (
    <RelaySheet visible={visible} title={rt('stepsTitle')} onClose={onClose}>
      <InsetSection footer={rt('stepsFooter')} cardStyle={styles.steps}>
        {steps.map((step, i) => (
          <View key={step} style={styles.step}>
            <View style={[styles.number, { backgroundColor: colors.fill }]}>
              <Text style={[styles.numberText, { color: colors.ink2 }]}>{i + 1}</Text>
            </View>
            <View style={styles.stepBody}>
              <Text style={[styles.stepText, { color: colors.ink }]}>{step}</Text>
              {i === 2 &&
                rules.map((rule, n) => (
                  <View
                    key={rule}
                    style={[
                      styles.rule,
                      {
                        backgroundColor: colors.bg,
                        borderColor: colors.border,
                        borderWidth: hairline,
                      },
                    ]}
                  >
                    <Text selectable style={[styles.ruleText, { color: colors.ink }]}>
                      {rule}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={rt('copyRule', { n: String(n + 1) })}
                      hitSlop={6}
                      onPress={() => {
                        hapticLight();
                        void Clipboard.setStringAsync(rule).then(() => {
                          setCopied(n);
                        });
                      }}
                      style={styles.copy}
                    >
                      <Text style={[styles.copyText, { color: colors.accent }]}>
                        {copied === n ? rt('copied') : rt('copy')}
                      </Text>
                    </Pressable>
                  </View>
                ))}
            </View>
          </View>
        ))}
      </InsetSection>
      <PillButton
        label={rt('stepsDone')}
        onPress={() => {
          onClose();
          void checkAgain();
        }}
      />
    </RelaySheet>
  );
}

const styles = StyleSheet.create({
  code: {
    minHeight: 96,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    fontSize: 18,
    lineHeight: 28,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    textAlignVertical: 'top',
  },
  invalid: {
    marginTop: -20,
  },
  steps: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 16,
  },
  step: {
    flexDirection: 'row',
    gap: 12,
  },
  number: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  stepBody: {
    flex: 1,
    gap: 8,
  },
  stepText: {
    fontSize: 16,
    lineHeight: 24,
  },
  rule: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingLeft: 12,
  },
  ruleText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    paddingVertical: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  copy: {
    minWidth: 60,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  copyText: {
    fontSize: 15,
    fontWeight: '600',
  },
});
