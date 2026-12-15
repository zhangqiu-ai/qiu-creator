import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocale } from '../i18n';
import { rt, type RelayMessage } from '../i18n/relay';
import { hapticLight } from '../lib/haptics';
import type { RelayNotice } from '../lib/relayNotice';
import { useDeviceName } from '../lib/useDeviceName';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { RelayStepsSheet } from './RelaySheets';
import { SymbolIcon } from './SymbolIcon';

const NOTICES: Record<
  RelayNotice,
  { title: RelayMessage; body: RelayMessage; steps?: true; bad?: true }
> = {
  slow_vpn: { title: 'slowTitle', body: 'slowBody', steps: true },
  slow_network: { title: 'slowNetworkTitle', body: 'slowNetworkBody' },
  unreachable: { title: 'cannotReachMac', body: 'unreachableBody', bad: true },
  unreachable_vpn: { title: 'cannotReachMac', body: 'unreachableVpnBody', steps: true, bad: true },
  ended: { title: 'endedTitle', body: 'endedBody', bad: true },
  tailscale_off: { title: 'tailscaleOffTitle', body: 'tailscaleOffBody', bad: true },
};

/** A slow or broken connection, said in the page and never as a dialog. Nothing when all is well. */
export function RelayNoticeBanner(): React.JSX.Element | null {
  useLocale();
  const { theme } = useTheme();
  const { colors } = theme;
  const { relay, dismissRelayNotice } = useSession();
  const device = useDeviceName();
  const [stepsOpen, setStepsOpen] = useState(false);
  const notice = relay.notice === null ? null : NOTICES[relay.notice];
  // The steps stay open when the notice goes away while they are being read.
  if (notice === null && !stepsOpen) return null;

  const tint = notice?.bad === true ? colors.bad : colors.warn;
  return (
    <>
      {notice !== null && (
        <View
          accessibilityLiveRegion="polite"
          style={[
            styles.note,
            { backgroundColor: notice.bad === true ? colors.badSoft : colors.warnSoft },
          ]}
        >
          <SymbolIcon name="exclamationmark.triangle" size={19} color={tint} />
          <View style={styles.body}>
            <Text style={[styles.title, { color: colors.ink }]}>
              {rt(notice.title, { device })}
            </Text>
            <Text style={[styles.text, { color: colors.ink2 }]}>{rt(notice.body)}</Text>
            {notice.steps === true ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={4}
                onPress={() => {
                  hapticLight();
                  setStepsOpen(true);
                }}
                style={styles.action}
              >
                <Text style={[styles.actionText, { color: colors.accent }]}>{rt('viewSteps')}</Text>
              </Pressable>
            ) : (
              <View style={styles.noAction} />
            )}
          </View>
          {notice.bad !== true && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={rt('dismissNotice')}
              onPress={dismissRelayNotice}
              style={styles.close}
            >
              <SymbolIcon name="xmark" size={14} color={colors.ink3} weight="semibold" />
            </Pressable>
          )}
        </View>
      )}
      <RelayStepsSheet
        visible={stepsOpen}
        onClose={() => {
          setStepsOpen(false);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  note: {
    flexDirection: 'row',
    gap: 12,
    paddingLeft: 16,
    paddingRight: 8,
    paddingTop: 14,
    paddingBottom: 8,
    borderRadius: 22,
    borderCurve: 'continuous',
  },
  body: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
  },
  text: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
  },
  action: {
    minHeight: 40,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  actionText: {
    fontSize: 15,
    fontWeight: '600',
  },
  noAction: {
    height: 8,
  },
  close: {
    width: 44,
    height: 44,
    marginTop: -12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
