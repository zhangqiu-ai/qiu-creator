import { PublishFailure, isOffline } from './errors.js';

/** The Cloudflare REST API. */
export const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
/** Workers runtime date the relay is written against. */
export const RELAY_COMPATIBILITY_DATE = '2026-11-01';

interface Envelope {
  success?: boolean;
  errors?: { code?: number; message?: string }[];
  result?: unknown;
}

export interface CloudflareAccount {
  id: string;
  name: string;
}

export interface ScriptBinding {
  type: string;
  name: string;
  text?: string;
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The few Cloudflare calls the relay needs, with an API Token the user made.
 * Errors become `PublishFailure`s; a token or secret never appears in one.
 */
export class CloudflareApi {
  constructor(
    private readonly token: string,
    private readonly base: string = CLOUDFLARE_API,
    private readonly fetchImpl: Fetch = (input, init) => fetch(input, init),
  ) {}

  async accounts(): Promise<CloudflareAccount[]> {
    const result = await this.call('GET', '/accounts?per_page=50');
    if (!Array.isArray(result)) return [];
    return result.flatMap((a: unknown) => {
      if (typeof a !== 'object' || a === null) return [];
      const { id, name } = a as { id?: unknown; name?: unknown };
      return typeof id === 'string' ? [{ id, name: typeof name === 'string' ? name : id }] : [];
    });
  }

  /** Needs Workers Scripts read: proves the token can work with Workers in the account. */
  async checkWorkers(accountId: string): Promise<void> {
    await this.call('GET', `/accounts/${enc(accountId)}/workers/scripts`);
  }

  /** The account's `<subdomain>.workers.dev`, or null when none is registered. */
  async subdomain(accountId: string): Promise<string | null> {
    try {
      const result = await this.call('GET', `/accounts/${enc(accountId)}/workers/subdomain`);
      const sub = (result as { subdomain?: unknown } | null)?.subdomain;
      return typeof sub === 'string' && sub !== '' ? sub : null;
    } catch (err) {
      if (err instanceof NotFound) return null;
      throw err;
    }
  }

  /** A Worker's bindings (secret values are never returned), or null when there is no such Worker. */
  async scriptBindings(accountId: string, name: string): Promise<ScriptBinding[] | null> {
    try {
      const result = await this.call(
        'GET',
        `/accounts/${enc(accountId)}/workers/scripts/${enc(name)}/settings`,
      );
      const bindings = (result as { bindings?: unknown } | null)?.bindings;
      return Array.isArray(bindings) ? (bindings as ScriptBinding[]) : [];
    } catch (err) {
      if (err instanceof NotFound) return null;
      throw err;
    }
  }

  /**
   * Upload the Worker as one ES module. `secrets` are set with it (first
   * deploy); without them, existing secrets are kept (redeploy).
   */
  async uploadScript(
    accountId: string,
    name: string,
    script: string,
    plain: Record<string, string>,
    secrets: Record<string, string> | null,
  ): Promise<void> {
    const bindings: ScriptBinding[] = [
      ...Object.entries(plain).map(([n, text]) => ({ type: 'plain_text', name: n, text })),
      ...Object.entries(secrets ?? {}).map(([n, text]) => ({ type: 'secret_text', name: n, text })),
    ];
    const metadata = {
      main_module: 'worker.js',
      compatibility_date: RELAY_COMPATIBILITY_DATE,
      bindings,
      ...(secrets === null ? { keep_bindings: ['secret_text'] } : {}),
    };
    const form = new FormData();
    form.set('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.set(
      'worker.js',
      new Blob([script], { type: 'application/javascript+module' }),
      'worker.js',
    );
    await this.call('PUT', `/accounts/${enc(accountId)}/workers/scripts/${enc(name)}`, form);
  }

  async putSecret(accountId: string, name: string, secret: string, value: string): Promise<void> {
    await this.call(
      'PUT',
      `/accounts/${enc(accountId)}/workers/scripts/${enc(name)}/secrets`,
      JSON.stringify({ name: secret, text: value, type: 'secret_text' }),
    );
  }

  async enableWorkersDev(accountId: string, name: string): Promise<void> {
    await this.call(
      'POST',
      `/accounts/${enc(accountId)}/workers/scripts/${enc(name)}/subdomain`,
      JSON.stringify({ enabled: true, previews_enabled: false }),
    );
  }

  /** Returns false when there was no such Worker. */
  async deleteScript(accountId: string, name: string): Promise<boolean> {
    try {
      await this.call(
        'DELETE',
        `/accounts/${enc(accountId)}/workers/scripts/${enc(name)}?force=true`,
      );
      return true;
    } catch (err) {
      if (err instanceof NotFound) return false;
      throw err;
    }
  }

  private async call(method: string, path: string, body?: string | FormData): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}),
        },
        ...(body === undefined ? {} : { body }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new PublishFailure(
        isOffline(err) ? 'network_unavailable' : 'cloudflare_unreachable',
        'Cloudflare could not be reached',
      );
    }
    let envelope: Envelope = {};
    try {
      envelope = (await res.json()) as Envelope;
    } catch {
      // Not JSON: judged by the status below.
    }
    if (res.ok && envelope.success !== false) return envelope.result ?? null;
    const codes = (envelope.errors ?? []).map((e) => e.code ?? 0);
    if (res.status === 404 || codes.includes(10007)) throw new NotFound();
    if (
      res.status === 401 ||
      codes.includes(9109) ||
      codes.includes(6003) ||
      codes.includes(1000)
    ) {
      throw new PublishFailure('cloudflare_token_invalid', 'the Cloudflare API Token was refused');
    }
    if (res.status === 403 || codes.includes(10000)) {
      throw new PublishFailure(
        'cloudflare_permission',
        'the Cloudflare API Token lacks a needed permission (Workers Scripts edit)',
      );
    }
    throw new PublishFailure(
      'cloudflare_error',
      `Cloudflare answered ${String(res.status)}`,
      undefined,
      {
        cloudflare_codes: codes,
      },
    );
  }
}

class NotFound extends Error {}

const enc = encodeURIComponent;
