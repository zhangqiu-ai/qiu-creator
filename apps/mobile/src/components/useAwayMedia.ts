import { useCallback } from 'react';
import { awayPictures } from '../lib/awayMedia';
import { rewriteMediaOrigin } from '../lib/endpointRouter';
import { useSession } from '../state/session';

/** On the relay pictures are previews. A phone that is not enrolled gets its URLs back as they are. */
export function useAwayMedia(): {
  enrolled: boolean;
  away: boolean;
  show: (url: string) => string;
} {
  const { relay, activeRoute, activeServerUrl } = useSession();
  const { enrolled } = relay;
  const away = enrolled && activeRoute === 'relay';
  const show = useCallback(
    (url: string) =>
      enrolled ? rewriteMediaOrigin(awayPictures.show(url, away), activeServerUrl) : url,
    [enrolled, away, activeServerUrl],
  );
  return { enrolled, away, show };
}
