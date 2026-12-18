import path from 'node:path';
import Database from 'better-sqlite3';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import {
  AssetIdParamsSchema,
  CreateWorkRequestSchema,
  ErrorResponseSchema,
  HealthResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  ListWorksQuerySchema,
  ListWorksResponseSchema,
  WorkFacetsQuerySchema,
  WorkFacetsResponseSchema,
  WorkRefsQuerySchema,
  WorkRefsResponseSchema,
  PatchWorkRequestSchema,
  RestoreRevisionRequestSchema,
  RevisionConflictResponseSchema,
  RevisionDetailSchema,
  RevisionListResponseSchema,
  RevisionParamsSchema,
  WorkDetailSchema,
  WorkIdParamsSchema,
} from '@qiu-creator/contracts';
import { resolveBaseRevision, revisionEtag } from '@qiu-creator/domain';
import { z } from 'zod';
import Fastify, { LogController, type FastifyInstance } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { AssetLibrary, type AssetLibraryOptions } from './assets/asset-library.js';
import { AssetService } from './assets/asset-service.js';
import type { ServerConfig } from './config.js';
import { openDatabase, type Db } from './db/database.js';
import { ServiceError } from './errors.js';
import { ChangeFeed } from './events/change-feed.js';
import { needsToken } from './auth/public-routes.js';
import { deviceAllowed, REPORT_SCOPES, requiredAccess } from './auth/scopes.js';
import { DevicePairingService, type DevicePairingOptions } from './auth/device-pairing-service.js';
import { registerDeviceRoutes } from './routes/devices.js';
import { registerRelayRoutes } from './routes/relay.js';
import { registerRelayBinding, registerRelayGate } from './relay/gate.js';
import { RelayService, type RelayOptions, type RelayTunnelOptions } from './relay/relay-service.js';
import { tunnelRunDir } from './relay/tunnel.js';
import { relaySocketOf } from './relay/relay-socket.js';
import { ActivityService } from './auth/activity-service.js';
import { runWithActorSlot, setCurrentPrincipal } from './auth/actor-context.js';
import { registerAgentRules } from './auth/agent-rules.js';
import { currentProjectLimit, ProjectScope } from './auth/project-scope.js';
import { ProjectRuleService } from './projects/project-rules.js';
import { requirePrincipal, TokenService, type Principal } from './auth/token-service.js';
import { ProposalService, type ProposalServiceOptions } from './proposals/proposal-service.js';
import { registerProposalRoutes } from './routes/proposals.js';
import { IdempotencyService } from './idempotency/idempotency-service.js';
import { errorBody } from './http/app-type.js';
import { JobQueue, type JobQueueOptions } from './jobs/job-queue.js';
import { Layout } from './layout.js';
import { DEFAULT_SIZE_LIMITS, type SizeLimits } from './media/detect.js';
import { resolveFfprobe } from './media/ffprobe.js';
import { resolveOcrBinary, VisionOcr, type OcrRecognizer } from './media/ocr.js';
import type { EmbedderFactory, SemanticModelManifest } from './assets/semantic/embedder.js';
import {
  defaultEmbedderFactory,
  defaultSemanticManifest,
} from './assets/semantic/model-manifest.js';
import type { ProxyResolver } from './assets/semantic/model-network.js';
import { SemanticModelStore } from './assets/semantic/model-store.js';
import { PmsetPowerMonitor, type PowerMonitor } from './power/power-source.js';
import { registerSemanticRoutes } from './routes/semantic.js';
import { resolveFfmpeg } from './media/ffmpeg.js';
import { registerWorkThumbnailRoutes } from './routes/work-thumbnails.js';
import { registerAssetLibraryRoutes } from './routes/asset-library.js';
import { registerAssetRoutes } from './routes/assets.js';
import { registerEventRoutes } from './routes/events.js';
import { registerSessionRoutes } from './routes/session.js';
import { registerAgentActivityRoutes } from './routes/agents.js';
import { AgentActivityService, type AgentActivityOptions } from './agents/agent-activity.js';
import { registerImportRoutes, registerTokenRoutes } from './routes/imports.js';
import { registerMediaRoutes } from './routes/media.js';
import { WorkMediaAttacher } from './media/attach.js';
import { WorkAssetLinks } from './works/work-asset-links.js';
import { WorkComposer } from './works/work-composer.js';
import { registerMountRoutes } from './routes/mounts.js';
import { registerAiRoutes } from './routes/ai.js';
import { registerAiTextRoutes } from './routes/ai-text.js';
import { MemoryService } from './memory/service.js';
import { ReminderService } from './reminders/service.js';
import { registerMemoryRoutes } from './routes/memory.js';
import { BotService } from './bot/bot-service.js';
import { thinkingFrom } from './bot/agent/thinking.js';
import { registerBotRoutes } from './routes/bot.js';
import { registerConversationRoutes } from './routes/conversation.js';
import { ConversationService } from './conversation/conversation-service.js';
import { ExtractAiService } from './ai/extract-tasks.js';
import { FillMaterialService } from './ai/fill-material.js';
import { TextAiService } from './ai/text-tasks.js';
import { VideoAiService, type VideoOptions } from './ai/video-tasks.js';
import { ImageAiService, type ImageTaskOptions } from './ai/image-tasks.js';
import { NewApiImageClient } from './ai/providers/new-api-images.js';
import { registerAiImageRoutes } from './routes/ai-images.js';
import { PromptService } from './ai/prompt-service.js';
import { registerAiPromptRoutes } from './routes/ai-prompts.js';
import { GeminiVideoClient } from './ai/providers/gemini-video.js';
import { registerAiVideoRoutes } from './routes/ai-video.js';
import { AiService, type AiRunnerOptions } from './ai/ai-service.js';
import type { AIProvider } from './ai/provider.js';
import { AnthropicProvider } from './ai/providers/anthropic.js';
import { GeminiProvider } from './ai/providers/gemini.js';
import { NewApiProvider, OpenAIProvider } from './ai/providers/openai.js';
import { KeychainSecretStore, type SecretStore } from './ai/secret-store.js';
import type { AiProvider } from '@qiu-creator/contracts';
import { registerVariantRoutes } from './routes/variants.js';
import { registerBrowserDraftRoutes } from './routes/browser-drafts.js';
import { BrowserDrafts } from './publishing/browser-drafts.js';
import { registerPublishingRoutes } from './routes/publishing.js';
import { PublishAccountService, type PublishingOptions } from './publishing/accounts.js';
import { PublicationService } from './publishing/publications.js';
import { KeychainPublishSecretStore } from './publishing/secrets.js';
import { WechatLayoutThemePreference } from './variants/layout-theme.js';
import { VariantService } from './variants/variant-service.js';
import { sendRanged } from './http/ranged.js';
import {
  DEFAULT_SIGNED_URL_TTL_MS,
  loadOrCreateSigningKey,
  MediaUrlSigner,
  redactSignedUrl,
} from './media/url-signer.js';
import { WorkMediaService, workThumbnailPath } from './media/work-media.js';
import { MountService, type MountServiceOptions } from './mounts/mount-service.js';
import { ImportService, type DownloadSettings } from './imports/import-service.js';
import { WorkService } from './works/work-service.js';
import { WorkTrash, type WorkTrashOptions } from './works/work-trash.js';
import { TextScriptService, withConversion } from './works/text-script-service.js';
import { registerSettingsRoutes } from './routes/settings.js';
import { registerWorkTrashRoutes } from './routes/work-trash.js';
import { ProjectService, type ProjectServiceOptions } from './projects/project-service.js';
import { ProjectGroupService } from './projects/project-groups.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerProjectGroupRoutes } from './routes/project-groups.js';
import {
  applyPendingRestore,
  BackupService,
  finishRestore,
  type BackupOptions,
} from './backups/backup-service.js';
import { loadBuildInfo, type BuildInfo } from './build-info.js';
import { locateCli, type CliLocation } from './agent-cli.js';
import { registerBackupRoutes } from './routes/backups.js';
import { SleepGuard, type SleepGuardOptions } from './power/sleep-guard.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the auth hook for every authenticated `/api` request. */
    principal: Principal | null;
    /** QC-089: a refused agent request's error, for the token's activity. */
    activityError: { code: string | null; message: string | null } | null;
  }
}

