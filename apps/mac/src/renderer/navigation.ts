import { useEffect } from 'react';

/**
 * Asking the App to show a page from deep inside a screen (QC-137: the
 * 傳到草稿箱 guide and errors open 設定 › 發布帳號) without passing a
 * callback through every level in between.
 */

export type SettingsSection = 'ai' | 'agents' | 'publish' | 'search' | 'appearance';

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
      if (section === 'ai' || section === 'agents' || section === 'publish' || section === 'search')
        open(section);
    };
    window.addEventListener(EVENT, on);
    return () => {
      window.removeEventListener(EVENT, on);
    };
  }, [open]);
}
