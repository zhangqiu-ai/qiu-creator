import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { br } from '../i18n/botReply';
import { type PanelPlatform } from '../lib/botCards';
import { useCardColors } from './BotCards';
import { PlatformActions, PlatformFields, usePlatformView } from './PlatformData';

export type PanelState =
  { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; platforms: readonly PanelPlatform[] };

/**
 * Tapping a work on a Bot card opens its platform data first, in a sheet as tall as its content:
 * every platform of the work, what it has and what it still lacks, each field copyable. 「打開作品」
 * goes on to the work itself. While it loads the frame is already there; a failure can be tried
 * again or skipped by opening the work.
 */
export function PlatformSheet(props: {
  workTitle: string;
  state: PanelState;
  onRetry: () => void;
  onOpenWork: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const c = useCardColors();
  const list = props.state.kind === 'ready' ? props.state.platforms : [];
  const view = usePlatformView(list);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={props.onClose}>
      <View style={styles.root}>
        <Pressable
          accessibilityLabel={br('done')}
          onPress={props.onClose}
          style={styles.backdrop}
        />
        <View style={[styles.sheet, { backgroundColor: c.surface }]}>
          <View style={styles.header}>
            <View style={styles.side} />
            <Text style={[styles.title, { color: c.ink }]} numberOfLines={1}>
              {props.workTitle}
            </Text>
            <View style={[styles.side, { alignItems: 'flex-end' }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={br('done')}
                hitSlop={8}
                onPress={props.onClose}
                style={({ pressed }) => ({
                  opacity: pressed ? 0.55 : 1,
                  minHeight: 44,
                  justifyContent: 'center',
                })}
              >
                <Text style={[styles.done, { color: c.accent }]}>{br('done')}</Text>
              </Pressable>
            </View>
          </View>
          {props.state.kind === 'loading' && (
            <View style={styles.hold} accessibilityRole="progressbar">
              <ActivityIndicator color={c.ink2} />
            </View>
          )}
          {props.state.kind === 'error' && (
            <View style={styles.hold}>
              <Text style={[styles.status, { color: c.ink2 }]}>{br('panelFailed')}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={props.onRetry}
                style={[styles.holdBtn, { backgroundColor: c.fill }]}
              >
                <Text style={[styles.footerText, { color: c.ink }]}>{br('retry')}</Text>
              </Pressable>
            </View>
          )}
          {props.state.kind === 'ready' && (
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.body}
              showsVerticalScrollIndicator={false}
            >
              <PlatformFields list={list} view={view} />
            </ScrollView>
          )}
          <View style={styles.footer}>
            <PlatformActions
              view={view}
              onOpenWork={props.onOpenWork}
              copyReady={props.state.kind === 'ready'}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // The dim sits behind the whole screen, the sheet's rounded corners included.
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.38)' },
  backdrop: StyleSheet.absoluteFill,
  sheet: {
    maxHeight: '88%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, height: 54 },
  side: { width: 68 },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600' },
  done: { fontSize: 17, fontWeight: '600' },
  scroll: { flexGrow: 0 },
  body: { paddingHorizontal: 20, paddingBottom: 8, gap: 6 },
  hold: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: 12 },
  holdBtn: {
    minHeight: 44,
    paddingHorizontal: 22,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  status: { fontSize: 13 },
  footer: { paddingHorizontal: 20, paddingBottom: 28 },
  footerText: { fontSize: 17, fontWeight: '600' },
});