export const SERVER_VERSION = loadBuildInfo().version;

export interface BuildServerOptions {
  config: Pick<ServerConfig, 'home' | 'token'> & Partial<Pick<ServerConfig, 'logLevel'>>;
  /** Enable Fastify's request logger (off in tests). */
  logger?: boolean;
  /** Where the logger writes (default stdout); main passes a size-capped file (QC-030). */
  logStream?: { write(line: string): unknown };
  /** Per-kind upload size limits (bytes). */
  limits?: Partial<SizeLimits>;
  /**
   * ffprobe binary for video/audio metadata. `undefined` resolves from
   * `CREATORHUB_FFPROBE`, PATH and Homebrew locations; `null` disables probing.
   */
  ffprobe?: string | null;
  /**
   * QC-142 asset search index. `ocr` undefined: the qc-ocr helper beside the
   * server (or the dev build), when present; null: no text recognition.
   */
  assetSearch?: { ocr?: OcrRecognizer | null; pollMs?: number; start?: boolean };
  /**
   * QC-143 semantic search. `manifest` undefined: the default model (its
   * sources are fixed, QC-150); `factory` undefined: the ONNX runtime when
   * installed; `power` undefined: pmset; `proxy` undefined: `HTTPS_PROXY`,
   * else the macOS proxy setting.
   */
  semantic?: {
    manifest?: SemanticModelManifest;
    factory?: EmbedderFactory | null;
    retryDelaysMs?: number[];
    proxy?: ProxyResolver;
    timeouts?: { responseMs?: number; idleMs?: number };
    power?: PowerMonitor;
    pollMs?: number;
    batteryPauseMs?: number;
    start?: boolean;
  };
  /**
   * ffmpeg for video card frames (QC-061). `undefined` resolves from
   * `CREATORHUB_FFMPEG`, PATH and Homebrew; `null` disables it (the app then
   * uploads frames).
   */
  ffmpeg?: string | null;
  /** Background job queue tuning; `start: false` leaves queued jobs untouched (tests). */
  jobs?: JobQueueOptions & { start?: boolean };
  /** SSE heartbeat interval. */
  heartbeatMs?: number;
  /** Close a tus PATCH after this long without receiving bytes (default 60 s). */
  tusIdleTimeoutMs?: number;
  /** URL-import download limits; tests also inject a resolver and connect override here. */
  download?: DownloadSettings;
  /** External folder watching (stability window for half-written files, etc.). */
  mounts?: MountServiceOptions;
  /**
   * AI providers. `secrets` defaults to the macOS Keychain (refused under
   * the test runner); `baseUrls` point adapters at another origin (tests use
   * local fake servers); `providers` replaces adapters entirely.
   */
  ai?: AiRunnerOptions & {
    secrets?: SecretStore;
    baseUrls?: Partial<Record<AiProvider, string>>;
    providers?: Partial<Record<AiProvider, AIProvider>>;
    timeoutMs?: number;
    start?: boolean;
    /** Gemini video upload chunk size and processing poll (QC-023). */
    video?: VideoOptions;
    /** AI image candidates: TTL, sweep and download seams (QC-070). */
    images?: ImageTaskOptions & { timeoutMs?: number };
  };
  /** Lifetime of signed media URLs (default 1 hour); `now` is injectable for tests. */
  signedUrls?: { ttlMs?: number; now?: () => number };
  /** Mobile device pairing code TTL, rate limits and clock (QC-230). */
  devices?: DevicePairingOptions;
  /**
   * Remote access through the user's public relay (docs/mobile-relay-plan.md).
   * `secrets` defaults to the macOS Keychain (refused under the test runner).
   * Off until the owner turns it on; `CREATORHUB_RELAY=off` overrides that.
   */
  relay?: Omit<RelayOptions, 'tunnel'> & { tunnel?: Partial<RelayTunnelOptions> | null };
  /** Daily backup schedule and retention (QC-030). */
  backups?: BackupOptions;
  /**
   * Reopen the whole service (close, then build again on the same home and
   * port). Supplied by the host (`startHost`); a restore then applies at once.
   * Without it a restore is applied on the next start.
   */
  reload?: (afterResponse: Promise<void>) => void;
  /**
   * Idle-sleep prevention while uploads, imports or AI jobs run (QC-030).
   * Defaults to `caffeinate` on macOS; tests inject a fake provider.
   */
  sleep?: SleepGuardOptions;
  /**
   * The `creatorhub` CLI reported to the owner by `/api/v1/session` (QC-094);
   * defaults to the one next to the installed server, or the repository's.
   */
  cli?: CliLocation | null;
  /** What `/health` reports; defaults to `build-info.json` next to the server. */
  buildInfo?: BuildInfo;
  /**
   * 公眾號草稿箱直傳 (QC-137). `secrets` defaults to the macOS Keychain (refused
   * under the test runner); tests point Cloudflare, the relay and 公眾號 at
   * fakes with `fetch`/`cloudflareBase`. `start: false` leaves sends queued.
   */
  publishing?: Partial<PublishingOptions> & { start?: boolean; bodyImageMaxBytes?: number };
  /** Clock for the short-lived desktop browser handoff. */
  browserDraftNow?: () => number;
  /**
   * Asset delete and 最近刪除 (QC-037): the macOS Trash (tests inject a fake),
   * the clock and the purge interval.
   */
  assetLibrary?: Omit<AssetLibraryOptions, 'markdownReferrers'>;
  /** Work delete and 最近刪除 (QC-051): the macOS Trash (tests inject a fake), clock, purge interval. */
  workTrash?: WorkTrashOptions;
  /** Projects (QC-062): clock and purge interval for deleted projects. */
  projects?: ProjectServiceOptions;
  /** Agent proposals (QC-089): clock and purge interval for discarded ones. */
  proposals?: ProposalServiceOptions;
  /** Agent live status (QC-096): clock, and whether lapses re-evaluate on a timer. */
  agentActivity?: AgentActivityOptions;
}

