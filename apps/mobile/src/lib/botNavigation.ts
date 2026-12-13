type Listener = () => void;

const listeners = new Set<Listener>();
let pendingOpen = false;

export function requestOpenBotScreen(): void {
  if (listeners.size === 0) {
    pendingOpen = true;
    return;
  }
  pendingOpen = false;
  for (const listener of listeners) {
    listener();
  }
}

export function consumePendingBotOpen(): boolean {
  const hadPending = pendingOpen;
  pendingOpen = false;
  return hadPending;
}

export function subscribeOpenBotScreen(listener: Listener): () => void {
  listeners.add(listener);
  if (pendingOpen) {
    pendingOpen = false;
    listener();
  }
  return () => {
    listeners.delete(listener);
  };
}
