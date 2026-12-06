import { useRouter } from 'expo-router';
import React from 'react';
import { ConnectScreen } from '../../src/screens/ConnectScreen';

export default function ConnectTabRoute(): React.JSX.Element {
  const router = useRouter();
  return (
    <ConnectScreen
      onConnected={() => {
        router.navigate('/');
      }}
    />
  );
}
