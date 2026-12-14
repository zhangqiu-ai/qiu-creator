import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { createFocusSignal } from '../lib/focusSignal';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AiBotScreen, type AiBotScreenProps } from '../screens/AiBotScreen';

export function ConversationTab({ mode }: Pick<AiBotScreenProps, 'mode'>): React.JSX.Element {
  const router = useRouter();
  // Focus is a signal, not state: a tab switch must not re-render both conversation pages.
  const [focus] = useState(() => createFocusSignal(false));
  useFocusEffect(
    useCallback(() => {
      focus.set(true);
      return () => {
        focus.set(false);
      };
    }, [focus]),
  );
  return (
    // The page draws under the status bar itself (its content blurs there as it scrolls up).
    <SafeAreaView style={{ flex: 1 }} edges={['left', 'right']}>
      <AiBotScreen
        mode={mode}
        edgeToEdgeTop
        focusSignal={focus}
        onArticles={() => {
          router.navigate('/works');
        }}
        onOpenWork={(id) => {
          router.push(`/work/${id}`);
        }}
        onOpenConnect={() => {
          router.push('/settings/connection');
        }}
      />
    </SafeAreaView>
  );
}
