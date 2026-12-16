import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { WorksScreen } from '../../src/screens/WorksScreen';

export default function WorksTabRoute(): React.JSX.Element {
  const router = useRouter();
  const { create } = useLocalSearchParams<{ create?: string }>();
  const lastCreate = useRef(create);
  const [newWorkTrigger, setNewWorkTrigger] = useState(create ? 1 : 0);
  useEffect(() => {
    if (create && create !== lastCreate.current) {
      lastCreate.current = create;
      setNewWorkTrigger((n) => n + 1);
    }
  }, [create]);

  return (
    <WorksScreen
      newWorkTrigger={newWorkTrigger}
      onSelectWork={(workId) => {
        router.push(`/work/${workId}`);
      }}
      onOpenConnect={() => {
        router.push('/settings/connection');
      }}
    />
  );
}
