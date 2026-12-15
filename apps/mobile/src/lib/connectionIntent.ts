/** Opening the connection page to do one thing there, from anywhere in the app. */
export type ConnectionIntent = 'pair' | 'code';

let intent: ConnectionIntent | null = null;
const listeners = new Set<() => void>();

export const connectionIntent = {
  current: (): ConnectionIntent | null => intent,
  set: (next: ConnectionIntent | null): void => {
    intent = next;
    for (const listener of listeners) listener();
  },
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
