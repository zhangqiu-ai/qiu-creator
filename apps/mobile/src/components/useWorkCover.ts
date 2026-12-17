import { useMemo } from 'react';
import { useSession } from '../state/session';

/**
 * Where a work's card picture is and how to ask for it: the Mac's thumbnail route with the
 * bearer token. Null while there is no version (the work has no picture).
 */
export function useWorkCover(
  workId: string,
  version: string | undefined,
): { uri: string; headers: Record<string, string> } | null {
  const { client, token, activeServerUrl } = useSession();
  return useMemo(() => {
    if (version === undefined || activeServerUrl === '') return null;
    return {
      uri: activeServerUrl.replace(/\/+$/, '') + client.workThumbnails.path(workId, version),
      headers: { Authorization: 'Bearer ' + token.trim() },
    };
  }, [client, token, activeServerUrl, workId, version]);
}
