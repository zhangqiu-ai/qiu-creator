import { useLocalSearchParams } from 'expo-router';
import React from 'react';
import { WorkDetailScreen } from '../../src/screens/WorkDetailScreen';

export default function WorkDetailRoute(): React.JSX.Element {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const rawId = params.id;
  const workId = Array.isArray(rawId) ? (rawId[0] ?? '') : (rawId ?? '');

  return <WorkDetailScreen workId={workId} />;
}
