import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  AiPreferencesSchema,
  AiTaskKindSchema,
  PatchAiPreferencesRequestSchema,
  type AiOutputLanguage,
  type AiModelKind,
  type AiModelsResponse,
  type AiPreferences,
  type AiTaskKind,
  type PatchAiPreferencesRequest,
  AI_DEFAULT_MODELS,
  AI_MODELS_CACHE_SECONDS,
  classifyModelKind,
  type AiProviderModelsResponse,
  type AiProviderTestResponse,
  AI_TEST_TIMEOUT_MS,
  AiDefaultsSchema,
  AiLastTestSchema,
  PutAiDefaultsRequestSchema,
  type AiDefaults,
  type AiLastTest,
  type PutAiDefaultsRequest,
  aiNoticeVersion,
  AI_PRICE_TABLE,
  AI_PRICES_AS_OF,
  AI_PROVIDER_NAMES,
  AiCostEstimateSchema,
  AiJobRecordSchema,
  AiProviderSchema,
  AiSettingsSchema,
  AiTextInputSchema,
  AiUsageSchema,
  aiConsentNotice,
  aiNoticeTemplate,
  costUsd,
  CreateAiJobRequestSchema,
  estimateTokens,
  IdSchema,
  ListAiJobsQuerySchema,
  SetAiKeyRequestSchema,
  type AiBudgetStatus,
  type AiCostEstimate,
  type AiFailureCode,
  type AiJobRecord,
  type AiModelPrice,
  type AiProvider,
  type AiProviderStatus,
  type AiSettings,
  type AiTask,
  AiTaskSchema,
  type AiTextInput,
  type AiUsageResponse,
  type ChangeAction,
  type CreateAiJobRequest,
  type ListAiJobsQuery,
  type ListAiJobsResponse,
  type PatchAiProviderRequest,
  type PatchAiSettingsRequest,
} from '@qiu-creator/contracts';
import { sha256Hex } from '@qiu-creator/domain';
import type { Db } from '../db/database.js';
import { notFound, ServiceError } from '../errors.js';
import type { ChangeFeed } from '../events/change-feed.js';
import { canonicalJson } from '../idempotency/idempotency-service.js';
import {
  isAbort,
  outputLimit,
  ProviderError,
  providerError,
  contextChanged,
  retryLimit,
  TOOL_CUT_OFF,
  type AIProvider,
  type AiChatEvents,
  type AiChatRequest,
  type AiChatResult,
  type AiRawTurn,
  type AiToolCall,
  type AiTextRequest,
  type AiTextResult,
  type AiWebSearchResult,
} from './provider.js';
import type { SecretStore } from './secret-store.js';
import { Meter, mostOf, type Ceiling } from './spending.js';

export interface AiRunnerOptions {
  /** Jobs running at once (default 2). AI calls are slow and I/O bound. */
  concurrency?: number;
  /** Base for exponential retry backoff (default 5 s). */
  retryBaseMs?: number;
  /** Idle poll interval (default 1 s); submit/retry also wake the runner. */
  pollMs?: number;
  /** Local-month clock for usage accounting (tests). */
  now?: () => Date;
}

interface ProviderRow {
  provider: string;
  key_set_at: string | null;
  credential_id: string | null;
  text_model: string | null;
  video_model: string | null;
  consent_version: number | null;
  consent_at: string | null;
  updated_at: string;
}

interface JobRow {
  id: string;
  work_id: string | null;
  model: string;
  action: string;
  source_revision: string | null;
  status: string;
  result: string | null;
  usage: string | null;
  cost_estimate: number | null;
  error: string | null;
  error_detail: string | null;
  created_at: string;
  updated_at: string;
  /** Null on legacy `ai_jobs` rows from before QC-021, which this service ignores. */
  provider: string | null;
  input: string;
  error_code: string | null;
  attempts: number;
  max_attempts: number;
  run_after: string | null;
  started_at: string | null;
  finished_at: string | null;
  usage_month: string | null;
  estimate: string;
  task: string | null;
  accepted_revision_id: string | null;
  accepted_at: string | null;
  cache_key: string | null;
  progress: string | null;
  remote_state: string | null;
  credential_id: string | null;
}

export type AiJobProgress = NonNullable<AiJobRecord['progress']>;

/**
 * Runs a task type instead of a plain `generateText` call (QC-023: upload a
 * video, wait for the provider, then generate). Must honour `signal` and may
 * persist resume state so a retry continues where the last attempt stopped.
 */
export type AiTaskExecutor = (ctx: {
  job: {
    id: string;
    /** QC-138: which provider runs it (an executor making text calls of its own). */
    provider: AiProvider;
    model: string;
    work_id: string | null;
    task: AiTask;
    /** What the previous attempt saved with `saveRemoteState`, if anything. */
    remoteState: unknown;
  };
  input: AiTextInput;
  apiKey: string;
  /** New API: the stored Base URL (QC-070); undefined for the other providers. */
  baseUrl: string | undefined;
  signal: AbortSignal;
  reportProgress: (progress: AiJobProgress) => void;
  saveRemoteState: (state: unknown) => void;
  /**
   * True once the service is stopping. An abort then means "the service is
   * going down", not "the user cancelled": keep remote state for the next run.
   */
  shuttingDown: () => boolean;
  /**
   * Resolves with another job once it has ended (QC-266). This job gives up
   * its place in the queue meanwhile, so jobs waiting for jobs never block it.
   */
  waitForJob: (id: string) => Promise<AiJobRecord>;
}) => Promise<AiTextResult>;

/**
 * Shapes a task's raw provider output into its stored `result` (QC-022).
 * Throw `ProviderError('invalid_output')` when the output cannot be used.
 */
export type AiTaskFinalizer = (
  /** `first` is what the model wrote before a reviser went over it. */
  output: { text: string; json: unknown; first: string },
  task: AiTask,
  job: { id: string; work_id: string | null; source_revision: string | null },
) => { text: string; json?: unknown };

/**
 * Looks at a task's whole answer before it is used: what to say when asking
 * once more, or null when it is fine. The first answer only gives way to a
 * second one that is `better`: asking again may bring less, or something else.
 */
export type AiTaskReviewer = (
  text: string,
  task: AiTask,
  job: { id: string; work_id: string | null; source_revision: string | null },
) => AiReview | null;

/**
 * A second look at a whole answer, with calls of its own: what to use instead.
 * A task it applies to counts one more call in its estimate.
 */
export interface AiTaskReviser {
  applies: (task: AiTask) => boolean;
  revise: (
    text: string,
    task: AiTask,
    job: { id: string; work_id: string | null; source_revision: string | null },
    ask: (
      request: Pick<AiTextRequest, 'system' | 'prompt' | 'jsonSchema'>,
    ) => Promise<string | null>,
  ) => Promise<string>;
}

/** A step of a tool loop as a job (QC-285): its stored input. */
export type AiChatStep = Pick<
  AiChatRequest,
  'system' | 'context' | 'messages' | 'tools' | 'effort'
>;
/** Its `result.json`. */
export interface AiChatAnswer {
  calls: readonly AiToolCall[];
  raw: AiRawTurn;
  /** Cut off, also with more room: the text ends in the middle. */
  cut: boolean;
}
/** Marks the job; not a task, because installed phones refuse a list with a type they do not know. */
/** The remote state of a job that is one step of a tool loop, with what it may spend. */
const chatStep = (ceiling: Ceiling) => ({ chat_step: true, ceiling });
const ceilingOf = (state: unknown): Ceiling | null =>
  typeof state === 'object' && state !== null
    ? ((state as { ceiling?: Ceiling }).ceiling ?? null)
    : null;
const isChatStep = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && 'chat_step' in state;
/** Follows the words of chat steps while they are written. */
export interface AiChatWatcher {
  /** An attempt begins: what the one before it wrote is void. */
  started: (job: string) => void;
  text: (job: string, delta: string) => void;
  toolStarted: (job: string, name: string) => void;
}

export interface AiReview {
  say: string;
  /** Whether the second answer is the better one; without it the first stays. */
  better: (second: string) => boolean;
}

/** The instructions and the schema of a check. */
const CHECK_TOKENS = 1500;
const checkLimit = (answer: number): number => retryLimit(Math.max(answer, 2048));

const CUT_OFF = 'output was cut off at max_output_tokens';

