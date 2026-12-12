import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AiBotScreen, type AiBotScreenProps } from '../screens/AiBotScreen';

export function ConversationTab({ mode }: Pick<AiBotScreenProps, 'mode'>): React.JSX.Element {
  const router = useRouter();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => {
        setFocused(false);
      };
    }, []),
  );
  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right']}>
      <AiBotScreen
        mode={mode}
        focused={focused}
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
