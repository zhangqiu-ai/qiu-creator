import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import {
  ExtractFieldResultSchema,
  ExtractPublishDataResultSchema,
  WorkTextFieldResultSchema,
  platformFields,
  type AiJobRecord,
  type AiModelChoice,
  type AiProviderStatus,
  type ExtractFieldResult,
  type ExtractEstimateResponse,
  type ExtractInstruction,
  type ExtractPublishDataRequest,
  type MemoryUnmet,
  type Platform,
  type PublishField,
  type UndoVariantChange,
  type WorkTextField,
  type WorkTextFieldResult,
  type WritingMemoryMode,
} from '@qiu-creator/contracts';
import { interfaceLanguage } from '../ai-library.js';
import {
  blockOf,
  JobWatch,
  messageOf,
  pickService,
  serviceAgreed,
  type AiBlock,
  type AiProviders,
} from '../ai-session.js';
import { t } from '../i18n.js';
import { ownTextOf } from '../work-text.js';
import { aiWriteOf, undoStands } from './publish-model.js';

/**
 * 「AI 從正文提取」 (QC-138, PT-20261129-003) for one work: one platform at a
 * time. The service writes each field as its own `ai` revision as it goes
 * (the platform's session picks them up from `work.variant_changed`); this
 * keeps the run's progress for the cards, 停止, and what 撤銷／重做 need.
 */

/** One platform's fields in a fill (QC-268). */
export interface FillTarget {
  platform: Platform;
  fields: PublishField[];
}

/** One request to the service, in the App's words; `fillRequest` writes it out (QC-268). */
export interface FillAsk {
  targets: readonly FillTarget[];
  /** Also the work's own title or description, on the revision the person saw. */
  own?: { base: string; fields: readonly WorkTextField[] };
  instruction?: ExtractInstruction;
  explicit?: boolean;
  another?: boolean;
  targetChars?: number;
  /** 縮到 N 字再用: this text is shortened, not the field's. */
  sourceText?: string;
  titleOnly?: boolean;
  /** The person agreed to this upload just now. */
  analyzeVideo?: boolean;
  useImages?: boolean;
  memoryMode?: WritingMemoryMode;
}

/** The service and the model a fill goes to; `agreed`: its notice was confirmed. */
export interface FillService {
  provider: AiProviderStatus;
  model: string;
  agreed: boolean;
}

export function fillRequest(ask: FillAsk, service: FillService): ExtractPublishDataRequest {
  const [first] = ask.targets;
  const one = ask.targets.length === 1 && ask.own === undefined ? first : undefined;
  return {
    platform: first?.platform ?? 'xiaohongshu',
    ...(one === undefined
      ? { targets: ask.targets.map((x) => ({ platform: x.platform, fields: [...x.fields] })) }
      : { fields: [...one.fields] }),
    ...(ask.own === undefined
      ? {}
      : { work_fields: [...ask.own.fields], base_revision: ask.own.base }),
    provider: service.provider.provider,
    ...(service.model === '' ? {} : { model: service.model }),
    ...(ask.instruction === undefined ? {} : { instruction: ask.instruction }),
    ...(ask.explicit === true ? { explicit: true } : {}),
    ...(ask.another === true ? { another: true } : {}),
    ...(ask.targetChars === undefined ? {} : { target_chars: ask.targetChars }),
    ...(ask.sourceText === undefined ? {} : { source_text: ask.sourceText }),
    ...(ask.titleOnly === true ? { title_only: true } : {}),
    ...(ask.analyzeVideo === true ? { analyze_video: { upload_confirmed: true as const } } : {}),
    ...(ask.useImages === false ? { use_images: false } : {}),
    ...(ask.memoryMode === undefined ? {} : { memory_mode: ask.memoryMode }),
    interface_language: interfaceLanguage(),
  };
}

/** A fill's field with its platform (older services leave it out of one-platform runs). */
export type RunField = ExtractFieldResult & {
  platform: Platform;
  /** The job that wrote it or offers its text: a run can be several. */
  job_id?: string;
};