/** One registered route: method and URL pattern as Fastify matches it (`/api/v1/works/:id`). */
export interface RegisteredRoute {
  method: string;
  url: string;
}

export interface CreatorHubServer {
  app: FastifyInstance;
  /**
   * Every route registered on `app`, one entry per method (QC-087: the MCP
   * coverage test compares these with its route table).
   */
  routes: readonly RegisteredRoute[];
  db: Db;
  layout: Layout;
  works: WorkService;
  assets: AssetService;
  assetLibrary: AssetLibrary;
  workTrash: WorkTrash;
  projects: ProjectService;
  /** Groups and series inside projects (QC-113). */
  projectGroups: ProjectGroupService;
  feed: ChangeFeed;
  jobs: JobQueue;
  imports: ImportService;
  tokens: TokenService;
  mounts: MountService;
  media: WorkMediaService;
  signer: MediaUrlSigner;
  variants: VariantService;
  /** Agent proposals (QC-089). */
  proposals: ProposalService;
  /** What agent tokens did (QC-089). */
  activity: ActivityService;
  /** Agent live status (QC-096). */
  agentActivity: AgentActivityService;
  ai: AiService;
  /** AI image and cover generation (QC-070). */
  images: ImageAiService;
  backups: BackupService;
  sleep: SleepGuard;
  /** 公眾號 accounts and the relay Worker (QC-137). */
  publishAccounts: PublishAccountService;
  /** 傳到草稿箱 sends (QC-137). */
  publications: PublicationService;
  /** The local semantic model (QC-143). */
  semanticModel: SemanticModelStore;
  /** 頁間 conversations (QC-208). */
  conversation: ConversationService;
  memory: MemoryService;
  bot: BotService;
  text: TextAiService;
  extract: ExtractAiService;
  /** Remote access through the public relay. */
  relay: RelayService;
}

function isHttpError(err: unknown): err is Error & { statusCode: number } {
  return (
    err instanceof Error &&
    'statusCode' in err &&
    typeof err.statusCode === 'number' &&
    err.statusCode >= 400 &&
    err.statusCode < 600
  );
}

export async function buildServer(options: BuildServerOptions): Promise<CreatorHubServer> {
  const { config } = options;
  const layout = new Layout(config.home);
  layout.ensureBase();
  // Hold a kernel-managed SQLite writer lock outside the database being restored.
  // A second service must not reset another runner's live jobs before binding HTTP.
  const owner = new Database(path.join(path.dirname(layout.databaseFile), 'service-owner.sqlite'), {
    timeout: 0,
  });
  try {
    owner.exec('BEGIN IMMEDIATE');
    return await buildExclusive(options, layout, () => owner.close());
  } catch (error) {
    owner.close();
    throw error;
  }
}

