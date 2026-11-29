import type { CreatorHubClient } from '@qiu-creator/api-client';
import { createContext, useContext, type ReactNode } from 'react';
import { draftStore, type DraftStore } from './draft-store.js';

/**
 * The 傳到草稿箱 store for the screens below (QC-137): the work list's cards,
 * 歷史, 匯入任務, 設定 and the 排版 row all read the same one. Null while the
 * service is not connected: they then show nothing about drafts.
 */
const DraftContext = createContext<DraftStore | null>(null);

export function DraftStoreProvider({
  client,
  children,
}: {
  client: CreatorHubClient | null;
  children: ReactNode;
}) {
  return (
    <DraftContext.Provider value={client === null ? null : draftStore(client)}>
      {children}
    </DraftContext.Provider>
  );
}

export function useDraftStore(): DraftStore | null {
  return useContext(DraftContext);
}