const SETTINGS_KEY = 'ai';
/** Last 測試連線 per provider, `{ [provider]: AiLastTest }` (QC-057). No key material. */
const LAST_TEST_KEY = 'ai_last_test';
/** Default provider per task (QC-057). */
const DEFAULTS_KEY = 'ai_defaults';
/** Which paired device a provider's notice was agreed to on, and when. */
const CONSENT_DEVICES_KEY = 'ai_consent_devices';
const ConsentDeviceSchema = z.object({ id: z.string(), name: z.string(), at: z.string() });
type ConsentDevice = Omit<z.infer<typeof ConsentDeviceSchema>, 'at'>;
/** Output language and last model per task (QC-075). */
const PREFERENCES_KEY = 'ai_preferences';
const NewApiCredentialSchema = SetAiKeyRequestSchema.required().extend({ id: IdSchema });

function localMonth(date: Date): string {
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** JSON or null; never throws (settings written by older builds, damaged values). */
function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function parseJson(raw: string | null): unknown {
  return raw === null ? null : (JSON.parse(raw) as unknown);
}

/**
 * AI foundation: provider settings, Keychain-backed keys, first-use consent,
 * cost estimates and the monthly reminder, and a durable job runner.
 *
 * Nothing is sent to a provider unless the user created a job, the provider
 * has a stored key and the current notice version is confirmed (both are
 * checked again right before the call). Keys are read from the SecretStore
 * at call time only and never stored, returned or logged.
 */
export class AiService {
  beforeDispatch?: (job: string) => boolean;
  decorateJob?: (job: AiJobRecord) => AiJobRecord;
  chatWatcher?: AiChatWatcher;
  private readonly controllers = new Map<string, AbortController>();
  /** The job whose calls are being made. */
  private readonly meters = new AsyncLocalStorage<Meter>();
  private readonly concurrency: number;
  private readonly retryBaseMs: number;
  private readonly pollMs: number;
  private readonly now: () => Date;
  private timer: NodeJS.Timeout | undefined;
  private stopped = true;
  private changingNewApiCredential = false;
  /** Last New API model list, per credential (QC-054). Ids only; `priced` is computed per read. */
  private modelCache: { credentialId: string; fetchedAt: Date; ids: string[] } | undefined;
  private modelFetch: { credentialId: string; promise: Promise<string[]> } | undefined;
  /**
   * The New API Base URL (not a secret) for provider status (QC-057). It lives
   * in the Keychain credential, so it is read once (`loadNewApiBaseUrl`) and
   * kept in step on every credential change. `undefined` = not read yet.
   */
  private newApiBaseUrl: string | null | undefined;
  private active = 0;
  private readonly inflight = new Set<Promise<void>>();
  private readonly finalizers = new Map<AiTask['type'], AiTaskFinalizer>();
  private readonly reviewers = new Map<AiTask['type'], AiTaskReviewer>();
  private readonly revisers = new Map<AiTask['type'], AiTaskReviser>();
  private readonly executors = new Map<AiTask['type'], AiTaskExecutor>();

  constructor(
    private readonly db: Db,
    private readonly secrets: SecretStore,
    private readonly providers: Readonly<Record<AiProvider, AIProvider>>,
    private readonly feed?: ChangeFeed,
    options: AiRunnerOptions = {},
  ) {
    this.concurrency = options.concurrency ?? 2;
    this.retryBaseMs = options.retryBaseMs ?? 5000;
    this.pollMs = options.pollMs ?? 1000;
    this.now = options.now ?? (() => new Date());
  }

  // ---- Providers, keys, consent ------------------------------------------------

  listProviders(): AiProviderStatus[] {
    return AiProviderSchema.options.map((p) => this.providerStatus(p));
  }

  providerStatus(provider: AiProvider): AiProviderStatus {
    const row = this.providerRow(provider);
    const consentValid =
      row?.consent_version === aiNoticeVersion(provider) && row.consent_at !== null;
    const keyConfigured = row?.key_set_at !== null && row?.key_set_at !== undefined;
    return {
      provider,
      ...AI_PROVIDER_NAMES[provider],
      key_configured: keyConfigured,
      key_updated_at: row?.key_set_at ?? null,
      text_model: row?.text_model ?? AI_DEFAULT_MODELS[provider].text,
      video_model:
        AI_DEFAULT_MODELS[provider].video === null
          ? null
          : (row?.video_model ?? AI_DEFAULT_MODELS[provider].video),
      notice: {
        version: aiNoticeVersion(provider),
        text: aiConsentNotice(provider),
        ...aiNoticeTemplate(provider),
        ...(row?.credential_id ? { credential_id: row.credential_id } : {}),
      },
      consent:
        consentValid && row.consent_at !== null && row.consent_version !== null
          ? {
              version: row.consent_version,
              at: row.consent_at,
              ...this.consentDevice(provider, row.consent_at),
            }
          : null,
      ready: keyConfigured && consentValid,
      last_test: this.lastTests()[provider] ?? null,
      ...(provider === 'new-api'
        ? {
            base_url: this.newApiBaseUrl ?? null,
            base_url_host:
              this.newApiBaseUrl == null ? null : (URL.parse(this.newApiBaseUrl)?.hostname ?? null),
          }
        : {}),
    };
  }

  /** Read the New API Base URL from the Keychain once, for provider status (QC-057). */
  async loadNewApiBaseUrl(): Promise<void> {
    if (this.newApiBaseUrl !== undefined) return;
    let saved: string | null;
    try {
      saved = await this.secrets.get('new-api');
    } catch {
      return; // try again on the next request
    }
    const credential = NewApiCredentialSchema.safeParse(saved === null ? null : safeJson(saved));
    this.newApiBaseUrl = credential.success ? credential.data.base_url : null;
  }

  /**
   * Models the stored New API key can use (QC-054), from `GET {base_url}/models`
   * on the user's relay. Only on request (the settings dropdown); the key is
   * read from the SecretStore for the call and never returned or logged. The
   * list is reused for `AI_MODELS_CACHE_SECONDS` for the same credential, and
   * concurrent requests share one call. No consent is needed: no content is sent.
   */
  async listModels(
    provider: AiProvider,
    refresh = false,
    timeoutMs?: number,
  ): Promise<AiProviderModelsResponse> {
    if (provider !== 'new-api') {
      throw new ServiceError(400, 'validation_error', 'model lists are only available for New API');
    }
    const saved = await this.secrets.get('new-api');
    const credential = NewApiCredentialSchema.safeParse(parseJson(saved));
    if (!this.providerStatus('new-api').key_configured || !credential.success) {
      throw new ServiceError(409, 'ai_key_missing', 'no API key stored for New API', { provider });
    }
    const { id: credentialId, api_key: apiKey, base_url: baseUrl } = credential.data;
    const cached = this.modelCache;
    const fresh =
      cached !== undefined &&
      cached.credentialId === credentialId &&
      this.now().getTime() - cached.fetchedAt.getTime() < AI_MODELS_CACHE_SECONDS * 1000;
    if (!refresh && fresh) return this.modelsResponse(cached.ids, cached.fetchedAt);

    const adapter = this.providers['new-api'];
    if (adapter.listModels === undefined) {
      throw new ServiceError(400, 'validation_error', 'this New API adapter cannot list models');
    }
    let running = this.modelFetch;
    if (running?.credentialId !== credentialId) {
      const promise = adapter.listModels(apiKey, baseUrl, timeoutMs);
      running = { credentialId, promise };
      this.modelFetch = running;
      void promise
        .finally(() => {
          if (this.modelFetch?.promise === promise) this.modelFetch = undefined;
        })
        .catch(() => undefined);
    }
    const ids = await running.promise;
    const fetchedAt = this.now();
    // Only keep it if the credential is still the one it was fetched with.
    if (this.providerStatus('new-api').notice.credential_id === credentialId) {
      this.modelCache = { credentialId, fetchedAt, ids };
    }
    return this.modelsResponse(ids, fetchedAt);
  }

  /**
   * 測試連線 (QC-057): list the provider's models with the stored key. Free
   * and content-free, so it needs no consent; sent only when the user asks.
   * A failure of the probe itself is a 200 with `ok: false` and the error;
   * 409 `ai_key_missing` when there is no key to test. New API goes through
   * `listModels`, so a test also refreshes the dropdown's cache.
   */
  async testProvider(provider: AiProvider): Promise<AiProviderTestResponse> {
    const status = this.providerStatus(provider);
    const adapter = this.providers[provider];
    if (adapter.listModels === undefined) {
      throw new ServiceError(400, 'validation_error', `${status.name} cannot be tested`);
    }
    const listModels = adapter.listModels.bind(adapter);
    let probe: () => Promise<string[]>;
    if (provider === 'new-api') {
      probe = async () =>
        (await this.listModels('new-api', true, AI_TEST_TIMEOUT_MS)).models.map((m) => m.id);
    } else {
      const apiKey = status.key_configured ? await this.secrets.get(provider) : null;
      if (apiKey === null || apiKey === '') {
        throw new ServiceError(409, 'ai_key_missing', `no API key stored for ${status.name}`, {
          provider,
        });
      }
      probe = () => listModels(apiKey, undefined, AI_TEST_TIMEOUT_MS);
    }
    const started = performance.now();
    const elapsed = (): number => Math.max(0, Math.round(performance.now() - started));
    try {
      const ids = await probe();
      return this.recordTest({
        provider,
        ok: true,
        latency_ms: elapsed(),
        model_count: ids.length,
        text_model_listed: ids.includes(status.text_model),
        error: null,
        tested_at: this.now().toISOString(),
      });
    } catch (err) {
      if (
        !(err instanceof ServiceError) ||
        (err.code !== 'ai_key_invalid' &&
          err.code !== 'ai_gateway_unreachable' &&
          err.code !== 'ai_gateway_bad_response')
      ) {
        throw err;
      }
      return this.recordTest({
        provider,
        ok: false,
        latency_ms: elapsed(),
        model_count: null,
        text_model_listed: null,
        error: {
          code: err.code,
          message: err.message,
          ...(err.details === undefined ? {} : { details: err.details }),
        },
        tested_at: this.now().toISOString(),
      });
    }
  }

  /** Keep the result as the provider's `last_test` (QC-057), unless the key changed meanwhile. */
  private recordTest(result: AiProviderTestResponse): AiProviderTestResponse {
    const keySetAt = this.providerRow(result.provider)?.key_set_at ?? null;
    if (keySetAt === null || keySetAt > result.tested_at) return result;
    const reason = result.error?.details?.['reason'];
    const entry: AiLastTest = {
      status: result.ok ? 'ok' : 'failed',
      at: result.tested_at,
      latency_ms: result.latency_ms,
      model_count: result.model_count,
      error_code: result.error?.code ?? null,
      reason: typeof reason === 'string' ? reason : null,
    };
    this.writeSetting(LAST_TEST_KEY, { ...this.lastTests(), [result.provider]: entry });
    return result;
  }

  private lastTests(): Partial<Record<AiProvider, AiLastTest>> {
    const stored = this.readSetting(LAST_TEST_KEY);
    const out: Partial<Record<AiProvider, AiLastTest>> = {};
    if (stored === null || typeof stored !== 'object') return out;
    for (const provider of AiProviderSchema.options) {
      const entry = AiLastTestSchema.safeParse((stored as Record<string, unknown>)[provider]);
      if (entry.success) out[provider] = entry.data;
    }
    return out;
  }

  private clearLastTest(provider: AiProvider): void {
    const tests = this.lastTests();
    if (tests[provider] === undefined) return;
    this.writeSetting(
      LAST_TEST_KEY,
      Object.fromEntries(Object.entries(tests).filter(([p]) => p !== provider)),
    );
  }

  // ---- Defaults per task (QC-057) ------------------------------------------------

  /** Which provider each task uses by default; null fields keep the app's own choice. */
  defaults(): AiDefaults {
    const stored = this.readSetting(DEFAULTS_KEY);
    const parsed = AiDefaultsSchema.safeParse({
      rewrite: null,
      title: null,
      video: null,
      ...(stored !== null && typeof stored === 'object' ? stored : {}),
    });
    return parsed.success ? parsed.data : { rewrite: null, title: null, video: null };
  }

  putDefaults(request: PutAiDefaultsRequest): AiDefaults {
    const body = PutAiDefaultsRequestSchema.parse(request);
    const next: AiDefaults = {
      rewrite: body.rewrite ?? null,
      title: body.title ?? null,
      video: body.video ?? null,
    };
    this.writeSetting(DEFAULTS_KEY, next);
    return this.defaults();
  }

  // ---- Preferences: output language, last model per task (QC-075) -------------------

  preferences(): AiPreferences {
    const stored = AiPreferencesSchema.partial().safeParse(this.readSetting(PREFERENCES_KEY));
    const value = stored.success ? stored.data : {};
    return {
      output_language: value.output_language ?? 'follow',
      last_models: Object.fromEntries(
        AiTaskKindSchema.options.map((k) => [k, value.last_models?.[k] ?? null]),
      ) as AiPreferences['last_models'],
    };
  }

  patchPreferences(request: PatchAiPreferencesRequest): AiPreferences {
    const patch = PatchAiPreferencesRequestSchema.parse(request);
    const current = this.preferences();
    const next: AiPreferences = {
      output_language: patch.output_language ?? current.output_language,
      last_models: { ...current.last_models, ...patch.last_models },
    };
    this.writeSetting(PREFERENCES_KEY, next);
    this.feed?.record('system', 'ai_preferences', 'ai_preferences.changed', {});
    return this.preferences();
  }

  /**
   * Models to switch between (QC-075 toolbar): every ready provider (key and
   * notice); New API lists what the relay offers (QC-054 cache), the others
   * their configured text model. Image models come from New API only.
   */
  async switchableModels(kind: 'chat' | 'image'): Promise<AiModelsResponse> {
    const items: AiModelsResponse['items'] = [];
    const errors: AiModelsResponse['errors'] = [];
    const fits = (k: AiModelKind): boolean => (kind === 'image' ? k === 'image' : k !== 'image');
    for (const status of this.listProviders()) {
      if (!status.key_configured || status.consent === null) continue;
      if (status.provider !== 'new-api') {
        if (kind === 'chat') {
          items.push({
            provider: status.provider,
            model: status.text_model,
            kind: 'chat',
            default: true,
            source: 'configured',
          });
        }
        continue;
      }
      const push = (ids: readonly string[], source: 'list' | 'cache' | 'configured'): void => {
        for (const id of ids) {
          const k = classifyModelKind(id);
          if (!fits(k) || items.some((i) => i.provider === 'new-api' && i.model === id)) continue;
          items.push({
            provider: 'new-api',
            model: id,
            kind: k,
            default: kind === 'chat' && id === status.text_model,
            source,
          });
        }
      };
      try {
        const list = await this.listModels('new-api');
        push(
          list.models.map((m) => m.id),
          'list',
        );
      } catch (err) {
        // QC-082: never leave New API out of the menu because its list failed.
        const code = err instanceof ServiceError ? err.code : 'internal_error';
        const details: unknown = err instanceof ServiceError ? err.details : undefined;
        const reasonRaw: unknown =
          typeof details === 'object' && details !== null ? Reflect.get(details, 'reason') : null;
        const reason = typeof reasonRaw === 'string' ? reasonRaw : null;
        const cached = this.modelCache;
        if (cached !== undefined && cached.credentialId === status.notice.credential_id) {
          push(cached.ids, 'cache');
          errors.push({
            provider: 'new-api',
            code,
            reason,
            fallback: 'cache',
            cached_at: cached.fetchedAt.toISOString(),
          });
        } else {
          const before = items.length;
          push(this.configuredNewApiModels(kind, status.text_model), 'configured');
          errors.push({
            provider: 'new-api',
            code,
            reason,
            fallback: items.length > before ? 'configured' : 'none',
            cached_at: null,
          });
        }
      }
    }
    return { items, errors };
  }

  /**
   * New API models the app already stores (QC-082): the configured text model
   * (chat), and the New API models last used for any task. Kinds are told
   * apart the same way as for the relay's list.
   */
  private configuredNewApiModels(kind: 'chat' | 'image', textModel: string): string[] {
    const ids: string[] = kind === 'chat' ? [textModel] : [];
    for (const choice of Object.values(this.preferences().last_models)) {
      if (choice?.provider === 'new-api' && !ids.includes(choice.model)) ids.push(choice.model);
    }
    return ids;
  }

  /** The `output_language` preference (QC-075). */
  outputLanguage(): AiOutputLanguage {
    return this.preferences().output_language;
  }

  /** Remember the model a job of this kind was sent with (QC-075). */
  rememberModel(kind: AiTaskKind, provider: AiProvider, model: string): void {
    const current = this.preferences();
    const last = current.last_models[kind];
    if (last?.provider === provider && last.model === model) return;
    this.patchPreferences({ last_models: { [kind]: { provider, model } } });
  }

  private readSetting(key: string): unknown {
    const row = this.db
      .prepare<[string], { value: string }>('SELECT value FROM app_settings WHERE key = ?')
      .get(key);
    return row === undefined ? null : safeJson(row.value);
  }

  private writeSetting(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), this.now().toISOString());
  }

  private modelsResponse(ids: string[], fetchedAt: Date): AiProviderModelsResponse {
    return {
      provider: 'new-api',
      models: ids.map((id) => ({
        id,
        kind: classifyModelKind(id),
        priced: this.price(id, 'new-api') !== null,
      })),
      fetched_at: fetchedAt.toISOString(),
    };
  }

  async setKey(provider: AiProvider, apiKey: string, baseUrl?: string): Promise<AiProviderStatus> {
    if (provider === 'new-api') {
      if (baseUrl === undefined) {
        throw new ServiceError(400, 'validation_error', 'New API requires a Base URL');
      }
      return this.changeNewApiCredential({ api_key: apiKey, base_url: baseUrl, id: randomUUID() });
    }
    if (baseUrl !== undefined) {
      throw new ServiceError(400, 'validation_error', 'only New API accepts a Base URL');
    }
    await this.secrets.set(provider, apiKey);
    this.upsertProvider(provider, { key_set_at: this.now().toISOString() });
    this.clearLastTest(provider);
    return this.providerStatus(provider);
  }

  async deleteKey(provider: AiProvider): Promise<AiProviderStatus> {
    if (provider === 'new-api') return this.changeNewApiCredential(null);
    await this.secrets.delete(provider);
    this.upsertProvider(provider, { key_set_at: null });
    this.clearLastTest(provider);
    return this.providerStatus(provider);
  }

  private async changeNewApiCredential(
    credential: { id: string; api_key: string; base_url: string } | null,
  ): Promise<AiProviderStatus> {
    if (this.changingNewApiCredential) {
      throw new ServiceError(
        409,
        'ai_credentials_busy',
        'a New API settings update is already in progress',
      );
    }
    this.changingNewApiCredential = true;
    try {
      await this.loadNewApiBaseUrl();
      // Another address is another service to agree to; another key is not (decision 2026-12-16).
      const sameService = credential !== null && credential.base_url === this.newApiBaseUrl;
      try {
        if (credential === null) await this.secrets.delete('new-api');
        else await this.secrets.set('new-api', JSON.stringify(credential));
      } catch {
        throw new ServiceError(
          500,
          'internal_error',
          'could not update the New API Keychain entry',
        );
      }
      this.upsertProvider('new-api', {
        credential_id: credential?.id ?? null,
        key_set_at: credential === null ? null : this.now().toISOString(),
        ...(sameService ? {} : { consent_version: null, consent_at: null }),
      });
      this.newApiBaseUrl = credential?.base_url ?? null;
      this.clearLastTest('new-api');
      return this.providerStatus('new-api');
    } finally {
      this.changingNewApiCredential = false;
    }
  }

  /** `device`: the paired device the user agreed on; the Mac itself otherwise. */
  consent(
    provider: AiProvider,
    noticeVersion: number,
    credentialId?: string,
    device?: ConsentDevice,
  ): AiProviderStatus {
    const currentCredentialId = this.providerStatus(provider).notice.credential_id;
    if (
      noticeVersion !== aiNoticeVersion(provider) ||
      currentCredentialId !== credentialId ||
      (provider === 'new-api' && credentialId === undefined)
    ) {
      throw new ServiceError(
        409,
        'ai_consent_required',
        'the notice has changed; show the current notice and confirm it',
        { notice_version: aiNoticeVersion(provider) },
      );
    }
    const at = this.now().toISOString();
    this.db.transaction(() => {
      this.upsertProvider(provider, { consent_version: noticeVersion, consent_at: at });
      this.writeSetting(CONSENT_DEVICES_KEY, {
        ...this.consentDevices(),
        [provider]: device === undefined ? undefined : { ...device, at },
      });
    })();
    return this.providerStatus(provider);
  }

  private consentDevices(): Record<string, unknown> {
    const stored = this.readSetting(CONSENT_DEVICES_KEY);
    return stored !== null && typeof stored === 'object' ? { ...stored } : {};
  }

  /** The device behind the consent given at `at`; one withdrawn or replaced since does not count. */
  private consentDevice(provider: AiProvider, at: string): { device?: ConsentDevice } {
    const saved = ConsentDeviceSchema.safeParse(this.consentDevices()[provider]);
    if (!saved.success || saved.data.at !== at) return {};
    return { device: { id: saved.data.id, name: saved.data.name } };
  }

  withdrawConsent(provider: AiProvider): AiProviderStatus {
    this.upsertProvider(provider, { consent_version: null, consent_at: null });
    return this.providerStatus(provider);
  }

  patchProvider(provider: AiProvider, patch: PatchAiProviderRequest): AiProviderStatus {
    if (patch.video_model !== undefined && AI_DEFAULT_MODELS[provider].video === null) {
      throw new ServiceError(400, 'validation_error', 'only Gemini handles video', {
        provider,
      });
    }
    this.upsertProvider(provider, {
      ...(patch.text_model === undefined ? {} : { text_model: patch.text_model }),
      ...(patch.video_model === undefined ? {} : { video_model: patch.video_model }),
    });
    return this.providerStatus(provider);
  }

  // ---- Settings, prices, budget -------------------------------------------------------

  settings(): AiSettings {
    const row = this.db
      .prepare<[string], { value: string }>('SELECT value FROM app_settings WHERE key = ?')
      .get(SETTINGS_KEY);
    const stored = row === undefined ? {} : (JSON.parse(row.value) as Record<string, unknown>);
    return AiSettingsSchema.parse({
      monthly_budget_usd: null,
      price_overrides: {},
      ...stored,
      prices_as_of: AI_PRICES_AS_OF,
    });
  }

  patchSettings(patch: PatchAiSettingsRequest): AiSettings {
    const current = this.settings();
    const next = {
      monthly_budget_usd:
        patch.monthly_budget_usd === undefined
          ? current.monthly_budget_usd
          : patch.monthly_budget_usd,
      price_overrides: patch.price_overrides ?? current.price_overrides,
    };
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(SETTINGS_KEY, JSON.stringify(next), this.now().toISOString());
    return this.settings();
  }

  price(model: string, provider?: AiProvider): AiModelPrice | null {
    const overrides = this.settings().price_overrides;
    if (Object.hasOwn(overrides, model)) return overrides[model] ?? null;
    if (provider === 'new-api' || !Object.hasOwn(AI_PRICE_TABLE, model)) return null;
    return AI_PRICE_TABLE[model] ?? null;
  }

  /**
   * The most a job can cost: a task's or a JSON answer cut off is asked for
   * again once. Executors that do more work out their own.
   */
  estimate(request: CreateAiJobRequest, task?: AiTask): AiCostEstimate {
    const one = this.estimateCall(request);
    const recovers = task !== undefined || request.input.json_schema !== undefined;
    const most = recovers ? withCutOffRetry(one) : one;
    if (task === undefined || this.revisers.get(task.type)?.applies(task) !== true) return most;
    // The check reads the request and the answer, and answers about as much again.
    const input = most.input_tokens + one.input_tokens + one.max_output_tokens + CHECK_TOKENS;
    const output = most.max_output_tokens + checkLimit(one.max_output_tokens);
    return {
      ...most,
      input_tokens: input,
      max_output_tokens: output,
      max_cost_usd: one.price === null ? null : costUsd(one.price, input, output),
    };
  }

  /** Waits before the `n`th try again of a call the provider had no room for. */
  async pause(n: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, this.retryBaseMs * 2 ** (n - 1));
      signal.addEventListener('abort', done);
    });
    signal.throwIfAborted();
  }

  /** What `submit` with this task would say it can cost at most. */
  estimateTask(request: CreateAiJobRequest, task: AiTask): AiCostEstimate {
    return this.estimate(this.withRoom(CreateAiJobRequestSchema.parse(request), { task }), task);
  }

  /** The most one call can cost. */
  estimateCall(request: CreateAiJobRequest): AiCostEstimate {
    const req = CreateAiJobRequestSchema.parse(request);
    const model = req.model ?? this.providerStatus(req.provider).text_model;
    const inputTokens =
      estimateTokens(req.input.prompt) +
      estimateTokens(req.input.system ?? '') +
      (req.input.json_schema === undefined
        ? 0
        : estimateTokens(JSON.stringify(req.input.json_schema))) +
      // Role/format overhead.
      16;
    const price = this.price(model, req.provider);
    return AiCostEstimateSchema.parse({
      provider: req.provider,
      model,
      input_tokens: inputTokens,
      max_output_tokens: req.input.max_output_tokens,
      max_cost_usd:
        price === null ? null : costUsd(price, inputTokens, req.input.max_output_tokens),
      price,
      estimated: true,
    });
  }

  budget(month: string = localMonth(this.now()), extraUsd: number | null = null): AiBudgetStatus {
    const spent =
      this.db
        .prepare<[string], { total: number | null }>(
          'SELECT sum(cost_estimate) AS total FROM ai_jobs WHERE usage_month = ?',
        )
        .get(month)?.total ?? 0;
    const budget = this.settings().monthly_budget_usd;
    const projected = extraUsd === null ? null : spent + extraUsd;
    const over = budget !== null && (projected ?? spent) > budget;
    return {
      month,
      spent_usd: spent,
      budget_usd: budget,
      projected_usd: projected,
      over_budget: over,
      warning: over
        ? `本月 AI 費用估算 ${(projected ?? spent).toFixed(2)} 美元，已超過你設定的提醒金額 ${budget.toFixed(2)} 美元。任務仍會送出。`
        : null,
    };
  }

  usage(month: string = localMonth(this.now())): AiUsageResponse {
    const rows = this.db
      .prepare<
        [string],
        { provider: string; jobs: number; cost: number | null; usage: string | null }
      >(
        `SELECT provider, 1 AS jobs, cost_estimate AS cost, usage FROM ai_jobs
         WHERE usage_month = ?`,
      )
      .all(month);
    const by = new Map<
      AiProvider,
      {
        jobs: number;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        unpriced_jobs: number;
      }
    >();
    for (const row of rows) {
      const provider = AiProviderSchema.parse(row.provider);
      const entry = by.get(provider) ?? {
        jobs: 0,
        input_tokens: 0,
        output_tokens: 0,
        cost_usd: 0,
        unpriced_jobs: 0,
      };
      const usage = parseJson(row.usage) as {
        input_tokens?: number;
        output_tokens?: number;
      } | null;
      entry.jobs += 1;
      entry.input_tokens += usage?.input_tokens ?? 0;
      entry.output_tokens += usage?.output_tokens ?? 0;
      entry.cost_usd += row.cost ?? 0;
      // Usage recorded but no price to turn it into a cost (QC-057).
      if (row.cost === null && usage !== null) entry.unpriced_jobs += 1;
      by.set(provider, entry);
    }
    return {
      month,
      by_provider: [...by.entries()].map(([provider, v]) => ({ provider, ...v })),
      budget: this.budget(month),
      prices_as_of: AI_PRICES_AS_OF,
    };
  }

  // ---- Jobs ------------------------------------------------------------------------------

  /** Register a custom executor for a task type (replaces the plain text call). */
  registerExecutor(type: AiTask['type'], execute: AiTaskExecutor): void {
    this.executors.set(type, execute);
  }

  /** The newest job with this cache key in one of `statuses`, if any. */
  findByCacheKey(
    cacheKey: string,
    statuses: readonly AiJobRecord['status'][],
  ): AiJobRecord | undefined {
    const row = this.db
      .prepare<[string], JobRow>(
        `SELECT * FROM ai_jobs WHERE cache_key = ? AND provider IS NOT NULL
         ORDER BY coalesce(finished_at, created_at) DESC, rowid DESC`,
      )
      .all(cacheKey)
      .find((r) => statuses.includes(r.status as AiJobRecord['status']));
    return row === undefined ? undefined : this.decorate(toRecord(row));
  }

  /** Register how a task type's output becomes its stored result. */
  registerFinalizer(type: AiTask['type'], finalize: AiTaskFinalizer): void {
    this.finalizers.set(type, finalize);
  }

  /** Register a second look at a task type's answer, with a call of its own. */
  registerReviser(type: AiTask['type'], reviser: AiTaskReviser): void {
    this.revisers.set(type, reviser);
  }

  /** Register what a task type's answer has to keep to, or be asked for once more. */
  registerReviewer(type: AiTask['type'], review: AiTaskReviewer): void {
    this.reviewers.set(type, review);
  }

  /**
   * Queue a job. Refuses (409) unless the provider has a key and the current
   * notice is confirmed. Over budget only adds a warning.
   */
  submit(
    request: CreateAiJobRequest,
    options: {
      task?: AiTask;
      cacheKey?: string;
      estimate?: AiCostEstimate;
      /** 1 = never retried automatically (QC-070: a generation may be billed even when it fails). */
      maxAttempts?: number;
      /** What the first run finds as its saved remote state. */
      remoteState?: unknown;
    } = {},
  ): { job: AiJobRecord; budget: AiBudgetStatus } {
    const req = this.withRoom(CreateAiJobRequestSchema.parse(request), options);
    const credentialId = this.assertReady(req.provider);
    if (req.work_id !== undefined) {
      const work = this.db
        .prepare<[string], { id: string }>('SELECT id FROM works WHERE id = ?')
        .get(req.work_id);
      if (!work) throw notFound('work');
    }
    if (req.source_revision !== undefined) {
      const rev = this.db
        .prepare<[string], { work_id: string }>(
          'SELECT work_id FROM revisions WHERE revision_id = ?',
        )
        .get(req.source_revision);
      if (rev === undefined || (req.work_id !== undefined && rev.work_id !== req.work_id)) {
        throw notFound('revision');
      }
    }
    const estimate = options.estimate ?? this.estimate(req, options.task);
    const id = randomUUID();
    const now = this.now().toISOString();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO ai_jobs (id, work_id, model, action, source_revision, status, created_at,
             updated_at, provider, input, attempts, max_attempts, run_after, estimate, task, cache_key,
             credential_id, remote_state)
           VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          req.work_id ?? null,
          estimate.model,
          req.action,
          req.source_revision ?? null,
          now,
          now,
          req.provider,
          JSON.stringify(req.input),
          options.maxAttempts ?? 3,
          now,
          JSON.stringify(estimate),
          options.task === undefined ? null : JSON.stringify(options.task),
          options.cacheKey ?? null,
          credentialId,
          options.remoteState === undefined ? null : JSON.stringify(options.remoteState),
        );
      this.event(id, 'ai_job.queued', req.provider);
    })();
    this.wake();
    return { job: this.get(id), budget: this.budget(undefined, estimate.max_cost_usd ?? 0) };
  }

  /**
   * Queue one step of a tool loop. It writes nothing by itself, so it is tried
   * again when the provider fails for a moment, and after a restart.
   */
  submitChatStep(
    request: Omit<CreateAiJobRequest, 'action' | 'input'>,
    step: AiChatStep,
    maxOutputTokens: number,
    /** All its calls together: the one sent again and the tries after a failure too. */
    ceiling: Ceiling,
  ): AiJobRecord {
    return this.submit(
      {
        ...request,
        action: 'conversation',
        input: { prompt: JSON.stringify(step), max_output_tokens: maxOutputTokens },
      },
      { remoteState: chatStep(ceiling) },
    ).job;
  }

  private async runChatStep(
    job: JobRow,
    provider: AiProvider,
    input: AiTextInput,
    apiKey: string,
    baseUrl: string | undefined,
    signal: AbortSignal,
  ): Promise<{ result: AiTextResult; answer: AiChatAnswer }> {
    const step = JSON.parse(input.prompt) as AiChatStep;
    const ask = (maxOutputTokens: number): Promise<AiChatResult> => {
      this.chatWatcher?.started(job.id);
      return this.streamChat(
        provider,
        { ...step, model: job.model, loop: true, maxOutputTokens, signal },
        apiKey,
        baseUrl,
        {
          text: (delta) => this.chatWatcher?.text(job.id, delta),
          toolStarted: (name) => this.chatWatcher?.toolStarted(job.id, name),
        },
      );
    };
    let result: AiChatResult;
    try {
      result = await ask(input.max_output_tokens);
      if (result.finish === 'max_tokens') {
        try {
          result = await ask(retryLimit(input.max_output_tokens));
        } catch (err) {
          // E.g. more room than the model allows: the first answer was paid for.
          if (isAbort(err, signal)) throw err;
        }
      }
    } catch (err) {
      if (!(err instanceof ProviderError) || err.detail !== TOOL_CUT_OFF) throw err;
      result = await ask(retryLimit(input.max_output_tokens));
    }
    return {
      result,
      answer: { calls: result.calls, raw: result.raw, cut: result.finish === 'max_tokens' },
    };
  }

  /**
   * Queue a job unless an identical one is already queued or running (QC-029):
   * same provider, resolved model, action, work, `source_revision`, input and
   * task. Then that job is returned with `in_progress: true` and nothing is
   * sent or charged again. Finished jobs never count, so asking again after
   * one finishes generates again. Check and insert run synchronously, so two
   * requests in this process cannot both queue.
   */
  submitOnce(
    request: CreateAiJobRequest,
    options: {
      task?: AiTask;
      estimate?: AiCostEstimate;
      maxAttempts?: number;
      remoteState?: unknown;
    } = {},
  ): { job: AiJobRecord; budget: AiBudgetStatus; in_progress: boolean } {
    const req = this.withRoom(CreateAiJobRequestSchema.parse(request), options);
    const estimate = options.estimate ?? this.estimate(req, options.task);
    const cacheKey = sha256Hex(
      canonicalJson([
        'in_flight',
        req.provider,
        ...(req.provider === 'new-api' ? [this.assertReady(req.provider)] : []),
        estimate.model,
        req.action,
        req.work_id ?? null,
        req.source_revision ?? null,
        req.input,
        options.task ?? null,
      ]),
    );
    const inflight = this.findByCacheKey(cacheKey, ['queued', 'running']);
    if (inflight !== undefined) return { job: inflight, budget: this.budget(), in_progress: true };
    return { ...this.submit(req, { ...options, cacheKey, estimate }), in_progress: false };
  }

  /**
   * A task says how long its answer is; thinking needs room beside it. One
   * that worked out its own estimate has set its own limit, and the generic
   * job's is what the caller asked for.
   */
  private withRoom(
    req: z.output<typeof CreateAiJobRequestSchema>,
    options: { task?: AiTask; estimate?: AiCostEstimate },
  ): z.output<typeof CreateAiJobRequestSchema> {
    if (options.task === undefined || options.estimate !== undefined) return req;
    const max_output_tokens = outputLimit(req.provider, req.input.max_output_tokens);
    return { ...req, input: { ...req.input, max_output_tokens } };
  }

  private decorate(job: AiJobRecord): AiJobRecord {
    return this.decorateJob ? this.decorateJob(job) : job;
  }

  get(id: string): AiJobRecord {
    const row = this.db.prepare<[string], JobRow>('SELECT * FROM ai_jobs WHERE id = ?').get(id);
    if (!row || row.provider === null) throw notFound('AI job');
    return this.decorate(toRecord(row));
  }

  list(query: ListAiJobsQuery = {}): ListAiJobsResponse {
    const q = ListAiJobsQuerySchema.parse(query);
    const where = ['provider IS NOT NULL'];
    const params: (string | number)[] = [];
    if (q.status) {
      where.push('status = ?');
      params.push(q.status);
    }
    if (q.work_id) {
      where.push('work_id = ?');
      params.push(q.work_id);
    }
    const sql = `FROM ai_jobs WHERE ${where.join(' AND ')}`;
    const total =
      this.db
        .prepare<(string | number)[], { n: number }>(`SELECT count(*) AS n ${sql}`)
        .get(...params)?.n ?? 0;
    const rows = this.db
      .prepare<(string | number)[], JobRow>(
        `SELECT * ${sql} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
      )
      .all(...params, q.limit, q.offset);
    return {
      items: rows.map((r) => this.decorate(toRecord(r))),
      total,
      limit: q.limit,
      offset: q.offset,
    };
  }

  /** Store and publish progress of a running job (QC-023). Silently ignored once it finished. */
  private setProgress(id: string, provider: AiProvider, progress: AiJobProgress): void {
    if (!this.db.open) return;
    const updated = this.db
      .prepare(
        "UPDATE ai_jobs SET progress = ?, updated_at = ? WHERE id = ? AND status = 'running'",
      )
      .run(JSON.stringify(progress), this.now().toISOString(), id);
    if (updated.changes === 1) {
      this.feed?.record('job', id, 'ai_job.progress', { status: 'running', provider, ...progress });
    }
  }

  /** Record that a job's candidate became `revisionId` (QC-022). */
  /** What a job was sent with (QC-139: an AI image's prompt, for its library record). */
  inputOf(id: string): AiTextInput | null {
    const row = this.db
      .prepare<[string], { input: string | null }>('SELECT input FROM ai_jobs WHERE id = ?')
      .get(id);
    if (row?.input == null) return null;
    const parsed = AiTextInputSchema.safeParse(JSON.parse(row.input));
    return parsed.success ? parsed.data : null;
  }

  /**
   * Isolated web search using the provider's native search tool (QC-288).
   * Strict privacy boundary: only the short public query (<=200 chars) is sent;
   * never passes open work body or author memories. Costs are bounded by `ceiling`.
   */
  async webSearch(
    provider: AiProvider,
    model: string | undefined,
    query: string,
    ceiling: Ceiling,
    signal?: AbortSignal,
  ): Promise<
    { supported: false } | { supported: true; result: AiWebSearchResult; costUsd: number | null }
  > {
    const adapter = this.providers[provider];
    if (adapter.webSearch === undefined) return { supported: false };
    const status = this.providerStatus(provider);
    if (status.consent === null) throw providerError('consent_required');
    const apiKey = await this.secrets.get(provider);
    if (apiKey === null) throw providerError('missing_key');
    const trimmed = query.trim().slice(0, 200);
    const chosenModel = model ?? status.text_model;
    const maxOutputTokens = 1024;
    const ctrl = new AbortController();
    const effectiveSignal = signal ?? ctrl.signal;
    const searchFn = adapter.webSearch.bind(adapter);
    const spentBox: { cost: number | null } = { cost: null };
    const meter = new Meter(
      { input_tokens: 0, output_tokens: 0, cost_usd: 0 },
      ceiling,
      (m) => this.price(m, provider),
      (spent) => {
        spentBox.cost = spent.cost_usd;
      },
    );
    const result = await meter.call(
      chosenModel,
      mostOf([trimmed], maxOutputTokens),
      effectiveSignal,
      () =>
        searchFn(
          { model: chosenModel, query: trimmed, maxOutputTokens, signal: effectiveSignal },
          apiKey,
        ),
    );
    // Deduct from caller's ceiling so subsequent steps of the turn stay within budget.
    if (spentBox.cost !== null) ceiling.usd = Math.max(0, ceiling.usd - spentBox.cost);
    ceiling.tokens = Math.max(
      0,
      ceiling.tokens - (result.usage.input_tokens + result.usage.output_tokens),
    );
    return { supported: true, result, costUsd: spentBox.cost };
  }

  /**
   * One text call for an executor that makes several (QC-138 extraction),
   * with the key and Base URL its context was given.
   */
  generateText(
    provider: AiProvider,
    request: Parameters<AIProvider['generateText']>[0],
    apiKey: string,
    baseUrl: string | undefined,
  ): ReturnType<AIProvider['generateText']> {
    const send = () => this.providers[provider].generateText(request, apiKey, baseUrl);
    const meter = this.meters.getStore();
    if (meter === undefined) return send();
    const most = mostOf(
      [request.system, request.prompt, request.jsonSchema],
      request.maxOutputTokens,
      request.images,
    );
    return meter.call(request.model, most, request.signal, send);
  }

  /**
   * One text call, asked again at most once: with twice the room when `recover`
   * and the answer was cut off, or with what `review` says is wrong with it.
   */
  private async generateWhole(
    provider: AiProvider,
    request: AiTextRequest,
    apiKey: string,
    baseUrl: string | undefined,
    recover: boolean,
    review?: (text: string) => AiReview | null,
  ): Promise<AiTextResult> {
    const first = await this.generateText(provider, request, apiKey, baseUrl);
    const cut = first.finish === 'max_tokens';
    const wrong = cut ? null : (review?.(first.text) ?? null);
    if (cut ? !recover : wrong === null) return first;
    const maxOutputTokens = retryLimit(request.maxOutputTokens);
    let second: AiTextResult;
    try {
      second = await this.generateText(
        provider,
        {
          ...request,
          ...(wrong === null ? {} : { prompt: `${request.prompt}\n\n${wrong.say}` }),
          maxOutputTokens,
        },
        apiKey,
        baseUrl,
      );
    } catch (err) {
      if (isAbort(err, request.signal)) throw err;
      // E.g. more room than the model allows: the first answer was paid for.
      return first;
    }
    const worse = wrong !== null && (second.finish === 'max_tokens' || !wrong.better(second.text));
    return {
      // Half of a better answer is no use; a whole one with a flaw can be shown.
      ...(worse ? first : second),
      usage: {
        input_tokens: first.usage.input_tokens + second.usage.input_tokens,
        output_tokens: first.usage.output_tokens + second.usage.output_tokens,
      },
    };
  }

  private async waitForJob(id: string, signal: AbortSignal): Promise<AiJobRecord> {
    this.active--;
    this.wake();
    try {
      for (;;) {
        signal.throwIfAborted();
        const job = this.get(id);
        if (job.status !== 'queued' && job.status !== 'running') return job;
        await new Promise((resolve) => setTimeout(resolve, Math.min(this.pollMs, 250)));
      }
    } finally {
      this.active++;
    }
  }

  /**
   * One streamed chat turn for an executor (QC-208 頁間), with the key and
   * Base URL its context was given. A provider without streaming chat is a
   * `bad_request`, never a silent fallback.
   */
  streamChat(
    provider: AiProvider,
    request: AiChatRequest,
    apiKey: string,
    baseUrl: string | undefined,
    events: AiChatEvents,
  ): Promise<AiChatResult> {
    const adapter = this.providers[provider];
    if (adapter.streamChat === undefined) {
      return Promise.reject(providerError('bad_request', 'this provider cannot stream a reply'));
    }
    const send = adapter.streamChat.bind(adapter, request, apiKey, baseUrl, events);
    const meter = this.meters.getStore();
    if (meter === undefined) return send();
    const { system, context, messages, tools } = request;
    const most = mostOf([system, context, messages, tools], request.maxOutputTokens);
    return meter.call(request.model, most, request.signal, send);
  }

  markAccepted(id: string, revisionId: string): void {
    const now = this.now().toISOString();
    this.db
      .prepare(
        'UPDATE ai_jobs SET accepted_revision_id = ?, accepted_at = ?, updated_at = ? WHERE id = ?',
      )
      .run(revisionId, now, now, id);
  }

  /** Cancel a queued or running job; a running call is aborted. */
  cancel(id: string): AiJobRecord {
    const job = this.get(id);
    if (job.status !== 'queued' && job.status !== 'running') {
      throw new ServiceError(409, 'job_not_cancellable', `job is already ${job.status}`, {
        status: job.status,
      });
    }
    this.finish(id, job.provider, 'cancelled', { error: '已取消', error_code: null });
    this.controllers.get(id)?.abort();
    return this.get(id);
  }

  /** Re-queue a failed or cancelled job with a fresh attempt budget. */
  retry(id: string): AiJobRecord {
    const job = this.get(id);
    if (job.status !== 'failed' && job.status !== 'cancelled') {
      throw new ServiceError(
        409,
        'job_not_retryable',
        `only failed or cancelled jobs can be retried`,
        {
          status: job.status,
        },
      );
    }
    const credentialId = this.assertReady(job.provider);
    const now = this.now().toISOString();
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE ai_jobs SET status = 'queued', attempts = 0, error = NULL, error_code = NULL,
             error_detail = NULL,
             run_after = ?, updated_at = ?, finished_at = NULL, credential_id = ? WHERE id = ?`,
        )
        .run(now, now, credentialId, id);
      this.event(id, 'ai_job.queued', job.provider);
    })();
    this.wake();
    return this.get(id);
  }

  // ---- Runner ------------------------------------------------------------------------------

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    // Jobs left running by a crash or shutdown go back to the queue.
    this.db
      .prepare(
        "UPDATE ai_jobs SET status = 'queued', run_after = ?, updated_at = ? WHERE status = 'running' AND provider IS NOT NULL",
      )
      .run(this.now().toISOString(), this.now().toISOString());
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    for (const c of this.controllers.values()) c.abort();
    await Promise.allSettled([...this.inflight]);
  }

  /** Wait until no job is queued or running, retries included (tests). */
  async drain(timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const pending = this.db
        .prepare<[], { n: number }>(
          "SELECT count(*) AS n FROM ai_jobs WHERE provider IS NOT NULL AND status IN ('queued','running')",
        )
        .get();
      if ((pending?.n ?? 0) === 0 && this.inflight.size === 0) return;
      if (Date.now() > deadline) throw new Error('AI jobs did not drain in time');
      this.wake();
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  private wake(): void {
    if (!this.stopped) this.schedule(0);
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.tick();
    }, ms);
  }

  private tick(): void {
    if (this.stopped || !this.db.open) return;
    while (this.active < this.concurrency) {
      const row = this.claim();
      if (row === undefined) break;
      this.active++;
      const p = this.run(row).finally(() => {
        this.active--;
        this.inflight.delete(p);
        this.wake();
      });
      this.inflight.add(p);
    }
    this.schedule(this.pollMs);
  }

  /** Atomically move the next due job to `running`. */
  private claim(): JobRow | undefined {
    const now = this.now().toISOString();
    return this.db.transaction(() => {
      const row = this.db
        .prepare<[string], JobRow>(
          `SELECT * FROM ai_jobs WHERE provider IS NOT NULL AND status = 'queued' AND run_after <= ?
           ORDER BY run_after, created_at LIMIT 1`,
        )
        .get(now);
      if (row === undefined) return undefined;
      this.db
        .prepare(
          `UPDATE ai_jobs SET status = 'running', attempts = attempts + 1, started_at = ?, updated_at = ?
           WHERE id = ? AND status = 'queued'`,
        )
        .run(now, now, row.id);
      this.event(row.id, 'ai_job.running', row.provider ?? '');
      return { ...row, status: 'running', attempts: row.attempts + 1 };
    })();
  }

  private run(row: JobRow): Promise<void> {
    const provider = AiProviderSchema.parse(row.provider);
    return this.meters.run(this.meterOf(row, provider), () => this.perform(row, provider));
  }

  /** Counts what a job spends, on top of what its earlier attempts did. */
  private meterOf(row: JobRow, provider: AiProvider): Meter {
    const before = row.usage === null ? null : AiUsageSchema.parse(JSON.parse(row.usage));
    return new Meter(
      before === null
        ? { input_tokens: 0, output_tokens: 0, cost_usd: 0 }
        : { ...before, cost_usd: row.cost_estimate },
      ceilingOf(parseJson(row.remote_state)),
      (model) => this.price(model, provider),
      ({ cost_usd, ...usage }, model) => {
        if (this.db.open) this.writeUsage(row, provider, model, usage, cost_usd);
      },
    );
  }

  private async perform(row: JobRow, provider: AiProvider): Promise<void> {
    const input: AiTextInput = AiTextInputSchema.parse(JSON.parse(row.input));
    const controller = new AbortController();
    this.controllers.set(row.id, controller);
    let apiKey: string | null = null;
    try {
      const status = this.providerStatus(provider);
      if (status.consent === null) throw providerError('consent_required');
      const savedCredential = await this.secrets.get(provider);
      if (savedCredential === null) throw providerError('missing_key');
      let baseUrl: string | undefined;
      if (provider === 'new-api') {
        const credential = NewApiCredentialSchema.safeParse(parseJson(savedCredential));
        if (!credential.success) throw providerError('missing_key');
        const current = this.providerStatus(provider);
        if (
          current.consent === null ||
          row.credential_id !== current.notice.credential_id ||
          credential.data.id !== row.credential_id
        ) {
          throw providerError('credential_changed');
        }
        apiKey = credential.data.api_key;
        baseUrl = credential.data.base_url;
      } else {
        apiKey = savedCredential;
      }
      const task = row.task === null ? null : AiTaskSchema.parse(JSON.parse(row.task));
      if (this.beforeDispatch && !this.beforeDispatch(row.id)) throw contextChanged();
      if (isChatStep(parseJson(row.remote_state))) {
        const { result, answer } = await this.runChatStep(
          row,
          provider,
          input,
          apiKey,
          baseUrl,
          controller.signal,
        );
        if (this.isCancelled(row.id)) return;
        this.recordUsage(row, provider, result.model, result.usage);
        this.finish(row.id, provider, 'succeeded', {
          result: JSON.stringify({ text: result.text, json: answer }),
          error: null,
          error_code: null,
        });
        return;
      }
      const execute = task === null ? undefined : this.executors.get(task.type);
      let result: AiTextResult =
        task !== null && execute !== undefined
          ? await execute({
              job: {
                id: row.id,
                provider,
                model: row.model,
                work_id: row.work_id,
                task,
                remoteState: parseJson(row.remote_state),
              },
              input,
              apiKey,
              baseUrl,
              signal: controller.signal,
              reportProgress: (progress) => {
                this.setProgress(row.id, provider, progress);
              },
              saveRemoteState: (state) => {
                this.db
                  .prepare('UPDATE ai_jobs SET remote_state = ? WHERE id = ?')
                  .run(
                    state === null || state === undefined ? null : JSON.stringify(state),
                    row.id,
                  );
              },
              shuttingDown: () => this.stopped,
              waitForJob: (id) => this.waitForJob(id, controller.signal),
            })
          : await this.generateWhole(
              provider,
              {
                model: row.model,
                system: input.system,
                prompt: input.prompt,
                jsonSchema: input.json_schema,
                maxOutputTokens: input.max_output_tokens,
                signal: controller.signal,
              },
              apiKey,
              baseUrl,
              task !== null || input.json_schema !== undefined,
              (text) =>
                task === null
                  ? null
                  : (this.reviewers.get(task.type)?.(text, task, {
                      id: row.id,
                      work_id: row.work_id,
                      source_revision: row.source_revision,
                    }) ?? null),
            );
      if (this.isCancelled(row.id)) return;
      const first = result.text;
      const reviser = task === null ? undefined : this.revisers.get(task.type);
      if (task !== null && reviser?.applies(task) === true && result.finish !== 'max_tokens') {
        const usage = { ...result.usage };
        const key = apiKey;
        const text = await reviser.revise(
          result.text,
          task,
          { id: row.id, work_id: row.work_id, source_revision: row.source_revision },
          async (request) => {
            try {
              const said = await this.generateText(
                provider,
                {
                  ...request,
                  model: row.model,
                  maxOutputTokens: checkLimit(input.max_output_tokens),
                  signal: controller.signal,
                },
                key,
                baseUrl,
              );
              usage.input_tokens += said.usage.input_tokens;
              usage.output_tokens += said.usage.output_tokens;
              return said.finish === 'max_tokens' ? null : said.text;
            } catch (err) {
              if (isAbort(err, controller.signal)) throw err;
              // The first answer was paid for; what rules can tell is still taken out.
              return null;
            }
          },
        );
        result = { ...result, text, usage };
        if (this.isCancelled(row.id)) return;
      }
      // Half an answer is never a task's result (QC-266).
      if (task !== null && execute === undefined && result.finish === 'max_tokens') {
        this.recordUsage(row, provider, result.model, result.usage, result.costUsd);
        throw providerError('invalid_output', CUT_OFF);
      }
      let json: unknown;
      if (input.json_schema !== undefined) {
        try {
          json = JSON.parse(result.text);
        } catch {
          this.recordUsage(row, provider, result.model, result.usage, result.costUsd);
          throw providerError(
            'invalid_output',
            result.finish === 'max_tokens' ? CUT_OFF : undefined,
          );
        }
      }
      this.recordUsage(row, provider, result.model, result.usage, result.costUsd);
      const finalize = task === null ? undefined : this.finalizers.get(task.type);
      const shaped =
        task === null || finalize === undefined
          ? json === undefined
            ? { text: result.text }
            : { text: result.text, json }
          : finalize({ text: result.text, json, first }, task, {
              id: row.id,
              work_id: row.work_id,
              source_revision: row.source_revision,
            });
      this.finish(row.id, provider, 'succeeded', {
        result: JSON.stringify(shaped),
        error: null,
        error_code: null,
      });
    } catch (err) {
      if (this.isCancelled(row.id) || isAbort(err, controller.signal)) return;
      const failure =
        err instanceof ProviderError
          ? err
          : providerError('unknown', err instanceof Error ? err.message : undefined);
      // Never let the key reach the stored message, whatever the provider echoed.
      const scrub = (text: string): string =>
        apiKey === null || apiKey === '' ? text : text.split(apiKey).join('[REDACTED]');
      const message = scrub(failure.message);
      const detail = failure.detail === null ? null : scrub(failure.detail);
      if (failure.retryable && row.attempts < row.max_attempts) {
        const delay = this.retryBaseMs * 2 ** (row.attempts - 1);
        const at = new Date(this.now().getTime() + delay).toISOString();
        this.db
          .prepare(
            `UPDATE ai_jobs SET status = 'queued', run_after = ?, error = ?, error_code = ?,
               error_detail = ?, updated_at = ?
             WHERE id = ? AND status = 'running'`,
          )
          .run(at, message, failure.code, detail, this.now().toISOString(), row.id);
        this.event(row.id, 'ai_job.queued', provider);
        return;
      }
      this.finish(row.id, provider, 'failed', {
        error: message,
        error_code: failure.code,
        error_detail: detail,
      });
    } finally {
      this.controllers.delete(row.id);
    }
  }

  private isCancelled(id: string): boolean {
    const row = this.db
      .prepare<[string], { status: string }>('SELECT status FROM ai_jobs WHERE id = ?')
      .get(id);
    return row?.status === 'cancelled';
  }

  /**
   * What an executor counted itself; calls through this service are already
   * written down (`Meter`). Usage counts toward the month it was billed in.
   */
  private recordUsage(
    job: JobRow,
    provider: AiProvider,
    servedModel: string,
    usage: { input_tokens: number; output_tokens: number },
    costOverride?: number | null,
  ): void {
    if (this.meters.getStore()?.used === true) return;
    const model = provider === 'new-api' ? job.model : servedModel;
    const price = this.price(model, provider);
    const cost =
      costOverride !== undefined
        ? costOverride
        : price === null
          ? null
          : costUsd(price, usage.input_tokens, usage.output_tokens);
    this.writeUsage(job, provider, servedModel, usage, cost);
  }

  private writeUsage(
    job: JobRow,
    provider: AiProvider,
    servedModel: string,
    usage: { input_tokens: number; output_tokens: number },
    cost: number | null,
  ): void {
    // Keep the gateway's configured alias for estimates and subsequent retries.
    const model = provider === 'new-api' ? job.model : servedModel;
    this.db
      .prepare(
        'UPDATE ai_jobs SET usage = ?, cost_estimate = ?, usage_month = ?, model = ?, updated_at = ? WHERE id = ?',
      )
      .run(
        JSON.stringify(usage),
        cost,
        localMonth(this.now()),
        model,
        this.now().toISOString(),
        job.id,
      );
  }

  private finish(
    id: string,
    provider: AiProvider,
    status: 'succeeded' | 'failed' | 'cancelled',
    fields: {
      result?: string;
      error: string | null;
      error_code: AiFailureCode | null;
      error_detail?: string | null;
    },
  ): void {
    const now = this.now().toISOString();
    this.db.transaction(() => {
      const updated = this.db
        .prepare(
          `UPDATE ai_jobs SET status = ?, result = coalesce(?, result), error = ?, error_code = ?,
             error_detail = ?, finished_at = ?, updated_at = ?
           WHERE id = ? AND status IN ('queued','running')`,
        )
        .run(
          status,
          fields.result ?? null,
          fields.error,
          fields.error_code,
          fields.error_detail ?? null,
          now,
          now,
          id,
        );
      if (updated.changes === 1) {
        this.event(id, `ai_job.${status}`, provider);
      }
    })();
  }

  /** Refuses (409) unless the provider has a key and its notice is confirmed. */
  assertReady(provider: AiProvider): string | null {
    const status = this.providerStatus(provider);
    if (!status.key_configured) {
      throw new ServiceError(409, 'ai_key_missing', `no API key stored for ${status.name}`, {
        provider,
      });
    }
    if (status.consent === null) {
      throw new ServiceError(
        409,
        'ai_consent_required',
        `confirm the ${status.name} notice before sending content to ${status.company}`,
        { provider, notice_version: aiNoticeVersion(provider) },
      );
    }
    return status.notice.credential_id ?? null;
  }

  private event(id: string, action: ChangeAction, provider: string): void {
    this.feed?.record('job', id, action, { status: action.slice('ai_job.'.length), provider });
  }

  private providerRow(provider: AiProvider): ProviderRow | undefined {
    return this.db
      .prepare<[string], ProviderRow>('SELECT * FROM ai_providers WHERE provider = ?')
      .get(provider);
  }

  private upsertProvider(
    provider: AiProvider,
    fields: Partial<Omit<ProviderRow, 'provider' | 'updated_at'>>,
  ): void {
    const now = this.now().toISOString();
    this.db.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO ai_providers (provider, updated_at) VALUES (?, ?) ON CONFLICT (provider) DO NOTHING',
        )
        .run(provider, now);
      const entries: [string, string | number | null | undefined][] = Object.entries(fields);
      if (entries.length === 0) return;
      this.db
        .prepare(
          `UPDATE ai_providers SET ${entries.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE provider = ?`,
        )
        .run(...entries.map(([, v]) => v ?? null), now, provider);
    })();
  }
}

