import type { BotWork } from '@qiu-creator/contracts';
import React, { useEffect, useState } from 'react';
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
import { useSession } from '../state/session';
import { useCardColors, WorkRow } from './BotCards';

type State = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; works: BotWork[] };

/**
 * The works behind a row of a groups or dates card (up to 50 ids): read again, as they are now,
 * and each one opens the platform data panel like any other work of a reply.
 */
export function WorksListSheet(props: {
  title: string;
  workIds: readonly string[];
  onPick: (work: BotWork) => void;
  onClose: () => void;
}): React.JSX.Element {
  const { client } = useSession();
  const c = useCardColors();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const { workIds } = props;
  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    void client.works
      .list({ ids: [...workIds] })
      .then((res) => {
        if (!live) return;
        const works: BotWork[] = res.items.map((w) => ({
          id: w.id,
          title: w.title,
          type: w.type,
          status: w.status,
          cover:
            w.thumbnail === null || w.thumbnail === undefined
              ? null
              : { version: w.current_revision_id },
          project: null,
          published_at: null,
          updated_at: w.updated_at,
        }));
        setState({ kind: 'ready', works });
      })
      .catch(() => {
        if (live) setState({ kind: 'error' });
      });
    return () => {
      live = false;
    };
  }, [client, workIds, attempt]);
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
            <Text numberOfLines={1} style={[styles.title, { color: c.ink }]}>
              {props.title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={br('done')}
              hitSlop={8}
              onPress={props.onClose}
              style={[styles.side, styles.sideEnd]}
            >
              <Text style={[styles.done, { color: c.accent }]}>{br('done')}</Text>
            </Pressable>
          </View>
          {state.kind === 'loading' && (
            <View style={styles.hold}>
              <ActivityIndicator />
            </View>
          )}
          {state.kind === 'error' && (
            <View style={styles.hold}>
              <Text style={[styles.note, { color: c.ink2 }]}>{br('panelFailed')}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setAttempt((n) => n + 1);
                }}
                style={[styles.retry, { backgroundColor: c.fill }]}
              >
                <Text style={[styles.retryText, { color: c.ink }]}>{br('retry')}</Text>
              </Pressable>
            </View>
          )}
          {state.kind === 'ready' && (
            <ScrollView contentContainerStyle={styles.list}>
              {state.works.map((work, i) => (
                <WorkRow
                  key={work.id}
                  work={work}
                  show="status"
                  last={i === state.works.length - 1}
                  onPress={props.onPick}
                />
              ))}
            </ScrollView>
          )}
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
    maxHeight: '80%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderCurve: 'continuous',
    overflow: 'hidden',
    marginBottom: -24,
    paddingBottom: 24,
  },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, height: 54 },
  side: { width: 64 },
  sideEnd: { alignItems: 'flex-end', minHeight: 44, justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600' },
  done: { fontSize: 17, fontWeight: '600' },
  hold: { minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: 12 },
  note: { fontSize: 15 },
  retry: { minHeight: 44, paddingHorizontal: 20, borderRadius: 22, justifyContent: 'center' },
  retryText: { fontSize: 16, fontWeight: '600' },
  list: { paddingBottom: 8 },
});
