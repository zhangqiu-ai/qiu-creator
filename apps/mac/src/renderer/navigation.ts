import { useEffect } from 'react';

/**
 * Asking the App to show a page from deep inside a screen (QC-137: the
 * 傳到草稿箱 guide and errors open 設定 › 發布帳號) without passing a
 * callback through every level in between.
 */

export type SettingsSection = 'memory' | 'ai' | 'agents' | 'publish' | 'search' | 'appearance';

const EVENT = 'qc:open-settings';

export function requestSettings(section: SettingsSection): void {
  window.dispatchEvent(new CustomEvent<SettingsSection>(EVENT, { detail: section }));
}

/** The App listens and routes there. */
export function useSettingsRequests(open: (section: SettingsSection) => void): void {
  useEffect(() => {
    const on = (e: Event) => {
      if (!(e instanceof CustomEvent)) return;
      const section: unknown = e.detail;
      if (
        section === 'memory' ||
        section === 'ai' ||
        section === 'agents' ||
        section === 'publish' ||
        section === 'search'
      )
        open(section);
    };
    window.addEventListener(EVENT, on);
    return () => {
      window.removeEventListener(EVENT, on);
    };
  }, [open]);
}

/** QC-161 M6: pages a screen can ask for (the assets inspector's 匯入任務). */
export type PageRequest = 'imports';

const PAGE_EVENT = 'qc:open-page';

export function requestPage(page: PageRequest): void {
  window.dispatchEvent(new CustomEvent<PageRequest>(PAGE_EVENT, { detail: page }));
}

/** The App listens and routes there. */
export function usePageRequests(open: (page: PageRequest) => void): void {
  useEffect(() => {
    const on = (e: Event) => {
      if (!(e instanceof CustomEvent)) return;
      const page: unknown = e.detail;
      if (page === 'imports') open(page);
    };
    window.addEventListener(PAGE_EVENT, on);
    return () => {
      window.removeEventListener(PAGE_EVENT, on);
    };
  }, [open]);
}

type Citation = { kind: 'asset' | 'work'; id: string };
const CITATION_EVENT = 'qc:open-citation';

export function openCitation(kind: Citation['kind'], id: string) {
  window.dispatchEvent(new CustomEvent<Citation>(CITATION_EVENT, { detail: { kind, id } }));
}

export function useCitationRequests(open: (citation: Citation) => void) {
  useEffect(() => {
    const handle = (event: Event) => {
      if (event instanceof CustomEvent) {
        const citation: unknown = event.detail;
        if (
          !citation ||
          typeof citation !== 'object' ||
          !('kind' in citation) ||
          !('id' in citation)
        )
          return;
        const { kind, id } = citation;
        if ((kind === 'work' || kind === 'asset') && typeof id === 'string') open({ kind, id });
      }
    };
    window.addEventListener(CITATION_EVENT, handle);
    return () => {
      window.removeEventListener(CITATION_EVENT, handle);
    };
  }, [open]);
}
