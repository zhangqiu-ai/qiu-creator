import type { PersistedTabs } from '../shared/tabs.js';
import type { TabsModel } from './tabs.js';

/** How long a title or mode change waits before it is written (typing). */
export const TAB_SAVE_DELAY_MS = 300;

/** Which tabs are open, in what order, and which one is in front. */
function layout(tabs: PersistedTabs): string {
  return JSON.stringify([tabs.items.map((item) => item.id), tabs.active]);
}

/**
 * Keeps the saved tabs in step with `model` (QC-047). Opening, closing,
 * reordering and switching tabs are written at once: they used to wait with the
 * rest, so a reload or quit right after lost them and only some tabs came back
 * (QC-164). Titles and modes still wait until they settle. Nothing is written
 * for the tabs `model` already holds. Returns a stop function.
 */
export function persistTabs(
  model: Pick<TabsModel, 'subscribe' | 'persisted'>,
  save: (tabs: PersistedTabs) => void,
): () => void {
  let savedText = JSON.stringify(model.persisted());
  let savedLayout = layout(model.persisted());
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const write = () => {
    cancel();
    const next = model.persisted();
    const text = JSON.stringify(next);
    if (text === savedText) return;
    savedText = text;
    savedLayout = layout(next);
    save(next);
  };
  const off = model.subscribe(() => {
    if (layout(model.persisted()) !== savedLayout) {
      write();
      return;
    }
    cancel();
    timer = setTimeout(write, TAB_SAVE_DELAY_MS);
  });
  return () => {
    cancel();
    off();
  };
}
