import { useEffect, useState } from 'react';
import { nextWaitChangeMs, waitLine, type WaitLine } from './botWait';
import { useReducedMotion } from './useReducedMotion';

/**
 * The line beside the Bot's face while an answer is awaited, moving on at 8 s and 20 s of the
 * time the wait began (`since`, ms since epoch), so a screen that comes back mid-wait still
 * says the right thing.
 */
export function useWaitLine(since: number, many = false): WaitLine | null {
  const reducedMotion = useReducedMotion();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = (): void => {
      const at = Date.now();
      setNow(at);
      const wait = nextWaitChangeMs(at - since);
      if (wait !== null) timer = setTimeout(arm, wait + 20);
    };
    arm();
    return () => {
      if (timer !== null) clearTimeout(timer);
    };
  }, [since]);
  return waitLine({ elapsedMs: now - since, reducedMotion, many });
}
