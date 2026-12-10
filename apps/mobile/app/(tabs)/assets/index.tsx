import { useRouter } from 'expo-router';
import React from 'react';
import { AssetsScreen } from '../../../src/screens/AssetsScreen';

export default function AssetsTabRoute(): React.JSX.Element {
  const router = useRouter();

  return (
    <AssetsScreen
      onOpenConnect={() => {
        router.navigate('/settings/connection');
      }}
    />
  );
}
