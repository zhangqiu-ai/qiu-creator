import { useRouter } from 'expo-router';
import React from 'react';
import { ConnectScreen } from '../../src/screens/ConnectScreen';

export default function ConnectionSubRoute(): React.JSX.Element {
  const router = useRouter();

  return (
    <ConnectScreen
      onOpenDiagnostics={() => {
        router.push('/settings/diagnostics');
      }}
      onConnected={() => {
        if (router.canGoBack()) {
          router.back();
        } else {
          router.navigate('/');
        }
      }}
    />
  );
}
