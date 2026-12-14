import { useEffect, useState } from 'react';
import { createFocusSignal, type FocusSignal } from '../lib/focusSignal';

/** The given signal, or one that follows a `focused` prop (iPad's split shell). */
export function useFocusSignal(signal: FocusSignal | undefined, focused: boolean): FocusSignal {
  const [own] = useState(() => createFocusSignal(focused));
  useEffect(() => {
    own.set(focused);
  }, [own, focused]);
  return signal ?? own;
}
