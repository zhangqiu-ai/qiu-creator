import { useRouter } from 'expo-router';
import React from 'react';
import { AiBotScreen } from '../src/screens/AiBotScreen';

export default function AiBotRoute(): React.JSX.Element {
  const router = useRouter();

  return (
    <AiBotScreen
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
