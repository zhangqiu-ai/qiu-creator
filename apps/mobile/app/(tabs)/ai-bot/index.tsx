import { useRouter } from 'expo-router';
import React from 'react';
import { AiBotScreen } from '../../../src/screens/AiBotScreen';

export default function AiBotTabRoute(): React.JSX.Element {
  const router = useRouter();

  return (
    <AiBotScreen
      onOpenWork={(workId) => {
        router.push(`/work/${workId}`);
      }}
      onOpenConnect={() => {
        router.navigate('/settings/connection');
      }}
    />
  );
}
