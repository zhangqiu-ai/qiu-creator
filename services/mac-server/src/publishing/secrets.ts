/**
 * Publishing secrets (QC-137): the Cloudflare API Token per connection, and
 * the relay URL and `RELAY_TOKEN` per relay. Only the Keychain holds them;
 * SQLite never does. The AppSecret is not here: it only passes through on its
 * way into the Worker secret.
 */
export interface PublishSecretStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<boolean>;
}

export const secretKeys = {
  cloudflareToken: (connectionId: string): string => `cloudflare-token:${connectionId}`,
  relayUrl: (relayId: string): string => `relay-url:${relayId}`,
  relayToken: (relayId: string): string => `relay-token:${relayId}`,
};

/** In memory: tests and development. */
export class MemoryPublishSecretStore implements PublishSecretStore {
  readonly values = new Map<string, string>();

  get(key: string): Promise<string | null> {
    return Promise.resolve(this.values.get(key) ?? null);
  }

  set(key: string, value: string): Promise<void> {
    this.values.set(key, value);
    return Promise.resolve();
  }

  delete(key: string): Promise<boolean> {
    return Promise.resolve(this.values.delete(key));
  }
}

export const PUBLISH_KEYCHAIN_SERVICE = 'com.qiu-creator.creatorhub.publishing';

interface KeyringEntry {
  getPassword(): string | null | undefined;
  setPassword(password: string): void;
  deletePassword(): boolean;
}

/**
 * macOS Keychain via `@napi-rs/keyring`, one generic-password item per key
 * (service `com.qiu-creator.creatorhub.publishing`). Refused under the test
 * runner, so tests can never touch the real Keychain.
 */
export class KeychainPublishSecretStore implements PublishSecretStore {
  constructor(private readonly service: string = PUBLISH_KEYCHAIN_SERVICE) {}

  async get(key: string): Promise<string | null> {
    const entry = await this.entry(key);
    try {
      return entry.getPassword() ?? null;
    } catch {
      return null;
    }
  }

  async set(key: string, value: string): Promise<void> {
    (await this.entry(key)).setPassword(value);
  }

  async delete(key: string): Promise<boolean> {
    const entry = await this.entry(key);
    try {
      return entry.deletePassword();
    } catch {
      return false;
    }
  }

  private async entry(key: string): Promise<KeyringEntry> {
    if (process.env['VITEST'] !== undefined) {
      throw new Error(
        'KeychainPublishSecretStore must not be used in tests; inject a memory store',
      );
    }
    const { Entry } = await import('@napi-rs/keyring');
    return new Entry(this.service, key);
  }
}

/** `••••1a2b`: enough to recognise a secret, never enough to use it. */
export function maskSecret(value: string): string {
  return value.length <= 4 ? '••••' : `••••${value.slice(-4)}`;
}

/** `wx12••••cdef`. */
export function maskAppId(appId: string): string {
  return appId.length <= 8 ? '••••' : `${appId.slice(0, 4)}••••${appId.slice(-4)}`;
}

/** `https://qc-wechat-relay.••••.workers.dev`: the Worker name stays, the account subdomain goes. */
export function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    const [first, ...rest] = u.hostname.split('.');
    const tail = rest.slice(-2).join('.');
    return `${u.protocol}//${first ?? ''}.••••.${tail}`;
  } catch {
    return '••••';
  }
}
