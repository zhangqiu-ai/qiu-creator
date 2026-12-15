import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { InsetSection } from '../components/InsetGroup';
import { TAB_BAR_CLEARANCE } from '../components/LiquidGlassTabBar';
import { RelayNoticeBanner } from '../components/RelayNoticeBanner';
import { PillButton } from '../components/RelayParts';
import { RelayStepsSheet } from '../components/RelaySheets';
import { useLocale } from '../i18n';
import { rt } from '../i18n/relay';
import {
  isFakeAddress,
  isSlow,
  otherVpnUp,
  relaySlowedByVpn,
  tailscaleUp,
} from '../lib/relayNotice';
import { grouped, milliseconds, routeLatency, routeName } from '../lib/routeDisplay';
import { useDeviceName } from '../lib/useDeviceName';
import { useRecheck } from '../lib/useRecheck';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

const COPIED_MS = 1600;

interface Line {
  title: string;
  value: string;
  tone?: 'ok' | 'warn' | 'bad';
  hint?: string;
}

export function DiagnosticsScreen({ header }: { header?: React.ReactNode }): React.JSX.Element {
  useLocale();
  const session = useSession();
  const { status, activeRoute, relay, relayEnded } = session;
  const checkAgain = useRecheck();
  const { theme } = useTheme();
  const { colors, hairline } = theme;
  const device = useDeviceName();
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      setCopied(false);
    }, COPIED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const { network } = relay;
  const online = status === 'online';
  const viaRelay = online && activeRoute === 'relay';
  const latency = routeLatency(session);
  const tone = !online ? 'bad' : viaRelay && isSlow(network) ? 'warn' : 'ok';
  const fake = network.relayAddress !== null && isFakeAddress(network.relayAddress);

  const now: Line[] = [
    {
      title: rt('route'),
      value: online ? routeName(session) : rt(relayEnded ? 'enrollAgainShort' : 'cannotReachMac'),
      tone,
    },
    {
      title: rt('responseTime'),
      value: online && latency !== null ? milliseconds(latency) : '—',
      tone: online ? tone : undefined,
      hint:
        viaRelay && network.handshakes.length > 1
          ? rt('recent', { values: network.handshakes.map(grouped).join('  ') })
          : undefined,
    },
    ...(viaRelay ? [{ title: rt('usual'), value: '150–250 ms' }] : []),
  ];
  const causes: Line[] = [
    {
      title: rt('vpn', { device }),
      value: otherVpnUp(network) ? rt('on') : tailscaleUp(network) ? 'Tailscale' : rt('off'),
    },
    {
      title: rt('address'),
      value: rt(
        network.relayAddress === null ? 'addressUnknown' : fake ? 'addressByVpn' : 'addressNormal',
      ),
      hint: fake ? rt('addressByVpnHint') : undefined,
    },
  ];

  const recheck = () => {
    setChecking(true);
    void checkAgain().finally(() => {
      setChecking(false);
    });
  };

  const section = (title: string, lines: Line[]) => (
    <InsetSection title={title}>
      {lines.map((line, i) => (
        <View key={line.title}>
          {i > 0 && (
            <View style={[styles.divider, { height: hairline, backgroundColor: colors.border }]} />
          )}
          <View style={styles.line} accessible>
            <View style={styles.lineBody}>
              <Text style={[styles.lineTitle, { color: colors.ink }]}>{line.title}</Text>
              {line.hint !== undefined && (
                <Text style={[styles.hint, { color: colors.ink3 }]}>{line.hint}</Text>
              )}
            </View>
            <Text
              style={[
                styles.value,
                { color: line.tone === undefined ? colors.ink2 : colors[line.tone] },
              ]}
            >
              {line.value}
            </Text>
          </View>
        </View>
      ))}
    </InsetSection>
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, { paddingBottom: TAB_BAR_CLEARANCE + 24 }]}
      >
        {header}
        <RelayNoticeBanner />
        {section(rt('now'), now)}
        {section(rt('causes'), causes)}
        <View style={styles.actions}>
          {viaRelay && relaySlowedByVpn(network) && (
            <PillButton
              label={rt('viewSteps')}
              onPress={() => {
                setStepsOpen(true);
              }}
            />
          )}
          <PillButton
            kind="secondary"
            label={rt('recheck')}
            disabled={checking}
            onPress={recheck}
          />
          <PillButton
            kind="text"
            label={rt(copied ? 'copied' : 'copyDiagnostics')}
            onPress={() => {
              const text = [...now, ...causes].map((line) =>
                [`${line.title}: ${line.value}`, line.hint].filter(Boolean).join(' · '),
              );
              void Clipboard.setStringAsync(text.join('\n')).then(() => {
                setCopied(true);
              });
            }}
          />
        </View>
      </ScrollView>
      <RelayStepsSheet
        visible={stepsOpen}
        onClose={() => {
          setStepsOpen(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 22,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  divider: {
    marginLeft: 16,
  },
  line: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  lineBody: {
    flex: 1,
  },
  lineTitle: {
    fontSize: 16.5,
    letterSpacing: -0.2,
  },
  hint: {
    fontSize: 12.5,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  value: {
    fontSize: 15,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  actions: {
    gap: 10,
  },
});