export interface ExtractFailure {
  code: string | null;
  message: string;
  detail?: string | null;
  /** The video could not be analysed, so nothing was written from it (QC-268). */
  analysis?: boolean;
}

export interface ExtractState {
  /** Which AI is ready (null until read, or when none is: see `block`). */
  provider: AiProviderStatus | null;
  block: AiBlock | null;
  /** v2 (QC-268): who a fill goes to, with its model; null until read, or without any key. */
  service: FillService | null;
  phase: 'idle' | 'running' | 'done' | 'failed' | 'cancelled';
  platform: Platform | null;
  jobId: string | null;
  /** Each field of the run as it goes (pending → running → written／skipped／unchanged／failed). */
  fields: RunField[];
  /** The work's own title and description, when the run writes them (QC-268). */
  own: OwnResults;
  /** The work revision an AI last wrote each of them as, kept through later runs (撤銷). */
  ownWrites: Partial<Record<WorkTextField, string>>;
  /** Texts over the limit that earlier runs came back with, still to be taken or not (用這句). */
  offers: RunField[];
  ownOffers: OwnResults;
  /** Waiting for the video to be analysed first. */
  analysing: boolean;
  /** The platform's revision before the run's first write (全部撤銷). */
  beforeRevision: number | null;
  /** The work has no picture: the cover card offers AI 生成. */
  noImage: boolean;
  failure: ExtractFailure | null;
  /** Fields undone per platform, with the AI revision 重做 brings back. */
  undone: Partial<Record<Platform, Partial<Record<PublishField, number>>>>;
  memoryUnmet: readonly MemoryUnmet[];
  memoryMode?: WritingMemoryMode;
}

export type OwnResults = Partial<Record<WorkTextField, WorkTextFieldResult>>;
const OWN_FIELDS: readonly WorkTextField[] = ['title', 'description'];
/** The results `keep` says yes to. */
const ownWhere = (own: OwnResults, keep: (r: WorkTextFieldResult) => boolean): OwnResults =>
  Object.fromEntries(Object.entries(own).filter(([, r]) => keep(r)));

const PUBLISH_FIELDS: readonly PublishField[] = ['title', 'summary', 'tags', 'cover'];

/** `undone` of one platform without `fields`. */
function withoutFields(
  undone: Partial<Record<PublishField, number>> | undefined,
  fields: readonly PublishField[],
): Partial<Record<PublishField, number>> {
  const out: Partial<Record<PublishField, number>> = {};
  for (const f of PUBLISH_FIELDS) {
    const at = undone?.[f];
    if (at !== undefined && !fields.includes(f)) out[f] = at;
  }
  return out;
}

const pendingField = (platform: Platform, field: PublishField): RunField => ({
  platform,
  field,
  status: 'pending',
  reason: null,
  revision: null,
  error_code: null,
});

const pendingOwn = (fields: readonly WorkTextField[]): OwnResults =>
  Object.fromEntries(
    fields.map((field) => [
      field,
      { field, status: 'pending', reason: null, error_code: null, revision_id: null },
    ]),
  );

/** It came back with a text that is too long, which the person may still take (用這句). */
const isOffer = (f: { status: string; error_code: string | null; candidate?: string }): boolean =>
  f.status === 'failed' && f.error_code === 'over_limit' && f.candidate !== undefined;

/** Left to do: it failed, the run ended before it, or the text changed meanwhile. */
export function isUnfinished(f: { status: string; error_code: string | null }): boolean {
  return (
    f.status === 'pending' ||
    f.status === 'running' ||
    f.status === 'failed' ||
    f.error_code === 'source_changed'
  );
}

