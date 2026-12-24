import { randomUUID } from 'node:crypto';
import {
  IdSchema,
  type BrowserDraftJob,
  type BrowserDraftReport,
  type BrowserDraftStart,
} from '@qiu-creator/contracts';
import type { Principal, TokenService } from '../auth/token-service.js';
import { notFound, ServiceError } from '../errors.js';
import type { IdempotencyService } from '../idempotency/idempotency-service.js';
import type { VariantService } from '../variants/variant-service.js';
import type { WorkService } from '../works/work-service.js';

interface Entry {
  requester: string;
  job: BrowserDraftJob;
  expires: number;
}

const ONLINE_MS = 10_000;
const REPORT_MS = 15_000;
const HISTORY_LIMIT = 256;
const terminal = new Set(['saved', 'unverified', 'stopped', 'error']);

/**
 * A short-lived handoff to one visible desktop browser. No durable execution
 * queue: after a crash only the idempotency receipt survives, never a retry.
 * All transitions are synchronous, including the check-and-claim operation.
 */
export class BrowserDrafts {
  private readonly history: Entry[] = [];
  private active: Entry | undefined;
  private onlineUntil = 0;

  constructor(
    private readonly works: WorkService,
    private readonly variants: VariantService,
    private readonly tokens: TokenService,
    private readonly idempotency: IdempotencyService,
    private readonly now: () => number = Date.now,
  ) {}

  private checkVersion(request: BrowserDraftStart): void {
    this.works.requireActive(request.workId);
    const work = this.works.get(request.workId).current_revision_id;
    const variant = this.variants.currentRevision(request.workId, request.platform);
    if (work !== request.workRevision || variant !== request.variantRevision)
      throw new ServiceError(409, 'revision_conflict', 'draft source changed', {
        error: 'revision',
        current_revision: work !== request.workRevision ? work : variant,
      });
  }

  private refresh(): void {
    const entry = this.active;
    if (!entry) return;
    const { job } = entry;
    if (this.now() >= entry.expires || (job.phase === 'queued' && this.now() >= this.onlineUntil)) {
      entry.job =
        job.phase === 'queued'
          ? { ...job, phase: 'error', error: 'offline' }
          : { ...job, phase: 'unverified', error: 'save-unknown', cancelRequested: true };
      this.active = undefined;
    } else if (!job.cancelRequested && !this.tokens.activeById(entry.requester)) {
      this.stop(entry);
    }
  }

  private stop(entry: Entry): void {
    if (entry !== this.active) return;
    entry.job = { ...entry.job, cancelRequested: true };
    // A claimed job might have sent data already. Keep its slot until the
    // desktop acknowledges the stop or the report deadline expires.
    if (entry.job.phase === 'queued') {
      entry.job.phase = 'stopped';
      this.active = undefined;
    }
  }

  start(principal: Principal, request: BrowserDraftStart): BrowserDraftJob {
    this.refresh();
    const result = this.idempotency.run(
      principal,
      'POST /api/v1/publishing/browser-drafts',
      request.requestId,
      request,
      () => {
        if (this.active)
          throw new ServiceError(409, 'validation_error', 'browser busy', { error: 'busy' });
        this.checkVersion(request);
        return { statusCode: 202, body: randomUUID() };
      },
    );
    const id = IdSchema.parse(result.body);
    if (result.replayed) {
      return (
        this.history.find((e) => e.job.id === id)?.job ?? {
          ...request,
          id,
          phase: 'unverified',
          error: 'save-unknown',
          cancelRequested: true,
        }
      );
    }
    const now = this.now();
    const job: BrowserDraftJob = { ...request, id, phase: 'queued', cancelRequested: false };
    const entry = { requester: principal.id, job, expires: now + ONLINE_MS };
    if (now < this.onlineUntil) this.active = entry;
    else {
      job.phase = 'error';
      job.error = 'offline';
    }
    this.history.unshift(entry);
    if (this.history.length > HISTORY_LIMIT) this.history.pop();
    return job;
  }

  latest(principal: Principal, workId: string, platform: BrowserDraftStart['platform']) {
    this.refresh();
    const entry = this.history.find(
      ({ requester, job }) =>
        (principal.kind === 'owner' || requester === principal.id) &&
        job.workId === workId &&
        job.platform === platform,
    );
    return { online: this.now() < this.onlineUntil, job: entry?.job ?? null };
  }

  cancel(principal: Principal, id: string): BrowserDraftJob {
    this.refresh();
    const entry = this.history.find((e) => e.job.id === id);
    if (!entry || (principal.kind !== 'owner' && entry.requester !== principal.id))
      throw notFound('browser draft');
    this.stop(entry);
    return entry.job;
  }

  claim() {
    this.refresh();
    this.onlineUntil = this.now() + ONLINE_MS;
    const entry = this.active;
    if (entry?.job.phase !== 'queued') return { job: null };
    try {
      this.checkVersion(entry.job);
    } catch (e) {
      entry.job = { ...entry.job, phase: 'error', error: 'revision' };
      this.active = undefined;
      if (!(e instanceof ServiceError)) throw e;
      return { job: null };
    }
    entry.job = { ...entry.job, phase: 'connecting' };
    entry.expires = this.now() + REPORT_MS;
    return { job: entry.job };
  }

  report(id: string, report: BrowserDraftReport): BrowserDraftJob {
    this.refresh();
    const entry = this.history.find((e) => e.job.id === id);
    if (!entry) throw notFound('browser draft');
    if (entry !== this.active) return entry.job;
    if (entry.job.phase === 'queued')
      throw new ServiceError(409, 'validation_error', 'job not claimed');
    this.onlineUntil = this.now() + ONLINE_MS;
    entry.job = { ...entry.job, ...report };
    if (report.error === undefined) delete entry.job.error;
    if (terminal.has(report.phase)) this.active = undefined;
    else if (!entry.job.cancelRequested) entry.expires = this.now() + REPORT_MS;
    return entry.job;
  }
}