async function buildExclusive(
  options: BuildServerOptions,
  layout: Layout,
  release: () => void,
): Promise<CreatorHubServer> {
  const { config } = options;
  const pendingRestore = applyPendingRestore(layout, (msg) => {
    process.stderr.write(`restore: ${msg}\n`);
  });
  const db = openDatabase(layout.databaseFile);
  const feed = new ChangeFeed(db);
  const clearRestore =
    pendingRestore === null ? null : finishRestore(layout, db, feed, pendingRestore);
  const backups = new BackupService(db, layout, feed, options.backups);
  const buildInfo = options.buildInfo ?? loadBuildInfo();
  const sleep = new SleepGuard(db, options.sleep);
  // Job state changes may start or end a long task: re-check at once.
  const unsubscribeSleep = feed.subscribe((event) => {
    if (event.action.startsWith('job.') || event.action.startsWith('ai_job.')) sleep.check();
  });
  const tokens = new TokenService(db, config.token);
  const devices = new DevicePairingService(tokens, options.devices);
  const { tunnel, ...relayOptions } = options.relay ?? {};
  const relay = new RelayService(db, {
    ...relayOptions,
    tunnel:
      tunnel === null
        ? null
        : {
            runDir: tunnelRunDir(config.home),
            log: (message) => {
              app.log.info({ relay: true }, message);
            },
            ...tunnel,
          },
  });
  const idempotency = new IdempotencyService(db);
  const jobs = new JobQueue(db, feed, options.jobs);
  const works = new WorkService(db, layout, undefined, feed, {
    ffmpeg:
      options.ffmpeg === undefined
        ? resolveFfmpeg(process.env['CREATORHUB_FFMPEG'])
        : options.ffmpeg,
  });
  const power = options.semantic?.power ?? new PmsetPowerMonitor();
  const manifest = options.semantic?.manifest ?? defaultSemanticManifest();
  const semanticModel = new SemanticModelStore(
    layout.home,
    {
      manifest,
      factory:
        options.semantic?.factory === undefined
          ? defaultEmbedderFactory()
          : options.semantic.factory,
      ...(options.semantic?.proxy === undefined ? {} : { proxy: options.semantic.proxy }),
      ...(options.semantic?.timeouts === undefined ? {} : { timeouts: options.semantic.timeouts }),
      ...(options.semantic?.retryDelaysMs === undefined
        ? {}
        : { retryDelaysMs: options.semantic.retryDelaysMs }),
    },
    feed,
  );
  const assets = new AssetService(db, layout, feed, jobs, {
    limits: { ...DEFAULT_SIZE_LIMITS, ...options.limits },
    ffprobe:
      options.ffprobe === undefined
        ? resolveFfprobe(process.env['CREATORHUB_FFPROBE'])
        : options.ffprobe,
    search: {
      ocr: options.assetSearch?.ocr === undefined ? defaultOcr() : options.assetSearch.ocr,
      ...(options.assetSearch?.pollMs === undefined ? {} : { pollMs: options.assetSearch.pollMs }),
    },
    semantic: {
      model: semanticModel,
      textThreshold: manifest.textThreshold,
      ...(manifest.textMargin === undefined ? {} : { textMargin: manifest.textMargin }),
      power,
      ffmpeg:
        options.ffmpeg === undefined
          ? resolveFfmpeg(process.env['CREATORHUB_FFMPEG'])
          : options.ffmpeg,
      ...(options.semantic?.pollMs === undefined ? {} : { pollMs: options.semantic.pollMs }),
      ...(options.semantic?.batteryPauseMs === undefined
        ? {}
        : { batteryPauseMs: options.semantic.batteryPauseMs }),
    },
  });
  const mounts = new MountService(db, layout, works, jobs, options.mounts);
  const signer = new MediaUrlSigner(
    loadOrCreateSigningKey(path.join(layout.home, 'data', 'media-signing.key')),
    options.signedUrls?.ttlMs ?? DEFAULT_SIGNED_URL_TTL_MS,
    options.signedUrls?.now,
  );
  const media = new WorkMediaService(works, assets, layout, signer, assets.limits);
  const layoutThemes = new WechatLayoutThemePreference(db);
  const variants = new VariantService(db, works, assets, media, layoutThemes, feed);
  const scope = new ProjectScope(db);
  const activity = new ActivityService(db);
  const agentActivity = new AgentActivityService(db, feed, options.agentActivity);
  const proposals = new ProposalService(db, works, scope, feed, options.proposals);
  const attacher = new WorkMediaAttacher(layout, works, assets);
  const composer = new WorkComposer(db, works, attacher, assets);
  const workLinks = new WorkAssetLinks(works, assets, composer, attacher);
  const imports = new ImportService(
    db,
    layout,
    assets,
    jobs,
    feed,
    workLinks,
    tokens,
    options.download,
  );
  const textScripts = new TextScriptService(db);
  const publishOptions = options.publishing ?? {};
  const publishAccounts = new PublishAccountService(db, feed, {
    ...publishOptions,
    secrets: publishOptions.secrets ?? new KeychainPublishSecretStore(),
  });
  const publications = new PublicationService(db, feed, {
    accounts: publishAccounts,
    works,
    variants,
    media,
    assets,
    textScripts,
    dir: layout.abs(path.join('cache', 'publishing')),
    ...(publishOptions.bodyImageMaxBytes === undefined
      ? {}
      : { bodyImageMaxBytes: publishOptions.bodyImageMaxBytes }),
  });
  const workTrash = new WorkTrash(db, layout, works, composer, feed, {
    ...options.workTrash,
    textScripts,
  });
  const projects = new ProjectService(db, works, feed, options.projects);
  const projectGroups = new ProjectGroupService(db, works, feed, options.projects?.now);
  const projectRules = new ProjectRuleService(db, works);
  const assetLibrary = new AssetLibrary(db, layout, assets, feed, {
    ...options.assetLibrary,
    markdownReferrers: (asset) => media.markdownReferrers(asset),
  });
  const aiOptions = options.ai ?? {};
  const timeoutMs = aiOptions.timeoutMs ?? 120_000;
  const adapter = (p: AiProvider) => ({ baseUrl: aiOptions.baseUrls?.[p], timeoutMs });
  const ai = new AiService(
    db,
    aiOptions.secrets ?? new KeychainSecretStore(),
    {
      gemini: aiOptions.providers?.gemini ?? new GeminiProvider(adapter('gemini')),
      anthropic: aiOptions.providers?.anthropic ?? new AnthropicProvider(adapter('anthropic')),
      openai: aiOptions.providers?.openai ?? new OpenAIProvider(adapter('openai')),
      'new-api': aiOptions.providers?.['new-api'] ?? new NewApiProvider(adapter('new-api')),
    },
    feed,
    aiOptions,
  );
  const prompts = new PromptService(db, ai, works, feed);
  const videoAi = new VideoAiService(
    ai,
    assets,
    new GeminiVideoClient(adapter('gemini')),
    aiOptions.video,
  );
  // 公眾號 accounts that can take a draft, for the publish checklist.
  const draftAccounts = () => publishAccounts.list().items.filter((a) => a.relay !== null);
  // Instantiated before writing AI services so draft/rewrite/suggest/fill can select and trace memories (QC-280).
  const memory = new MemoryService(db, config.home, pendingRestore !== null);
  const extract = new ExtractAiService(
    ai,
    works,
    variants,
    assets,
    new FillMaterialService(db, works, assets),
    videoAi,
    memory,
  );
  const reminders = new ReminderService(db, {
    suspended: () => backups.isRestoring,
    memory: (id) => memory.personal(id),
    feed,
  });
  if (pendingRestore) reminders.afterRestore();
  memory.onWithdraw = (id) => {
    reminders.forgetMemory(id);
  };
  ai.beforeDispatch = (id) => memory.canSend(id);
  ai.decorateJob = (job) => memory.decorateJob(job);
  const bot = new BotService({
    reminders,
    memory,
    assets,
    db,
    home: config.home,
    ai,
    extract,
    works,
    trash: workTrash,
    composer,
    assetLinks: workLinks,
    projectGroups,
    projectRules,
    imports,
    tokens,
    projects,
    variants,
    feed,
    accounts: draftAccounts,
    restoring: () => backups.isRestoring,
    thinking: thinkingFrom(process.env['CREATORHUB_BOT_THINKING']),
  });
  const conversation = new ConversationService(
    db,
    feed,
    ai,
    works,
    variants,
    prompts,
    extract,
    idempotency,
    draftAccounts,
    memory,
  );
  const images = new ImageAiService(
    ai,
    works,
    assets,
    assetLibrary,
    attacher,
    layout,
    new NewApiImageClient({
      baseUrl: aiOptions.baseUrls?.['new-api'],
      timeoutMs: aiOptions.images?.timeoutMs,
    }),
    prompts,
    aiOptions.images,
  );

  const app = Fastify({
    logger:
      options.logger === true
        ? {
            level: config.logLevel ?? 'info',
            ...(options.logStream === undefined ? {} : { stream: options.logStream }),
            // Signed media URLs carry a signature in the query string; never log it.
            serializers: {
              req: (req: { method: string; url: string; ip?: string }) => ({
                method: req.method,
                url: redactSignedUrl(req.url),
                remoteAddress: req.ip,
              }),
            },
          }
        : false,
    bodyLimit: 8 * 1024 * 1024,
    // Relay requests get one line of their own without URLs (relay/gate.ts).
    logController: new LogController({
      disableRequestLogging: (req) => relaySocketOf('raw' in req ? req.raw : req) !== null,
    }),
  }).withTypeProvider<ZodTypeProvider>();
  reminders.setWarnLogger((msg, details) => {
    app.log.warn(details ?? {}, msg);
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  // QC-089: give every request its own actor slot first, so services can
  // tell who is acting (change_log.actor, agent revisions, project limits).
  app.addHook('onRequest', (_req, _reply, done) => {
    runWithActorSlot(done);
  });
  registerRelayGate(app, relay.runtime);
  // The relay serves this same app, through its own listener, once the LAN port is up.
  app.addHook('onListen', async () => {
    await relay.start((req, res) => {
      app.routing(req, res);
    });
  });
  app.addHook('preClose', async () => {
    await relay.stop();
  });
  const routes: RegisteredRoute[] = [];
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) routes.push({ method, url: route.url });
  });
  app.addHook('onClose', async () => {
    await reminders.stop();
    await bot.close();
    unsubscribeSleep();
    sleep.stop();
    proposals.stop();
    await publications.stop();
    agentActivity.close();
    assetLibrary.stop();
    workTrash.stop();
    projects.stop();
    images.stop();
    await backups.stop();
    await ai.stop();
    memory.close();
    await mounts.stop();
    await jobs.stop();
    await assets.search.stop();
    await assets.semantic?.stop();
    await semanticModel.stop();
    power.stop();
    db.close();
    release();
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ServiceError) {
      return reply.code(err.statusCode).send(errorBody(err.code, err.message, err.details));
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.code(400).send(
        errorBody('validation_error', 'request does not match the schema', {
          issues: err.validation,
        }),
      );
    }
    if (isResponseSerializationError(err)) {
      req.log.error({ err }, 'response serialization failed');
      return reply.code(500).send(errorBody('internal_error', 'internal error'));
    }
    const statusCode = isHttpError(err) ? err.statusCode : 500;
    if (statusCode >= 500 || !isHttpError(err)) {
      req.log.error({ err }, 'unhandled error');
      return reply.code(500).send(errorBody('internal_error', 'internal error'));
    }
    // Fastify's own 4xx errors (malformed JSON, unsupported media type, body too large...).
    return reply.code(statusCode).send(errorBody('validation_error', err.message));
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send(errorBody('not_found', 'route not found')),
  );

  // Every route requires a bearer token (the owner's main token, a paired
  // device's or a scoped agent token) unless `PUBLIC_ROUTES` lists it.
  app.decorateRequest('principal', null);
  // Uploads being received hold the wake lock until the request ends.
  app.addHook('onRequest', async (req, reply) => {
    if (
      (req.method === 'POST' || req.method === 'PATCH') &&
      req.routeOptions.url?.startsWith('/api/v1/assets/uploads') === true
    ) {
      reply.raw.once('close', sleep.uploadStarted());
    }
    return Promise.resolve();
  });
  app.addHook('onRequest', async (req, reply) => {
    if (!needsToken(req)) return;
    const principal = tokens.authenticate(req.headers.authorization);
    if (principal === null) {
      await reply
        .code(401)
        .header('www-authenticate', 'Bearer')
        .send(errorBody('unauthorized', 'missing or invalid bearer token'));
      return;
    }
    req.principal = principal;
    setCurrentPrincipal(principal);
    // After a restore is accepted, nothing may be written to the old database.
    if (backups.isRestoring && req.method !== 'GET' && req.method !== 'HEAD') {
      await reply
        .code(503)
        .header('retry-after', '2')
        .send(errorBody('restoring', 'a restore is in progress; try again in a moment'));
      return;
    }
    const access = requiredAccess(req.method, req.routeOptions.url);
    const allowed =
      principal.kind === 'owner' ||
      (principal.kind === 'device'
        ? deviceAllowed(req.method, req.routeOptions.url)
        : access === 'any' ||
          (access === 'read_or_own_import'
            ? principal.scopes.includes('read') || principal.scopes.includes('import')
            : access === 'report'
              ? REPORT_SCOPES.some((s) => principal.scopes.includes(s))
              : access !== 'owner' && principal.scopes.includes(access)));
    if (!allowed) {
      await reply.code(403).send(
        errorBody('forbidden', `this token lacks the "${access}" permission`, {
          required: access,
        }),
      );
    }
  });

  registerRelayBinding(app, relay.runtime);
  registerAgentRules(app, { scope, activity });

  // QC-051: a work in 最近刪除 can be read and restored, not changed. PATCH
  // checks this itself; this covers its sub-resources (variants, media, AI, …).
  app.addHook('preHandler', async (req) => {
    const route = req.routeOptions.url;
    if (req.method === 'GET' || req.method === 'HEAD' || route === undefined) return;
    if (!route.startsWith('/api/v1/works/:id/') || route === '/api/v1/works/:id/restore') return;
    const id = (req.params as { id?: unknown }).id;
    if (typeof id === 'string') works.requireActive(id);
    return Promise.resolve();
  });

  await app.register(fastifySwagger, {
    openapi: {
      info: { title: 'CreatorHub Mac Server', version: SERVER_VERSION },
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
      },
      security: [{ bearerAuth: [] }],
    },
    transform: jsonSchemaTransform,
  });
  await app.register(fastifySwaggerUi, { routePrefix: '/docs' });

  const errorResponses = {
    400: ErrorResponseSchema,
    401: ErrorResponseSchema,
    404: ErrorResponseSchema,
  };

  app.get('/health', { schema: { security: [], response: { 200: HealthResponseSchema } } }, () => ({
    status: 'ok' as const,
    service: 'creatorhub-mac-server' as const,
    version: buildInfo.version,
    commit: buildInfo.commit,
    built_at: buildInfo.built_at,
  }));

  app.post(
    '/api/v1/works',
    {
      schema: {
        description:
          'Create a managed work. Send an `Idempotency-Key` header (required for agent tokens): repeating a request with the same key returns the original work with `Idempotent-Replayed: true` instead of creating another. With `auto_assign: true` (QC-092) the work also goes into every project whose rules score it ≥ 0.8; `auto_assignment` in the response lists them and the 0.5–0.8 suggestions, with reasons.',
        body: CreateWorkRequestSchema,
        response: {
          201: WorkDetailSchema,
          422: ErrorResponseSchema,
          428: ErrorResponseSchema,
          ...errorResponses,
        },
      },
    },
    (req, reply) => {
      const result = idempotency.run(
        requirePrincipal(req.principal),
        'POST /api/v1/works',
        req.headers[IDEMPOTENCY_KEY_HEADER],
        req.body,
        () => {
          // QC-092: auto_assign scores the new content against project rules
          // (only the token's projects) and adds every project ≥ 0.8.
          if (!req.body.auto_assign) {
            // QC-103: an agent's text goes in the script of the work's projects.
            const { value, conversion } = textScripts.forAgent(req.body, () =>
              textScripts.forProjects(req.body.project_ids),
            );
            return {
              statusCode: 201,
              body: { ...works.create(value), ...withConversion(conversion) },
            };
          }
          const auto = projectRules.autoAssignment({
            title: req.body.title,
            markdown: req.body.markdown === '' ? (req.body.description ?? '') : req.body.markdown,
            tags: req.body.tags,
            source: req.body.source,
          });
          if (
            currentProjectLimit() !== null &&
            req.body.project_ids.length === 0 &&
            auto.assigned.length === 0
          ) {
            throw new ServiceError(
              403,
              'project_scope',
              'no project of this token fits the new work well enough; give project_ids',
              {
                project_ids: currentProjectLimit(),
                suggested: auto.suggested.map((m) => m.project_id),
              },
            );
          }
          const { value, conversion } = textScripts.forAgent(req.body, () =>
            textScripts.forProjects([
              ...req.body.project_ids,
              ...auto.assigned.map((m) => m.project_id),
            ]),
          );
          const work = works.create(value, { autoAssigned: auto.assigned });
          return {
            statusCode: 201,
            body: { ...work, auto_assignment: auto, ...withConversion(conversion) },
          };
        },
      );
      const work = WorkDetailSchema.parse(result.body);
      reply.code(result.statusCode).header('etag', revisionEtag(work.current_revision_id));
      if (result.replayed) reply.header(IDEMPOTENT_REPLAYED_HEADER, 'true');
      return work;
    },
  );

  app.get(
    '/api/v1/works',
    {
      schema: {
        querystring: ListWorksQuerySchema,
        response: { 200: ListWorksResponseSchema, ...errorResponses },
      },
    },
    (req) => {
      // QC-061: card images get a signed URL for <img>, stable within a signing period.
      const principal = requirePrincipal(req.principal);
      const expiresAt = signer.alignedExpiry();
      const page = works.list(req.query);
      return {
        ...page,
        items: page.items.map((item) =>
          item.card_image == null || item.card_image.needs_frame
            ? item
            : {
                ...item,
                card_image: {
                  ...item.card_image,
                  url: `${signer.sign(workThumbnailPath(item.id), principal.id, expiresAt).url}&v=${item.card_image.version}`,
                },
              },
        ),
      };
    },
  );

  // QC-067: counts for the filter chips and the whole filtered set for 全選.
  app.get(
    '/api/v1/works/facets',
    {
      schema: {
        querystring: WorkFacetsQuerySchema,
        response: { 200: WorkFacetsResponseSchema, ...errorResponses },
      },
    },
    (req) => works.facets(req.query),
  );

  app.get(
    '/api/v1/works/refs',
    {
      schema: {
        querystring: WorkRefsQuerySchema,
        response: { 200: WorkRefsResponseSchema, ...errorResponses },
      },
    },
    (req) => works.refs(req.query),
  );

  app.get(
    '/api/v1/works/:id',
    {
      schema: {
        params: WorkIdParamsSchema,
        response: { 200: WorkDetailSchema, ...errorResponses },
      },
    },
    (req, reply) => {
      const work = works.get(req.params.id);
      reply.header('etag', revisionEtag(work.current_revision_id));
      return work;
    },
  );

  app.patch(
    '/api/v1/works/:id',
    {
      schema: {
        description:
          'Edit a work. Requires `base_revision` in the body or an `If-Match` ETag. A stale base returns 409 with the current revision; nothing is written.',
        params: WorkIdParamsSchema,
        body: PatchWorkRequestSchema,
        response: {
          200: WorkDetailSchema,
          // revision_conflict, or source_missing for an external work whose file is gone
          409: z.union([RevisionConflictResponseSchema, ErrorResponseSchema]),
          428: ErrorResponseSchema,
          ...errorResponses,
        },
      },
    },
    async (req, reply) => {
      // Articles go straight to WorkService.patch; image and video works are
      // composed from their front matter (QC-045/046).
      // QC-103: an agent's title, tags and text go in the work's script;
      // QC-111: only what it changes, never the text already there.
      const { value, conversion } = textScripts.forAgent(
        req.body,
        () => textScripts.forWork(req.params.id),
        () => works.get(req.params.id),
      );
      const work = await composer.patch(req.params.id, value, req.headers['if-match']);
      reply.header('etag', revisionEtag(work.current_revision_id));
      return { ...work, ...withConversion(conversion) };
    },
  );

  app.get(
    '/api/v1/works/:id/revisions',
    {
      schema: {
        params: WorkIdParamsSchema,
        response: { 200: RevisionListResponseSchema, ...errorResponses },
      },
    },
    (req) => ({ items: works.revisions(req.params.id) }),
  );

  app.get(
    '/api/v1/works/:id/revisions/:rid',
    {
      schema: {
        description: 'One historical revision with its full Markdown snapshot and title.',
        params: RevisionParamsSchema,
        response: { 200: RevisionDetailSchema, ...errorResponses },
      },
    },
    (req) => works.revision(req.params.id, req.params.rid),
  );

  app.post(
    '/api/v1/works/:id/revisions/:rid/restore',
    {
      schema: {
        description:
          'Restore an old revision by appending a new `restore` revision with its Markdown and title (history is never rewritten; status, type and tags are unchanged). Requires `base_revision` or `If-Match`; a stale base returns 409 and nothing is written.',
        params: RevisionParamsSchema,
        body: RestoreRevisionRequestSchema,
        response: {
          200: WorkDetailSchema,
          409: z.union([RevisionConflictResponseSchema, ErrorResponseSchema]),
          428: ErrorResponseSchema,
          ...errorResponses,
        },
      },
    },
    (req, reply) => {
      const current = works.get(req.params.id).current_revision_id;
      const work = works.restore(
        req.params.id,
        req.params.rid,
        resolveBaseRevision(req.body.base_revision, req.headers['if-match'], current),
      );
      reply.header('etag', revisionEtag(work.current_revision_id));
      return work;
    },
  );

  app.get(
    '/api/v1/assets/:id/stream',
    {
      schema: {
        description: 'Stream an asset file with HTTP Range support (206 / 416).',
        params: AssetIdParamsSchema,
      },
    },
    (req, reply) => sendRanged(req, reply, assets.streamTarget(req.params.id)),
  );

  registerAssetRoutes(app, assets, layout, workLinks, {
    tusIdleTimeoutMs: options.tusIdleTimeoutMs,
  });
  registerSemanticRoutes(app, assets, semanticModel);
  registerAssetLibraryRoutes(app, assetLibrary);
  registerWorkTrashRoutes(app, workTrash, works, idempotency);
  registerProjectRoutes(app, projects, projectRules);
  registerProjectGroupRoutes(app, projects, projectGroups);
  await registerWorkThumbnailRoutes(app, works);
  registerEventRoutes(app, feed, options.heartbeatMs, scope, agentActivity, conversation, bot);
  registerAgentActivityRoutes(
    app,
    agentActivity,
    works,
    scope,
    options.agentActivity?.now ?? Date.now,
  );
  registerSessionRoutes(
    app,
    feed,
    scope,
    options.cli === undefined ? locateCli() : options.cli,
    textScripts,
  );
  registerSettingsRoutes(app, textScripts, layoutThemes);
  registerImportRoutes(app, imports, idempotency);
  registerTokenRoutes(app, tokens, activity);
  registerDeviceRoutes(app, devices, relay.certificates);
  registerRelayRoutes(app, relay);
  registerProposalRoutes(app, proposals, idempotency, textScripts, works);
  registerMountRoutes(app, mounts);
  registerMediaRoutes(app, media, assets, signer, tokens, workLinks, works);
  registerVariantRoutes(app, variants, textScripts, {
    draftAccounts,
    checkAiJob: (workId, jobId) => {
      const job = ai.get(jobId);
      // Results are cached per video, so a job may have been made for another
      // work (or none): it counts when it analysed this work's video.
      const forWork =
        job.work_id === workId ||
        (job.task?.type === 'video_understanding' &&
          works.get(workId).media?.video?.asset_id === job.task.asset_id);
      // 「用這句」 (QC-268): a sentence a fill came back with but did not write.
      const gives =
        job.task?.type === 'video_understanding' ||
        job.task?.type === 'platform_extract' ||
        // The same, when the fill was asked for in the conversation.
        job.task?.type === 'conversation';
      if (!forWork || !gives || job.status !== 'succeeded') {
        throw new ServiceError(
          400,
          'ai_job_not_acceptable',
          'only a succeeded fill or conversation reply of this work, or a succeeded video understanding job of it or its video, can be applied',
          { status: job.status, task: job.task?.type ?? null },
        );
      }
    },
  });
  registerBrowserDraftRoutes(
    app,
    new BrowserDrafts(works, variants, tokens, idempotency, options.browserDraftNow),
  );
  registerPublishingRoutes(app, publishAccounts, publications);
  registerAiRoutes(app, ai, idempotency, (job, principalId) =>
    images.decorate(job, (pathname) => {
      const expiresAt = signer.expiry();
      return { url: signer.sign(pathname, principalId, expiresAt).url, expiresAt };
    }),
  );
  registerAiImageRoutes(app, images, ai, idempotency, signer, tokens);
  const text = new TextAiService(ai, works, variants, prompts, memory);
  registerAiTextRoutes(app, text, ai, idempotency, extract);
  registerBotRoutes(app, bot);
  registerMemoryRoutes(app, memory, reminders);
  registerConversationRoutes(app, conversation);
  registerAiPromptRoutes(app, prompts, ai, idempotency);
  registerAiVideoRoutes(app, videoAi);

  registerBackupRoutes(app, backups, options.reload);

  memory.start(
    () =>
      backups.isRestoring ||
      power.current() === 'battery' ||
      !!db.prepare("SELECT 1 FROM ai_jobs WHERE status='running'").get(),
  );
  reminders.start();
  // The services that follow a job are listening now, and the runner has not started.
  memory.onStopJob((id) => {
    ai.cancel(id);
  });
  bot.start(pendingRestore !== null);
  clearRestore?.();
  mounts.start();
  backups.start();
  assetLibrary.start();
  workTrash.start();
  projects.start();
  images.start();
  sleep.start();
  if (options.jobs?.start !== false) jobs.start();
  if (options.assetSearch?.start !== false) assets.search.start();
  power.start();
  if (options.semantic?.start !== false) assets.semantic?.start();
  if (aiOptions.start !== false) ai.start();
  if (publishOptions.start !== false) publications.start();
  return {
    semanticModel,
    app,
    routes,
    db,
    layout,
    works,
    assets,
    assetLibrary,
    workTrash,
    projects,
    projectGroups,
    feed,
    jobs,
    imports,
    tokens,
    mounts,
    media,
    signer,
    variants,
    proposals,
    activity,
    agentActivity,
    ai,
    images,
    backups,
    sleep,
    publishAccounts,
    publications,
    conversation,
    memory,
    bot,
    text,
    extract,
    relay,
  };
}

/** The on-device OCR helper (QC-142), when it is installed. */
function defaultOcr(): OcrRecognizer | null {
  const binary = resolveOcrBinary();
  return binary === null ? null : new VisionOcr(binary);
}
