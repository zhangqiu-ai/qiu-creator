import { useRouter } from 'expo-router';
import React from 'react';
import { WorksScreen } from '../../../src/screens/WorksScreen';

export default function WorksTabRoute(): React.JSX.Element {
  const router = useRouter();

  return (
    <WorksScreen
      onSelectWork={(workId) => {
        router.push(`/work/${workId}`);
      }}
      onOpenConnect={() => {
        router.navigate('/settings/connection');
      }}
    />
  );
}
