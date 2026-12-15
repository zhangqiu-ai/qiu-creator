import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  AccessibilityInfo,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { useLocale } from '../i18n';
import { rt, type RelayMessage } from '../i18n/relay';
import { connectionIntent } from '../lib/connectionIntent';
import { hapticError, hapticSuccess } from '../lib/haptics';
import type { RelayInvitation } from '../lib/relayEnrollment';
import { relayInvitations } from '../lib/relayInvitations';
import type { EnrollmentOutcome, EnrollmentStep } from '../lib/relayLink';
import { shortDate } from '../lib/routeDisplay';
import { useDeviceName } from '../lib/useDeviceName';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { BotMascotAvatar } from './BotMascotAvatar';
import { PillButton } from './RelayParts';
import { SymbolIcon } from './SymbolIcon';

const STEPS: readonly { step: EnrollmentStep; label: RelayMessage }[] = [
  { step: 'finding', label: 'stepFinding' },
  { step: 'proving', label: 'stepProving' },
  { step: 'finishing', label: 'stepFinishing' },
];

const FAILURES: Record<
  Exclude<EnrollmentOutcome, 'ok' | 'cancelled'>,
  { title: RelayMessage; body: RelayMessage }
> = {
  code_invalid: { title: 'expiredTitle', body: 'expiredBody' },
  away: { title: 'awayTitle', body: 'awayBody' },
  unpaired: { title: 'unpairedTitle', body: 'unpairedBody' },
  relay_off: { title: 'offTitle', body: 'offBody' },
  mac_not_proven: { title: 'notProvenTitle', body: 'notProvenBody' },
  mac_too_old: { title: 'oldMacTitle', body: 'oldMacBody' },
  failed: { title: 'failedTitle', body: 'failedBody' },
};

/** Covers the whole app, open sheets included, while a scanned or typed code is being used. */
export function RelayEnrollment(): React.JSX.Element | null {
  const offered = useSyncExternalStore(relayInvitations.subscribe, relayInvitations.current);
  if (offered === null) return null;
  const screen = <EnrollmentScreen invitation={offered === 'unreadable' ? null : offered} />;
  return Platform.OS === 'ios' ? <FullWindowOverlay>{screen}</FullWindowOverlay> : screen;
}

