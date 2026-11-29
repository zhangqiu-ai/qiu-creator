import {
  SetupError,
  type DeployInput,
  type DeployProgress,
  type DraftGateway,
  type SendInput,
  type VerifiedToken,
  type TestResult,
  DEPLOY_STEPS,
} from './draft-gateway.js';
import type {
  DraftError,
  DraftErrorCode,
  DraftSegment,
  PublishAccount,
  PublishState,
  SendImage,
  SendRecord,
  SendTask,
  WorkDraftSummary,
} from './draft-model.js';

/**
 * A stand-in for the publishing service (QC-137) while its API is being
 * built, and for unit tests: nothing leaves this Mac, no Cloudflare and no
 * WeChat. `scenario` picks what goes wrong; times are short and fixed.
 */

export interface FakeScenario {
  connected: boolean;
  outdated: boolean;
  /** The token check or the deploy fails like this. */
  deployError: 'token_forbidden' | 'worker_exists' | 'network' | null;
  /** 測試連線: relay → WeChat answers 40164 with this IP the first time. */
  ipBlocked: boolean;
  /** A send ends with this error (partial_images: one picture fails). */
  sendError: DraftErrorCode | null;
  /** Milliseconds per step. */
  stepMs: number;
}

export const DEFAULT_SCENARIO: FakeScenario = {
  connected: false,
  outdated: false,
  deployError: null,
  ipBlocked: false,
  sendError: null,
  stepMs: 120,
};

const SEGMENT: Readonly<Record<DraftErrorCode, DraftSegment>> = {
  relay_not_deployed: 'mac_relay',
  relay_outdated: 'mac_relay',
  relay_token: 'mac_relay',
  relay_timeout: 'mac_relay',
  network: 'mac_relay',
  app_secret: 'relay_wechat',
  ip_whitelist: 'relay_wechat',
  no_permission: 'relay_wechat',
  quota: 'relay_wechat',
  partial_images: 'relay_wechat',
  draft_missing: 'relay_wechat',
  image_unsupported: 'local',
  cover_ratio: 'local',
};

const DETAIL: Readonly<Record<DraftErrorCode, string>> = {
  relay_not_deployed: 'HTTP 404',
  relay_outdated: 'relay v1.2.0 < v1.3.0',
  relay_token: 'HTTP 401 · relay',
  relay_timeout: 'timeout 30s',
  network: 'network',
  app_secret: 'errcode 40001 / 40125',
  ip_whitelist: 'errcode 40164',
  no_permission: 'errcode 48001',
  quota: 'errcode 45009',
  partial_images: 'uploadimg',
  draft_missing: 'errcode 40007',
  image_unsupported: 'errcode 40005 / 40009',
  cover_ratio: 'local check',
};

const IP = '203.0.113.24';

export function fakeError(code: DraftErrorCode, at: string): DraftError {
  return {
    code,
    segment: SEGMENT[code],
    at,
    ip: code === 'ip_whitelist' ? IP : null,
    detail: DETAIL[code],
  };
}

function account(outdated: boolean, now: string): PublishAccount {
  return {
    id: 'acct-1',
    name: '我的账号',
    appId: 'wx0000example0000',
    cloudflare: { accountName: 'my-cloudflare', permission: 'workers_edit' },
    relay: {
      workerName: 'qiu-creator-gzh-relay',
      url: 'qiu-creator-gzh-relay.example.workers.dev',
      version: outdated ? '1.2.0' : '1.3.0',
      requiredVersion: '1.3.0',
      deployedAt: now,
    },
    lastTest: null,
    sends: { count: 0, last: null },
  };
}

export class FakeDraftGateway implements DraftGateway {
  private acct: PublishAccount | null;
  private readonly live = new Map<string, SendTask>();
  private readonly listeners = new Set<(task: SendTask) => void>();
  private readonly history = new Map<string, SendRecord[]>();
  private readonly sums = new Map<string, WorkDraftSummary>();
  private serial = 0;
  private ipSeen = false;

