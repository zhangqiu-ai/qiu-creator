import { randomBytes, randomUUID } from 'node:crypto';
import {
  ConnectCloudflareRequestSchema,
  DeployRelayRequestSchema,
  DeployStepSchema,
  PUBLISH_ERROR_SEGMENT,
  PublishTestResultSchema,
  RELAY_SCRIPT_NAME,
  ReplaceAppSecretRequestSchema,
  ReplaceCloudflareTokenRequestSchema,
  type CloudflareConnection,
  type ConnectCloudflareRequest,
  type DeployRelayRequest,
  type DeployRelayResponse,
  type DeployStep,
  type PublishAccount,
  type PublishAccountsResponse,
  type PublishRelay,
  type PublishTestResult,
  type RelayNameCheck,
  type ReplaceAppSecretRequest,
  type ReplaceCloudflareTokenRequest,
} from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';
import { notFound } from '../errors.js';
import type { ChangeFeed } from '../events/change-feed.js';
import { CloudflareApi, CLOUDFLARE_API, type Fetch } from './cloudflare.js';
import { PublishFailure } from './errors.js';
import { RelayClient } from './relay-client.js';
import { RELAY_APP_ID, SHIPPED_RELAY } from './relay-script.js';
import { maskAppId, maskSecret, maskUrl, secretKeys, type PublishSecretStore } from './secrets.js';

export interface PublishingOptions {
  secrets: PublishSecretStore;
  /** Tests: a fake Cloudflare API. */
  cloudflareBase?: string;
  /** Tests: fake Cloudflare, relay and 公眾號 behind one fetch. */
  fetch?: Fetch;
  /** workers.dev takes a moment to route a new Worker: health checks to try, and the pause between. */
  healthAttempts?: number;
  healthDelayMs?: number;
  /** Tests: the relay as shipped (script, version, protocol). */
  shipped?: { script: string; version: string; protocol: number };
}

interface ConnectionRow {
  id: string;
  account_id: string;
  account_name: string;
  token_hint: string;
  subdomain: string | null;
  created_at: string;
  updated_at: string;
}

interface RelayRow {
  id: string;
  connection_id: string;
  script_name: string;
  url_masked: string;
  version: string;
  protocol: number;
  deployed_at: string;
}

interface AccountRow {
  id: string;
  platform: 'wechat_mp';
  name: string;
  app_id: string;
  connection_id: string;
  relay_id: string | null;
  last_test: string | null;
  created_at: string;
  updated_at: string;
}

/** A relay ready to send through. */
export interface RelayTarget {
  account: { id: string; name: string };
  client: RelayClient;
  version: string;
}

const MAX_NAME_TRIES = 20;
const DEPLOY_STEPS = DeployStepSchema.options;

/**
 * Publishing accounts (QC-137): the Cloudflare connection, the relay Worker
 * deployed with it, and the 公眾號 account behind the relay. Every method
 * here is an owner action started in the App.
 */
export class PublishAccountService {
  private readonly secrets: PublishSecretStore;
  private readonly cfBase: string;
  private readonly fetchImpl: Fetch;
  private readonly shipped: { script: string; version: string; protocol: number };

  constructor(
    private readonly db: Db,
    private readonly feed: ChangeFeed,
    private readonly options: PublishingOptions,
  ) {
    this.secrets = options.secrets;
    this.cfBase = options.cloudflareBase ?? CLOUDFLARE_API;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.shipped = options.shipped ?? SHIPPED_RELAY;
  }

  get relayInfo(): { version: string; protocol: number } {
    return { version: this.shipped.version, protocol: this.shipped.protocol };
  }

  list(): PublishAccountsResponse {
    const accounts = this.db
      .prepare<[], AccountRow>('SELECT * FROM publish_accounts ORDER BY created_at')
      .all();
    const used = new Set(accounts.map((a) => a.connection_id));
    const connections = this.db
      .prepare<[], ConnectionRow>('SELECT * FROM publish_connections ORDER BY created_at')
      .all()
      .filter((c) => !used.has(c.id))
      .map((c) => this.connectionOf(c));
    return {
      items: accounts.map((a) => this.accountOf(a)),
      connections,
      relay: this.relayInfo,
    };
  }

  get(id: string): PublishAccount {
    return this.accountOf(this.requireAccount(id));
  }

