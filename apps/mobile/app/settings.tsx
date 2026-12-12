import { useRouter } from 'expo-router';
import React from 'react';
import { SettingsScreen } from '../src/screens/SettingsScreen';

export default function SettingsRoute(): React.JSX.Element {
  const router = useRouter();

  return (
    <SettingsScreen
      onOpenConnection={() => {
        router.push('/settings/connection');
      }}
    />
  );
}