/** An estimate that also covers asking again, with twice the room, for an answer cut off or refused. */
export function withCutOffRetry(one: AiCostEstimate): AiCostEstimate {
  const input_tokens = one.input_tokens * 2;
  const max_output_tokens = one.max_output_tokens + retryLimit(one.max_output_tokens);
  return {
    ...one,
    input_tokens,
    max_output_tokens,
    max_cost_usd: one.price === null ? null : costUsd(one.price, input_tokens, max_output_tokens),
  };
}

function toRecord(row: JobRow): AiJobRecord {
  return AiJobRecordSchema.parse({
    id: row.id,
    provider: row.provider,
    model: row.model,
    action: row.action,
    work_id: row.work_id,
    source_revision: row.source_revision,
    status: row.status,
    attempts: row.attempts,
    max_attempts: row.max_attempts,
    error_code: row.error_code,
    error: row.error,
    error_detail: row.error_detail,
    result: parseJson(row.result),
    usage: parseJson(row.usage),
    cost_usd: row.cost_estimate,
    estimate: JSON.parse(row.estimate) as unknown,
    created_at: row.created_at,
    updated_at: row.updated_at,
    started_at: row.started_at,
    finished_at: row.finished_at,
    task: parseJson(row.task),
    accepted_revision_id: row.accepted_revision_id,
    progress: parseJson(row.progress),
  });
}
