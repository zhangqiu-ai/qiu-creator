import { useEffect, useState } from 'react';

/**
 * True once `on` has held for `ms` (QC-181): a wait that ends sooner shows
 * nothing, so a quick search never flashes a busy sign. A timer, not a CSS
 * delay, so it also shows when motion is reduced and animations are off.
 */
export function useLate(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!on) {
      setLate(false);
      return;
    }
    const timer = setTimeout(() => {
      setLate(true);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [on, ms]);
  return on && late;
}