  constructor(
    readonly scenario: FakeScenario = { ...DEFAULT_SCENARIO },
    private readonly now: () => string = () => new Date().toISOString(),
  ) {
    this.acct = scenario.connected ? account(scenario.outdated, this.now()) : null;
  }

  private wait(): Promise<void> {
    return new Promise((r) => setTimeout(r, this.scenario.stepMs));
  }

  state(): Promise<PublishState> {
    return Promise.resolve(
      this.acct === null ? { status: 'none' } : { status: 'connected', account: this.acct },
    );
  }

  async verifyToken(token: string): Promise<VerifiedToken> {
    await this.wait();
    if (token.trim() === '') throw new SetupError('token_invalid', null, 'Cloudflare 401');
    if (this.scenario.deployError === 'token_forbidden')
      throw new SetupError('token_forbidden', null, 'Cloudflare 403 · 10000');
    return {
      accountName: 'my-cloudflare',
      workerName: 'qiu-creator-gzh-relay',
      workerExists: this.scenario.deployError === 'worker_exists',
    };
  }

  private pending: DeployInput | null = null;

  private async steps(onStep: (p: DeployProgress) => void, failAt: number | null): Promise<void> {
    for (const [i, step] of DEPLOY_STEPS.entries()) {
      onStep({ step, state: 'running' });
      await this.wait();
      if (failAt === i + 1)
        throw new SetupError('network', i + 1, `network error · 步驟 ${String(i + 1)}/4`);
      onStep({ step, state: 'done' });
    }
  }

  async deploy(
    token: string,
    input: DeployInput,
    onStep: (p: DeployProgress) => void,
  ): Promise<PublishAccount> {
    await this.verifyToken(token);
    if (input.appSecret === '' || input.appId === '')
      throw new SetupError('token_invalid', null, 'missing');
    if (this.scenario.deployError === 'worker_exists' && input.onExisting === undefined)
      throw new SetupError('worker_exists', null, 'Worker 已存在 · 沒有本 App 的版本標記');
    // The service keeps what it needs for a retry; the renderer has already dropped the secret.
    this.pending = { ...input, appSecret: '' };
    const failOnce = this.scenario.deployError === 'network';
    this.scenario.deployError = null;
    await this.steps(onStep, failOnce ? 3 : null);
    return this.made(input);
  }

  async retryDeploy(onStep: (p: DeployProgress) => void): Promise<PublishAccount> {
    const input = this.pending;
    if (input === null) throw new SetupError('token_invalid', null, 'nothing to retry');
    await this.steps(onStep, null);
    return this.made(input);
  }

  private made(input: DeployInput): PublishAccount {
    this.pending = null;
    const made = account(false, this.now());
    made.name = input.name.trim() === '' ? made.name : input.name.trim();
    if (input.onExisting === 'rename') {
      made.relay.workerName = 'qiu-creator-gzh-relay-2';
      made.relay.url = 'qiu-creator-gzh-relay-2.example.workers.dev';
    }
    this.acct = made;
    return made;
  }

  async redeploy(onStep: (p: DeployProgress) => void): Promise<PublishAccount> {
    if (this.acct === null) throw new SetupError('token_invalid', null, 'not connected');
    await this.steps(onStep, null);
    this.acct = {
      ...this.acct,
      relay: {
        ...this.acct.relay,
        version: this.acct.relay.requiredVersion,
        deployedAt: this.now(),
      },
    };
    return this.acct;
  }

  async test(): Promise<TestResult> {
    await this.wait();
    const at = this.now();
    const blocked = this.scenario.ipBlocked && !this.ipSeen;
    this.ipSeen = true;
    const result: TestResult = {
      at,
      relay: { ok: true },
      wechat: blocked ? { ok: false, code: '40164', ip: IP } : { ok: true },
    };
    if (this.acct !== null) this.acct = { ...this.acct, lastTest: result };
    return result;
  }

