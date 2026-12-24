import { createContext, useContext, useLayoutEffect } from 'react';
import type { Platform } from '@qiu-creator/contracts';
import type { SideStore } from './editor-side.js';
import type { OverrideSession } from './preview/override-session.js';

type Versions = ReadonlyMap<Platform, OverrideSession>;

/** Each tab loads its own platform versions asynchronously, even when the inspector is hidden. */
export class BrowserVersions {
  private readonly rows = new Map<string, Versions>();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  register(id: string, versions: Versions) {
    this.rows.set(id, versions);
    for (const listener of this.listeners) listener();
    return () => {
      this.rows.delete(id);
      for (const listener of this.listeners) listener();
    };
  }

  get(id: string) {
    return this.rows.get(id);
  }
}

export const BrowserContext = createContext<{
  sessions: BrowserVersions;
  open: boolean;
  collapse: () => void;
} | null>(null);

export function useBrowserVersions(workId: string, versions: Versions | null): void {
  const sessions = useContext(BrowserContext)?.sessions;
  useLayoutEffect(() => {
    if (sessions === undefined || versions === null) return;
    return sessions.register(workId, versions);
  }, [workId, sessions, versions]);
}

export function useBrowserInspector(side: SideStore): void {
  const browser = useContext(BrowserContext);
  useLayoutEffect(() => {
    if (!browser?.open) return;
    return side.yieldToBrowser(browser.collapse);
  }, [browser, side]);
}
