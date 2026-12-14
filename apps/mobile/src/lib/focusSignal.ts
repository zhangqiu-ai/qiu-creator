/**
 * Whether a screen is focused, without React state: a tab switch flips it and only the side
 * effects that care (polling, refetching models) hear about it. Holding focus in state made every
 * switch re-render both whole conversation pages synchronously (mobile-bot-scroll).
 */
export interface FocusSignal {
  readonly current: boolean;
  subscribe(listener: (focused: boolean) => void): () => void;
}

export interface FocusSource extends FocusSignal {
  set(focused: boolean): void;
}

export function createFocusSignal(initial: boolean): FocusSource {
  let focused = initial;
  const listeners = new Set<(focused: boolean) => void>();
  return {
    get current() {
      return focused;
    },
    set(next) {
      if (next === focused) return;
      focused = next;
      for (const listener of [...listeners]) listener(next);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Runs `onFocus` while the signal is focused: now if it already is, and each time it becomes
 * focused; the cleanup it returns runs when focus goes (or the subscription ends).
 */
export function whileFocused(
  signal: FocusSignal,
  onFocus: () => (() => void) | undefined,
): () => void {
  let cleanup: (() => void) | undefined;
  const enter = () => {
    cleanup?.();
    cleanup = onFocus();
  };
  const leave = () => {
    cleanup?.();
    cleanup = undefined;
  };
  if (signal.current) enter();
  const unsubscribe = signal.subscribe((focused) => {
    if (focused) enter();
    else leave();
  });
  return () => {
    unsubscribe();
    leave();
  };
}

/** For screens that are always in front. */
export const ALWAYS_FOCUSED: FocusSignal = createFocusSignal(true);
