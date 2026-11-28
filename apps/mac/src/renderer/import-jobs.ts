import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { ImportJobRecord } from '@qiu-creator/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRefreshOn } from './events.js';

/** The service's import jobs, as the 匯入任務 page and the sidebar badge both read them. */
export interface ImportJobs {
  /** The last list that loaded; null until one has. */
  jobs: ImportJobRecord[] | null;
  /** The latest request failed; `jobs` is then the older list, if any. */
  failed: boolean;
  reload: () => void;
}

const UNLOADED: Pick<ImportJobs, 'jobs' | 'failed'> = { jobs: null, failed: false };

/**
 * One list for the whole app (QC-127), so the badge never shows a number the
 * page cannot. Reloaded on `job.*` events and when the data is replaced.
 */
export function useImportJobs(client: CreatorHubClient | null, dataEpoch: number): ImportJobs {
  const [state, setState] = useState(UNLOADED);
  const request = useRef(0);

  const reload = useCallback(() => {
    if (client === null) return;
    const id = ++request.current;
    client.jobs
      .list({ limit: 200 })
      .then((res) => {
        if (id === request.current) setState({ jobs: res.items, failed: false });
      })
      .catch(() => {
        if (id === request.current) setState((old) => ({ jobs: old.jobs, failed: true }));
      });
  }, [client]);

  useEffect(() => {
    // Another connection or a restored database: the old list says nothing about it.
    setState(UNLOADED);
    reload();
  }, [reload, dataEpoch]);
  useRefreshOn(['job'], reload);

  return { ...state, reload };
}