  // ---- step 1: Cloudflare ----------------------------------------------------------

  async connect(input: ConnectCloudflareRequest): Promise<CloudflareConnection> {
    const { api_token: token, account_id: wanted } = ConnectCloudflareRequestSchema.parse(input);
    const cf = this.cloudflare(token);
    const accounts = await cf.accounts();
    if (accounts.length === 0) {
      throw new PublishFailure('cloudflare_permission', 'the token reaches no Cloudflare account');
    }
    let account = wanted === undefined ? undefined : accounts.find((a) => a.id === wanted);
    if (wanted !== undefined && account === undefined) {
      throw new PublishFailure('cloudflare_permission', 'the token cannot reach that account');
    }
    if (account === undefined) {
      if (accounts.length > 1) {
        throw new PublishFailure(
          'cloudflare_account_choice',
          'the token reaches several accounts; choose one',
          undefined,
          { accounts },
        );
      }
      account = accounts[0];
    }
    if (account === undefined) throw new PublishFailure('cloudflare_permission', 'no account');
    await cf.checkWorkers(account.id);
    const subdomain = await cf.subdomain(account.id);
    const now = new Date().toISOString();
    const existing = this.db
      .prepare<[string], ConnectionRow>('SELECT * FROM publish_connections WHERE account_id = ?')
      .get(account.id);
    const id = existing?.id ?? randomUUID();
    await this.secrets.set(secretKeys.cloudflareToken(id), token);
    if (existing === undefined) {
      this.db
        .prepare(
          `INSERT INTO publish_connections (id, provider, account_id, account_name, token_hint,
             subdomain, created_at, updated_at)
           VALUES (?, 'cloudflare', ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, account.id, account.name, maskSecret(token), subdomain, now, now);
    } else {
      this.db
        .prepare(
          `UPDATE publish_connections SET account_name = ?, token_hint = ?, subdomain = ?,
             updated_at = ? WHERE id = ?`,
        )
        .run(account.name, maskSecret(token), subdomain, now, id);
    }
    this.changed('connected');
    return this.connectionOf(this.requireConnection(id));
  }

  /** 更換 Token: must reach the same account with Workers access. */
  async replaceCloudflareToken(
    connectionId: string,
    input: ReplaceCloudflareTokenRequest,
  ): Promise<CloudflareConnection> {
    const { api_token: token } = ReplaceCloudflareTokenRequestSchema.parse(input);
    const conn = this.requireConnection(connectionId);
    const cf = this.cloudflare(token);
    const accounts = await cf.accounts();
    if (!accounts.some((a) => a.id === conn.account_id)) {
      throw new PublishFailure('cloudflare_permission', 'the new token cannot reach this account');
    }
    await cf.checkWorkers(conn.account_id);
    await this.secrets.set(secretKeys.cloudflareToken(conn.id), token);
    this.db
      .prepare('UPDATE publish_connections SET token_hint = ?, updated_at = ? WHERE id = ?')
      .run(maskSecret(token), new Date().toISOString(), conn.id);
    this.changed('token_replaced');
    return this.connectionOf(this.requireConnection(conn.id));
  }

  /** A connection without an account (step 1 done, never deployed). */
  async disconnectConnection(connectionId: string): Promise<void> {
    this.requireConnection(connectionId);
    const accounts = this.db
      .prepare<[string], { id: string }>('SELECT id FROM publish_accounts WHERE connection_id = ?')
      .all(connectionId);
    for (const a of accounts) await this.disconnect(a.id, false);
    await this.dropConnection(connectionId);
    this.changed('disconnected');
  }

  // ---- steps 2 and 3: deploy -------------------------------------------------------

  /** A failure names the step it stopped at (`details.step`); the steps before it are done. */
  private async tracked<T>(run: (steps: DeployStep[]) => Promise<T>): Promise<T> {
    const steps: DeployStep[] = [];
    try {
      return await run(steps);
    } catch (err) {
      if (!(err instanceof PublishFailure)) throw err;
      const step = DEPLOY_STEPS[steps.length] ?? null;
      throw new PublishFailure(err.code, err.message, err.wx, {
        ...err.details,
        step,
        done: steps,
      });
    }
  }

  deploy(input: DeployRelayRequest): Promise<DeployRelayResponse> {
    const req = DeployRelayRequestSchema.parse(input);
    return this.tracked((steps) => this.deployWith(req, steps));
  }

  /** Before asking for the AppSecret: is the name free, ours, or someone else's (and what to use instead)? */
  async checkName(
    connectionId: string,
    wanted: string = RELAY_SCRIPT_NAME,
  ): Promise<RelayNameCheck> {
    const conn = this.requireConnection(connectionId);
    const cf = await this.cloudflareFor(conn);
    const status = await this.nameStatus(cf, conn.account_id, wanted);
    let suggested = wanted;
    if (status === 'foreign') {
      for (let i = 2; i <= MAX_NAME_TRIES; i++) {
        const candidate = `${wanted}-${String(i)}`;
        if ((await this.nameStatus(cf, conn.account_id, candidate)) !== 'foreign') {
          suggested = candidate;
          break;
        }
      }
    }
    return { script_name: wanted, status, suggested };
  }

  private async nameStatus(
    cf: CloudflareApi,
    accountId: string,
    name: string,
  ): Promise<RelayNameCheck['status']> {
    const bindings = await cf.scriptBindings(accountId, name);
    if (bindings === null) return 'free';
    return bindings.some((b) => b.name === 'RELAY_APP' && b.text === RELAY_APP_ID)
      ? 'ours'
      : 'foreign';
  }

  private async deployWith(
    req: ReturnType<typeof DeployRelayRequestSchema.parse>,
    steps: DeployStep[],
  ): Promise<DeployRelayResponse> {
    const conn = this.requireConnection(req.connection_id);
    const cf = await this.cloudflareFor(conn);

    // check_token: still valid, Workers reachable, and a workers.dev subdomain to serve on.
    await cf.checkWorkers(conn.account_id);
    const subdomain = await cf.subdomain(conn.account_id);
    if (subdomain === null) {
      throw new PublishFailure(
        'cloudflare_no_subdomain',
        'the account has no workers.dev subdomain',
      );
    }
    steps.push('check_token');

    // check_name: never replace a Worker this App did not deploy unless told to.
    const wanted = req.script_name ?? RELAY_SCRIPT_NAME;
    let name: string | null = null;
    for (let i = 1; i <= MAX_NAME_TRIES && name === null; i++) {
      const candidate = i === 1 ? wanted : `${wanted}-${String(i)}`;
      const bindings = await cf.scriptBindings(conn.account_id, candidate);
      const ours =
        bindings !== null &&
        bindings.some((b) => b.name === 'RELAY_APP' && b.text === RELAY_APP_ID);
      if (bindings === null || ours || (i === 1 && req.overwrite_foreign)) name = candidate;
    }
    if (name === null) {
      throw new PublishFailure(
        'relay_name_taken',
        'every name tried is taken by another Worker',
        undefined,
        {
          script_name: wanted,
        },
      );
    }
    steps.push('check_name');

    const relayToken = randomBytes(32).toString('base64url');
    await cf.uploadScript(conn.account_id, name, this.shipped.script, this.plainBindings(), {
      WX_APPID: req.app_id,
      WX_APPSECRET: req.app_secret,
      RELAY_TOKEN: relayToken,
    });
    steps.push('upload_script');
    await cf.enableWorkersDev(conn.account_id, name);
    steps.push('enable_workers_dev');

    const url = `https://${name}.${subdomain}.workers.dev`;
    const health = await this.waitForRelay(new RelayClient(url, relayToken, this.fetchImpl));
    steps.push('check_relay');

    const now = new Date().toISOString();
    const existingRelay = this.db
      .prepare<[string, string], RelayRow>(
        'SELECT * FROM publish_relays WHERE connection_id = ? AND script_name = ?',
      )
      .get(conn.id, name);
    const relayId = existingRelay?.id ?? randomUUID();
    await this.secrets.set(secretKeys.relayUrl(relayId), url);
    await this.secrets.set(secretKeys.relayToken(relayId), relayToken);
    const existingAccount = this.db
      .prepare<[string, string], AccountRow>(
        'SELECT * FROM publish_accounts WHERE connection_id = ? AND app_id = ?',
      )
      .get(conn.id, req.app_id);
    const accountId = existingAccount?.id ?? randomUUID();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO publish_relays (id, connection_id, script_name, url_masked, version, protocol,
             deployed_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET url_masked = excluded.url_masked,
             version = excluded.version, protocol = excluded.protocol,
             deployed_at = excluded.deployed_at, updated_at = excluded.updated_at`,
        )
        .run(relayId, conn.id, name, maskUrl(url), health.version, health.protocol, now, now, now);
      this.db
        .prepare('UPDATE publish_connections SET subdomain = ?, updated_at = ? WHERE id = ?')
        .run(subdomain, now, conn.id);
      this.db
        .prepare(
          `INSERT INTO publish_accounts (id, platform, name, app_id, connection_id, relay_id,
             last_test, created_at, updated_at)
           VALUES (?, 'wechat_mp', ?, ?, ?, ?, NULL, ?, ?)
           ON CONFLICT (id) DO UPDATE SET name = excluded.name, relay_id = excluded.relay_id,
             last_test = NULL, updated_at = excluded.updated_at`,
        )
        .run(
          accountId,
          req.name ?? existingAccount?.name ?? conn.account_name,
          req.app_id,
          conn.id,
          relayId,
          now,
          now,
        );
    })();
    this.changed('deployed');
    return {
      account: this.get(accountId),
      steps,
      renamed_from: name === wanted ? null : wanted,
    };
  }

  /** New relay code, secrets kept (App updated → 版本落後). */
  redeploy(accountId: string): Promise<DeployRelayResponse> {
    return this.tracked((steps) => this.redeployWith(accountId, steps));
  }

  private async redeployWith(accountId: string, steps: DeployStep[]): Promise<DeployRelayResponse> {
    const { account, conn, relay } = this.requireRelay(accountId);
    const cf = await this.cloudflareFor(conn);
    await cf.checkWorkers(conn.account_id);
    steps.push('check_token');
    const bindings = await cf.scriptBindings(conn.account_id, relay.script_name);
    if (
      bindings !== null &&
      !bindings.some((b) => b.name === 'RELAY_APP' && b.text === RELAY_APP_ID)
    ) {
      // Someone replaced it with another Worker since: do not overwrite theirs.
      throw new PublishFailure(
        'relay_name_taken',
        'the Worker was replaced by one this App did not deploy',
      );
    }
    if (bindings === null) {
      throw new PublishFailure(
        'relay_not_deployed',
        'the Worker is gone; connect and deploy again',
      );
    }
    steps.push('check_name');
    await cf.uploadScript(
      conn.account_id,
      relay.script_name,
      this.shipped.script,
      this.plainBindings(),
      null,
    );
    steps.push('upload_script');
    await cf.enableWorkersDev(conn.account_id, relay.script_name);
    steps.push('enable_workers_dev');
    const client = await this.clientFor(relay);
    const health = await this.waitForRelay(client, this.shipped.version);
    steps.push('check_relay');
    const now = new Date().toISOString();
    this.db
      .prepare(
        'UPDATE publish_relays SET version = ?, protocol = ?, deployed_at = ?, updated_at = ? WHERE id = ?',
      )
      .run(health.version, health.protocol, now, now, relay.id);
    this.changed('redeployed');
    return { account: this.get(account.id), steps, renamed_from: null };
  }

  async replaceAppSecret(
    accountId: string,
    input: ReplaceAppSecretRequest,
  ): Promise<PublishAccount> {
    const { app_secret: secret } = ReplaceAppSecretRequestSchema.parse(input);
    const { account, conn, relay } = this.requireRelay(accountId);
    const cf = await this.cloudflareFor(conn);
    await cf.putSecret(conn.account_id, relay.script_name, 'WX_APPSECRET', secret);
    this.db
      .prepare('UPDATE publish_accounts SET last_test = NULL, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), account.id);
    this.changed('secret_replaced');
    return this.get(account.id);
  }

  /** 更換權杖: the old RELAY_TOKEN stops working as soon as Cloudflare has the new one. */
  async rotateRelayToken(accountId: string): Promise<PublishAccount> {
    const { account, conn, relay } = this.requireRelay(accountId);
    const cf = await this.cloudflareFor(conn);
    const token = randomBytes(32).toString('base64url');
    await cf.putSecret(conn.account_id, relay.script_name, 'RELAY_TOKEN', token);
    await this.secrets.set(secretKeys.relayToken(relay.id), token);
    this.db
      .prepare('UPDATE publish_relays SET updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), relay.id);
    this.changed('relay_token_rotated');
    return this.get(account.id);
  }

  /** 測試連線: Mac → relay, then relay → 公眾號. The result is kept on the account. */
  async test(accountId: string): Promise<PublishTestResult> {
    const { account, relay } = this.requireRelay(accountId);
    const at = new Date();
    let result: PublishTestResult;
    try {
      const client = await this.clientFor(relay);
      const answer = await client.test();
      this.db
        .prepare('UPDATE publish_relays SET version = ?, protocol = ?, updated_at = ? WHERE id = ?')
        .run(
          answer.version || relay.version,
          answer.protocol || relay.protocol,
          at.toISOString(),
          relay.id,
        );
      result = { at: at.toISOString(), relay_ok: true, wechat_ok: true, error: null };
    } catch (err) {
      if (!(err instanceof PublishFailure)) throw err;
      const onWechat = PUBLISH_ERROR_SEGMENT[err.code] === 'relay_wechat';
      result = {
        at: at.toISOString(),
        relay_ok: onWechat,
        wechat_ok: onWechat ? false : null,
        error: err.toError(at),
      };
    }
    this.db
      .prepare('UPDATE publish_accounts SET last_test = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(result), at.toISOString(), account.id);
    this.changed('tested');
    return result;
  }

  /** 解除連接; the Worker on Cloudflare is deleted only when asked. */
  async disconnect(accountId: string, deleteWorker: boolean): Promise<void> {
    const account = this.requireAccount(accountId);
    const conn = this.requireConnection(account.connection_id);
    const relay =
      account.relay_id === null
        ? undefined
        : this.db
            .prepare<[string], RelayRow>('SELECT * FROM publish_relays WHERE id = ?')
            .get(account.relay_id);
    if (deleteWorker && relay !== undefined) {
      const cf = await this.cloudflareFor(conn);
      await cf.deleteScript(conn.account_id, relay.script_name);
    }
    this.db.prepare('DELETE FROM publish_accounts WHERE id = ?').run(account.id);
    if (relay !== undefined) {
      const others = this.db
        .prepare<[string], { n: number }>(
          'SELECT count(*) AS n FROM publish_accounts WHERE relay_id = ?',
        )
        .get(relay.id);
      if ((others?.n ?? 0) === 0) {
        this.db.prepare('DELETE FROM publish_relays WHERE id = ?').run(relay.id);
        await this.secrets.delete(secretKeys.relayUrl(relay.id));
        await this.secrets.delete(secretKeys.relayToken(relay.id));
      }
    }
    const left = this.db
      .prepare<[string], { n: number }>(
        'SELECT count(*) AS n FROM publish_accounts WHERE connection_id = ?',
      )
      .get(conn.id);
    if ((left?.n ?? 0) === 0) await this.dropConnection(conn.id);
    this.changed('disconnected');
  }

  /** For a send: the account's relay client, refusing a missing or too old relay. */
  async target(accountId: string): Promise<RelayTarget> {
    const account = this.db
      .prepare<[string], AccountRow>('SELECT * FROM publish_accounts WHERE id = ?')
      .get(accountId);
    if (account === undefined || account.relay_id === null) {
      throw new PublishFailure('relay_not_deployed', 'this account has no relay');
    }
    const relay = this.db
      .prepare<[string], RelayRow>('SELECT * FROM publish_relays WHERE id = ?')
      .get(account.relay_id);
    if (relay === undefined)
      throw new PublishFailure('relay_not_deployed', 'this account has no relay');
    if (relay.protocol < this.shipped.protocol) {
      throw new PublishFailure('relay_outdated', 'the relay is too old for this App; redeploy it');
    }
    return {
      account: { id: account.id, name: account.name },
      client: await this.clientFor(relay),
      version: relay.version,
    };
  }

  // ---- helpers --------------------------------------------------------------------

  private plainBindings(): Record<string, string> {
    return { RELAY_APP: RELAY_APP_ID, RELAY_VERSION: this.shipped.version };
  }

  private cloudflare(token: string): CloudflareApi {
    return new CloudflareApi(token, this.cfBase, this.fetchImpl);
  }

  private async cloudflareFor(conn: ConnectionRow): Promise<CloudflareApi> {
    const token = await this.secrets.get(secretKeys.cloudflareToken(conn.id));
    if (token === null) {
      throw new PublishFailure('cloudflare_token_invalid', 'no Cloudflare API Token is stored');
    }
    return this.cloudflare(token);
  }

  private async clientFor(relay: RelayRow): Promise<RelayClient> {
    const url = await this.secrets.get(secretKeys.relayUrl(relay.id));
    const token = await this.secrets.get(secretKeys.relayToken(relay.id));
    if (url === null || token === null) {
      throw new PublishFailure('relay_not_deployed', 'the relay address or token is missing');
    }
    return new RelayClient(url, token, this.fetchImpl);
  }

  /** Health until it answers (workers.dev needs a moment for a new Worker). */
  private async waitForRelay(
    client: RelayClient,
    version: string = this.shipped.version,
  ): Promise<{ version: string; protocol: number }> {
    const attempts = this.options.healthAttempts ?? 10;
    const delay = this.options.healthDelayMs ?? 2000;
    let last: unknown = null;
    for (let i = 0; i < attempts; i++) {
      try {
        const health = await client.health();
        if (health.version === version) return health;
        last = new PublishFailure('relay_outdated', 'the relay still runs the old version');
      } catch (err) {
        last = err;
      }
      if (i + 1 < attempts) await new Promise((r) => setTimeout(r, delay));
    }
    if (last instanceof PublishFailure) throw last;
    throw new PublishFailure('relay_unreachable', 'the relay did not answer after deploying');
  }

  private async dropConnection(id: string): Promise<void> {
    this.db.prepare('DELETE FROM publish_connections WHERE id = ?').run(id);
    await this.secrets.delete(secretKeys.cloudflareToken(id));
  }

  private requireConnection(id: string): ConnectionRow {
    const row = this.db
      .prepare<[string], ConnectionRow>('SELECT * FROM publish_connections WHERE id = ?')
      .get(id);
    if (row === undefined) throw notFound('Cloudflare connection');
    return row;
  }

  private requireAccount(id: string): AccountRow {
    const row = this.db
      .prepare<[string], AccountRow>('SELECT * FROM publish_accounts WHERE id = ?')
      .get(id);
    if (row === undefined) throw notFound('publishing account');
    return row;
  }

  private requireRelay(accountId: string): {
    account: AccountRow;
    conn: ConnectionRow;
    relay: RelayRow;
  } {
    const account = this.requireAccount(accountId);
    const conn = this.requireConnection(account.connection_id);
    const relay =
      account.relay_id === null
        ? undefined
        : this.db
            .prepare<[string], RelayRow>('SELECT * FROM publish_relays WHERE id = ?')
            .get(account.relay_id);
    if (relay === undefined)
      throw new PublishFailure('relay_not_deployed', 'this account has no relay');
    return { account, conn, relay };
  }

  private connectionOf(c: ConnectionRow): CloudflareConnection {
    return {
      id: c.id,
      account_id: c.account_id,
      account_name: c.account_name,
      token_masked: c.token_hint,
      workers_subdomain: c.subdomain,
      created_at: c.created_at,
      updated_at: c.updated_at,
    };
  }

  private relayOf(r: RelayRow): PublishRelay {
    return {
      id: r.id,
      connection_id: r.connection_id,
      script_name: r.script_name,
      url_masked: r.url_masked,
      version: r.version,
      protocol: r.protocol,
      deployed_at: r.deployed_at,
      outdated: r.version !== this.shipped.version,
      protocol_ok: r.protocol >= this.shipped.protocol,
    };
  }

  private accountOf(a: AccountRow): PublishAccount {
    const relay =
      a.relay_id === null
        ? undefined
        : this.db
            .prepare<[string], RelayRow>('SELECT * FROM publish_relays WHERE id = ?')
            .get(a.relay_id);
    const lastTest =
      a.last_test === null ? null : PublishTestResultSchema.safeParse(JSON.parse(a.last_test));
    return {
      id: a.id,
      platform: a.platform,
      name: a.name,
      app_id_masked: maskAppId(a.app_id),
      connection: this.connectionOf(this.requireConnection(a.connection_id)),
      relay: relay === undefined ? null : this.relayOf(relay),
      last_test: lastTest?.success === true ? lastTest.data : null,
      created_at: a.created_at,
      updated_at: a.updated_at,
    };
  }

  private changed(change: string): void {
    this.feed.record('system', 'publishing', 'publishing.changed', { change });
  }
}
