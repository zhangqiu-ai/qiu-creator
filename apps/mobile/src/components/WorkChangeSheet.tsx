import React, { useCallback, useEffect, useState } from 'react';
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
import { diffParts, charsOf, type DiffPart } from '../lib/textDiff';
import { splitFrontMatter } from '../lib/markdown';
import { useSession } from '../state/session';
import { DiffBlock, useCardColors } from './BotCards';

type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; parts: DiffPart[]; before: number; after: number; truncated: boolean };

/**
 * 看改動: what one step of a reply changed in the work's text, read from the two revisions it
 * names and shown like the change card: what stayed, what went (struck), what came (marked).
 */
export function WorkChangeSheet(props: {
  workId: string;
  workTitle: string;
  fromRevision: string;
  toRevision: string;
  onOpenWork: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const c = useCardColors();
  const { client } = useSession();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const { workId, fromRevision, toRevision } = props;
  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const [from, to] = await Promise.all([
        client.works.revision(workId, fromRevision),
        client.works.revision(workId, toRevision),
      ]);
      const before = splitFrontMatter(from.markdown).bodyContent;
      const after = splitFrontMatter(to.markdown).bodyContent;
      const { parts, truncated } = diffParts(before, after);
      setState({ kind: 'ready', parts, before: charsOf(before), after: charsOf(after), truncated });
    } catch {
      setState({ kind: 'error' });
    }
  }, [client, workId, fromRevision, toRevision]);
  useEffect(() => {
    void load();
  }, [load]);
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
                style={styles.doneHit}
              >
                <Text style={[styles.done, { color: c.accent }]}>{br('done')}</Text>
              </Pressable>
            </View>
          </View>
          {state.kind === 'loading' && (
            <View style={styles.hold}>
              <ActivityIndicator color={c.ink2} />
            </View>
          )}
          {state.kind === 'error' && (
            <View style={styles.hold}>
              <Text style={[styles.note, { color: c.ink2 }]}>{br('panelFailed')}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => void load()}
                style={[styles.btn, { backgroundColor: c.fill }]}
              >
                <Text style={[styles.btnText, { color: c.ink }]}>{br('retry')}</Text>
              </Pressable>
            </View>
          )}
          {state.kind === 'ready' && (
            <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
              <Text style={[styles.note, { color: c.ink2, paddingHorizontal: 20 }]}>
                {br('charsChanged', { a: state.before, b: state.after })}
                {state.truncated ? ' · ' + br('moreCut') : ''}
              </Text>
              <DiffBlock parts={state.parts} />
            </ScrollView>
          )}
          <View style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              onPress={props.onOpenWork}
              style={[styles.btn, styles.fullBtn, { backgroundColor: c.fill }]}
            >
              <Text style={[styles.btnText, { color: c.ink }]}>{br('openWork')}</Text>
            </Pressable>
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
  doneHit: { minHeight: 44, justifyContent: 'center' },
  done: { fontSize: 17, fontWeight: '600' },
  scroll: { flexGrow: 0 },
  hold: { minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: 12 },
  note: { fontSize: 13, lineHeight: 18 },
  btn: {
    minHeight: 44,
    paddingHorizontal: 22,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullBtn: { flex: 1, minHeight: 50, borderRadius: 25 },
  btnText: { fontSize: 17, fontWeight: '600' },
  footer: { flexDirection: 'row', paddingHorizontal: 20, paddingBottom: 28, paddingTop: 10 },
});