function EnrollmentScreen({
  invitation,
}: {
  invitation: RelayInvitation | null;
}): React.JSX.Element {
  useLocale();
  const { ready, relay, enrollForRelay } = useSession();
  const { theme } = useTheme();
  const { colors, isDark } = theme;
  const canvas = isDark ? colors.bg : colors.surface;
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const device = useDeviceName();
  const isPad = Platform.OS === 'ios' && Platform.isPad;
  const [step, setStep] = useState<EnrollmentStep>('finding');
  const [outcome, setOutcome] = useState<EnrollmentOutcome | null>(null);
  const running = useRef<AbortController | null>(null);

  const start = useCallback(() => {
    running.current?.abort();
    if (invitation === null) {
      setOutcome('code_invalid');
      return;
    }
    const controller = new AbortController();
    running.current = controller;
    setStep('finding');
    setOutcome(null);
    void enrollForRelay(invitation, controller.signal, (next) => {
      if (!controller.signal.aborted) setStep(next);
    }).then((result) => {
      if (controller.signal.aborted) return;
      setOutcome(result);
      if (result === 'ok') hapticSuccess();
      else hapticError();
    });
  }, [invitation, enrollForRelay]);

  useEffect(() => {
    if (ready) start();
    return () => {
      running.current?.abort();
    };
  }, [ready, start]);

  const typed = invitation !== null && invitation.expected === null;
  const ok = outcome === 'ok';
  const failure = outcome === null || ok || outcome === 'cancelled' ? null : FAILURES[outcome];
  const badCode = outcome === 'code_invalid' && typed;
  const title =
    failure !== null
      ? rt(badCode ? 'expiredCodeTitle' : failure.title)
      : rt(ok ? 'okTitle' : 'runTitle', { device });
  const body =
    failure !== null
      ? rt(badCode ? 'expiredCodeBody' : failure.body, { device })
      : ok
        ? relay.expiresAt === null
          ? ''
          : rt('okBody', { date: shortDate(relay.expiresAt) })
        : rt('runBody');

  useEffect(() => {
    if (outcome !== null) AccessibilityInfo.announceForAccessibility(`${title} ${body}`);
  }, [outcome, title, body]);

  const close = relayInvitations.clear;
  const open = (what: 'pair' | 'code') => {
    close();
    connectionIntent.set(what);
  };

  const at = STEPS.findIndex((item) => item.step === step);
  return (
    <View
      accessibilityViewIsModal
      style={[
        styles.screen,
        {
          backgroundColor: canvas,
          paddingTop: Math.max(insets.top + 24, height * 0.17),
          paddingBottom: Math.max(insets.bottom + 12, 24),
        },
      ]}
    >
      <View style={[styles.bot, { backgroundColor: canvas }]}>
        <BotMascotAvatar
          size={112}
          interactive={false}
          animated={failure === null}
          busy={outcome === null}
        />
        {failure !== null && (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.grey]} />
        )}
        {(ok || failure !== null) && (
          <View
            style={[
              styles.badge,
              { borderColor: canvas, backgroundColor: ok ? colors.ok : colors.bad },
            ]}
          >
            <SymbolIcon name={ok ? 'checkmark' : 'xmark'} size={17} color={canvas} weight="bold" />
          </View>
        )}
      </View>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
        {title}
      </Text>
      <Text style={[styles.text, { color: colors.ink2 }]}>{body}</Text>

      {outcome === null && (
        <View style={styles.steps}>
          {STEPS.map(({ step: name, label }, i) => (
            <View key={name} style={styles.step}>
              <View style={styles.mark}>
                {i < at ? (
                  <SymbolIcon name="checkmark" size={17} color={colors.ok} weight="semibold" />
                ) : i === at ? (
                  <ActivityIndicator size="small" color={colors.ink2} />
                ) : (
                  <View style={[styles.dot, { backgroundColor: colors.ink3 }]} />
                )}
              </View>
              <Text style={[styles.stepText, { color: i > at ? colors.ink3 : colors.ink }]}>
                {rt(label, { device: rt(isPad ? 'pad' : 'phone') })}
              </Text>
            </View>
          ))}
        </View>
      )}

      <View style={styles.foot}>
        {outcome === null && <PillButton kind="text" label={rt('cancel')} onPress={close} />}
        {ok && <PillButton label={rt('done')} onPress={close} />}
        {outcome === 'code_invalid' &&
          (typed ? (
            <>
              <PillButton
                label={rt('enterAgain')}
                onPress={() => {
                  open('code');
                }}
              />
              <PillButton kind="text" label={rt('later')} onPress={close} />
            </>
          ) : (
            <>
              <PillButton label={rt('gotIt')} onPress={close} />
              <PillButton
                kind="text"
                label={rt('useCodeInstead')}
                onPress={() => {
                  open('code');
                }}
              />
            </>
          ))}
        {(outcome === 'away' || outcome === 'relay_off' || outcome === 'failed') && (
          <>
            <PillButton label={rt('tryAgain')} onPress={start} />
            <PillButton kind="text" label={rt('later')} onPress={close} />
          </>
        )}
        {outcome === 'unpaired' && (
          <>
            <PillButton
              label={rt('goPair')}
              onPress={() => {
                open('pair');
              }}
            />
            <PillButton kind="text" label={rt('later')} onPress={close} />
          </>
        )}
        {(outcome === 'mac_not_proven' || outcome === 'mac_too_old') && (
          <PillButton label={rt('gotIt')} onPress={close} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    ...StyleSheet.absoluteFill,
    paddingHorizontal: 24,
    alignItems: 'center',
  },
  bot: {
    width: 124,
    height: 124,
    alignItems: 'center',
    justifyContent: 'center',
    isolation: 'isolate',
  },
  grey: {
    backgroundColor: '#808080',
    mixBlendMode: 'saturation',
    opacity: 0.85,
  },
  badge: {
    position: 'absolute',
    right: 0,
    bottom: 2,
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    marginTop: 24,
    fontSize: 26,
    lineHeight: 34,
    fontWeight: '700',
    letterSpacing: -0.35,
    textAlign: 'center',
  },
  text: {
    marginTop: 8,
    maxWidth: 340,
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
  },
  steps: {
    marginTop: 24,
    gap: 18,
  },
  step: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  mark: {
    width: 22,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    opacity: 0.6,
  },
  stepText: {
    fontSize: 17,
    lineHeight: 24,
  },
  foot: {
    marginTop: 'auto',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 420,
    gap: 8,
  },
});
