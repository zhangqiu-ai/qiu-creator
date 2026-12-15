import type { RelayNative } from './relayNative.ts';

interface AppStateLike {
  addEventListener: (type: 'change', listener: (state: string) => void) => { remove: () => void };
}

/**
 * The gateway's base URL, kept fresh. It holds a secret: pass it to requests, never log it.
 * Without a device certificate the native side returns null and opens nothing.
 */
export class RelayGateway {
  private url: string | null = null;
  private checking: Promise<string | null> | null = null;
  private readonly native: Pick<RelayNative, 'ensure'> | null;

  constructor(native: Pick<RelayNative, 'ensure'> | null) {
    this.native = native;
  }

  get baseUrl(): string | null {
    return this.url;
  }

  /** Starts the gateway, or makes sure it still answers; its address changes when reopened. */
  ensure(): Promise<string | null> {
    this.checking ??= (this.native?.ensure() ?? Promise.resolve(null))
      .catch(() => null)
      .then((url) => {
        this.url = url;
        this.checking = null;
        return url;
      });
    return this.checking;
  }

  /** iOS may take the socket back in the background, so check on every return. */
  watch(appState: AppStateLike): () => void {
    void this.ensure();
    const subscription = appState.addEventListener('change', (state) => {
      if (state === 'active') void this.ensure();
    });
    return () => {
      subscription.remove();
    };
  }
}
