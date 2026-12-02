import { useLayoutEffect, useState } from 'react';

/*
 * v2 portal slots (QC-173): the preview draws into elements other parts of
 * the work frame render (the stage, the platform bar, the mode bar's action
 * slots). Those may mount after the preview, or be replaced when their parent
 * mounts again; a slot read once would stay null, or point at a detached
 * element, and the preview would never show. `useSlot` follows the element
 * with that id for as long as it is used. One MutationObserver serves every
 * slot; each change only looks the ids up again.
 */

const finders = new Set<() => void>();
let observer: MutationObserver | null = null;

function watch(find: () => void): () => void {
  finders.add(find);
  if (observer === null) {
    observer = new MutationObserver(() => {
      for (const f of finders) f();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  return () => {
    finders.delete(find);
    if (finders.size === 0) {
      observer?.disconnect();
      observer = null;
    }
  };
}

/** The element with `id` now, followed as it mounts, unmounts or is replaced; null for none. */
export function useSlot(id: string | null): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (id === null) {
      setEl(null);
      return;
    }
    const find = () => {
      const next = document.getElementById(id);
      setEl((prev) => (prev === next ? prev : next));
    };
    find();
    return watch(find);
  }, [id]);
  return el;
}
