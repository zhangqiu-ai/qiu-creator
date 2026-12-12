import { useRouter } from 'expo-router';
import React from 'react';
import { useSession } from '../../src/state/session';
import type { ToolTarget } from '../../src/lib/creatorTools';
import { ToolsScreen } from '../../src/screens/ToolsScreen';

export default function ToolsRoute(): React.JSX.Element {
  const router = useRouter();
  const { status } = useSession();
  function open(target: ToolTarget) {
    if (status === 'unconfigured' && (target === 'new-work' || target === 'add-asset')) {
      router.push('/settings/connection');
      return;
    }
    switch (target) {
      case 'works':
        router.navigate('/works');
        return;
      case 'home':
        router.navigate('/');
        return;
      case 'bot':
        router.navigate('/ai-bot');
        return;
      case 'new-work':
        router.navigate({ pathname: '/works', params: { create: String(Date.now()) } });
        return;
      case 'add-asset':
        router.push({ pathname: '/assets', params: { add: '1' } });
        return;
      case 'assets':
        router.push('/assets');
        return;
      case 'settings':
        router.push('/settings');
        return;
      case 'connection':
        router.push('/settings/connection');
        return;
    }
  }
  return <ToolsScreen onOpen={open} />;
}