  async rotateCloudflareToken(token: string): Promise<void> {
    await this.verifyToken(token);
    if (this.acct !== null) this.acct = { ...this.acct, cloudflare: { ...this.acct.cloudflare } };
  }

  async rotateAppSecret(appSecret: string): Promise<void> {
    await this.wait();
    if (appSecret === '') throw new SetupError('token_invalid', null, 'empty');
  }

  async rotateRelayToken(): Promise<void> {
    await this.wait();
  }

  async disconnect(): Promise<void> {
    await this.wait();
    this.acct = null;
  }

  summaries(): Promise<ReadonlyMap<string, WorkDraftSummary>> {
    return Promise.resolve(new Map(this.sums));
  }

  records(workId: string): Promise<readonly SendRecord[]> {
    return Promise.resolve([...(this.history.get(workId) ?? [])]);
  }

  tasks(): Promise<readonly SendTask[]> {
    return Promise.resolve([...this.live.values()]);
  }

  onTask(listener: (task: SendTask) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(task: SendTask): void {
    this.live.set(task.id, task);
    for (const l of this.listeners) l(task);
  }

  async send(input: SendInput): Promise<SendTask> {
    this.serial += 1;
    const images: SendImage[] = input.pictures.map((p) => ({ ...p, status: 'waiting' }));
    const task: SendTask = {
      id: `send-${String(this.serial)}`,
      workId: input.workId,
      title: input.title,
      action: input.action,
      revision: input.revision,
      theme: input.theme,
      steps: { layout: 'running', images: 'waiting', cover: 'waiting', draft: 'waiting' },
      images,
      state: 'running',
      error: null,
      startedAt: this.now(),
      finishedAt: null,
    };
    this.emit(task);
    void this.run(task.id, input);
    return Promise.resolve(task);
  }

  private patch(id: string, change: Partial<SendTask>): SendTask | null {
    const t = this.live.get(id);
    if (t === undefined || t.state === 'cancelled') return null;
    const next = { ...t, ...change };
    this.emit(next);
    return next;
  }

  private async run(id: string, input: SendInput, from = 0): Promise<void> {
    const code = this.scenario.sendError;
    await this.wait();
    if (
      this.patch(id, {
        steps: { layout: 'done', images: 'running', cover: 'waiting', draft: 'waiting' },
      }) === null
    )
      return;
    const early =
      code !== null &&
      code !== 'partial_images' &&
      code !== 'draft_missing' &&
      code !== 'image_unsupported';
    if (early) {
      this.fail(id, code, 'images');
      return;
    }
    for (let i = from; i < input.pictures.length; i += 1) {
      const cur = this.live.get(id);
      if (cur === undefined || cur.state !== 'running') return;
      this.patch(id, {
        images: cur.images.map((im, k) => (k === i ? { ...im, status: 'uploading' } : im)),
      });
      await this.wait();
      const now = this.live.get(id);
      if (now === undefined || now.state !== 'running') return;
      const failing =
        (code === 'partial_images' || code === 'image_unsupported') &&
        i === input.pictures.length - 1 &&
        !this.retried.has(id);
      this.patch(id, {
        images: now.images.map((im, k) =>
          k === i
            ? failing
              ? {
                  ...im,
                  status: 'failed',
                  reason: code === 'image_unsupported' ? 'image_unsupported' : 'partial_images',
                }
              : {
                  ...im,
                  status: 'done',
                  ...(k === 0 ? { compressed: { from: 3_100_000, to: 900_000 } } : {}),
                }
            : im,
        ),
      });
      if (failing) {
        this.pause(id, code === 'image_unsupported' ? 'image_unsupported' : 'partial_images');
        return;
      }
    }
    await this.finish(id, input);
  }

  private readonly retried = new Set<string>();

  private pause(id: string, code: DraftErrorCode): void {
    const t = this.live.get(id);
    if (t === undefined) return;
    this.patch(id, {
      state: 'paused',
      steps: { ...t.steps, images: 'failed' },
      error: fakeError(code, this.now()),
    });
  }

  private fail(id: string, code: DraftErrorCode, at: 'images' | 'draft'): void {
    const t = this.live.get(id);
    if (t === undefined) return;
    this.record(id, false, code);
    this.patch(id, {
      state: code === 'draft_missing' ? 'draft_missing' : 'failed',
      steps: { ...t.steps, [at]: 'failed' },
      error: fakeError(code, this.now()),
      finishedAt: this.now(),
    });
  }

  private async finish(id: string, input: SendInput): Promise<void> {
    let t = this.patch(id, {
      steps: { layout: 'done', images: 'done', cover: 'running', draft: 'waiting' },
    });
    if (t === null) return;
    await this.wait();
    t = this.patch(id, {
      steps: { layout: 'done', images: 'done', cover: 'done', draft: 'running' },
    });
    if (t === null) return;
    await this.wait();
    if (this.scenario.sendError === 'draft_missing' && input.action === 'update') {
      this.fail(id, 'draft_missing', 'draft');
      return;
    }
    // The record first, as the service would: the end of the task is what readers react to.
    this.record(id, true, null);
    this.patch(id, {
      state: 'done',
      steps: { layout: 'done', images: 'done', cover: 'done', draft: 'done' },
      finishedAt: this.now(),
    });
  }

  private record(id: string, ok: boolean, code: DraftErrorCode | null): void {
    const t = this.live.get(id);
    if (t === undefined) return;
    const list = this.history.get(t.workId) ?? [];
    const reused = t.images.filter((i) => i.status === 'reused').length;
    list.unshift({
      id: t.id,
      at: this.now(),
      action: t.action,
      revision: t.revision,
      theme: t.theme,
      account: this.acct?.name ?? '',
      relayVersion: this.acct?.relay.version ?? '',
      images: t.images.length,
      reused,
      ok,
      code,
      durationSec: 18,
      mediaTail: ok ? 'Xk2Q' : null,
    });
    this.history.set(t.workId, list);
    const prev = this.sums.get(t.workId);
    this.sums.set(t.workId, {
      count: (prev?.count ?? 0) + (ok ? 1 : 0),
      last: { at: this.now(), ok, code },
      lastDraft: ok
        ? { at: this.now(), revision: t.revision, action: t.action, mediaTail: 'Xk2Q' }
        : (prev?.lastDraft ?? null),
      running: null,
      modified: false,
    });
    if (ok && this.acct !== null)
      this.acct = {
        ...this.acct,
        sends: { count: this.acct.sends.count + 1, last: { at: this.now(), ok } },
      };
  }

  async retryFailed(taskId: string): Promise<void> {
    const t = this.live.get(taskId);
    if (t === undefined) return;
    this.retried.add(taskId);
    const failedAt = t.images.findIndex((i) => i.status === 'failed');
    this.patch(taskId, { state: 'running', error: null, steps: { ...t.steps, images: 'running' } });
    await this.run(taskId, this.inputOf(t), Math.max(0, failedAt));
  }

  async skipFailed(taskId: string): Promise<void> {
    const t = this.live.get(taskId);
    if (t === undefined) return;
    this.patch(taskId, { state: 'running', error: null });
    await this.finish(taskId, this.inputOf(t));
  }

  cancel(taskId: string): Promise<void> {
    const t = this.live.get(taskId);
    if (t !== undefined) this.emit({ ...t, state: 'cancelled', finishedAt: this.now() });
    return Promise.resolve();
  }

  private inputOf(t: SendTask): SendInput {
    return {
      workId: t.workId,
      title: t.title,
      revision: t.revision,
      theme: t.theme,
      action: t.action,
      fields: {
        title: t.title,
        author: '',
        digest: '',
        coverAssetId: null,
        comments: true,
        fansOnlyComments: false,
        sourceUrl: '',
      },
      html: '',
      pictures: t.images.map((i) => ({ n: i.n, label: i.label, kind: i.kind })),
    };
  }
}
