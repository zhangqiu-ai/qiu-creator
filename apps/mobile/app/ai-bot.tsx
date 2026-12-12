import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { AiBotScreen } from '../src/screens/AiBotScreen';

export default function AiBotRoute(): React.JSX.Element {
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
    <AiBotScreen
      focused={focused}
      floatingTabClearance={0}
      onOpenWork={(workId) => {
        router.push(`/work/${workId}`);
      }}
      onOpenConnect={() => {
        router.push('/settings/connection');
      }}
    />
  );
}