/** The progress record's reason, as the result schema knows it. */
function reasonOf(value: string | null): ExtractFieldResult['reason'] {
  const parsed = ExtractFieldResultSchema.shape.reason.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const INITIAL: ExtractState = {
  provider: null,
  block: null,
  service: null,
  phase: 'idle',
  platform: null,
  jobId: null,
  fields: [],
  own: {},
  ownWrites: {},
  offers: [],
  ownOffers: {},
  analysing: false,
  beforeRevision: null,
  noImage: false,
  failure: null,
  undone: {},
  memoryUnmet: [],
};

/**
 * `kept`: nothing went back, every field was changed after the AI wrote it
 * (QC-161 G1: an undo never takes later changes away).
 */
export type RevertResult = 'done' | 'kept' | 'conflict' | 'failed';

/** What the person pressed (QC-161 M4): 智能完善 fills; the others work on one field. */
export interface ExtractAsk {
  instruction?: ExtractInstruction;
  /** AI on this one field: it is written even when the person or an agent set it. */
  explicit?: boolean;
  /** `shorten`: at most this many characters (the platform's limit when absent). */
  targetChars?: number;
  memoryMode?: WritingMemoryMode;
}

export class ExtractSession {
  private state: ExtractState = INITIAL;
  private readonly listeners = new Set<() => void>();
  private watch: JobWatch | null = null;
  private disposed = false;
  /** The requests of the run on screen, the one under way, and the jobs they made (QC-268). */
  private asks: readonly FillAsk[] = [];
  private at = 0;
  private jobs: { id: string; platforms: Platform[] }[] = [];
  private service: FillService | null = null;

  constructor(
    private readonly client: CreatorHubClient,
    private readonly workId: string,
    private readonly providers: AiProviders,
    private readonly pollMs = 3000,
  ) {}

  get snapshot(): ExtractState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<ExtractState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  /** Is an AI ready (the button is off and a notice says why otherwise)? */
  async load(): Promise<void> {
    try {
      const picked = await this.providers.pick(null);
      this.set({ provider: picked.provider, block: picked.block });
    } catch {
      // Offline: extracting reports it.
    }
  }

  /**
   * v2 (QC-268): who a fill would go to with this model, also before its notice was agreed to.
   * `fresh` asks the service again (back from the settings, or after an agreement elsewhere).
   */
  async loadService(model: AiModelChoice | null, fresh = false): Promise<FillService | null> {
    if (fresh) this.providers.invalidate();
    try {
      const found = pickService(await this.providers.list(), model?.provider ?? null);
      const service =
        found === null
          ? null
          : {
              provider: found,
              model:
                model?.provider === found.provider && model.model !== ''
                  ? model.model
                  : found.text_model,
              agreed: found.ready,
            };
      this.set({ service, provider: found, block: found === null ? 'key' : null });
      return service;
    } catch {
      // Offline: the host says so.
      return this.state.service;
    }
  }

  /** 同意: the notice of this service, as shown; nothing is sent to it before. */
  async agree(provider: AiProviderStatus): Promise<boolean> {
    const { version, credential_id: credential } = provider.notice;
    const now = await this.client.ai.consent(provider.provider, version, credential);
    this.providers.invalidate();
    const { service } = this.state;
    if (service?.provider.provider === now.provider)
      this.set({ service: { ...service, provider: now, agreed: now.ready }, provider: now });
    serviceAgreed();
    return now.ready;
  }

  /** The most these requests can cost and what they write from; null when the service cannot say. */
  async estimate(ask: FillAsk, service: FillService): Promise<ExtractEstimateResponse | null> {
    try {
      return await this.client.ai.estimateExtract(this.workId, fillRequest(ask, service));
    } catch {
      return null;
    }
  }

  /** Extract `fields` (all of the platform's when absent) with the remembered model. */
  async start(
    platform: Platform,
    model: AiModelChoice | null,
    fields?: PublishField[],
    ask: ExtractAsk = {},
  ): Promise<void> {
    if (this.isRunning()) return;
    const { targetChars, ...rest } = ask;
    const asks: FillAsk[] = [
      {
        targets: [{ platform, fields: fields ?? platformFields(platform) }],
        ...rest,
        ...(targetChars === undefined ? {} : { targetChars }),
      },
    ];
    this.begin(asks);
    let picked: Awaited<ReturnType<AiProviders['pick']>>;
    try {
      picked = await this.providers.pick(model?.provider ?? null);
    } catch (err) {
      this.set({ phase: 'failed', failure: { code: null, message: messageOf(err) } });
      return;
    }
    if (picked.provider === null) {
      this.set({ phase: 'idle', block: picked.block, provider: null });
      return;
    }
    const { provider } = picked;
    this.service = {
      provider,
      model: model?.provider === provider.provider ? model.model : '',
      agreed: true,
    };
    await this.submit();
  }

  /**
   * v2 (QC-268): these requests one after another, as one run: one progress, one 全部撤銷. A
   * field the person changed needs a request of its own, so there can be several.
   */
  async fill(asks: readonly FillAsk[], service: FillService): Promise<void> {
    if (asks.length === 0 || this.isRunning()) return;
    this.begin(asks);
    this.service = service;
    await this.submit();
  }

  /**
   * 繼續填／照新的正文填: what the run left, in the same run. `base` is the work's revision now.
   * An upload is never repeated here: each one is agreed to on its own.
   */
  async resume(service: FillService, base: string | null): Promise<void> {
    if (this.isRunning()) return;
    const { fields, own } = this.state;
    const left = (p: Platform, f: PublishField) =>
      fields.some((x) => x.platform === p && x.field === f && isUnfinished(x));
    const asks = this.asks.flatMap((ask): FillAsk[] => {
      const { own: wanted, ...rest } = ask;
      delete rest.analyzeVideo;
      const targets = ask.targets.flatMap((x) => {
        const open = x.fields.filter((f) => left(x.platform, f));
        return open.length === 0 ? [] : [{ platform: x.platform, fields: open }];
      });
      const open = (wanted?.fields ?? []).filter((f) => {
        const r = own[f];
        return r !== undefined && isUnfinished(r);
      });
      const text = open.length > 0 && base !== null;
      if (targets.length === 0 && !text) return [];
      return [{ ...rest, targets, ...(text ? { own: { base, fields: open } } : {}) }];
    });
    if (asks.length === 0) return;
    this.stopWatch();
    this.asks = asks;
    this.at = 0;
    this.service = service;
    this.set({
      phase: 'running',
      jobId: null,
      analysing: false,
      failure: null,
      fields: fields.map((f) =>
        left(f.platform, f.field) ? pendingField(f.platform, f.field) : f,
      ),
      own: { ...own, ...pendingOwn(OWN_FIELDS.filter((f) => own[f] && isUnfinished(own[f]))) },
    });
    await this.submit();
  }

  /** A run still going from before this window was open (QC-268). */
  async pickUp(): Promise<void> {
    let job: AiJobRecord | undefined;
    try {
      const { items } = await this.client.ai.jobs({ work_id: this.workId, limit: 20 });
      job = items.find(
        (x) => x.task?.type === 'platform_extract' && ['queued', 'running'].includes(x.status),
      );
    } catch {
      return;
    }
    if (job?.task?.type !== 'platform_extract' || this.isRunning() || this.disposed) return;
    const { task } = job;
    this.begin([
      {
        targets:
          task.targets ??
          (task.platforms ?? [task.platform]).map((platform) => ({
            platform,
            fields: task.fields.filter((f) => platformFields(platform).includes(f)),
          })),
        ...(task.work_fields !== undefined && task.base_revision !== undefined
          ? { own: { base: task.base_revision, fields: task.work_fields } }
          : {}),
        ...(task.title_only === true ? { titleOnly: true } : {}),
      },
    ]);
    this.accept(job);
  }

  private begin(asks: readonly FillAsk[]): void {
    this.stopWatch();
    this.asks = asks;
    this.at = 0;
    this.jobs = [];
    const targets = asks.flatMap((a) => a.targets);
    // A new run starts afresh for what it writes.
    const undone = { ...this.state.undone };
    for (const x of targets) undone[x.platform] = withoutFields(undone[x.platform], x.fields);
    const again = (f: RunField) =>
      targets.some((x) => x.platform === f.platform && x.fields.includes(f.field));
    const texts = asks.flatMap((a) => a.own?.fields ?? []);
    const { own, ownOffers, fields, offers } = this.state;
    this.set({
      phase: 'running',
      platform: targets[0]?.platform ?? null,
      jobId: null,
      fields: targets.flatMap((x) => x.fields.map((f) => pendingField(x.platform, f))),
      own: pendingOwn(texts),
      offers: [...offers, ...fields.filter(isOffer)].filter((f) => !again(f)),
      memoryUnmet: [],
      ...(asks[0]?.memoryMode === undefined ? {} : { memoryMode: asks[0].memoryMode }),
      ownOffers: ownWhere(
        { ...ownOffers, ...ownWhere(own, isOffer) },
        (r) => !texts.includes(r.field),
      ),
      analysing: false,
      beforeRevision: null,
      noImage: false,
      failure: null,
      undone,
    });
  }

  /** Send the request the run is at. */
  private async submit(): Promise<void> {
    const ask = this.asks[this.at];
    if (ask === undefined || this.service === null) return;
    const { service } = this;
    try {
      const { job } = await this.client.ai.extract(this.workId, fillRequest(ask, service));
      if (!this.isRunning()) {
        // 停止 was pressed while the request was out.
        void this.client.ai.stop(job.id).catch(() => undefined);
        return;
      }
      this.set({ provider: service.provider, block: null });
      this.accept(job);
    } catch (err) {
      const block = blockOf(err);
      if (block !== null) {
        this.providers.invalidate();
        this.set({ phase: 'idle', block, provider: null });
        return;
      }
      this.set({
        phase: 'failed',
        failure: {
          code: err instanceof ApiError ? (err.code ?? null) : null,
          message: messageOf(err),
        },
      });
    }
  }

  private accept(job: AiJobRecord): void {
    const platforms = this.asks[this.at]?.targets.map((x) => x.platform) ?? [];
    this.jobs.push({ id: job.id, platforms });
    this.set({ jobId: job.id });
    this.onJob(job);
    if (this.isRunning() && this.state.jobId === job.id) this.follow(job.id);
  }

  /** What a job says of its fields, over what the run knew of them. */
  private merge(news: readonly RunField[]): RunField[] {
    const same = (a: RunField, b: RunField) => a.platform === b.platform && a.field === b.field;
    return [
      ...this.state.fields.map((f) => news.find((x) => same(x, f)) ?? f),
      ...news.filter((x) => !this.state.fields.some((f) => same(x, f))),
    ];
  }

  /** A method, so checks after an await are not narrowed away. */
  private isRunning(): boolean {
    return this.state.phase === 'running';
  }

  private follow(jobId: string): void {
    this.stopWatch();
    this.watch = JobWatch.begin(
      this.client,
      jobId,
      (job) => {
        this.onJob(job);
      },
      this.pollMs,
    );
  }

  private stopWatch(): void {
    this.watch?.stop();
    this.watch = null;
  }

  /** SSE `ai_job.*` (progress too). */
  jobChanged(jobId: string): Promise<void> {
    return this.watch?.id === jobId ? this.watch.check() : Promise.resolve();
  }

  private onJob(job: AiJobRecord): void {
    if (this.state.jobId !== job.id) return;
    const one = this.asks[this.at]?.targets[0]?.platform ?? this.state.platform ?? 'xiaohongshu';
    const { progress } = job;
    if (progress?.fields !== undefined) {
      this.set({
        fields: this.merge(
          progress.fields.map((f) => ({
            platform: f.platform ?? one,
            field: f.field,
            status: f.status,
            reason: reasonOf(f.reason),
            revision: f.revision,
            error_code: f.error_code,
            job_id: job.id,
          })),
        ),
      });
    }
    for (const text of progress?.work_fields ?? []) {
      const parsed = WorkTextFieldResultSchema.safeParse(text);
      if (parsed.success) this.setOwn(parsed.data);
    }
    this.set({
      analysing:
        progress?.analysis_job_id !== undefined &&
        this.state.fields.every((f) => f.status !== 'running' && f.status !== 'written'),
    });
    switch (job.status) {
      case 'queued':
      case 'running':
        return;
      case 'cancelled':
        this.stopWatch();
        this.set({ phase: 'cancelled', analysing: false });
        return;
      case 'failed':
        this.stopWatch();
        this.set({
          phase: 'failed',
          analysing: false,
          failure: {
            code: job.error_code,
            message: t('ai.generateFailed'),
            detail: job.error_detail ?? null,
            // Going on without an upload agreed to anew would only fail the same way.
            analysis: this.state.analysing || job.error_code === 'source_unavailable',
          },
        });
        return;
      case 'succeeded':
        break;
    }
    this.stopWatch();
    const parsed = ExtractPublishDataResultSchema.safeParse(job.result?.json);
    if (!parsed.success) {
      this.set({
        phase: 'failed',
        analysing: false,
        failure: { code: 'invalid_output', message: t('ai.failInvalidOutput') },
      });
      return;
    }
    const r = parsed.data;
    for (const f of r.work_fields ?? []) this.setOwn(f);
    this.set({
      fields: this.merge(
        r.fields.map((f) => ({ ...f, platform: f.platform ?? r.platform, job_id: job.id })),
      ),
      beforeRevision: this.state.beforeRevision ?? r.before_revision,
      noImage:
        this.state.noImage ||
        (r.cover_choice === null && r.fields.some((f) => f.reason === 'no_image')),
      analysing: false,
      ...(r.memory_unmet?.length
        ? { memoryUnmet: [...this.state.memoryUnmet, ...r.memory_unmet] }
        : {}),
      ...(this.asks[this.at]?.memoryMode === undefined
        ? {}
        : { memoryMode: this.asks[this.at]?.memoryMode }),
    });
    this.at += 1;
    if (this.at < this.asks.length) void this.submit();
    else this.set({ phase: 'done' });
  }

  private setOwn(r: WorkTextFieldResult): void {
    const { own, ownWrites } = this.state;
    this.set({
      own: { ...own, [r.field]: r },
      ...(r.status === 'written' && r.revision_id !== null
        ? { ownWrites: { ...ownWrites, [r.field]: r.revision_id } }
        : {}),
    });
  }

  /** 停止: what was written stays. */
  async stop(): Promise<void> {
    const id = this.state.jobId;
    this.stopWatch();
    if (id !== null) {
      try {
        const job = await this.client.ai.stop(id);
        this.onJob(job);
      } catch {
        // Already over: the next read says so.
      }
    }
    if (this.state.phase === 'running') this.set({ phase: 'cancelled', analysing: false });
  }

  /** Take the run's notice away (nothing changes on the platform). */
  dismiss(): void {
    if (this.state.phase === 'running') return;
    this.set({
      phase: 'idle',
      fields: [],
      own: {},
      offers: [],
      ownOffers: {},
      beforeRevision: null,
      failure: null,
      noImage: false,
      memoryUnmet: [],
    });
  }

  /**
   * 全部撤銷 (QC-161 G1): every field the run wrote goes back, as one new
   * revision, except those changed since (kept as they are).
   */
  async undoAll(platform: Platform, base: number): Promise<RevertResult> {
    const jobId = this.state.jobId;
    if (jobId === null || this.state.platform !== platform) return 'failed';
    const { result: r, reverted } = await this.undo({
      platform,
      base_revision: base,
      ai_job_id: jobId,
    });
    if (r === 'done' || r === 'kept') {
      // Only fields that went back can be redone: one changed since stays the person's.
      const written = this.state.fields.filter(
        (f) => f.platform === platform && f.status === 'written' && reverted.includes(f.field),
      );
      const mine: Partial<Record<PublishField, number>> = {};
      for (const f of written) if (f.revision !== null) mine[f.field] = f.revision;
      this.set({
        undone: { ...this.state.undone, [platform]: { ...this.state.undone[platform], ...mine } },
        phase: 'idle',
        fields: [],
        beforeRevision: null,
      });
    }
    return r;
  }

  /**
   * v2 (QC-268) 全部撤銷 across the run's platforms, and the work's own fields: what changed
   * since stays. `baseOf` is each platform's revision now.
   */
  async undoRun(baseOf: (platform: Platform) => number): Promise<RevertResult> {
    const bases = new Map<Platform, number>();
    const back: { platform: Platform; field: PublishField }[] = [];
    const outcomes: RevertResult[] = [];
    for (const job of [...this.jobs].reverse()) {
      const platforms = job.platforms.filter((p) =>
        this.state.fields.some((f) => f.platform === p && f.status === 'written'),
      );
      if (platforms.length === 0) continue;
      try {
        const { items } = await this.client.variants.undo(this.workId, {
          changes: platforms.map((platform) => ({
            platform,
            base_revision: bases.get(platform) ?? baseOf(platform),
            ai_job_id: job.id,
          })),
        });
        for (const item of items) {
          if (item.variant !== null) bases.set(item.platform, item.variant.revision);
          if (item.error !== null) outcomes.push('conflict');
          else if (item.fields.length > 0)
            outcomes.push(item.fields.every((f) => f.result === 'kept_changed') ? 'kept' : 'done');
          for (const f of item.fields)
            if (f.result === 'reverted') back.push({ platform: item.platform, field: f.field });
        }
      } catch (err) {
        outcomes.push(err instanceof ApiError && err.status === 409 ? 'conflict' : 'failed');
      }
    }
    for (const f of OWN_FIELDS)
      if (this.state.own[f]?.status === 'written') outcomes.push(await this.undoOwn(f));
    const undone = { ...this.state.undone };
    for (const { platform, field } of back) {
      const revision = this.state.fields.find(
        (f) => f.platform === platform && f.field === field,
      )?.revision;
      if (revision != null) undone[platform] = { ...undone[platform], [field]: revision };
    }
    this.set({ undone });
    const bad = outcomes.find((o) => o === 'failed' || o === 'conflict');
    if (bad !== undefined) return bad;
    this.dismiss();
    return outcomes.length > 0 && outcomes.every((o) => o === 'kept') ? 'kept' : 'done';
  }

  /**
   * The work's own title or description back to what it was right before the AI wrote it. Only
   * that text: whatever else changed since stays, and so does the text when it was changed too.
   */
  async undoOwn(field: WorkTextField): Promise<RevertResult> {
    const { own, ownWrites } = this.state;
    const wrote = ownWrites[field];
    if (wrote === undefined) return 'failed';
    const { works } = this.client;
    const over = (r: RevertResult): RevertResult => {
      this.set({
        ownWrites: { ...ownWrites, [field]: undefined },
        ...(r === 'done' ? { own: ownWhere(own, (x) => x.field !== field) } : {}),
      });
      return r;
    };
    try {
      const [after, now] = await Promise.all([
        works.revision(this.workId, wrote),
        works.get(this.workId),
      ]);
      if (ownTextOf(after, field) !== ownTextOf(now, field)) return over('kept');
      if (after.parent_revision_id === null) return 'failed';
      const before = await works.revision(this.workId, after.parent_revision_id);
      await works.patch(this.workId, {
        base_revision: now.current_revision_id,
        [field]: ownTextOf(before, field),
      });
      return over('done');
    } catch (err) {
      return err instanceof ApiError && err.status === 409 ? 'conflict' : 'failed';
    }
  }

  /** The person typed in one of the work's own fields: it is theirs again. */
  forgetOwn(field: WorkTextField): void {
    this.settleOwn(field);
    const { ownWrites } = this.state;
    if (ownWrites[field] !== undefined)
      this.set({ ownWrites: { ...ownWrites, [field]: undefined } });
  }

  /** What failed is settled: the person took the AI's text (用這句), or wrote the field themselves. */
  settle(platform: Platform, field: PublishField): void {
    const other = (f: RunField) =>
      f.platform !== platform || f.field !== field || f.status !== 'failed';
    const { fields, offers } = this.state;
    if (!fields.every(other) || !offers.every(other))
      this.set({ fields: fields.filter(other), offers: offers.filter(other) });
  }

  settleOwn(field: WorkTextField): void {
    const { own, ownOffers } = this.state;
    if (own[field]?.status === 'failed') this.set({ own: ownWhere(own, (r) => r.field !== field) });
    if (ownOffers[field] !== undefined)
      this.set({ ownOffers: ownWhere(ownOffers, (r) => r.field !== field) });
  }

  /**
   * 撤銷 one field an AI wrote: back to before that write (found in the
   * history when this run is not the one on screen), unless it changed since.
   */
  async undoField(platform: Platform, field: PublishField, base: number): Promise<RevertResult> {
    const fromRun = this.state.fields.find(
      (f) => f.platform === platform && f.field === field && f.status === 'written',
    )?.revision;
    let aiRevision: number | null;
    try {
      // The history first: the conversation or 用這句 may have written it after the run did.
      const history = await this.client.variants.revisions(this.workId, platform);
      aiRevision = aiWriteOf(history.items, field) ?? fromRun ?? null;
    } catch {
      return 'failed';
    }
    if (aiRevision === null) return 'failed';
    const { result: r } = await this.undo({
      platform,
      base_revision: base,
      write_revision: aiRevision,
      fields: [field],
    });
    if (r === 'done') {
      this.set({
        undone: {
          ...this.state.undone,
          [platform]: { ...this.state.undone[platform], [field]: aiRevision },
        },
      });
    }
    return r;
  }

  /** 重做: the field back to what the AI wrote. */
  async redoField(platform: Platform, field: PublishField, base: number): Promise<RevertResult> {
    const aiRevision = this.state.undone[platform]?.[field];
    if (aiRevision === undefined) return 'failed';
    if (!(await this.checkUndone(platform))) return 'failed';
    if (this.state.undone[platform]?.[field] === undefined) return 'kept';
    const r = await this.revert(platform, base, aiRevision, field);
    if (r === 'done') this.forget(platform, field);
    return r;
  }

  /**
   * A field written again after 撤銷 (the conversation, an agent, another window) is no longer
   * undone: 重做 would replace the new text. False when the history could not be read.
   */
  async checkUndone(platform: Platform): Promise<boolean> {
    if (Object.keys(this.state.undone[platform] ?? {}).length === 0) return true;
    try {
      const { items } = await this.client.variants.revisions(this.workId, platform);
      const mine = this.state.undone[platform] ?? {};
      for (const field of PUBLISH_FIELDS) {
        const at = mine[field];
        if (at === undefined || undoStands(items, field, at)) continue;
        this.forget(platform, field);
        // The run's own write was taken back: what is there now is not its to count or undo.
        this.set({
          fields: this.state.fields.filter(
            (f) =>
              f.platform !== platform ||
              f.field !== field ||
              f.status !== 'written' ||
              f.revision === null ||
              f.revision > at,
          ),
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  /** The person changed the field after 撤銷: 重做 no longer applies. */
  forget(platform: Platform, field: PublishField): void {
    const mine = this.state.undone[platform];
    if (mine?.[field] === undefined) return;
    this.set({ undone: { ...this.state.undone, [platform]: withoutFields(mine, [field]) } });
  }

  /** `reverted`: the fields that went back (not those changed since, nor already the same). */
  private async undo(
    change: UndoVariantChange,
  ): Promise<{ result: RevertResult; reverted: PublishField[] }> {
    try {
      const r = await this.client.variants.undo(this.workId, { changes: [change] });
      const item = r.items[0];
      if (item === undefined) return { result: 'failed', reverted: [] };
      if (item.error === 'revision_conflict') return { result: 'conflict', reverted: [] };
      const reverted = item.fields.filter((f) => f.result === 'reverted').map((f) => f.field);
      const kept = item.fields.length > 0 && item.fields.every((f) => f.result === 'kept_changed');
      return { result: kept ? 'kept' : 'done', reverted };
    } catch (err) {
      return {
        result: err instanceof ApiError && err.status === 409 ? 'conflict' : 'failed',
        reverted: [],
      };
    }
  }

  private async revert(
    platform: Platform,
    base: number,
    to: number,
    field?: PublishField,
  ): Promise<RevertResult> {
    try {
      await this.client.variants.revert(this.workId, platform, {
        base_revision: base,
        to_revision: to,
        ...(field === undefined ? {} : { fields: [field] }),
      });
      return 'done';
    } catch (err) {
      return err instanceof ApiError && err.status === 409 ? 'conflict' : 'failed';
    }
  }

  dispose(): void {
    this.stopWatch();
    this.disposed = true;
    this.listeners.clear();
  }
}
